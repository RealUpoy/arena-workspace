'use strict';
// اعتبارسنجی «ورودی کاربر» در سرور. خروجی همیشه مقدارهای تمیزشده است یا HttpError(400) با جزئیات فیلدها.
const { HttpError } = require('./errors');
const { digits, fa } = require('./util');

const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const SLUG = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;
// فقط همین مسیرهای نسبی مجازند (جلوگیری از path traversal)
const IMG_PATH = /^(?:uploads\/products\/[A-Za-z0-9]{8,64}\.(?:jpe?g|png|webp)|assets\/images\/(?:products|placeholders)\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.(?:jpe?g|png|webp|svg))$/;

function normPhone(raw) {
  let s = digits(raw).replace(/[\s\-()]/g, '');
  if (s.startsWith('+98')) s = '0' + s.slice(3);
  else if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (/^98\d{10}$/.test(s)) s = '0' + s.slice(2);
  return /^09\d{9}$/.test(s) ? s : null;
}

class V {
  constructor(src, partial = false) {
    this.s = src && typeof src === 'object' && !Array.isArray(src) ? src : {};
    this.partial = partial; this.e = {}; this.o = {};
  }
  has(k) { return Object.prototype.hasOwnProperty.call(this.s, k) && this.s[k] !== undefined; }
  err(k, m) { this.e[k] = m; return this; }
  missing(k, req, label) {
    const empty = !this.has(k) || this.s[k] === null || this.s[k] === '';
    if (!empty) return false;
    if (req && !this.partial) this.err(k, `${label} الزامی است`);
    else if (this.has(k) && this.s[k] === '') this.o[k] = '';
    return true;
  }
  str(k, { min = 0, max = 200, req = true, label = k, pattern, pmsg, single = false } = {}) {
    if (this.missing(k, req, label)) return this;
    let v = this.s[k];
    if (typeof v !== 'string') return this.err(k, `${label} نامعتبر است`);
    v = v.normalize('NFC').trim();
    if (single) v = v.replace(/\s+/g, ' ');
    if (CTRL.test(v)) return this.err(k, `${label} نامعتبر است`);
    if (v.length < min || v.length > max) return this.err(k, `${label} باید بین ${min} تا ${max} کاراکتر باشد`);
    if (pattern && !pattern.test(v)) return this.err(k, pmsg || `${label} نامعتبر است`);
    this.o[k] = v; return this;
  }
  int(k, { min = 0, max = 1e12, req = true, label = k } = {}) {
    if (this.missing(k, req, label)) return this;
    let v = this.s[k];
    if (typeof v === 'string' && /^-?\d+$/.test(digits(v).trim())) v = Number(digits(v).trim());
    if (!Number.isInteger(v) || v < min || v > max) return this.err(k, `${label} باید عدد صحیح بین ${min} تا ${max} باشد`);
    this.o[k] = v; return this;
  }
  bool(k, { req = false, label = k } = {}) {
    if (this.missing(k, req, label)) return this;
    const v = this.s[k];
    if (v === true || v === 'true') this.o[k] = true;
    else if (v === false || v === 'false') this.o[k] = false;
    else this.err(k, `${label} باید بله/خیر باشد`);
    return this;
  }
  oneOf(k, list, { req = true, label = k } = {}) {
    if (this.missing(k, req, label)) return this;
    if (!list.includes(this.s[k])) return this.err(k, `${label} نامعتبر است`);
    this.o[k] = this.s[k]; return this;
  }
  strList(k, { max = 8, pattern, label = k } = {}) {
    if (!this.has(k)) return this;
    const v = this.s[k];
    if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || (pattern && !pattern.test(x)))) return this.err(k, `${label} نامعتبر است`);
    this.o[k] = [...new Set(v)]; return this;
  }
  done() {
    if (Object.keys(this.e).length) throw new HttpError(400, 'VALIDATION', 'داده‌های ارسالی نامعتبر است.', this.e);
    return this.o;
  }
}

