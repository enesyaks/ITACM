const { query, withTransaction } = require('./pool');
const { HttpError } = require('../../utils/httpError');
const { validateUpload } = require('../../utils/uploadGuard');
const { isUuid } = require('./rowMapper');
function check(ok, msg = 'Invalid lifecycle operation') {
  if (!ok) throw HttpError.badRequest(msg);
}
function date(s) {
  check(
    typeof s === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().startsWith(s),
    'Invalid date',
  );
  return s;
}
async function loan(db, id, employee, assets, due, repair) {
  date(due);
  check(
    (await db.query('SELECT 1 WHERE $1::date>=current_date', [due])).rowCount,
    'Return date is in the past',
  );
  if (repair)
    check(
      isUuid(repair) &&
        (
          await db.query('SELECT 1 FROM maintenance_logs WHERE id=$1 AND return_date IS NULL FOR SHARE', [
            repair,
          ])
        ).rowCount,
      'Repair is closed',
    );
  await db.query(
    'INSERT INTO asset_loans(asset_id,employee_id,handover_id,due,repair_id) SELECT unnest($1::uuid[]),$2,$3,$4,$5',
    [assets, employee, id, due, repair || null],
  );
}
async function remind() {
  const text = require('../../../public/js/i18n');
  const {
    rows: [settings],
  } = await query('SELECT language FROM app_settings WHERE id=1');

  await query(
    `WITH due AS (UPDATE asset_loans SET reminded=current_date WHERE returned IS NULL AND due<=current_date+2 AND (reminded IS NULL OR (due<current_date AND reminded<=due)) RETURNING *)
 INSERT INTO notifications(user_id,type,title,body,link)
 SELECT u.id,'handover',CASE WHEN d.due<current_date THEN $1::text ELSE $2::text END,a.asset_tag||' · '||d.due,CASE WHEN lower(e.email)=lower(u.email) THEN '#/zimmetlerim' ELSE '#/assets' END FROM due d JOIN assets a ON a.id=d.asset_id JOIN employees e ON e.id=d.employee_id JOIN users u ON u.status='Active' AND (lower(e.email)=lower(u.email) OR u.role='Owner')`,
    [text('lc.late', settings.language), text('lc.returnDue', settings.language)],
  );
}
// Mirrors lifecycleAccess. Never route evidence to a restricted account.
const reviewerWhere = `u.status='Active' AND (u.role='Owner' OR
  (u.role='Admin' AND (u.permission_group_id IS NULL OR u.permission_group_id='00000000-0000-0000-0000-000000000002')
    AND coalesce(u.custom_constraints::jsonb,'{}')='{}'))`;

async function selectReviewer(db, id, actor) {
  check(isUuid(id) && id !== actor, 'Invalid reviewer');
  const { rows: [reviewer] } = await db.query(
    `SELECT id,username FROM users u WHERE ${reviewerWhere} AND id=$1 AND id<>$2 FOR SHARE`,
    [id, actor],
  );
  check(reviewer, 'Invalid reviewer');
  return reviewer;
}

async function notifyDisposal(db, recipient, records, approved, sender) {
  const text = require('../../../public/js/i18n');
  const { rows: [settings] } = await db.query('SELECT language FROM app_settings WHERE id=1');
  const label = key => text(key, settings.language);
  const title = [label('lc.disposal'), label(records[0].purpose === 'Sold' ? 'lc.sale' : 'lc.scrap'),
    label(approved ? 'ch.status.approved' : 'ch.status.pending_approval')].join(' · ');
  const link = '#/assets?wipe=' + records[0].id;
  const {rows} = await db.query(
    `SELECT u.email,u.id, string_agg(a.asset_tag, ', ' ORDER BY a.asset_tag) AS tags
       FROM users u CROSS JOIN assets a WHERE ${reviewerWhere} AND u.id=$1 AND a.id=ANY($2::uuid[])
       GROUP BY u.id`, [recipient, records.map(r => r.asset_id)],
  );
  if (!rows.length) return [];
  const body = [sender, rows[0].tags].filter(Boolean).join(' · ');
  await db.query("INSERT INTO notifications(user_id,type,title,body,link) VALUES($1,'approval',$2,$3,$4)",
    [recipient, title, body, link]);
  return [{ email: rows[0].email, topic: 'approval', title, body, link }];
}

