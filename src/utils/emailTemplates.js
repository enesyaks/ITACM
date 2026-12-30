/**
 * Editable email templates stored in app_settings.email_templates.
 * Missing keys fall back to DEFAULT_EMAIL_TEMPLATES.
 */

const {verificationTemplate,keys:verificationKeys} = require('./verificationTemplates');
const TEMPLATE_KEYS = [
  ...verificationKeys,
  'onboarding_welcome', 'portal_access', 'hr_onboard_request', 'hr_offboard_request',
  'handover_completed', 'alert_digest', 'owner_transfer',
  'ticket_ack', 'ticket_update', 'ticket_reply', 'ticket_resolved', 'sla_breach',
  'approval_request', 'approval_decision',
];

/** Shown in the template picker so the list reads as flows, not as keys. */
const TEMPLATE_LABELS = {
  onboarding_welcome: 'Onboarding — welcome email to the new employee',
  portal_access: 'Portal access — sign-in details for the employee',
  hr_onboard_request: 'HR request — onboarding submitted to IT',
  hr_offboard_request: 'HR request — offboarding submitted to IT',
  handover_completed: 'Handover completed — notice to IT recipients',
  alert_digest: 'Daily alert digest — licenses, stock, EOL, onboarding',
  owner_transfer: 'Ownership transfer — notice to the new owner',
  ticket_ack: 'Service desk — we have your request (first reply to the requester)',
  ticket_update: 'Service desk — ticket update (assigned / status)',
  ticket_resolved: 'Service desk — resolved, and how did we do (rating links)',
  ticket_reply: 'Service desk — reply to the requester (threaded email)',
  sla_breach: 'Service desk — SLA breached (escalation to the assignee)',
  approval_request: 'Approval — a request awaits your decision',
  approval_decision: 'Approval — your request was approved / rejected',
};

const PLACEHOLDERS = [
  'companyName', 'companyAddress', 'employeeName', 'employeeEmail',
  'startDate', 'itemList', 'appUrl', 'accessInstructions',
];

// Placeholders each template actually supports (shown in the editor UI).
const TEMPLATE_PLACEHOLDERS = {
  onboarding_welcome: PLACEHOLDERS,
  portal_access: ['companyName', 'employeeName', 'employeeEmail', 'appUrl', 'tempPassword'],
  hr_onboard_request: ['companyName', 'employeeName', 'employeeEmail', 'department', 'eventDate', 'itemList', 'notes', 'requestedBy', 'appUrl', 'requestType'],
  hr_offboard_request: ['companyName', 'employeeName', 'employeeEmail', 'department', 'eventDate', 'notes', 'requestedBy', 'appUrl', 'requestType'],
  handover_completed: ['companyName', 'employeeName', 'itemCount', 'handoverId', 'ackNote', 'appUrl'],
  alert_digest: ['companyName', 'alertCount', 'alertSummary', 'appUrl'],
  owner_transfer: ['companyName', 'employeeName', 'employeeEmail', 'credentials', 'appUrl'],
  ticket_ack: ['companyName', 'requesterName', 'ticketNumber', 'subject', 'priority', 'ticketUrl', 'appUrl'],
  ticket_update: ['companyName', 'ticketNumber', 'subject', 'event', 'actorName', 'snippet', 'ticketUrl', 'appUrl'],
  ticket_reply: ['companyName', 'ticketNumber', 'subject', 'actorName', 'replyText', 'attachmentList', 'ticketUrl', 'appUrl'],
  ticket_resolved: ['companyName', 'requesterName', 'ticketNumber', 'subject', 'resolutionNote', 'actorName', 'csatUrl', 'ticketUrl', 'appUrl'],
  sla_breach: ['companyName', 'ticketNumber', 'subject', 'slaType', 'dueAt', 'overdueBy', 'priority', 'assigneeName', 'ticketUrl', 'appUrl'],
  approval_request: ['companyName', 'summary', 'requesterName', 'resourceRef', 'approvalUrl', 'appUrl'],
  approval_decision: ['companyName', 'summary', 'decision', 'deciderName', 'requestUrl', 'appUrl'],
};