function passwordRules(v, pw) {
  if (typeof pw !== 'string') return v.err('password', 'رمز عبور الزامی است');
  if (pw.length < 8 || pw.length > 64) return v.err('password', 'رمز عبور باید ۸ تا ۶۴ کاراکتر باشد');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return v.err('password', 'رمز عبور باید حداقل یک حرف انگلیسی و یک عدد داشته باشد');
  if (Buffer.byteLength(pw) > 72) return v.err('password', 'رمز عبور بیش از حد طولانی است');
  v.o.password = pw; return v;
}

function parseRegister(b) {
  const v = new V(b);
  v.str('name', { min: 2, max: 60, label: 'نام', single: true })
    .str('email', { max: 254, label: 'ایمیل', pattern: EMAIL, pmsg: 'ایمیل نامعتبر است' })
    .str('phone', { max: 20, label: 'شماره موبایل' });
  passwordRules(v, b && b.password);
  if (v.o.phone !== undefined) { const p = normPhone(v.o.phone); if (!p) v.err('phone', 'شماره موبایل نامعتبر است (مثال: 09123456789)'); else v.o.phone = p; }
  if (v.o.email) v.o.email = v.o.email.toLowerCase();
  if (v.o.password && v.o.email && v.o.password.toLowerCase() === v.o.email) v.err('password', 'رمز عبور نباید با ایمیل یکسان باشد');
  return v.done();
}

function parseLogin(b) {
  const v = new V(b);
  v.str('identifier', { max: 254, label: 'ایمیل یا شماره موبایل' });
  if (!b || typeof b.password !== 'string' || b.password.length === 0 || b.password.length > 128) v.err('password', 'رمز عبور الزامی است');
  const o = v.done();
  const id = o.identifier;
  return { identifier: id.includes('@') ? id.toLowerCase() : (normPhone(id) || id), password: b.password };
}

function parseProfile(b) {
  const v = new V(b, true);
  v.str('name', { min: 2, max: 60, label: 'نام', single: true })
    .str('phone', { max: 20, label: 'شماره موبایل' })
    .str('contactPhone', { req: false, max: 20, label: 'شماره تماس' })
    .str('city', { req: false, max: 60, label: 'شهر', single: true })
    .str('address', { req: false, max: 300, label: 'آدرس' })
    .str('postalCode', { req: false, max: 10, label: 'کد پستی' });
  const o = v.done();
  if (o.phone !== undefined) { const p = normPhone(o.phone); if (!p) throw new HttpError(400, 'VALIDATION', 'داده‌های ارسالی نامعتبر است.', { phone: 'شماره موبایل نامعتبر است' }); o.phone = p; }
  if (o.contactPhone) { const cp = normPhone(o.contactPhone); if (!cp) throw new HttpError(400, 'VALIDATION', 'داده‌های ارسالی نامعتبر است.', { contactPhone: 'شماره موبایل نامعتبر است (مثال: 09123456789)' }); o.contactPhone = cp; }
  if (o.postalCode) { const pc = digits(o.postalCode); if (!/^\d{10}$/.test(pc)) throw new HttpError(400, 'VALIDATION', 'داده‌های ارسالی نامعتبر است.', { postalCode: 'کد پستی باید ۱۰ رقم باشد' }); o.postalCode = pc; }
  if (!Object.keys(o).length) throw new HttpError(400, 'VALIDATION', 'هیچ فیلدی برای ویرایش ارسال نشده است.');
  return o;
}

function parsePasswordChange(b) {
  const v = new V({});
  if (!b || typeof b.currentPassword !== 'string' || !b.currentPassword || b.currentPassword.length > 128) v.err('currentPassword', 'رمز فعلی الزامی است');
  passwordRules(v, b && b.newPassword);
  if (v.o.password !== undefined) { v.o.newPassword = v.o.password; delete v.o.password; }
  if (v.e.password) { v.e.newPassword = v.e.password; delete v.e.password; }
  const o = v.done();
  return { currentPassword: b.currentPassword, newPassword: o.newPassword };
}