async function list(user, budget = false) {
  const owner = user.role === 'Owner';
  if (budget) await require('./renewalAccess').requireAccess(user);
  const loans = budget
    ? []
    : (
        await query(
          `SELECT l.id,l.asset_id,l.handover_id,l.due::text,l.started::text,l.requested::text,l.requester,l.review_log,l.due-current_date AS days,a.asset_tag,e.full_name,m.asset_tag repair FROM asset_loans l JOIN assets a ON a.id=l.asset_id JOIN employees e ON e.id=l.employee_id LEFT JOIN maintenance_logs m ON m.id=l.repair_id WHERE l.returned IS NULL ORDER BY l.due`,
        )
      ).rows;
  const wipes = budget
    ? []
    : (
        await query(
          `SELECT w.id,w.asset_id,a.asset_tag,w.state,w.purpose,w.serial,w.details,w.history,w.operator_id,w.owner_id,w.reviewer_id,r.username reviewer,w.mime FROM asset_wipes w LEFT JOIN users r ON r.id=w.reviewer_id JOIN assets a ON a.id=w.asset_id ORDER BY w.history->0->>'at' DESC`,
        )
      ).rows;
  const assets = !budget
    ? (
        await query(
          "SELECT id,asset_tag,brand,model,status,serial_number FROM assets WHERE status NOT IN ('Sold','Scrap') ORDER BY asset_tag",
        )
      ).rows
    : (
        await query(
          `SELECT a.id,a.asset_tag,a.brand,a.model,a.status,a.serial_number,e.department,
 CASE WHEN $1 THEN a.cost::float END cost,CASE WHEN $1 THEN p.price::float END price,
 CASE WHEN $1 THEN m.repairs END repairs,CASE WHEN $1 THEN m.expense END expense,
 floor((current_date-a.purchase_date::date)/30.4375)::int age,a.warranty_end_date::date<current_date expired,
 a.lifecycle_months "assetMonths",c.lifecycle_months "modelMonths",a.category,a.purchase_date,rn.renewal
  FROM assets a CROSS JOIN app_settings s LEFT JOIN employees e ON e.id=a.current_employee_id LEFT JOIN renewal_prices p ON p.asset_id=a.id
 LEFT JOIN LATERAL(SELECT count(*)::int repairs,coalesce(sum(cost),0)::float expense FROM maintenance_logs WHERE asset_id=a.id) m ON true
 LEFT JOIN LATERAL(SELECT lifecycle_months FROM catalog_models WHERE brand=a.brand AND model=a.model AND category=a.category LIMIT 1)c ON true
 ${require('./purchaseRenewals').MARKER}
 WHERE s.id=1 AND a.status NOT IN ('Sold','Scrap') AND rn.renewal->>'state' IS DISTINCT FROM 'replaced' ORDER BY a.asset_tag`,
          [budget],
        )
      ).rows;
  const dep = require('../../utils/depreciation');
  const lc = dep.resolveLifecycles(
    (await query('SELECT lifecycles FROM app_settings WHERE id=1')).rows[0].lifecycles,
  );

  if (budget) for (const a of assets) {
    a.life = dep.resolveLifeMonths(a, lc);
    const { due, monthsLeft, eol } = dep.lifecycleProgress(a.purchase_date, a.life);
    Object.assign(a, { due, monthsLeft, eol });
    delete a.purchase_date;
  }
  const slots = budget
    ? []
    : (
        await query(
          'SELECT l.id,l.asset_id,l.starts::text,l.ends::text,l.employee_id,coalesce(e.full_name,l.purpose) AS purpose,a.asset_tag FROM loan_slots l JOIN assets a ON a.id=l.asset_id LEFT JOIN employees e ON e.id=l.employee_id WHERE cancelled_by IS NULL AND ends>=current_date ORDER BY starts',
        )
      ).rows;
  return {
    reviewers: budget ? [] : (await query(
      `SELECT id,username,email FROM users u WHERE ${reviewerWhere} AND id<>$1 ORDER BY username`, [user.uid],
    )).rows,
    slots,
    loans,
    wipes,
    assets,
    owner,
    uid: user.uid,
    ...(await query("SELECT current_date::text AS today,require_wipe,coalesce(currency,'TRY') currency FROM app_settings WHERE id=1"))
      .rows[0],
  };
}

const ownLoan = `FROM asset_loans l JOIN employees e ON e.id=l.employee_id
 JOIN assets a ON a.id=l.asset_id AND a.current_employee_id=e.id
 JOIN users u ON lower(e.email)=lower(u.email)
 WHERE u.id=$1 AND u.status='Active' AND e.status='Active' AND l.returned IS NULL
 AND NOT EXISTS(SELECT FROM employees dup WHERE lower(dup.email)=lower(e.email) AND dup.id<>e.id)`;
