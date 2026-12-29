'use strict';

// Public email links must work without an account, client bundle or JavaScript.
const labels = require('./csatLabels.json');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
}[c]));

function language(value) {
  const code = String(value || '').toLowerCase().split(/[-_]/)[0];
  return Object.hasOwn(labels, code) ? code : '';
}

const style = `
@font-face{font-family:Inter;src:url(/fonts/inter-latin-wght-normal.woff2);font-weight:100 900;font-display:swap}
@font-face{font-family:Inter;src:url(/fonts/inter-latin-ext-wght-normal.woff2);font-weight:100 900;font-display:swap;unicode-range:U+0100-024F}
:root{color-scheme:light dark;--bg:light-dark(#eeedf8,#0b1120);--sheet:light-dark(white,#172137);
  --ink:light-dark(#182037,#f6f7ff);--muted:light-dark(#53617a,#c2cce1);--line:light-dark(#dedfec,#38445e);
  --accent:light-dark(#5044bf,#b8afff);--soft:light-dark(#f3f2fb,#212d46);--star:#ffd46f}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box}
body{min-height:100vh;min-height:100svh;margin:0;padding:32px 18px;display:grid;place-items:center;
  background:radial-gradient(light-dark(#d9d8ea,#1e2942) .8px,transparent 1px) 0 0/18px 18px var(--bg);
  color:var(--ink);font:15px/1.55 Inter,system-ui,sans-serif}
main{display:grid;grid-template-columns:minmax(0,1fr);width:min(100%,560px);border-radius:22px;
  filter:drop-shadow(0 16px 24px #10143018);overflow-wrap:anywhere}
section{background:var(--sheet);border-radius:inherit;padding:clamp(22px,4vw,38px)}
header,.brand,.badge,footer{display:flex;align-items:center;gap:9px}
header{justify-content:space-between;flex-wrap:wrap;margin-bottom:30px}
.brand{font-size:16px;font-weight:730;color:var(--accent)}
svg{width:18px;height:18px;flex:none}
.brand svg{width:23px;height:23px}
.badge{font-size:12px;font-weight:650;color:light-dark(#087455,#85e6c6);background:light-dark(#ecf8f3,#123f40);border-radius:24px;padding:5px 10px;gap:5px}
h1{font-size:clamp(23px,3vw,28px);line-height:1.23;letter-spacing:-.03em;margin:0 0 12px}
p,footer{color:var(--muted);margin:0}
footer{font-size:13px;border-top:1px solid var(--line);margin-top:28px;padding-top:18px}
.receipt{width:min(100%,760px);grid-template-columns:minmax(0,1fr) 238px}
.receipt section{border-start-end-radius:0;border-end-end-radius:0}
aside{color:#fff;background:linear-gradient(145deg,#584bc7,#4739ac);display:grid;place-content:center;justify-items:center;
  text-align:center;position:relative;padding:28px 20px;border-radius:inherit;border-start-start-radius:0;border-end-start-radius:0}
aside::before,aside::after{content:"";background:var(--bg);width:26px;height:26px;border-radius:50%;position:absolute;inset-inline-start:-13px;top:-13px}
aside::after{top:auto;bottom:-13px}
.seam{position:absolute;inset-block:16px;inset-inline-start:0;border-inline-start:2px dashed #ffffff70}
aside b{font-size:13px;letter-spacing:.06em}
.score{font-size:76px;font-weight:750;line-height:1.35;margin:6px 0}
.score small{font-size:28px;color:#dedaff;font-weight:500}
.result{color:var(--star);font:29px/1.3 system-ui;letter-spacing:3px}
.note{margin-top:18px;padding:14px;background:var(--soft);border-radius:12px;white-space:pre-wrap;max-height:14rem;overflow:auto}
h2,.field{font-size:14px;font-weight:640;margin:0 0 6px}
.stars{display:flex;justify-content:center;margin-top:22px}
.stars input{position:absolute;clip-path:inset(50%);width:1px;height:1px}
.stars label{display:grid;place-items:center;width:min(18%,56px);min-height:48px;cursor:pointer;
  color:light-dark(#8b94aa,#9ba7c2);font:38px/1 system-ui;border-radius:9px}
.stars input:focus-visible+label{outline:3px solid var(--accent)}
.stars label:has(~ input:checked),.stars input:checked+label{color:light-dark(#b96700,var(--star))}
.stars label:has(~ input:checked)::before,.stars input:checked+label::before{content:"★"}
.stars label::before{content:"☆"}
.starname{color:var(--accent);font-weight:600;min-height:25px;text-align:center;margin:4px 0 20px}
textarea,button{display:block;width:100%;font:inherit;padding:12px;border-radius:12px}
textarea{margin-top:6px;border:1px solid var(--line);background:var(--soft);color:inherit;resize:vertical}
button{background:#5143c1;border:none;color:white;font-weight:650;cursor:pointer;margin-top:16px}
button:hover{background:#4436ad}
button:disabled{opacity:.7;cursor:wait}
.bad{color:light-dark(#ac2438,#ffa6ad);margin:12px 0}
@media(max-width:660px){
  .receipt{grid-template-columns:minmax(0,1fr)}
  .receipt section{border-radius:22px 22px 0 0}
  aside{border-radius:0 0 22px 22px;padding:22px}
  aside::after{top:-13px;bottom:auto;inset-inline-start:auto;inset-inline-end:-13px}
  .seam{inset:0 16px auto;border:0;border-top:2px dashed #ffffff70}
  .score{font-size:54px;margin:0}
  header{margin-bottom:22px}
}
`;