function parseProduct(b, partial = false) {
  const v = new V(b, partial);
  v.str('name', { min: 2, max: 120, label: 'نام محصول', single: true })
    .str('slug', { req: false, max: 80, label: 'نامک (slug)', pattern: SLUG, pmsg: 'نامک فقط حروف، عدد و خط تیره دارد' })
    .str('description', { req: false, max: 3000, label: 'توضیحات' })
    .str('categoryId', { max: 64, label: 'دسته‌بندی' })
    .int('price', { min: 0, max: 10_000_000_000, label: 'قیمت' })
    .int('discountPercent', { req: false, min: 0, max: 90, label: 'درصد تخفیف' })
    .int('stock', { min: 0, max: 1_000_000, label: 'موجودی' })
    .bool('active', { label: 'وضعیت' }).bool('featured', { label: 'ویژه' })
    .str('image', { req: false, max: 200, label: 'تصویر', pattern: IMG_PATH, pmsg: 'مسیر تصویر نامعتبر است' })
    .strList('gallery', { max: 8, pattern: IMG_PATH, label: 'گالری' });
  const out = v.done();
  if (b && b.commissionPercent !== undefined) { // کمیسیون هر محصول (درصد، تا ۲ رقم اعشار، ۰ تا ۵۰)
    const bps = require('./gateways/currency').percentToBps(b.commissionPercent);
    if (bps === null || bps > 5000) throw new HttpError(400, 'VALIDATION', 'درصد کمیسیون باید بین ۰ و ۵۰ (حداکثر دو رقم اعشار) باشد.', { commissionPercent: 'نامعتبر' });
    out.commissionBps = bps;
  }
  return out;
}

function parseCategory(b, partial = false) {
  return new V(b, partial)
    .str('name', { min: 2, max: 60, label: 'نام دسته', single: true })
    .str('slug', { req: false, max: 60, label: 'نامک', pattern: SLUG })
    .done();
}

function parseItems(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 50) throw new HttpError(400, 'VALIDATION', 'سبد خرید خالی یا نامعتبر است.', { items: 'سبد نامعتبر است' });
  return raw.map((it) => {
    if (!it || typeof it.productId !== 'string' || it.productId.length > 64 || !Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 99) {
      throw new HttpError(400, 'VALIDATION', 'آیتم سبد خرید نامعتبر است.', { items: 'آیتم نامعتبر' });
    }
    return { productId: it.productId, quantity: it.quantity };
  });
}

function parseCheckout(b) {
  const items = parseItems(b && b.items);
  const v = new V(b);
  v.str('shippingMethod', { max: 40, label: 'روش ارسال' })
    .str('paymentMethod', { max: 40, label: 'روش پرداخت' })
    .str('note', { req: false, max: 300, label: 'توضیحات سفارش' })
    .str('requestId', { req: false, max: 64, label: 'شناسه درخواست', pattern: /^[A-Za-z0-9_-]+$/ });
  if (!b || b.acceptTerms !== true) v.err('acceptTerms', 'پذیرش قوانین و مقررات الزامی است');
  const a = new V(b && b.address);
  a.str('fullName', { min: 2, max: 80, label: 'نام و نام خانوادگی', single: true })
    .str('phone', { max: 20, label: 'شماره موبایل' })
    .str('province', { req: false, max: 60, label: 'استان', single: true })
    .str('city', { min: 2, max: 60, label: 'شهر', single: true })
    .str('address', { min: 8, max: 300, label: 'آدرس' })
    .str('postalCode', { max: 10, label: 'کد پستی' });
  if (a.o.phone) { const p = normPhone(a.o.phone); if (!p) a.err('phone', 'شماره موبایل نامعتبر است'); else a.o.phone = p; }
  if (a.o.postalCode) { const pc = digits(a.o.postalCode); if (!/^\d{10}$/.test(pc)) a.err('postalCode', 'کد پستی باید ۱۰ رقم باشد'); else a.o.postalCode = pc; }
  const errors = { ...v.e, ...Object.fromEntries(Object.entries(a.e).map(([k, m]) => ['address.' + k, m])) };
  if (Object.keys(errors).length) throw new HttpError(400, 'VALIDATION', 'اطلاعات سفارش کامل یا معتبر نیست.', errors);
  return { items, address: a.o, ...v.o };
}

