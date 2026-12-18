/**
 * Server-side PDF for the handover form (Zimmet Belgesi).
 *
 * Paginate before drawing. Keep each planned page self-contained so PDFKit
 * cannot separate an item from its header or split the signature fields.
 */
const studio = require('../../public/js/handover-studio');
const studioPdf = require('./studioPdf');
const { handoverPages } = require('../../public/js/handover-pages');
const PDFDocument = require('pdfkit');
const path = require('path');
const { DEFAULT_HANDOVER_TEMPLATE, DEFAULT_HANDOVER_TERMS, resolveHandoverDesign } = require('./defaults');
const { handoverLabels } = require('./handoverLabels');

const FONT_DIR = path.dirname(require.resolve('dejavu-fonts-ttf/package.json'));
const F = {
  regular: path.join(FONT_DIR, 'ttf', 'DejaVuSans.ttf'),
  bold: path.join(FONT_DIR, 'ttf', 'DejaVuSans-Bold.ttf'),
  oblique: path.join(FONT_DIR, 'ttf', 'DejaVuSans-Oblique.ttf'),
};

const A4 = { w: 595.28, h: 841.89 };
const M = 32; // side / top content margin
const GAP = 8; // base section gap at scale 1 — keep forms dense, not page-filling
const FOOTER_RESERVE = 30; // keep content clear of footer rule + text
const SCALE_MIN = 0.72;
const SCALE_MAX = 1;

const fmtDate = (v, lang, fallback = '—') => {
  const d = v && v.toDate ? v.toDate() : new Date(v);
  if (!v || Number.isNaN(d.getTime())) return fallback;
  const locale = ({ en: 'en-GB', tr: 'tr-TR', de: 'de-DE' })[lang] || 'en-GB';
  return d.toLocaleDateString(locale);
};

/** Absolute text that never triggers PDFKit's auto page-break. */
function at(doc, font, size, color, text, x, y, opts = {}) {
  doc.font(font).fontSize(size).fillColor(color);
  const value=String(text ?? '');
  if (opts.width && !opts.height) {
    const textWidth=doc.widthOfString(value);
    if (textWidth>opts.width) doc.fontSize(Math.max(size*0.76,size*opts.width/textWidth));
  }
  doc.text(value, x, y, {
    lineBreak: false,
    ellipsis: true,
    ...opts,
    // height 1 line unless caller sets height for wrapped blocks
    height: opts.height != null ? opts.height : size + 2,
  });
}


function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/** Comfortable vertical sizes at scale s (gaps + block heights). */
function sizesAt(s, { assetCount, lineCount, showTerms, showReturn, termsHeight, tagColumn }) {
  const gap = GAP * s;
  const assigneeH = 76 * s;

  const headH = 20 * s;
  const sectionTitleBand = 26 * s;
  const rowHAssets = (tagColumn ? 25 : 32) * s;
  const rowHLines = clamp(26 * s, 14, 26);
  const emptyFallbackRows = (!assetCount && !lineCount) ? 1 : 0;
  const assetsTableH = assetCount
    ? sectionTitleBand + headH + rowHAssets * assetCount + 2 * s
    : 0;
  const linesTableH = lineCount
    ? sectionTitleBand + headH + rowHLines * lineCount + 2 * s
    : 0;
  const emptyTableH = emptyFallbackRows
    ? sectionTitleBand + headH + rowHAssets * 1 + 2 * s
    : 0;

  const termsH = showTerms ? termsHeight * s : 0;
  const sigH = 68 * s;
  const sigGap = 10;
  // Title + body + 3 full-width write lines (date / condition / missing).
  const returnFieldsH = showReturn ? 76 * s : 0;
  const retSigH = showReturn ? 62 * s : 0;
  const afterHeaderGap = gap + 2 * s;

  // How many inter-section gaps `total` contains (afterHeaderGap is separate).
  const gapCount = 2
    + (assetCount ? 1 : 0)
    + (lineCount ? 1 : 0)
    + (emptyFallbackRows ? 1 : 0)
    + (showTerms ? 1 : 0)
    + (showReturn ? 2 : 0);

  const total =
    afterHeaderGap
    + assigneeH + gap
    + assetsTableH + (assetCount ? gap : 0)
    + linesTableH + (lineCount ? gap : 0)
    + emptyTableH + (emptyFallbackRows ? gap : 0)
    + (showTerms ? termsH + gap : 0)
    + sigH + gap
    + (showReturn ? returnFieldsH + gap + retSigH + gap : 0);

  return {
    s, gap, gapCount, afterHeaderGap, assigneeH,
    headH, sectionTitleBand, rowHAssets, rowHLines,
    assetsTableH, linesTableH, emptyTableH, termsH, sigH, sigGap,
    returnFieldsH, retSigH, total,
  };
}