const DEFAULT_EMAIL_TEMPLATES = {
  onboarding_welcome: {
    subject: 'Welcome to {{companyName}} — your start date {{startDate}}',
    bodyHtml:
      '<p>Hello {{employeeName}},</p>'
      + '<p>Welcome to <strong>{{companyName}}</strong>. Your start date is <strong>{{startDate}}</strong>.</p>'
      + '<p><strong>Company</strong><br>{{companyName}}<br>{{companyAddress}}</p>'
      + '<p><strong>Reserved for your first day</strong></p>'
      + '<pre style="font-family:inherit;white-space:pre-wrap;margin:0">{{itemList}}</pre>'
      + '<p><strong>How to get access / Giriş bilgileri</strong></p>'
      + '<p>{{accessInstructions}}</p>'
      + '<p>Workspace: <a href="{{appUrl}}">{{appUrl}}</a></p>'
      + '<p>If you have questions, reply to this email or contact IT.</p>',
    bodyText:
      'Hello {{employeeName}},\n\n'
      + 'Welcome to {{companyName}}. Your start date is {{startDate}}.\n\n'
      + 'Company:\n{{companyName}}\n{{companyAddress}}\n\n'
      + 'Reserved for your first day:\n{{itemList}}\n\n'
      + 'How to get access / Giriş bilgileri:\n{{accessInstructions}}\n\n'
      + 'Workspace: {{appUrl}}\n\n'
      + 'If you have questions, reply to this email or contact IT.\n',
  },
  portal_access: {
    subject: 'Your {{companyName}} account',
    bodyHtml:
      '<p>Hello {{employeeName}},</p>'
      + '<p>You can now sign in to <strong>{{companyName}}</strong> to view the equipment assigned to you (zimmet).</p>'
      + '<p><strong>Sign-in URL:</strong> <a href="{{appUrl}}">{{appUrl}}</a><br>'
      + '<strong>Email:</strong> {{employeeEmail}}<br>'
      + '<strong>Temporary password:</strong> {{tempPassword}}</p>'
      + '<p>Please change your password right after your first sign-in.</p>'
      + '<p>{{companyName}} · ITACM</p>',
    bodyText:
      'Hello {{employeeName}},\n\n'
      + 'You can now sign in to {{companyName}} to view the equipment assigned to you (zimmet).\n\n'
      + 'Sign-in URL: {{appUrl}}\n'
      + 'Email: {{employeeEmail}}\n'
      + 'Temporary password: {{tempPassword}}\n\n'
      + 'Please change your password right after your first sign-in.\n\n'
      + '{{companyName}} · ITACM\n',
  },
  hr_onboard_request: {
    subject: '[ITACM] HR onboard request — {{employeeName}} ({{eventDate}})',
    bodyHtml:
      '<p>A new <strong>onboarding</strong> request was submitted for IT.</p>'
      + '<p><strong>Employee:</strong> {{employeeName}} &lt;{{employeeEmail}}&gt;<br>'
      + '<strong>Department:</strong> {{department}}<br>'
      + '<strong>Start date:</strong> {{eventDate}}<br>'
      + '<strong>Requested by:</strong> {{requestedBy}}</p>'
      + '<p><strong>Equipment checklist</strong></p>'
      + '<pre style="font-family:inherit;white-space:pre-wrap;margin:0">{{itemList}}</pre>'
      + '<p><strong>Notes</strong><br>{{notes}}</p>'
      + '<p>Open the dashboard: <a href="{{appUrl}}">{{appUrl}}</a></p>',
    bodyText:
      'A new onboarding request was submitted for IT.\n\n'
      + 'Employee: {{employeeName}} <{{employeeEmail}}>\n'
      + 'Department: {{department}}\n'
      + 'Start date: {{eventDate}}\n'
      + 'Requested by: {{requestedBy}}\n\n'
      + 'Equipment checklist:\n{{itemList}}\n\n'
      + 'Notes:\n{{notes}}\n\n'
      + 'Open: {{appUrl}}\n',
  },
  hr_offboard_request: {
    subject: '[ITACM] HR offboard request — {{employeeName}} ({{eventDate}})',
    bodyHtml:
      '<p>A new <strong>offboarding</strong> request was submitted for IT.</p>'
      + '<p><strong>Employee:</strong> {{employeeName}} &lt;{{employeeEmail}}&gt;<br>'
      + '<strong>Department:</strong> {{department}}<br>'
      + '<strong>Last day:</strong> {{eventDate}}<br>'
      + '<strong>Requested by:</strong> {{requestedBy}}</p>'
      + '<p><strong>Notes</strong><br>{{notes}}</p>'
      + '<p>Run the real offboard flow in the app when ready. Dashboard: <a href="{{appUrl}}">{{appUrl}}</a></p>',
    bodyText:
      'A new offboarding request was submitted for IT.\n\n'
      + 'Employee: {{employeeName}} <{{employeeEmail}}>\n'
      + 'Department: {{department}}\n'
      + 'Last day: {{eventDate}}\n'
      + 'Requested by: {{requestedBy}}\n\n'
      + 'Notes:\n{{notes}}\n\n'
      + 'Run the real offboard flow in the app when ready.\n'
      + 'Open: {{appUrl}}\n',
  },
  handover_completed: {
    subject: '[ITACM] Handover completed — {{employeeName}}',
    bodyHtml:
      '<p>Equipment was handed over to <strong>{{employeeName}}</strong>.</p>'
      + '<p><strong>Items:</strong> {{itemCount}}<br>'
      + '<strong>Handover ID:</strong> {{handoverId}}<br>'
      + '<strong>Company:</strong> {{companyName}}</p>'
      + '<p>{{ackNote}}</p>'
      + '<p>The receipt is available in Handover Ops: <a href="{{appUrl}}">{{appUrl}}</a></p>',
    bodyText:
      'Equipment was handed over to {{employeeName}}.\n\n'
      + 'Items: {{itemCount}}\n'
      + 'Handover ID: {{handoverId}}\n'
      + 'Company: {{companyName}}\n\n'
      + '{{ackNote}}\n\n'
      + 'The receipt is available in Handover Ops: {{appUrl}}\n',
  },
  alert_digest: {
    subject: '[ITACM] {{alertCount}} alert(s) — {{companyName}}',
    bodyHtml:
      '<p><strong>{{alertCount}}</strong> item(s) need attention in <strong>{{companyName}}</strong>.</p>'
      + '<p>Expired licenses, low stock, end-of-life hardware and onboardings that are due:</p>'
      + '<pre style="font-family:inherit;white-space:pre-wrap;margin:0">{{alertSummary}}</pre>'
      + '<p>Open the app to act on these items: <a href="{{appUrl}}">{{appUrl}}</a></p>',
    bodyText:
      '{{alertCount}} item(s) need attention in {{companyName}}.\n\n'
      + '{{alertSummary}}\n\n'
      + 'Open the app to act on these items: {{appUrl}}\n',
  },
  owner_transfer: {
    subject: 'You are now the owner of {{companyName}}',
    bodyHtml:
      '<p>Hello {{employeeName}},</p>'
      + '<p>You are now the <strong>Owner</strong> of this IT Asset Control instance ({{companyName}}).</p>'
      + '<p>{{credentials}}</p>'
      + '<p>Set up two-factor authentication when prompted.</p>'
      + '<p>Sign in: <a href="{{appUrl}}">{{appUrl}}</a></p>',
    bodyText:
      'Hello {{employeeName}},\n\n'
      + 'You are now the Owner of this IT Asset Control instance ({{companyName}}).\n\n'
      + '{{credentials}}\n\n'
      + 'Set up two-factor authentication when prompted.\n\n'
      + 'Sign in: {{appUrl}}\n',
  },
  // The first thing a requester hears back. It is often the ONLY mail they get
  // before a person picks the ticket up, so it has to answer the two questions
  // that make someone write in a second time: did it arrive, and where can I see
  // it. Hence the number, the subject echoed back, and a link straight to the
  // ticket rather than to the app's front door.
  ticket_ack: {
    subject: '[{{ticketNumber}}] {{subject}}',
    bodyHtml:
      '<p style="margin:0 0 6px;color:#64748b;font-size:13px">{{companyName}} · Service Desk</p>'
      + '<h2 style="margin:0 0 10px;font-size:18px">We have your request</h2>'
      + '<p style="margin:0 0 12px">Hello {{requesterName}}, your request reached the service desk and is queued for an agent.</p>'
      + '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;font-size:14px">'
      + '<tr><td style="padding:2px 14px 2px 0;color:#64748b">Ticket</td><td style="padding:2px 0"><strong>{{ticketNumber}}</strong></td></tr>'
      + '<tr><td style="padding:2px 14px 2px 0;color:#64748b">Subject</td><td style="padding:2px 0">{{subject}}</td></tr>'
      + '<tr><td style="padding:2px 14px 2px 0;color:#64748b">Priority</td><td style="padding:2px 0">{{priority}}</td></tr>'
      + '</table>'
      + '<p style="margin:0 0 12px;color:#475569;font-size:14px">You can reply directly to this email to add anything — '
      + 'keep <strong>[{{ticketNumber}}]</strong> in the subject and your message, and any attachments, are added to the ticket.</p>'
      + '<p style="margin:0"><a href="{{ticketUrl}}" style="color:#4f46e5">Open your ticket</a></p>',
    bodyText:
      '{{companyName}} · Service Desk\n\n'
      + 'We have your request.\n\n'
      + 'Hello {{requesterName}}, your request reached the service desk and is queued for an agent.\n\n'
      + 'Ticket: {{ticketNumber}}\n'
      + 'Subject: {{subject}}\n'
      + 'Priority: {{priority}}\n\n'
      + 'You can reply directly to this email to add anything — keep [{{ticketNumber}}] in the\n'
      + 'subject and your message, and any attachments, are added to the ticket.\n\n'
      + 'Open your ticket: {{ticketUrl}}\n',
  },
  ticket_update: {
    subject: '[{{ticketNumber}}] {{subject}}',
    bodyHtml:
      '<p style="margin:0 0 6px;color:#64748b;font-size:13px">{{companyName}} · Service Desk</p>'
      + '<h2 style="margin:0 0 10px;font-size:18px">{{ticketNumber}} — {{subject}}</h2>'
      + '<p style="margin:0 0 12px">{{actorName}} — {{event}}.</p>'
      + '<p style="margin:0 0 12px;color:#334155">{{snippet}}</p>'
      + '<p style="margin:0"><a href="{{ticketUrl}}" style="color:#4f46e5">Open the ticket</a></p>',
    bodyText:
      '{{companyName}} · Service Desk\n\n'
      + '{{ticketNumber}} — {{subject}}\n'
      + '{{actorName}} — {{event}}.\n\n'
      + '{{snippet}}\n\n'
      + 'Open: {{ticketUrl}}\n',
  },
  ticket_reply: {
    subject: '[{{ticketNumber}}] {{subject}}',
    bodyHtml:
      '<p style="margin:0 0 6px;color:#64748b;font-size:13px">{{companyName}} · Service Desk</p>'
      + '<h2 style="margin:0 0 4px;font-size:18px">{{subject}}</h2>'
      + '<p style="margin:0 0 16px;color:#64748b;font-size:13px">Ticket {{ticketNumber}}</p>'
      + '<p style="margin:0 0 8px;color:#334155">{{actorName}} replied:</p>'
      + '<div style="margin:0 0 16px;padding:12px 14px;border-left:3px solid #4f46e5;background:#f5f3ff;'
      + 'border-radius:0 6px 6px 0;color:#1e293b;white-space:pre-wrap">{{replyText}}</div>'
      + '<p style="margin:0 0 12px;color:#475569;font-size:14px">{{attachmentList}}</p>'
      + '<p style="margin:0 0 12px;color:#475569;font-size:14px">You can reply directly to this email to respond — '
      + 'keep <strong>[{{ticketNumber}}]</strong> in the subject and your message, and any attachments, are added to the ticket.</p>'
      + '<p style="margin:0"><a href="{{ticketUrl}}" style="color:#4f46e5">Open the ticket</a></p>',
    bodyText:
      '{{companyName}} · Service Desk\n\n'
      + '{{subject}} (ticket {{ticketNumber}})\n\n'
      + '{{actorName}} replied:\n\n'
      + '{{replyText}}\n\n'
      + '{{attachmentList}}\n\n'
      + 'You can reply directly to this email to respond — keep [{{ticketNumber}}] in the\n'
      + 'subject and your message, and any attachments, are added to the ticket.\n\n'
      + 'Open: {{ticketUrl}}\n',
  },
  // The one message a requester actually waits for, and the only moment they
  // will ever rate the desk. The rating links carry a per-ticket token, so
  // somebody with no account and no intention of getting one can still answer —
  // which is the difference between a CSAT figure and an empty column.
  ticket_resolved: {
    subject: '[{{ticketNumber}}] {{subject}}',
    bodyHtml:
      '<p style="margin:0 0 6px;color:#64748b;font-size:13px">{{companyName}} · Service Desk</p>'
      + '<h2 style="margin:0 0 10px;font-size:18px">Your request is resolved</h2>'
      + '<p style="margin:0 0 12px">Hello {{requesterName}}, {{ticketNumber}} — {{subject}} — has been resolved by {{actorName}}.</p>'
      + '<div style="margin:0 0 16px;padding:12px 14px;border-left:3px solid #0d9488;background:#f0fdfa;'
      + 'border-radius:0 6px 6px 0;color:#1e293b;white-space:pre-wrap">{{resolutionNote}}</div>'
      + '<p style="margin:0 0 6px;font-weight:600">How did we do?</p>'
      + '<p style="margin:0 0 4px;font-size:26px;letter-spacing:6px">'
      + '<a href="{{csatUrl}}?r=1" style="text-decoration:none" title="1">☆</a>'
      + '<a href="{{csatUrl}}?r=2" style="text-decoration:none" title="2">☆</a>'
      + '<a href="{{csatUrl}}?r=3" style="text-decoration:none" title="3">☆</a>'
      + '<a href="{{csatUrl}}?r=4" style="text-decoration:none" title="4">☆</a>'
      + '<a href="{{csatUrl}}?r=5" style="text-decoration:none" title="5">☆</a></p>'
      + '<p style="margin:0 0 14px;color:#64748b;font-size:13px">One star is poor, five is excellent. You can add a note on the next screen. '
      + 'The link can be used once, within 30 days.</p>'
      + '<p style="margin:0 0 12px;color:#475569;font-size:14px">Not fixed after all? Reply to this email — keep '
      + '<strong>[{{ticketNumber}}]</strong> in the subject and it lands back on the ticket.</p>'
      + '<p style="margin:0"><a href="{{ticketUrl}}" style="color:#4f46e5">Open the ticket</a></p>',
    bodyText:
      '{{companyName}} · Service Desk\n\n'
      + 'Your request is resolved.\n\n'
      + 'Hello {{requesterName}}, {{ticketNumber}} — {{subject}} — has been resolved by {{actorName}}.\n\n'
      + '{{resolutionNote}}\n\n'
      + 'How did we do? One star is poor, five is excellent.\n'
      + '(The link can be used once, within 30 days.)\n'
      + '  1 star  {{csatUrl}}?r=1\n'
      + '  2 stars {{csatUrl}}?r=2\n'
      + '  3 stars {{csatUrl}}?r=3\n'
      + '  4 stars {{csatUrl}}?r=4\n'
      + '  5 stars {{csatUrl}}?r=5\n\n'
      + 'Not fixed after all? Reply to this email — keep [{{ticketNumber}}] in the subject\n'
      + 'and it lands back on the ticket.\n\n'
      + 'Open the ticket: {{ticketUrl}}\n',
  },
  sla_breach: {
    subject: '[{{ticketNumber}}] {{slaType}} SLA breached — {{subject}}',
    bodyHtml:
      '<p style="margin:0 0 6px;color:#64748b;font-size:13px">{{companyName}} · Service Desk</p>'
      + '<h2 style="margin:0 0 10px;font-size:18px">{{ticketNumber}} — {{subject}}</h2>'
      + '<p style="margin:0 0 12px;color:#b91c1c"><strong>{{slaType}} SLA breached.</strong> '
      + 'Due {{dueAt}} · overdue by {{overdueBy}}.</p>'
      + '<p style="margin:0 0 12px;color:#334155">Priority {{priority}} · assigned to {{assigneeName}}</p>'
      + '<p style="margin:0"><a href="{{ticketUrl}}" style="color:#4f46e5">Open the ticket</a></p>',
    bodyText:
      '{{companyName}} · Service Desk\n\n'
      + '{{ticketNumber}} — {{subject}}\n'
      + '{{slaType}} SLA breached. Due {{dueAt}}, overdue by {{overdueBy}}.\n'
      + 'Priority {{priority}} · assigned to {{assigneeName}}\n\n'
      + 'Open: {{ticketUrl}}\n',
  },

  approval_request: {
    subject: '[Approval] {{summary}}',
    bodyHtml:
      '<p style="margin:0 0 6px;color:#64748b;font-size:13px">{{companyName}} · Approvals</p>'
      + '<h2 style="margin:0 0 10px;font-size:18px">{{summary}}</h2>'
      + '<p style="margin:0 0 12px">{{requesterName}} needs your approval{{resourceRef}}.</p>'
      + '<p style="margin:0"><a href="{{approvalUrl}}" style="color:#4f46e5">Review the request</a></p>',
    bodyText:
      '{{companyName}} · Approvals\n\n'
      + '{{summary}}\n'
      + '{{requesterName}} needs your approval{{resourceRef}}.\n\n'
      + 'Review: {{approvalUrl}}\n',
  },
  approval_decision: {
    subject: '{{summary}} — {{decision}}',
    bodyHtml:
      '<p style="margin:0 0 6px;color:#64748b;font-size:13px">{{companyName}} · Approvals</p>'
      + '<h2 style="margin:0 0 10px;font-size:18px">{{summary}}</h2>'
      + '<p style="margin:0 0 12px">Your request was <strong>{{decision}}</strong>.</p>'
      + '<p style="margin:0 0 12px;color:#334155">{{deciderName}}</p>'
      + '<p style="margin:0"><a href="{{requestUrl}}" style="color:#4f46e5">Open the request</a></p>',
    bodyText:
      '{{companyName}} · Approvals\n\n'
      + '{{summary}}\n'
      + 'Your request was {{decision}}.\n'
      + '{{deciderName}}\n\n'
      + 'Open: {{requestUrl}}\n',
  },
};

