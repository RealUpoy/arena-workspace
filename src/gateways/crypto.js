'use strict';
/*
  رمزنگاری اعتبارنامه درگاه‌ها: AES-256-GCM (رمزنگاری احرازشده). کلید اصلی فقط از env (GATEWAY_ENCRYPTION_KEY).
  AAD = «شناسه درگاه:نام فیلد» ⇒ مقدار رمزشده یک فیلد/درگاه را نمی‌توان در جای دیگر کپی کرد.
  قالب: v1.<iv>.<tag>.<ciphertext> (base64url). مقدار خام هرگز ذخیره/لاگ/ارسال نمی‌شود.
  تولید کلید: openssl rand -base64 48
*/
const crypto = require('crypto');
const cfg = require('../config');
const { HttpError } = require('../errors');

function key() {
  const k = cfg.GATEWAY_ENCRYPTION_KEY;
  if (!k || k.length < 32) throw new HttpError(503, 'GATEWAY_KEY_MISSING', 'کلید رمزنگاری درگاه‌ها (GATEWAY_ENCRYPTION_KEY، حداقل ۳۲ کاراکتر) در تنظیمات سرور وارد نشده است.');
  return crypto.createHash('sha256').update('zenithx-gateway-v1|' + k).digest();
}
const b64 = (b) => b.toString('base64url');
function encrypt(plain, gatewayId, field) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  c.setAAD(Buffer.from(`${gatewayId}:${field}`));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', b64(iv), b64(c.getAuthTag()), b64(ct)].join('.');
}
function decrypt(blob, gatewayId, field) {
  const [v, iv, tag, ct] = String(blob).split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('GATEWAY_SECRET_CORRUPT');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAAD(Buffer.from(`${gatewayId}:${field}`)); d.setAuthTag(Buffer.from(tag, 'base64url'));
  try { return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8'); } catch { throw new Error('GATEWAY_SECRET_UNREADABLE'); } // کلید عوض شده یا داده دستکاری شده
}
module.exports = { encrypt, decrypt };
