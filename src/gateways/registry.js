'use strict';
/*
  رجیستری ارائه‌دهندگان. فقط ارائه‌دهنده‌ای که «آداپتور واقعی» دارد (adapter != null) می‌تواند فعال شود و پرداخت بگیرد.
  افزودن ارائه‌دهنده جدید: docs/GATEWAY_PROVIDER_DEVELOPMENT.md
*/
const zarinpal = require('./zarinpal');

const PROVIDERS = {
  zarinpal: {
    id: 'zarinpal', name: 'زرین‌پال', kind: 'redirect', adapter: zarinpal, minAmountToman: 1000, modes: ['sandbox', 'production'],
    fields: [{ key: 'merchantId', label: 'مرچنت‌کد (Merchant ID)', secret: true, required: true, pattern: '^[0-9a-fA-F-]{36}$', help: 'کد ۳۶ حرفی مرچنت از پنل زرین‌پال (بخش درگاه پرداخت).' }],
  },
  // ----- ارائه‌دهندگانِ بدون آداپتور: در فهرست دیده می‌شوند ولی «پشتیبانی‌نشده» هستند و پرداخت نمی‌گیرند -----
  saman_payment: { id: 'saman_payment', name: 'پرداخت سامان', kind: 'redirect', adapter: null, modes: ['sandbox', 'production'], fields: [] },
  saman_bank: { id: 'saman_bank', name: 'بانک سامان', kind: 'redirect', adapter: null, modes: ['sandbox', 'production'], fields: [] },
  torob_pay: { id: 'torob_pay', name: 'ترب‌پی', kind: 'bnpl', adapter: null, modes: ['sandbox', 'production'], fields: [] },
  snapp_pay: { id: 'snapp_pay', name: 'اسنپ‌پی', kind: 'bnpl', adapter: null, modes: ['sandbox', 'production'], fields: [] },
};
const get = (id) => PROVIDERS[id] || null;
const catalog = () => Object.values(PROVIDERS).map((p) => ({ id: p.id, name: p.name, kind: p.kind, supported: !!p.adapter, modes: p.modes, fields: p.fields.map((f) => ({ key: f.key, label: f.label, secret: !!f.secret, required: !!f.required, help: f.help || '' })) }));
module.exports = { PROVIDERS, get, catalog };
