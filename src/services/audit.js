'use strict';
// گزارش حسابرسی: هر اقدام حساس مدیریتی/مالی ثبت می‌شود. هرگز OTP، رمز یا توکن در meta نگذارید.
const db = require('../db');
const { rid, nowIso } = require('../util');
const MAX = 20000;
const SECRET_KEY = /pass|otp|token|secret|hash|code/i;

function clean(meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta || {})) {
    if (SECRET_KEY.test(k)) continue;
    out[k] = typeof v === 'string' ? v.slice(0, 300) : v;
  }
  return out;
}

// داخل یک تراکنش موجود: audit.add(draft, ...)؛ مستقل: await audit.log(...)
function add(draft, actorId, action, targetId, meta) {
  draft.audit_log.push({ id: rid('a'), at: nowIso(), actorId: actorId || null, action, targetId: targetId || null, meta: clean(meta) });
  if (draft.audit_log.length > MAX) draft.audit_log.splice(0, draft.audit_log.length - MAX);
}
const log = (actorId, action, targetId, meta) => db.transaction(['audit_log'], (d) => add(d, actorId, action, targetId, meta));

module.exports = { add, log };