function parseSettings(b) {
  const v = new V(b);
  v.str('storeName', { min: 2, max: 80, label: 'نام فروشگاه', single: true })
    .int('freeShippingThreshold', { min: 0, max: 10_000_000_000, label: 'حد ارسال رایگان' })
    .str('termsText', { req: false, max: 500, label: 'متن قوانین' });
  const raw = b && b.shippingMethods;
  const methods = [];
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 6) v.err('shippingMethods', 'حداقل ۱ و حداکثر ۶ روش ارسال لازم است');
  else raw.forEach((m, i) => {
    const mv = new V(m);
    mv.str('id', { max: 30, label: 'شناسه', pattern: /^[a-z0-9_-]+$/ }).str('name', { min: 2, max: 60, label: 'نام' })
      .int('cost', { min: 0, max: 100_000_000, label: 'هزینه' }).str('etaDays', { req: false, max: 40, label: 'زمان تحویل' }).bool('enabled', { req: true });
    if (Object.keys(mv.e).length) v.err('shippingMethods.' + i, Object.values(mv.e).join('، ')); else methods.push(mv.o);
  });
  const o = v.done();
  if (!methods.some((m) => m.enabled)) throw new HttpError(400, 'VALIDATION', 'حداقل یک روش ارسال باید فعال باشد.');
  if (new Set(methods.map((m) => m.id)).size !== methods.length) throw new HttpError(400, 'VALIDATION', 'شناسه روش‌های ارسال تکراری است.');
  return { ...o, shippingMethods: methods.map((m) => ({ etaDays: '', ...m })) };
}

// کوئری‌های GET نرم‌گیرانه‌اند: مقدار نامعتبر نادیده گرفته یا محدود می‌شود
const toInt = (v, d, min, max) => { const n = Number(digits(v ?? '')); return Number.isInteger(n) && v !== undefined && v !== '' ? Math.min(max, Math.max(min, n)) : d; };
const flag = (v) => v === '1' || v === 'true';
function parsePage(q, maxLimit = 48, defLimit = 12) {
  return { page: toInt(q.page, 1, 1, 100000), limit: toInt(q.limit, defLimit, 1, maxLimit) };
}
function parseProductQuery(q) {
  const sorts = ['newest', 'popular', 'price_asc', 'price_desc', 'discount'];
  const n = (v) => (v !== undefined && v !== '' && Number.isFinite(Number(digits(v))) ? Math.max(0, Math.floor(Number(digits(v)))) : null);
  return {
    ...parsePage(q, 48, 12),
    search: typeof q.search === 'string' ? fa(q.search).slice(0, 80) : '',
    category: typeof q.category === 'string' ? q.category.slice(0, 64) : '',
    minPrice: n(q.minPrice), maxPrice: n(q.maxPrice),
    sort: sorts.includes(q.sort) ? q.sort : 'newest',
    featured: flag(q.featured), discounted: flag(q.discounted), inStock: flag(q.inStock),
  };
}

module.exports = {
  normPhone, EMAIL, IMG_PATH, parseRegister, parseLogin, parseProfile, parsePasswordChange, parseProduct, parseCategory,
  parseItems, parseCheckout, parseSettings, parsePage, parseProductQuery, toInt,
};