async function mine(u) {
  return (
    await query(
      `SELECT l.id,a.asset_tag,a.model,l.due::text,l.due-current_date AS days,
 l.requested::text,l.review_log,
 CASE WHEN l.requested IS NOT NULL THEN (SELECT string_agg(u.username, ', ' ORDER BY u.username)
 FROM users u WHERE ${reviewerWhere} AND u.id<>l.requester) END AS waiting,
 (greatest(l.due,current_date)+1)::text earliest ${ownLoan} ORDER BY l.due`,
      [u.uid],
    )
  ).rows;
}
// The approval inbox is a projection of the loan log. A decision from either
// screen locks the same loan and checks the same request version.
async function loanApprovals(user, mineOnly) {
  if (!['Owner', 'Admin'].includes(user.role)) return [];
  const reviewers = (await query(`SELECT id,username FROM users u WHERE ${reviewerWhere} ORDER BY username`)).rows;
  if (!reviewers.some(r => r.id === user.uid)) return [];
  const { rows } = await query(
    `SELECT l.id,a.asset_tag,e.full_name,l.due::text,l.returned IS NOT NULL AS returned,
        l.requester,l.requested::text,l.review_log,r.username
      FROM asset_loans l JOIN assets a ON a.id=l.asset_id JOIN employees e ON e.id=l.employee_id
      LEFT JOIN users r ON r.id=l.requester
      WHERE ${mineOnly ? "(l.requester=$1 OR l.review_log @> jsonb_build_array(jsonb_build_object('action','extend','actor',$1::uuid::text)))"
        : "l.returned IS NULL AND l.requested IS NOT NULL AND l.requester<>$1"}`,
    [user.uid],
  );
  return rows.flatMap(l => l.review_log.flatMap((request, index) => {
    if (request.action !== 'extend') return [];
    const version = index + 1;
    const active = !l.returned && !!l.requested && version === l.review_log.length;
    const actor = request.actor || (active && l.requester);
    if (mineOnly ? actor !== user.uid : !active || actor === user.uid) return [];
    const decision = l.review_log[version];
    const status = active ? 'pending' : ({accept:'approved',deny:'rejected'}[decision?.action] || 'cancelled');
    return [{
      id: 'loan-' + l.id + '-' + version, type: 'loan_extension', status, version, loanId: l.id,
      summary: [l.asset_tag, l.full_name, request.date].join(' · '),
      requesterName: request.name || l.username, createdAt: request.at,
      approverName: active ? reviewers.filter(r => r.id !== actor).map(r => r.username).join(', ') : decision?.name,
      canDecide: active && !mineOnly, decidedAt: decision?.at, decidedBy: decision?.name,
      decisionNote: decision?.reason, payload: { due: request.due || l.due, requested: request.date, reason: request.reason },
    }];
  }));
}