/**
 * A short receipt (one device, few fields) fits with room to spare and used to
 * print as a dense block in the top two thirds, leaving a dead band above the
 * footer. Spend that slack where it helps: a little more air between sections,
 * the rest as taller write-in areas (signature / return boxes). Tables and text
 * keep their size — only breathing room grows.
 */
function fillPage(Sz, available) {
  const slack = available - Sz.total;
  if (slack < 8) return Sz;
  const perGap = Math.min((slack * 0.45) / Sz.gapCount, GAP * 2);
  const writeH = Sz.sigH + Sz.retSigH + Sz.returnFieldsH;
  const rest = slack - perGap * Sz.gapCount;
  const grow = writeH > 0 ? Math.max(0, Math.min(rest / writeH, 0.8)) : 0;
  return {
    ...Sz,
    gap: Sz.gap + perGap,
    sigH: Sz.sigH * (1 + grow),
    retSigH: Sz.retSigH * (1 + grow),
    returnFieldsH: Sz.returnFieldsH * (1 + grow),
    total: Sz.total + perGap * Sz.gapCount + writeH * grow,
  };
}

/** Binary-search largest s in [SCALE_MIN, SCALE_MAX] whose total fits available. */
function findScale(available, opts) {
  const at1 = sizesAt(SCALE_MAX, opts);
  if (at1.total <= available) return at1;
  let lo = SCALE_MIN;
  let hi = SCALE_MAX;
  let best = sizesAt(SCALE_MIN, opts);
  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) / 2;
    const m = sizesAt(mid, opts);
    if (m.total <= available) {
      best = m;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

function buildHandoverPdf(stream, { handover, employee, settings, deliveredBy, branding, lang: langOverride, templateId }) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    autoFirstPage: true,
    bufferPages: true,
  });
  doc.pipe(stream);
  doc.registerFont('r', F.regular).registerFont('b', F.bold).registerFont('i', F.oblique);

  // Block accidental second pages (only gi>0 separate groups may addPage).
  let allowNewPage = false;
  doc.on('pageAdded', () => {
    if (!allowNewPage) {
      // Swallow — content must stay on the current page unless allowed.
    }
  });

  const lang = langOverride || settings.language || 'en';
  const L = handoverLabels(lang);
  const pageW = A4.w;
  const pageH = A4.h;
  const contentW = pageW - M * 2;
  const items = handover.items || [];

  // The letterhead this form carries. `branding` is the employee's company with
  // the group-level settings filling any gap; without it (single-company install
  // or a pre-multi-company receipt) the group settings are the letterhead.
  const brand = {
    companyName: (branding && branding.companyName) || settings.companyName || null,
    companyLogo: (branding && branding.companyLogo) || settings.companyLogo || null,
    companyAddress: (branding && branding.companyAddress) || settings.companyAddress || null,
    handoverTerms: (branding && branding.handoverTerms) || settings.handoverTerms || null,
    companyId: (branding && branding.companyId) || null,
  };

  // Every row names its own owner. A blank cell under a column headed "Owner
  // Company" reads as missing data, not as "same as the header" — so once the
  // column is on the page it is filled in on every line.
  const ownerNameOf = (it) => (it && it.ownerCompanyName) || '';

  // Whether a row belongs to a company OTHER than the one heading the form. This
  // is what the terms clause and the per-company split key off — not whether the
  // column is drawn.
  const isForeignOwner = (it) => {
    const name = ownerNameOf(it);
    if (!name) return false;
    if (brand.companyId) return it.ownerCompanyId !== brand.companyId;
    return !!brand.companyName && name !== brand.companyName;
  };
  const hasCrossCompany = items.some(isForeignOwner);

  let groups;
  if (handover.documentType === 'separate') {
    groups = items.map((i) => [i]);
  } else if (handover.documentType === 'per_company') {
    // One document per owning company, so each entity gets a form covering only its
    // own property — the option to pick when both sides want their own copy.
    const byOwner = new Map();
    items.forEach((it) => {
      const key = it.ownerCompanyId || '';
      if (!byOwner.has(key)) byOwner.set(key, []);
      byOwner.get(key).push(it);
    });
    groups = [...byOwner.values()];
  } else {
    groups = [items];
  }
  const formNo = 'HF-' + String(handover.id || '').slice(0, 8).toUpperCase();
  const tplList = (settings.handoverTemplates && settings.handoverTemplates.length)
    ? settings.handoverTemplates
    : [{ ...DEFAULT_HANDOVER_TEMPLATE, ...(settings.handoverTemplate || {}), id: 'default', name: 'Standard' }];
  const frozen = handover.companySnapshot?.receiptTemplate;
  const wantId = templateId || handover.templateId || branding?.handoverTemplateId;
  const archived = frozen && frozen.id === wantId ? frozen : null;
  const tpl = { ...DEFAULT_HANDOVER_TEMPLATE, ...(archived || tplList.find((t) => t.id === wantId) || tplList[0]) };

  // The column is a template toggle (Settings → zimmet form design), but it only
  // earns its place when more than one company appears on the form — on a
  // single-company install it would repeat one name down every row.
  const companiesOnForm = new Set(items.map(ownerNameOf).filter(Boolean));
  if (brand.companyName) companiesOnForm.add(brand.companyName);
  const showOwnerCol = tpl.colOwnerCompany !== false && companiesOnForm.size > 1;
  const C = resolveHandoverDesign(tpl.design).pdf;

  const useCustomTerms = brand.handoverTerms
    && String(brand.handoverTerms).trim() !== String(DEFAULT_HANDOVER_TERMS).trim();

  // Localize stock text while preserving explicit edits.
  const issuedLabel = tpl.deliveredByLabel || L.issuedBy;
  const receivedLabel = tpl.receivedByLabel || L.receivedBy;
  const key = lang === 'tr' ? 'titleTr' : 'titleEn';
  const title = tpl[key] && tpl[key] !== DEFAULT_HANDOVER_TEMPLATE[key] ? tpl[key] : L.title;
  const subtitle = (tpl.subtitle && tpl.subtitle !== DEFAULT_HANDOVER_TEMPLATE.subtitle)
    ? tpl.subtitle
    : L.subtitle;

  const pages = handoverPages(groups, tpl, showOwnerCol);
  const drawFooter = (ref,index) => {
    at(doc, 'r', 6.5, C.muted, tpl.footerNote || L.generatedBy, M, pageH - 20, {
      width: contentW - 145,
    });
    at(doc,'b',7,C.text,`${ref}     ·     ${index+1} / ${pages.length}`,M+contentW-146,pageH-20,{width:146,align:'right'});
    doc.moveTo(M, pageH - 28).lineTo(M + contentW, pageH - 28)
      .lineWidth(0.5).strokeColor(C.border).stroke();
  };

  pages.forEach((page, pageIndex) => {
    const { groupIndex: gi, items: group, tagColumn } = page;
    if (pageIndex > 0) {
      allowNewPage = true;
      doc.addPage();
      allowNewPage = false;
    }
    const ref = `${formNo}${groups.length > 1 ? `-${gi + 1}` : ''}`;
    const groupHasCross = hasCrossCompany && group.some(isForeignOwner);
    const assetRows = group.filter((it) => it.kind !== 'line');
    const lineRows = group.filter((it) => it.kind === 'line');
    // Legacy receipts have no kind — treat as assets.
    const assets = assetRows.length || lineRows.length ? assetRows : group;

    if (studio.find(tpl.design)) {
      const terms = [groupHasCross && L.crossCompanyNote, useCustomTerms ? brand.handoverTerms : L.termsBody]
        .filter(Boolean).join(' ');
      studioPdf(doc, {
        ...brand, ...page, showOwnerCol, formNo:ref, heading:title, subtitle,
        employeeName:handover.employeeName, employeeId:String(employee?.id || handover.employeeId || '—').slice(0,8).toUpperCase(),
        department:employee?.department, title:employee?.title, deliveredByName:deliveredBy,
        dateStr:fmtDate(handover.transactionDate,lang), issued:issuedLabel, received:receivedLabel,
        pageNum:pageIndex+1, pageTotal:pages.length, terms,
      }, { ...tpl, showReturnSection: page.last && tpl.showReturnSection }, L);
      return;
    }
    /* ---------- HEADER (true two columns — no overlap) ---------- */
    const address = String(brand.companyAddress || '').trim();
    const headerH = 119;
    const upper = text => String(text).toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : 'en');
    const line = (x,y,w,color=C.rule,h=0.7) => doc.rect(x,y,w,h).fill(color);
    const logoSize = 30;
    const nameX = M + (tpl.showLogo ? logoSize + 10 : 0);
    if (tpl.showLogo) {
      const logo=brand.companyLogo;
      let hasImage=false;
      if(logo && /^data:image\/(png|jpe?g);base64,/.test(logo)){
        try {
          doc.image(Buffer.from(logo.split(',')[1],'base64'),M,24,{fit:[logoSize,logoSize],align:'center',valign:'center'});
          hasImage=true;
        } catch { /* use the monogram */ }
      }
      if(!hasImage){
        doc.roundedRect(M,24,logoSize,logoSize,7).fill(C.header);
        at(doc,'b',16,'#ffffff',upper((brand.companyName||'A')[0]),M,29,{width:logoSize,align:'center'});
      }
    }
    const nameW = contentW * 0.6 - (nameX - M);
    at(doc, 'b', 12, C.text, brand.companyName || 'IT Asset Control Pro', nameX, 25, { width: nameW });
    at(doc, 'r', 7, C.body, upper(subtitle), nameX, 42, { width: nameW });
    if (address) at(doc, 'r', 8, C.body, address, M + contentW * 0.61, 28, {
      width: contentW * 0.39, height: 31, lineBreak: true, align: 'right',
    });
    line(M, 65, contentW);
    at(doc, 'b', 23, C.text, title, M, 81, { width: contentW - 210 });
    [[L.refId, ref, C.accent], [L.date, fmtDate(handover.transactionDate, lang), C.text]]
      .forEach(([label, value, color], i) => {
        const x = M + contentW - (i ? 85 : 198);
        line(x, 83, 1, C.border, 26);
        at(doc, 'r', 7, C.body, upper(label), x + 12, 83, { width: i ? 73 : 100 });
        at(doc, 'b', 10, color, value, x + 12, 96, { width: i ? 73 : 100 });
      });

    function heading(label, top, count) {
      doc.roundedRect(M, top, 3, 12, 1.5).fill(C.accent);
      at(doc, 'b', 10, C.text, label, M + 10, top - 1, { width: contentW - 55 });
      if (count) {
        const badge = typeof count === 'number' ? 30 : 76;
        doc.roundedRect(M + contentW - badge, top - 1, badge, 14, 7).fill(C.tableHead);
        at(doc, 'b', 8, C.accent, count, M + contentW - badge, top + 1, { width: badge, align: 'center' });
      }
    }

    /* ---------- Reserve space for the fields on this sheet ---------- */
    const details = [];
    if (tpl.showDepartment) details.push([L.department, employee?.department]);
    if (tpl.showTitle) details.push([L.position, employee?.title]);
    const showReturn = page.last && !!tpl.showReturnSection;
    const showTerms = !!tpl.showTerms;
    const available = pageH - FOOTER_RESERVE - headerH;
    let termsText = L.termsBody;
    if (useCustomTerms) {
      termsText = String(brand.handoverTerms).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).join(' ');
    }
    // Say in words what the Owner Company column shows in the table: the person
    // is signing for another entity's property, not taking ownership of it.
    // It goes FIRST: the terms box is height-capped with ellipsis, and this
    // clause is the one sentence on this particular form that is not boilerplate.
    if (groupHasCross && L.crossCompanyNote) termsText = `${L.crossCompanyNote} ${termsText}`;
    const termsHeight = showTerms ? Math.max(94, 30 + doc.font('r').fontSize(8)
      .heightOfString(termsText, { width: contentW - 16, lineGap: 1.5 })) : 0;
    const Sz = fillPage(findScale(available, {
      tagColumn,
      assetCount: assets.length,
      lineCount: lineRows.length,
      showTerms,
      termsHeight,
      showReturn,
    }), available);

    // Keep unusually large groups on one sheet, including both signatures.
    const bodyScale = Math.min(1, available / Sz.total);
    doc.save();
    if (bodyScale < 1) {
      doc.translate(M + (1 - bodyScale) * contentW / 2, headerH)
        .scale(bodyScale).translate(-M, -headerH);
    }
    let y = headerH + Sz.afterHeaderGap;
    const { gap } = Sz;

    /* ---------- ASSIGNEE ---------- */
    const split = details.length ? contentW * 0.49 : contentW;
    const cardH = Sz.assigneeH;
    doc.roundedRect(M, y, contentW, cardH, 7).fill(C.tableHead);
    doc.roundedRect(M, y, split, cardH, 7).fill(C.header);
    const personY = y + (tpl.showEmployeeId ? 12 : 20) * Sz.s;
    at(doc, 'b', 7, '#ffffff', upper(L.assignee), M + 15, personY, { width: split - 30 });
    at(doc, 'b', 14 * Sz.s, '#ffffff', handover.employeeName, M + 15, personY + 14 * Sz.s, { width: split - 30 });
    if (tpl.showEmployeeId) {
      const id = String(employee?.id || '—').slice(0, 8).toUpperCase();
      at(doc, 'r', 8, '#ffffff', `${L.employeeId}   /   ${id}`, M + 15, personY + 39 * Sz.s, { width: split - 30 });
    }
    details.forEach(([label, value], i) => {
      const rowY = y + (i + 0.5) * cardH / details.length;
      if (i) line(M + split + 14, y + cardH / 2, contentW - split - 28);
      at(doc, 'r', 7, C.body, upper(label), M + split + 14, rowY - 4, { width: 81 });
      at(doc, 'b', 9, C.text, value || '—', M + split + 98, rowY - 5, { width: contentW - split - 108 });
    });
    y += Sz.assigneeH + gap;

    /* ---------- TABLES (assets and/or mobile lines) ---------- */
    const padX = 0;
    const tableInner = contentW - padX * 2;

    const drawItemTable = (sectionTitle, rows, colDefs, rowH) => {
      if (!rows.length) return;
      const weightSum = colDefs.reduce((sum, c) => sum + c.weight, 0);
      let xCursor = 0;
      colDefs.forEach((c, i) => {
        if (i === colDefs.length - 1) c.w = tableInner - xCursor;
        else {
          c.w = Math.floor((c.weight / weightSum) * tableInner);
          xCursor += c.w;
        }
      });
      const tableH = Sz.sectionTitleBand + Sz.headH + rowH * rows.length + 2 * Sz.s;
      const isLine = sectionTitle === L.lines;
      const offset = isLine ? page.lineOffset : page.assetOffset;
      const total = isLine ? page.lineTotal : page.assetTotal;
      const count = rows.length === total ? total : `${offset + 1}–${offset + rows.length} / ${total}`;
      heading(sectionTitle, y + 4, count);
      const tableLeft = M + padX;
      let ty = y + Sz.sectionTitleBand;
      doc.rect(tableLeft, ty, tableInner, Sz.headH).fill(C.tableHead);
      let tx = tableLeft;
      colDefs.forEach((c) => {
        at(doc, 'b', 7, C.body, upper(c.t), tx + 5, ty + (Sz.headH-9)/2, { width: c.w - 9 });
        tx += c.w;
      });
      ty += Sz.headH;
      rows.forEach((it, idx) => {
        if (idx % 2 === 1) doc.rect(tableLeft, ty, tableInner, rowH).fill(C.rowAlt);
        tx = tableLeft;
        colDefs.forEach((c) => {
          const tag = !tagColumn && c.t === L.model && it.assetTag;
          const strong = c.t===L.model || c.t===L.colPhone;
          const mid = ty + rowH/2;
          at(doc, strong?'b':'r', 8.2, C.text, c.get(it,idx + offset), tx+5, mid-(tag?10:5), {width:c.w-9});
          if(tag)at(doc,'b',6.6,C.accent,tag,tx+5,mid+1,{width:c.w-9});
          tx += c.w;
        });
        ty += rowH;
        doc.moveTo(tableLeft, ty).lineTo(tableLeft + tableInner, ty)
          .lineWidth(0.35).strokeColor(C.rule).stroke();
      });
      y += tableH + gap;
    };

    if (assets.length) {
      const cols = [{ t: L.no, weight: 0.06, get: (it, idx) => idx + 1 }];
      if (tagColumn) cols.push({ t: L.assetTag, weight: 0.16, get: it => it.assetTag || '—' });
      if (tpl.colCategory) cols.push({ t: L.category, weight: 0.14, get: (it) => it.category || '—' });
      cols.push({
        t: L.model,
        weight: (tpl.colMac && tpl.colCondition) ? 0.22 : (tpl.colMac || tpl.colCondition) ? 0.28 : 0.36,
        get: (it) => `${it.brand || ''} ${it.model || ''}`.trim(),
      });
      if (tpl.colSerial) cols.push({ t: L.serial, weight: 0.20, get: (it) => it.serialNumber || '—' });
      if (tpl.colMac) cols.push({ t: L.mac, weight: 0.18, get: (it) => it.macAddress || 'N/A' });
      if (tpl.colCondition) cols.push({ t: L.condition, weight: 0.20, get: (it) => it.conditionNote || 'New' });
      // Only appears when the basket actually crosses companies, so a
      // single-company form keeps exactly the columns it had before.
      if (showOwnerCol) cols.push({ t: L.ownerCompany, weight: 0.20, get: (it) => ownerNameOf(it) || '—' });
      drawItemTable(L.assets, assets, cols, Sz.rowHAssets);
    }

    if (lineRows.length) {
      const lineCols = [
        { t: L.no, weight: 0.08, get: (it, idx) => idx + 1 },
        { t: L.colPhone, weight: 0.28, get: (it) => it.phoneNumber || it.model || '—' },
        { t: L.colOperator, weight: 0.18, get: (it) => it.operator || it.brand || '—' },
        { t: L.colPlan, weight: 0.22, get: (it) => it.plan || '—' },
        { t: L.colSim, weight: 0.24, get: (it) => it.simSerial || it.serialNumber || '—' },
      ];
      if (showOwnerCol) {
        lineCols.push({ t: L.ownerCompany, weight: 0.20, get: (it) => ownerNameOf(it) || '—' });
      }
      drawItemTable(L.lines, lineRows, lineCols, Sz.rowHLines);
    }

    if (!assets.length && !lineRows.length) {
      // Shouldn't happen, but keep layout stable.
      drawItemTable(L.assets, [{ brand: '—', model: '', category: '—', serialNumber: '—', conditionNote: '' }], [
        { t: L.no, weight: 0.1, get: () => 1 },
        { t: L.model, weight: 0.9, get: () => '—' },
      ], Sz.rowHAssets);
    }

    /* ---------- TERMS ---------- */
    if (showTerms) {
      const termsH = Sz.termsH;
      heading(L.terms,y+4);
      let termSize=9;
      doc.font('r').fillColor(C.body);
      const textSpace=termsH-24*Sz.s;
      while(termSize>6 && doc.fontSize(termSize).heightOfString(termsText,{width:contentW-16,lineGap:1.5*Sz.s})>textSpace)termSize-=0.25;
      doc.fontSize(termSize)
        .text(termsText, M + 8, y + 20 * Sz.s, {
          width: contentW - 16,
          height: textSpace,
          align: 'left',
          lineGap: 1.5 * Sz.s,
          ellipsis: true,
        });
      y += termsH + gap;
    }

    /* ---------- SIGNATURES ---------- */
    // Whatever height is still unspent becomes one clean band above the signature
    // block, so signatures sit at the foot of the form like a printed document
    // instead of floating right under the tables.
    y += Math.max(0, available - Sz.total);
    const sigH = Sz.sigH;
    const sigGap = Sz.sigGap;
    const sigW = (contentW - sigGap) / 2;
    const drawSig = (x, top, role, name, opts = {}) => {
      const h = opts.h || sigH;
      const showDate = opts.showDate !== false;
      doc.roundedRect(x, y, sigW, h, 6).lineWidth(0.8).strokeColor(C.border).stroke();
      doc.roundedRect(x + 8, y + 8 * Sz.s, 3, 9 * Sz.s, 1).fill(C.accent);
      at(doc, 'b', 8, C.text, upper(top), x + 16, y + 7 * Sz.s, { width: sigW - 16 });
      if (role) at(doc, 'r', 7, C.body, role, x + 16, y + 19 * Sz.s, { width: sigW - 16 });
      // Anchor the signature rule to the bottom of the box so a taller box gives
      // more room to sign instead of leaving a blank strip underneath.
      const lineY = y + (opts.lineY != null ? opts.lineY : Math.max(38 * Sz.s, h - 30 * Sz.s));
      line(x+8,lineY,sigW-16,C.muted);
      at(doc, 'b', 8.5, C.text, name || ' ', x + 8, lineY + 5 * Sz.s, { width: showDate ? sigW * 0.55 : sigW - 16 });
      at(doc, 'r', 6, C.muted, upper(opts.sub || L.signature), x + 8, lineY + 16 * Sz.s, {
        width: showDate ? sigW * 0.5 : sigW - 16,
      });
      if (showDate) {
        // A handover is signed on the day it is issued, so the date the form
        // already carries in its header belongs here too — asking somebody to
        // write by hand a date the document itself states invites the two to
        // disagree. A form with no usable date keeps the write-in rule.
        at(doc, 'r', 6.5, C.muted, `${L.date}: ${fmtDate(handover.transactionDate, lang, '______')}`,
          x + sigW * 0.5, lineY + 9 * Sz.s, { width: sigW * 0.45, align: 'right' });
      }
    };
    drawSig(M, issuedLabel, L.issuedByRole, deliveredBy || 'IT');
    drawSig(M + sigW + sigGap, receivedLabel, L.receivedByRole, handover.employeeName);
    y += sigH + gap;

    /* ---------- RETURN (always same page — never addPage) ---------- */
    if (showReturn) {
      const fieldsH = Sz.returnFieldsH;
      doc.roundedRect(M, y, contentW, fieldsH, 4).lineWidth(0.6).strokeColor(C.border).stroke();
      at(doc, 'b', 7, C.accent, upper(L.returnSection), M + 8, y + 5 * Sz.s, { width: contentW - 16 });
      doc.font('r').fontSize(6.5).fillColor(C.body)
        .text(L.returnBody, M + 8, y + 15 * Sz.s, {
          width: contentW - 16,
          height: 11 * Sz.s,
          ellipsis: true,
          lineGap: 0.4,
        });
      // One full-width write line each — condition & missing need room to handwrite.
      const fieldLabels = [L.returnDate, L.returnCondition, L.missingItems];
      const fieldTop = y + 28 * Sz.s;
      // Spread the three write lines over whatever height the block ended up with.
      const fieldStride = Math.max(15 * Sz.s, (fieldsH - 51 * Sz.s) / 2);
      const lineInset = M + 8;
      const lineW = contentW - 16;
      fieldLabels.forEach((lab, i) => {
        const fy = fieldTop + i * fieldStride;
        at(doc, 'r', 6, C.muted, upper(lab), lineInset, fy, { width: lineW });
        doc.moveTo(lineInset, fy + 11 * Sz.s).lineTo(lineInset + lineW, fy + 11 * Sz.s)
          .dash(1.5, { space: 1.5 }).strokeColor(C.border).stroke().undash();
      });
      y += fieldsH + gap;

      const retSigH = Sz.retSigH;
      const savedY = y;
      drawSig(M, L.returnedBy, '', handover.employeeName, {
        h: retSigH, lineY: Math.max(36 * Sz.s, retSigH - 26 * Sz.s), sub: L.signature, showDate: false,
      });
      y = savedY;
      drawSig(M + sigW + sigGap, L.receivedBackBy, '', ' ', {
        h: retSigH, lineY: Math.max(36 * Sz.s, retSigH - 26 * Sz.s), sub: L.nameAndSignature || L.signature, showDate: false,
      });
      y = savedY + retSigH + gap;
    }

    /* ---------- FOOTER ---------- */
    doc.restore();
    drawFooter(ref, pageIndex);
  });

  doc.end();
}

function renderHandoverPdfBuffer(opts) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const sink = new (require('stream').PassThrough)();
    sink.on('data', (c) => chunks.push(c));
    sink.on('end', () => resolve(Buffer.concat(chunks)));
    sink.on('error', reject);
    try {
      buildHandoverPdf(sink, opts);
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { buildHandoverPdf, renderHandoverPdfBuffer };
