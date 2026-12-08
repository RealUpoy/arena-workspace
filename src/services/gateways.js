'use strict';
// مدیریت پیکربندی درگاه‌ها: ذخیره امن (اعتبارنامه رمزنگاری‌شده)، اعتبارسنجی، وضعیت، فهرست عمومی برای checkout.
const db = require('../db');
const cfg = require('../config');
const registry = require('../gateways/registry');
const gcrypto = require('../gateways/crypto');
const { percentToBps } = require('../gateways/currency');
const audit = require('./audit');
const { HttpError } = require('../errors');
const { rid, nowIso, fa } = require('../util');

// نام/توضیح نمایشی: نیم‌فاصله (ZWNJ) حفظ می‌شود (برخلاف fa() که برای جستجو حذفش می‌کند)
const text = (s) => String(s || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
const bad = (field, msg) => new HttpError(400, 'VALIDATION', msg, { [field]: msg });
const PENDING = ['created', 'redirected'];

function missingFields(g) {
  const p = registry.get(g.provider); if (!p) return ['provider'];
  const out = [];
  for (const f of p.fields) {
    if (!f.required) continue;
    const has = f.secret ? !!g.secrets[f.key] : !!(g.settings && g.settings[f.key]);
    if (!has) out.push(f.key);
  }
  return out;
}
function status(g) {
  if (g.archived) return 'archived';
  const p = registry.get(g.provider);
  if (!p || !p.adapter) return 'unsupported';
  if (missingFields(g).length) return 'needs_configuration';
  return g.active ? 'active' : 'inactive';
}
const hint = (v) => (String(v).length >= 12 ? '••••' + String(v).slice(-4) : '••••');

// نمای مدیر: هیچ مقدار خامی برنمی‌گردد
function view(g) {
  const p = registry.get(g.provider);
  return {
    id: g.id, provider: g.provider, providerName: p ? p.name : g.provider, supported: !!(p && p.adapter), kind: p ? p.kind : 'redirect',
    displayName: g.displayName, description: g.description || '', mode: g.mode, active: g.active, archived: g.archived, sortOrder: g.sortOrder,
    feeEnabled: g.feeEnabled, feePercent: g.feeBps / 100, status: status(g), missing: missingFields(g),
    fields: p ? p.fields.map((f) => ({ key: f.key, label: f.label, secret: !!f.secret, required: !!f.required, help: f.help || '', set: f.secret ? !!g.secrets[f.key] : !!(g.settings && g.settings[f.key]), hint: f.secret ? (g.hints && g.hints[f.key]) || '' : '', value: !f.secret && g.settings ? g.settings[f.key] || '' : undefined })) : [],
    createdAt: g.createdAt, updatedAt: g.updatedAt,
  };
}

function parseCommon(b, partial) {
  const o = {};
  if (!partial || b.displayName !== undefined) { const n = text(b.displayName); if (n.length < 2 || n.length > 60) throw bad('displayName', 'نام نمایشی باید ۲ تا ۶۰ کاراکتر باشد.'); o.displayName = n; }
  if (!partial || b.description !== undefined) { const d = text(b.description); if (d.length > 200) throw bad('description', 'توضیح حداکثر ۲۰۰ کاراکتر است.'); o.description = d; }
  if (!partial || b.mode !== undefined) { if (!['sandbox', 'production'].includes(b.mode)) throw bad('mode', 'حالت باید آزمایشی (sandbox) یا واقعی (production) باشد.'); o.mode = b.mode; }
  if (!partial || b.sortOrder !== undefined) { const n = Number(b.sortOrder === undefined ? 100 : b.sortOrder); if (!Number.isInteger(n) || n < 0 || n > 1000) throw bad('sortOrder', 'ترتیب نمایش عدد صحیح ۰ تا ۱۰۰۰ است.'); o.sortOrder = n; }
  if (!partial || b.feeEnabled !== undefined) { if (typeof b.feeEnabled !== 'boolean') throw bad('feeEnabled', 'وضعیت کارمزد نامعتبر است.'); o.feeEnabled = b.feeEnabled; }
  if (!partial || b.feePercent !== undefined) {
    const bps = percentToBps(b.feePercent === undefined ? 0 : b.feePercent);
    if (bps === null || bps > cfg.GATEWAY_MAX_FEE_PERCENT * 100) throw bad('feePercent', `درصد کارمزد باید بین ۰ و ${cfg.GATEWAY_MAX_FEE_PERCENT} با حداکثر دو رقم اعشار باشد.`);
    o.feeBps = bps;
  }
  return o;
}
// credentials: فقط کلیدهای تعریف‌شده در schema ارائه‌دهنده؛ مقدار خالی = «بدون تغییر»
function applyCredentials(g, credentials) {
  const p = registry.get(g.provider);
  const changed = [];
  for (const f of p.fields) {
    const raw = credentials && credentials[f.key];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const v = String(raw).trim();
    if (v.length > 300 || /[\r\n]/.test(v)) throw bad('credentials.' + f.key, `${f.label} نامعتبر است.`);
    if (f.pattern && !new RegExp(f.pattern).test(v)) throw bad('credentials.' + f.key, `${f.label} قالب درستی ندارد.`);
    if (f.secret) { g.secrets[f.key] = gcrypto.encrypt(v, g.id, f.key); g.hints = { ...(g.hints || {}), [f.key]: hint(v) }; }
    else g.settings = { ...(g.settings || {}), [f.key]: v };
    changed.push(f.key);
  }
  return changed;
}
const hasPending = (d, id) => d.payments.some((x) => x.gatewayId === id && PENDING.includes(x.status));

async function create(b, actorId) {
  const p = registry.get(b && b.provider); if (!p) throw bad('provider', 'ارائه‌دهنده نامعتبر است.');
  const common = parseCommon(b, false);
  return db.transaction(['gateways', 'audit_log'], (d) => {
    const t = nowIso();
    const g = { id: rid('gw'), provider: p.id, ...common, active: false, archived: false, secrets: {}, hints: {}, settings: {}, createdAt: t, updatedAt: t, createdBy: actorId, updatedBy: actorId };
    const fields = applyCredentials(g, b.credentials);
    d.gateways.push(g);
    audit.add(d, actorId, 'gateway.create', g.id, { provider: g.provider, mode: g.mode, feePercent: g.feeBps / 100, credentialFields: fields.join(',') });
    return view(g);
  });
}

async function update(id, b, actorId) {
  const common = parseCommon(b || {}, true);
  return db.transaction(['gateways', 'payments', 'audit_log'], (d) => {
    const g = d.gateways.find((x) => x.id === id && !x.archived); if (!g) throw new HttpError(404, 'GATEWAY_NOT_FOUND', 'درگاه پیدا نشد.');
    const critical = (common.mode && common.mode !== g.mode) || (b.credentials && Object.values(b.credentials).some((v) => v && String(v).trim()));
    if (critical && hasPending(d, g.id)) throw new HttpError(409, 'GATEWAY_BUSY', 'پرداخت‌های در حال انجام برای این درگاه وجود دارد؛ تغییر اعتبارنامه یا حالت پس از پایان آن‌ها (حداکثر چند دقیقه) ممکن است.');
    const before = { feePercent: g.feeBps / 100, feeEnabled: g.feeEnabled, mode: g.mode };
    Object.assign(g, common);
    const fields = applyCredentials(g, b.credentials);
    if (g.active && status({ ...g, active: false }) !== 'inactive') g.active = false; // ناقص شد ⇒ غیرفعال
    g.updatedAt = nowIso(); g.updatedBy = actorId;
    const changes = Object.keys(common).join(',');
    audit.add(d, actorId, 'gateway.update', g.id, { changed: changes, credentialFields: fields.join(','), feeBefore: before.feePercent, feeAfter: g.feeBps / 100, modeBefore: before.mode, modeAfter: g.mode });
    return view(g);
  });
}

async function setActive(id, active, actorId) {
  return db.transaction(['gateways', 'audit_log'], (d) => {
    const g = d.gateways.find((x) => x.id === id && !x.archived); if (!g) throw new HttpError(404, 'GATEWAY_NOT_FOUND', 'درگاه پیدا نشد.');
    if (active) {
      const st = status({ ...g, active: false });
      if (st === 'unsupported') throw new HttpError(409, 'GATEWAY_UNSUPPORTED', 'آداپتور این ارائه‌دهنده هنوز پیاده‌سازی نشده است؛ نمی‌تواند فعال شود.');
      if (st === 'needs_configuration') throw new HttpError(409, 'GATEWAY_INCOMPLETE', 'پیکربندی ناقص است: ' + missingFields(g).join('، '));
    }
    g.active = !!active; g.updatedAt = nowIso(); g.updatedBy = actorId;
    audit.add(d, actorId, active ? 'gateway.activate' : 'gateway.deactivate', g.id, {});
    return view(g);
  });
}

// حذف امن = آرشیو (soft delete). سفارش‌ها/پرداخت‌های قدیمی همچنان به این رکورد و snapshotشان ارجاع دارند.
async function archive(id, actorId) {
  return db.transaction(['gateways', 'payments', 'audit_log'], (d) => {
    const g = d.gateways.find((x) => x.id === id && !x.archived); if (!g) throw new HttpError(404, 'GATEWAY_NOT_FOUND', 'درگاه پیدا نشد.');
    if (hasPending(d, g.id)) throw new HttpError(409, 'GATEWAY_BUSY', 'پرداخت‌های در حال انجام وجود دارد؛ کمی بعد دوباره تلاش کنید.');
    g.active = false; g.archived = true; g.archivedAt = nowIso(); g.updatedAt = g.archivedAt; g.updatedBy = actorId;
    audit.add(d, actorId, 'gateway.archive', g.id, {});
    return { archived: true };
  });
}

// اعتبارنامه رمزگشایی‌شده فقط برای آداپتور (هرگز به API/لاگ نمی‌رود)
function runtime(gatewayId) {
  const g = db.peek('gateways').find((x) => x.id === gatewayId);
  if (!g) throw new HttpError(404, 'GATEWAY_NOT_FOUND', 'درگاه پیدا نشد.');
  const p = registry.get(g.provider); if (!p || !p.adapter) throw new HttpError(409, 'GATEWAY_UNSUPPORTED', 'درگاه پشتیبانی نمی‌شود.');
  const credentials = {};
  for (const f of p.fields) credentials[f.key] = f.secret ? (g.secrets[f.key] ? gcrypto.decrypt(g.secrets[f.key], g.id, f.key) : '') : ((g.settings && g.settings[f.key]) || '');
  return { gateway: g, provider: p, adapter: p.adapter, credentials };
}

// فقط درگاه‌های فعال + پشتیبانی‌شده + کامل + غیرآرشیو؛ بدون هیچ اطلاعات محرمانه
function publicList() {
  return db.peek('gateways').filter((g) => status(g) === 'active').sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt)).map((g) => {
    const p = registry.get(g.provider);
    return { id: g.id, provider: g.provider, displayName: g.displayName, description: g.description || '', kind: p.kind, feePercent: g.feeEnabled ? g.feeBps / 100 : 0, feeEnabled: g.feeEnabled && g.feeBps > 0, mode: g.mode === 'sandbox' ? 'sandbox' : 'production' };
  });
}
const effectiveFeeBps = (g) => (g.feeEnabled ? g.feeBps : 0);

module.exports = { view, status, create, update, setActive, archive, runtime, publicList, effectiveFeeBps, missingFields };