const DEFAULT_ACCESS =
  'Your IT team will share login details for email, VPN, and workplace tools on your start day. '
  + 'Keep this message for reference.';

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripScripts(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/\son\w+\s*=\s*[^\s>]+/gi, '');
}

function getDefaultTemplate(key) {
  const d = DEFAULT_EMAIL_TEMPLATES[key];
  if (!d) return null;
  return { subject: d.subject, bodyHtml: d.bodyHtml, bodyText: d.bodyText };
}

for (const key of verificationKeys) {
  const {label,placeholders,...tpl} = verificationTemplate(key,'en');
  DEFAULT_EMAIL_TEMPLATES[key] = tpl;
  TEMPLATE_LABELS[key] = label;
  TEMPLATE_PLACEHOLDERS[key] = placeholders;
}

function approvalTemplate(key, language) {
  if (language !== 'tr') return null;
  if (key === 'approval_request') return {
    subject: '[Onay] {{summary}}',
    bodyHtml: '<p>{{companyName}} · Onaylar</p><h2>{{summary}}</h2><p>{{requesterName}} onayınızı bekliyor{{resourceRef}}.</p><p><a href="{{approvalUrl}}">Talebi incele</a></p>',
    bodyText: '{{companyName}} · Onaylar\n{{summary}}\n{{requesterName}} onayınızı bekliyor{{resourceRef}}.\nTalebi incele · {{approvalUrl}}'
  };
  if (key === 'approval_decision') return {
    subject: '{{summary}} — {{decision}}',
    bodyHtml: '<p>{{companyName}} · Onaylar</p><h2>{{summary}}</h2><p>Talebiniz {{decision}}.</p><p>{{deciderName}}</p><a href="{{requestUrl}}">Talebi aç</a>',
    bodyText: '{{companyName}} · Onaylar\n{{summary}}\nTalebiniz {{decision}}.\n{{deciderName}}\nTalebi aç · {{requestUrl}}'
  };
  return null;
}