async function notifyReview(db, id, action, actor, requester, portal, version) {
  const text = require('../../../public/js/i18n');
  const {
    rows: [s],
  } = await db.query('SELECT language FROM app_settings WHERE id=1');
  const label = (key) => text('lc.loans', s.language) + ' · ' + text(key, s.language);
  const title = label(
    { extend: 'lc.extensionPending', accept: 'ch.status.approved', deny: 'ch.status.rejected' }[action],
  );
  // One row per account even when the borrower is also a reviewer.
  // The requester receives a receipt, never their own approval task.
  const { rows } = await db.query(
    `WITH candidates AS (
      SELECT u.id, lower(e.email)=lower(u.email) AS borrower,
        (${reviewerWhere}) AS reviewer,
        a.asset_tag||' · '||(l.review_log->-1->>'date') AS body
      FROM asset_loans l JOIN assets a ON a.id=l.asset_id JOIN employees e ON e.id=l.employee_id
      JOIN users u ON u.status='Active'
      WHERE l.id=$1
    ), sent AS (
      INSERT INTO notifications(user_id,type,title,body,link)
      SELECT id,CASE WHEN $3 AND reviewer AND id<>$4 THEN 'approval' ELSE 'handover' END,
        CASE WHEN $3 AND id=$4 THEN $5 ELSE $2 END,body,
        CASE WHEN reviewer AND ($3 OR id=$7) THEN $8
             ELSE '#/zimmetlerim' END
      FROM candidates
      WHERE borrower OR ($3 AND (reviewer OR (id=$4 AND $6))) OR (NOT $3 AND id=$7 AND reviewer)
      RETURNING user_id,title,body,link
    )
    SELECT DISTINCT u.email,s.title,s.body,s.link FROM sent s JOIN users u ON u.id=s.user_id
    WHERE s.user_id<>$4`,
    [id, title, action === 'extend', actor, label('lc.extensionSubmitted'), portal, requester, '#/approvals?open=loan-' + id + '-' + version],
  );
  return rows;
}
async function mailReviews(rows) {
  const mail = require('./notificationService');
  const config = await mail.getMailConfig();
  if (!mail.hasMailTransport(config.smtp) || config.notify?.enabled === false) return;
  const base = (config.notify?.appUrl || process.env.APP_URL || process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  for (const r of rows) {
    if (!r.email) continue;
    const text = [r.title, r.body, r.link && base ? base + '/' + r.link : ''].filter(Boolean).join('\n');
    await mail
      .sendMail({ topic: r.topic || 'loan', to: r.email, subject: r.title, text }, config)
      .catch(() => console.warn('Review notification email failed'));
  }
}
async function change(b, u, portal = false) {
  if (portal) check(b.action === 'extend');
  const evidence = b.action === 'upload' ? await validateUpload(b) : null;
  let recipients = [];
  const value = await withTransaction(async (db) => {
    const { action, id } = b,
      actor = u.uid;
    const entry = { action, actor, name: u.username || u.email, at: new Date() };
    if (action === 'start' || action === 'routeWipe') {
      const reviewer = await selectReviewer(db, b.reviewer, actor);
      entry.reviewer = reviewer.username;
      entry.reviewerId = reviewer.id;
    }
    const event = JSON.stringify([entry]);
    if (action === 'policy') {
      check(u.role === 'Owner' && typeof b.enabled === 'boolean');
      await db.query('UPDATE app_settings SET require_wipe=$1 WHERE id=1', [b.enabled]);
      await db.query("INSERT INTO system_audit_log(action,actor_id,meta) VALUES('wipe.policy',$1,$2)", [
        actor,
        { enabled: b.enabled },
      ]);
      return;
    }
    check(isUuid(id));
    if (['return', 'extend', 'accept', 'deny'].includes(action)) {
      const l = (await db.query('SELECT * FROM asset_loans WHERE id=$1 AND returned IS NULL', [id])).rows[0];
      check(l);
      await db.query('SELECT id FROM assets WHERE id=$1 FOR UPDATE', [l.asset_id]);
      const current = (
        await db.query(
          'SELECT *,due::text AS previous_due,requested::text AS target FROM asset_loans WHERE id=$1 AND returned IS NULL FOR UPDATE',
          [id],
        )
      ).rows[0];
      check(current);
      if (action === 'return')
        return require('./assetService').returnAsset(
          l.asset_id,
          { conditionNote: 'Temporary loan returned' },
          u,
          db,
        );
      if (portal)
        check((await db.query(`SELECT 1 ${ownLoan} AND l.id=$2 FOR SHARE OF e,u`, [actor, id])).rowCount);
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
      check(reason.length <= 500 && (!(portal || action === 'deny') || reason.length));
      if (action !== 'extend')
        check(b.version === current.review_log.length, 'Check dates or use a different reviewer');
      const target = action === 'extend' ? date(b.due) : current.target;
      if (action !== 'deny' && target)
        check(
          !(
            await db.query(
              `SELECT FROM loan_slots WHERE asset_id=$1 AND cancelled_by IS NULL AND starts<=$2 AND ends>=current_date`,
              [l.asset_id, target],
            )
          ).rowCount,
          'Date conflict or asset unavailable',
        );
      const result =
        action === 'extend'
          ? await db.query(
              'UPDATE asset_loans SET requested=$2,requester=$3 WHERE id=$1 AND requested IS NULL AND $2::date>greatest(due,current_date)',
              [id, date(b.due), actor],
            )
          : await db.query(
              'UPDATE asset_loans SET requested=NULL,requester=NULL,due=CASE WHEN $2 THEN requested ELSE due END, reminded=CASE WHEN $2 THEN NULL ELSE reminded END WHERE id=$1 AND requested IS NOT NULL AND requester<>$3 AND (NOT $2 OR requested>=current_date)',
              [id, action === 'accept', actor],
            );
      check(result.rowCount, 'Check dates or use a different reviewer');
      await db.query('UPDATE asset_loans SET review_log=review_log || $2::jsonb WHERE id=$1', [
        id,
        JSON.stringify([{ action, date: target, due: current.previous_due, reason, at: new Date(), portal, actor, name: u.username }]),
      ]);
      if (action === 'accept' || action === 'deny') {
        await db.query(`INSERT INTO asset_history
          (asset_id,asset_tag,action_type,notes,changed_by,changed_by_name)
          SELECT id,asset_tag,'updated',$2,$3,$4 FROM assets WHERE id=$1`,
        [l.asset_id, 'loan.' + action + ' ' + current.previous_due + ' → ' + target, actor, u.username]);
      }
      recipients = await notifyReview(db, id, action, actor, current.requester, portal,
        current.review_log.length + (action === 'extend' ? 1 : 0));
      await db.query("INSERT INTO system_audit_log(action,actor_id,meta) VALUES('loan.review',$1,$2)", [
        actor,
        { id, action, date: target },
      ]);
      return;
    }
    if (action === 'book') {
      const kind = b.kind ?? (b.employeeId ? 'employee' : 'meeting');
      let purpose;
      if (kind === 'employee') {
        check(isUuid(b.employeeId));
        const employee = await db.query("SELECT full_name FROM employees WHERE id=$1 AND status='Active' FOR SHARE", [b.employeeId]);
        check(employee.rowCount);
        purpose = employee.rows[0].full_name;
      } else {
        check(kind === 'meeting' && b.employeeId == null);
        check(typeof b.purpose === 'string' && b.purpose.trim() && b.purpose.length <= 150);
        purpose = b.purpose.trim();
      }
      check(
        (await db.query("SELECT id FROM assets WHERE id=$1 AND status='In Stock' FOR UPDATE", [id])).rowCount,
      );
      const result = await db.query(
        `INSERT INTO loan_slots(asset_id,starts,ends,purpose,created_by,employee_id)
 SELECT $1,$2::date,$3::date,$4,$5,$6 WHERE $2::date>=current_date AND $3::date>=$2::date
 AND NOT EXISTS(SELECT FROM asset_wipes WHERE asset_id=$1 AND state NOT IN ('closed','cancelled'))
 AND NOT EXISTS(SELECT FROM loan_slots WHERE asset_id=$1 AND cancelled_by IS NULL AND starts<=$3 AND ends>=$2)`,
        [id, date(b.starts), date(b.ends), purpose, actor, b.employeeId ?? null],
      );
      check(result.rowCount, 'Date conflict or asset unavailable');
      return;
    }
    if (action === 'release') {
      check(
        (
          await db.query('UPDATE loan_slots SET cancelled_by=$1 WHERE id=$2 AND cancelled_by IS NULL', [
            actor,
            id,
          ])
        ).rowCount,
      );
      return;
    }
    if (action === 'price') {
      check(
        require('./renewalAccess').manages(u) &&
          Number.isFinite(b.price) &&
          b.price >= 0.01 &&
          b.price < 1e12,
      );
      await db.query(
        'INSERT INTO renewal_prices VALUES($1,$2) ON CONFLICT(asset_id) DO UPDATE SET price=$2',
        [id, b.price],
      );
      return;
    }
    if (action === 'start') {
      check(['Sold', 'Scrap'].includes(b.purpose));
      const ids = [...new Set([id, ...(b.more || [])])];
      check(ids.length <= 100 && ids.every(isUuid));
      await db.query('SELECT id FROM assets WHERE id=ANY($1) ORDER BY id FOR UPDATE', [ids]);
      check(
        !(
          await db.query(
            'SELECT 1 FROM loan_slots WHERE asset_id=ANY($1) AND ends>=current_date AND cancelled_by IS NULL',
            [ids],
          )
        ).rowCount,
        'Reserved equipment',
      );
      const r = await db.query(
        `INSERT INTO asset_wipes(asset_id,serial,state,purpose,owner_id,history,reviewer_id) SELECT id,serial_number,'pending',$2,$3,$4,$5 FROM assets WHERE id=ANY($1) AND status='In Stock' ORDER BY id FOR UPDATE ON CONFLICT DO NOTHING RETURNING id,asset_id,purpose`,
        [ids, b.purpose, actor, event, entry.reviewerId],
      );
      check(r.rowCount === ids.length, 'Only available stock can be selected');
      recipients = await notifyDisposal(db, entry.reviewerId, r.rows, false, entry.name);
      return;
    }
    const w = (
      await db.query('SELECT id,asset_id,purpose,state,owner_id,operator_id,reviewer_id FROM asset_wipes WHERE id=$1 FOR UPDATE', [id])
    ).rows[0];
    check(w);
    let next;
    if (action === 'routeWipe') {
      check(w.state === 'pending' && !w.reviewer_id && actor === w.owner_id);
      await db.query('UPDATE asset_wipes SET reviewer_id=$2,history=history||$3::jsonb WHERE id=$1',
        [id, entry.reviewerId, event]);
      recipients = await notifyDisposal(db, entry.reviewerId, [w], false, entry.name);
      return;
    }
    if (action === 'approve' && w.state === 'pending' && actor !== w.owner_id &&
        (!w.reviewer_id || w.reviewer_id === actor)) {
      next = 'approved';
      recipients = await notifyDisposal(db, w.owner_id, [w], true, entry.name);
    }
    if (action === 'cancel' && ['pending', 'approved'].includes(w.state)) next = 'cancelled';
    if (action === 'reject' && w.state === 'evidence' && actor !== w.operator_id) next = 'cancelled';
    if (action === 'verify' && w.state === 'evidence' && actor !== w.operator_id) next = 'verified';
    if (action === 'upload' && w.state === 'approved') {
      const { buffer, mime } = evidence;
      check([b.disk, b.method, b.vendor].every((v) => typeof v === 'string' && v.trim() && v.length <= 180));
      await db.query('UPDATE asset_wipes SET evidence=$2,mime=$3,operator_id=$4,details=$5 WHERE id=$1', [
        id,
        buffer,
        mime,
        actor,
        { disk: b.disk, method: b.method, vendor: b.vendor },
      ]);
      next = 'evidence';
    }
    check(next, 'Invalid state or independent reviewer required');
    await db.query('UPDATE asset_wipes SET state=$2,history=history||$3::jsonb WHERE id=$1', [
      id,
      next,
      event,
    ]);
  });
  if (recipients.length) void mailReviews(recipients).catch(() => console.warn('Review mail unavailable'));
  return value;
}
module.exports = { mine, list, change, loan, remind, loanApprovals };

module.exports.certificate = async function (id) {
  check(isUuid(id));
  const {
    rows: [w],
  } = await query(
    `SELECT a.asset_tag,w.serial,w.purpose,w.details,w.history,w.state,encode(sha256(w.evidence),'hex') fingerprint FROM asset_wipes w JOIN assets a ON a.id=w.asset_id WHERE w.id=$1 AND w.state IN ('verified','closed')`,
    [id],
  );
  if (!w) throw HttpError.notFound('No verified evidence');
  const PDF = require('pdfkit'),
    path = require('path');
  const doc = new PDF({ size: 'A4', margin: 44, info: { Title: 'ITACM · Data disposal' } });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const done = new Promise((resolve, reject) => {
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks).toString('base64')));
  });
  const dir = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
  doc
    .registerFont('body', path.join(dir, 'DejaVuSans.ttf'))
    .registerFont('bold', path.join(dir, 'DejaVuSans-Bold.ttf'));
  doc.rect(0, 0, 596, 116).fill('#172442');
  doc
    .font('bold')
    .fillColor('#96e4df')
    .fontSize(10)
    .text('ITACM    /    ' + w.purpose.toUpperCase() + '    /    ' + w.state.toUpperCase(), 44, 29);
  doc.fillColor('white').fontSize(20).text('Veri imha tutanağı · Data disposal', 44, 56);
  doc.font('body').fontSize(9).fillColor('#536583').text(id, 44, 135).moveDown(2);
  for (const [label, value] of [
    ['Cihaz / Device', w.asset_tag],
    ['Seri / Serial', w.serial],
    ['Disk / Drive', w.details.disk],
    ['Yöntem / Method', w.details.method],
    ['Firma / Provider', w.details.vendor],
    ['Kanıt / SHA-256', w.fingerprint],
    [
      'İşlem geçmişi / History',
      w.history.map((h) => h.at + '    ' + h.action + '    ' + (h.name || '')).join('\n'),
    ],
  ]) {
    doc.font('bold').fontSize(10).fillColor('#5146d9').text(label).moveDown(0.3);
    doc
      .font('body')
      .fontSize(10)
      .fillColor('#172442')
      .text(String(value || '—'), { lineGap: 4 })
      .moveDown();
  }
  doc.end();
  return done;
};