const logo = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 3h5v18H2zm7 0h13v5H9zm0 7h5v11H9zm7 0h6v6h-6z"/></svg>';
const icon = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">${path}</svg>`;
const check = icon('<path d="m5 12 4.5 4.5L19 7"/>');
const lock = icon('<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 018 0v3M12 14v3"/>');

function renderCsatPage({ ticket, picked, token = '', error = '', done = false, company = 'ITACM',
  lang, nonce = '', windowDays = 30, comment = '', followPreference = false } = {}) {
  const code = language(lang) || 'en';
  const L = labels[code];
  const script = nonce ? `<script nonce="${esc(nonce)}">` : '<script>';
  const numbered = text => esc(text).replace('{n}', () => `<bdi>${esc(ticket.number)}</bdi>`);
  const days = text => esc(text.replace('{d}', windowDays));
  function page(title, body, { score, foot, heading = title } = {}) {
    const receipt = Number.isInteger(score) && score >= 1 && score <= 5;
    return `<!doctype html>
<html lang="${code}" dir="${code === 'ar' ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title>
${script}
try {
  const profile = JSON.parse(localStorage.getItem('itacm_profile') || sessionStorage.getItem('itacm_profile') || '{}') || {};
  const mode = JSON.parse(localStorage.getItem('itacm:workspace:' + (profile.uid || profile.id || 'guest') + ':theme'));
  if (mode === 'dark' || mode === 'light') document.documentElement.dataset.theme = mode;
} catch {}
${followPreference ? `try {
  const preferred = localStorage.getItem('itacm:lang');
  if (${JSON.stringify(Object.keys(labels))}.includes(preferred) && preferred !== document.documentElement.lang) {
    const url = new URL(location.href);
    url.searchParams.set('lang',preferred);
    location.replace(url.href);
  }
} catch {}` : ''}
</script><style>${style}</style></head>
<body><main class="${receipt ? 'receipt' : 'sheet'}"><section>
<header><div class="brand">${logo}<bdi>${esc(company)}</bdi></div>
${receipt ? `<span class="badge">${check}${esc(L.saved)}</span>` : ''}</header>
<h1>${esc(heading)}</h1>${body}
${foot ? `<footer>${lock}${foot}</footer>` : ''}</section>
${receipt ? `<aside><div class="seam"></div><b>${esc(L.score)}</b>
<div class="score" dir="ltr">${score}<small> / 5</small></div>
<div class="result" aria-hidden="true">${'★'.repeat(score)}${'☆'.repeat(5-score)}</div></aside>` : ''}
</main></body></html>`;
  }

  if (error === 'unavailable') return page(L.retry, '');
  if (!ticket || error === 'gone') return page(L.goneTitle, `<p>${esc(L.goneBody)}</p>`);
  if (error === 'not_resolved') return page(L.notResolved, '');
  if (error === 'expired') return page(L.expiredTitle, `<p>${days(L.expiredBody)}</p>`);
  if (done || error === 'rated') {
    return page(done ? L.thanksTitle : L.ratedTitle, `<p>${numbered(done ? L.thanksBody : L.ratedBody)}</p>`, {
      heading: L.thanksTitle, score: done ? picked : ticket.csatRating, foot: esc(L.once),
    });
  }

  const star = n => `<input type="radio" name="rating" id="r${n}" value="${n}" required${picked === n ? ' checked' : ''}>
    <label for="r${n}" title="${esc(L.stars[n-1])}" aria-label="${n} / 5 · ${esc(L.stars[n-1])}"></label>`;
  return page(L.title, `<p>${numbered(L.lede)}</p>
    ${ticket.resolutionNote ? `<div class="note"><h2>${esc(L.resolution)}</h2><bdi>${esc(ticket.resolutionNote)}</bdi></div>` : ''}
    <form method="POST" action="/csat/${encodeURIComponent(token)}?lang=${code}">
      <div class="stars" role="radiogroup" aria-label="${esc(L.score)}">${[1,2,3,4,5].map(star).join('')}</div>
      <p class="starname" aria-live="polite">${esc(L.stars[picked-1] || L.pick)}</p>
      <label class="field" for="comment">${esc(L.commentLabel)}</label>
      <textarea id="comment" name="comment" rows="3" maxlength="4000" dir="auto" placeholder="${esc(L.commentPh)}">${esc(comment)}</textarea>
      ${error ? `<p role="alert" class="bad">${esc(error === 'invalid' ? L.pick : L.retry)}</p>` : ''}
      <button type="submit">${esc(L.send)}</button>
    </form>
    ${script}
      const form = document.querySelector('form');
      form.addEventListener('change', e => {
        if (e.target.name === 'rating') document.querySelector('.starname').textContent = e.target.labels[0].title;
      });
      form.addEventListener('submit', () => { form.querySelector('button').disabled = true; });
      window.addEventListener('pageshow', () => { form.querySelector('button').disabled = false; });
    </script>`, { foot: days(L.window) });
}

module.exports = { renderCsatPage, language };