function mergeTemplates(stored, language) {
  const out = {};
  for (const key of TEMPLATE_KEYS) {
    const def = verificationTemplate(key,language) || approvalTemplate(key,language) || getDefaultTemplate(key);
    const raw = stored && typeof stored === 'object' ? stored[key] : null;
    out[key] = {
      subject: String((raw && raw.subject) || def.subject).slice(0, 200),
      bodyHtml: String((raw && raw.bodyHtml) || def.bodyHtml).slice(0, 50000),
      bodyText: String((raw && raw.bodyText) || def.bodyText).slice(0, 20000),
      isCustom: !!(raw && (raw.subject || raw.bodyHtml || raw.bodyText)),
      // Shipped with the payload so the editor lists whatever the server
      // supports instead of a copy of this list that drifts out of sync.
      label: def.label || TEMPLATE_LABELS[key] || key,
      placeholders: TEMPLATE_PLACEHOLDERS[key] || PLACEHOLDERS,
    };
  }
  return out;
}

function sanitizeTemplateInput(key, input) {
  if (!TEMPLATE_KEYS.includes(key)) {
    const err = new Error(`Unknown template key: ${key}`);
    err.status = 400;
    throw err;
  }
  const def = getDefaultTemplate(key);
  const src = input && typeof input === 'object' ? input : {};
  return {
    subject: String(src.subject != null ? src.subject : def.subject).trim().slice(0, 200) || def.subject,
    bodyHtml: stripScripts(String(src.bodyHtml != null ? src.bodyHtml : def.bodyHtml)).slice(0, 50000),
    bodyText: String(src.bodyText != null ? src.bodyText : def.bodyText).slice(0, 20000),
  };
}

function applyVars(template, vars, { html = false } = {}) {
  let out = String(template ?? '');
  for (const [k, v] of Object.entries(vars || {})) {
    const raw = v == null ? '' : String(v);
    const val = html ? escHtml(raw) : raw;
    out = out.split(`{{${k}}}`).join(val);
  }
  // Leave unknown placeholders visible rather than deleting them.
  return out;
}

function renderTemplate(tpl, vars) {
  const subject = applyVars(tpl.subject, vars, { html: false }).slice(0, 200);
  const bodyHtml = applyVars(tpl.bodyHtml, vars, { html: true });
  const bodyText = applyVars(tpl.bodyText || tpl.bodyHtml.replace(/<[^>]+>/g, ' '), vars, { html: false });
  return { subject, bodyHtml, bodyText };
}

module.exports = {
  TEMPLATE_KEYS,
  TEMPLATE_LABELS,
  PLACEHOLDERS,
  TEMPLATE_PLACEHOLDERS,
  DEFAULT_EMAIL_TEMPLATES,
  DEFAULT_ACCESS,
  getDefaultTemplate,
  mergeTemplates,
  sanitizeTemplateInput,
  renderTemplate,
  applyVars,
};
