/* Shared money formatting + currency helpers (app default + per-record override). */
'use strict';

const APP_CURRENCIES = ['TRY', 'USD', 'EUR', 'GBP', 'CHF', 'AED', 'SAR', 'JPY', 'CAD', 'AUD', 'SEK', 'NOK',
  'DKK', 'PLN', 'RON', 'CZK', 'HUF', 'BGN', 'CNY', 'INR', 'BRL', 'SGD', 'HKD'];

function appCurrency() {
  const c = (typeof AppConfig !== 'undefined' && AppConfig.currency) || 'TRY';
  return String(c).toUpperCase().slice(0, 3) || 'TRY';
}

function moneyLocale() {
  try {
    if (typeof i18nLang === 'function') return i18nLang() || undefined;
  } catch { /* ignore */ }
  return (typeof AppConfig !== 'undefined' && AppConfig.language) || undefined;
}

/** Format an amount with currency (defaults to instance AppConfig.currency). */
function fmtMoney(amount, currency) {
  if (amount == null || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '—';
  const code = String(currency || appCurrency()).toUpperCase().slice(0, 3) || appCurrency();
  try {
    return new Intl.NumberFormat(moneyLocale(), {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${n.toLocaleString(moneyLocale(), { maximumFractionDigits: 2 })} ${code}`.trim();
  }
}

/**
 * [label, amount] of an approval request, or null when it has none. A purchase
 * keeps its currency with the chosen quote. Records from before the currency
 * was stored show the bare number: guessing one could mislead the approver.
 */
function requestAmount(payload) {
  const { amount, currency, snapshot } = payload || {};
  if (amount == null || amount === '') return null;
  const code = snapshot?.currency || currency;
  const label = t('mtk.amount');
  return code
    ? [label.replace('₺', code), fmtMoney(amount, code)]
    : [label.replace(/\s*\(₺\)/, ''), Number(amount).toLocaleString(moneyLocale(), { maximumFractionDigits: 2 })];
}

/** Short symbol/example for placeholders (e.g. sale price). */
function moneyExample(sample = 1500) {
  return fmtMoney(sample, appCurrency());
}

function currencyOptionsForSelect(selected) {
  const cur = String(selected || appCurrency()).toUpperCase();
  let names = null;
  try { names = new Intl.DisplayNames([moneyLocale() || 'en'], { type: 'currency' }); } catch { /* the code alone is enough */ }
  const list = APP_CURRENCIES.map((value) => ({ value, label: names ? `${value} — ${names.of(value)}` : value }));
  if (cur && !list.some((o) => o.value === cur)) {
    list.unshift({ value: cur, label: cur });
  }
  return list;
}
