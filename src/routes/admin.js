'use strict';
// پنل ادمین: محصولات، دسته‌بندی‌ها، آپلود تصویر، تنظیمات، آمار. فقط owner/admin.
const router = require('express').Router();
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const images = require('../services/images');
const cfg = require('../config');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { rid, nowIso, paginate, fa, slugify, uniqueSlug } = require('../util');
const { publicProduct } = require('../pricing');
const { feeAmount } = require('../gateways/currency');
const { parseProduct, parseCategory, parsePage, parseSettings } = require('../input');

router.use(requireAuth, requireRole('owner', 'admin'));
const ownerOnly = requireRole('owner');
const NO_IMAGE = 'assets/images/placeholders/no-image.svg';
const needConfirm = (req) => { if (req.query.confirm !== 'yes') throw new HttpError(400, 'CONFIRM_REQUIRED', 'برای عملیات حذف باید تأیید صریح (confirm=yes) ارسال شود.'); };

/*
  ============================================================================
  PRODUCT IMAGE UPLOAD  (آپلود تصویر محصول)
  ============================================================================
  تصاویر آپلودشده از پنل ادمین در این پوشه ذخیره می‌شوند:
      E:\CLAUDE WEB\uploads\products

  افزودن دستی تصویر:
   1. فایل را در همان پوشه uploads\products کپی کنید (نام فقط حروف انگلیسی/عدد، ۸ تا ۶۴ کاراکتر، پسوند jpg/png/webp،
      مثلاً  a1b2c3d4e5f6.jpg).
   2. در پنل ادمین، محصول را ویرایش کنید یا مسیر نسبی را در فیلد image ذخیره کنید:
      uploads/products/a1b2c3d4e5f6.jpg
   3. مسیر باید «نسبی» و از الگوی مجاز باشد؛ مسیر دلخواه ویندوز (C:\... یا ..\) پذیرفته نمی‌شود.

  امنیت: مرورگر هرگز مستقیم روی دیسک نمی‌نویسد. سرور نوع واقعی فایل را از «بایت‌های ابتدایی» تشخیص می‌دهد
  (نه از پسوند یا Content-Type ارسالی)، نام تصادفی می‌سازد و با flag 'wx' (فقط فایل جدید) می‌نویسد.
  ============================================================================
*/
function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' };
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: cfg.MAX_UPLOAD_BYTES, files: 1, fields: 3, parts: 6 } });

router.post('/uploads/product-image', upload.single('image'), ah(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'NO_FILE', 'فایل تصویر ارسال نشده است (فیلد image).');
  const t = sniffImage(req.file.buffer);
  if (!t) throw new HttpError(415, 'BAD_IMAGE', 'فقط تصویر JPEG، PNG یا WebP معتبر پذیرفته می‌شود.');
  if (req.file.mimetype !== t.mime && !(t.mime === 'image/jpeg' && req.file.mimetype === 'image/jpg')) throw new HttpError(415, 'BAD_IMAGE', 'نوع فایل با محتوای آن همخوانی ندارد.');
  const dim = images.checkDimensions(req.file.buffer); // محافظ decompression-bomb حتی بدون sharp
  if (!dim.ok) throw new HttpError(415, 'BAD_IMAGE', dim.reason);
  const name = `${crypto.randomBytes(16).toString('hex')}.${t.ext}`;
  await fsp.mkdir(cfg.UPLOAD_DIR, { recursive: true });
  let out;
  try { out = await images.sanitizeOriginal(req.file.buffer, t.ext); } catch { throw new HttpError(415, 'BAD_IMAGE', 'تصویر قابل پردازش نیست (فایل خراب یا نامعتبر).'); }
  await fsp.writeFile(path.join(cfg.UPLOAD_DIR, name), out.buffer, { flag: 'wx' });
  if (out.optimized) images.scheduleVariants(out.buffer, name); // پس‌زمینه؛ پاسخ آپلود منتظر نمی‌ماند
  ok(res, { path: `uploads/products/${name}`, url: `/uploads/products/${name}`, width: dim.w, height: dim.h, optimized: out.optimized }, 201);
}));

// مسیر تصویر باید واقعاً روی دیسک وجود داشته باشد (به فایل ناموجود ارجاع نمی‌دهیم)
function imageFile(rel) {
  if (rel.startsWith('uploads/products/')) return path.join(cfg.UPLOAD_DIR, rel.slice('uploads/products/'.length));
  return path.join(cfg.ROOT, ...rel.split('/'));
}
async function assertImages(paths) {
  for (const rel of paths) {
    try { await fsp.access(imageFile(rel)); } catch { throw new HttpError(400, 'IMAGE_MISSING', `فایل تصویر پیدا نشد: ${rel}`, { image: 'فایل وجود ندارد' }); }
  }
}

// فایل‌های آپلودی که دیگر هیچ محصولی به آن‌ها ارجاع نمی‌دهد پاک می‌شوند (تصاویر نمونه/placeholder هرگز پاک نمی‌شوند)
async function releaseFiles(paths) {
  const still = new Set(db.peek('products').flatMap((p) => [p.image, ...p.gallery]));
  for (const rel of paths) {
    if (typeof rel === 'string' && rel.startsWith('uploads/products/') && !still.has(rel)) { await fsp.unlink(imageFile(rel)).catch(() => {}); await images.removeVariants(rel); }
  }
}
// حذف تصویری که تازه آپلود شده ولی ذخیره نشده (مثلاً کاربر پنجره را بسته). فقط اگر هیچ محصولی از آن استفاده نکند.
router.delete('/uploads/product-image', ah(async (req, res) => {
  const rel = String(req.query.path || '');
  if (!/^uploads\/products\/[A-Za-z0-9]{8,64}\.(?:jpe?g|png|webp)$/.test(rel)) throw new HttpError(400, 'VALIDATION', 'مسیر تصویر نامعتبر است.');
  await releaseFiles([rel]);
  ok(res, { released: rel });
}));

// ---------------- محصولات ----------------
// نمای مدیر محصول: کمیسیون و مبلغ محاسبه‌شده روی قیمت نهایی (فقط نمایش؛ محاسبه واقعی سمت سرور هنگام checkout)
const withCommission = (pub, raw) => ({ ...pub, commissionPercent: (raw.commissionBps || 0) / 100, commissionAmount: feeAmount(pub.finalPrice, raw.commissionBps || 0) });
router.get('/products', (req, res) => {
  const { page, limit } = parsePage(req.query, 100, 20);
  const cats = new Map(db.peek('categories').map((c) => [c.id, c]));
  const search = typeof req.query.search === 'string' ? fa(req.query.search).slice(0, 80) : '';
  const { categoryId, status } = req.query;
  let list = db.peek('products').filter((p) => (!search || fa(p.name).includes(search)) && (!categoryId || p.categoryId === categoryId));
  if (status === 'active') list = list.filter((p) => p.active);
  else if (status === 'inactive') list = list.filter((p) => !p.active);
  else if (status === 'out_of_stock') list = list.filter((p) => p.stock === 0);
  else if (status === 'low_stock') list = list.filter((p) => p.stock > 0 && p.stock <= 5);
  const keys = { name: (p) => fa(p.name), price: (p) => p.price, stock: (p) => p.stock, createdAt: (p) => p.createdAt, sold: (p) => p.soldCount || 0 };
  const key = keys[req.query.sort] || keys.createdAt;
  const dir = req.query.dir === 'asc' ? 1 : -1;
  list = list.map((p) => withCommission({ ...publicProduct(p, cats), updatedAt: p.updatedAt || null }, p))
    .sort((a, b) => { const x = key(a), y = key(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
  ok(res, paginate(list, page, limit));
});

router.post('/products', ah(async (req, res) => {
  const input = parseProduct(req.body, false);
  await assertImages([input.image || NO_IMAGE, ...(input.gallery || [])]);
  const product = await db.transaction(['products', 'categories'], (d) => {
    if (!d.categories.some((c) => c.id === input.categoryId)) throw new HttpError(400, 'VALIDATION', 'دسته‌بندی نامعتبر است.', { categoryId: 'دسته‌بندی وجود ندارد' });
    const t = nowIso();
    const id = rid('p');
    let slug = input.slug || slugify(input.name) || id;
    if (input.slug && d.products.some((p) => p.slug === slug)) throw new HttpError(409, 'DUPLICATE', 'این نامک قبلاً استفاده شده است.', { slug: 'تکراری است' });
    slug = uniqueSlug(slug, d.products);
    const p = {
      id, slug, name: input.name, description: input.description || '', categoryId: input.categoryId, price: input.price,
      discountPercent: input.discountPercent ?? 0, stock: input.stock, image: input.image || NO_IMAGE, gallery: input.gallery || [],
      active: input.active ?? true, featured: input.featured ?? false, soldCount: 0, commissionBps: input.commissionBps ?? 0, createdAt: t, updatedAt: t,
    };
    d.products.push(p);
    return p;
  });
  ok(res, withCommission(publicProduct(product, new Map(db.peek('categories').map((c) => [c.id, c]))), product), 201);
}));

// ویرایش جزئی: هر زیرمجموعه‌ای از فیلدها (قیمت، تخفیف، موجودی، دسته، وضعیت، تصویر، ...)
router.patch('/products/:id', ah(async (req, res) => {
  const patch = parseProduct(req.body, true);
  if (!Object.keys(patch).length) throw new HttpError(400, 'VALIDATION', 'هیچ فیلدی برای ویرایش ارسال نشده است.');
  await assertImages([...(patch.image ? [patch.image] : []), ...(patch.gallery || [])]);
  let oldFiles = [];
  const product = await db.transaction(['products', 'categories'], (d) => {
    const p = d.products.find((x) => x.id === req.params.id);
    if (!p) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'محصول پیدا نشد.');
    oldFiles = [p.image, ...p.gallery];
    if (patch.categoryId && !d.categories.some((c) => c.id === patch.categoryId)) throw new HttpError(400, 'VALIDATION', 'دسته‌بندی نامعتبر است.', { categoryId: 'دسته‌بندی وجود ندارد' });
    if (patch.slug && d.products.some((x) => x.id !== p.id && x.slug === patch.slug)) throw new HttpError(409, 'DUPLICATE', 'این نامک قبلاً استفاده شده است.', { slug: 'تکراری است' });
    if (patch.slug === '') delete patch.slug;
    if (patch.image === '') patch.image = NO_IMAGE;
    Object.assign(p, patch, { updatedAt: nowIso() });
    return p;
  });
  await releaseFiles(oldFiles); // تصویرهای جایگزین‌شده/حذف‌شده‌ی آپلودی پاک می‌شوند
  ok(res, withCommission(publicProduct(product, new Map(db.peek('categories').map((c) => [c.id, c]))), product));
}));

router.delete('/products/:id', ah(async (req, res) => {
  needConfirm(req);
  const removed = await db.transaction(['products'], (d) => {
    const i = d.products.findIndex((x) => x.id === req.params.id);
    if (i < 0) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'محصول پیدا نشد.');
    return d.products.splice(i, 1)[0];
  }, { backup: ['products'], label: 'before-delete-product' }); // پشتیبان خودکار قبل از حذف
  await releaseFiles([removed.image, ...removed.gallery]);
  ok(res, { deleted: removed.id });
}));

// ---------------- دسته‌بندی‌ها ----------------
router.post('/categories', ah(async (req, res) => {
  const input = parseCategory(req.body);
  const c = await db.transaction(['categories'], (d) => {
    const slug = uniqueSlug(input.slug || slugify(input.name) || rid('c'), d.categories);
    const cat = { id: rid('cat'), name: input.name, slug, sortOrder: d.categories.length + 1 };
    d.categories.push(cat);
    return cat;
  });
  ok(res, c, 201);
}));

router.patch('/categories/:id', ah(async (req, res) => {
  const patch = parseCategory(req.body, true);
  const c = await db.transaction(['categories'], (d) => {
    const cat = d.categories.find((x) => x.id === req.params.id);
    if (!cat) throw new HttpError(404, 'NOT_FOUND', 'دسته‌بندی پیدا نشد.');
    if (patch.slug && d.categories.some((x) => x.id !== cat.id && x.slug === patch.slug)) throw new HttpError(409, 'DUPLICATE', 'این نامک قبلاً استفاده شده است.');
    if (patch.slug === '') delete patch.slug;
    Object.assign(cat, patch);
    return cat;
  });
  ok(res, c);
}));

router.delete('/categories/:id', ah(async (req, res) => {
  needConfirm(req);
  await db.transaction(['categories', 'products'], (d) => {
    if (d.products.some((p) => p.categoryId === req.params.id)) throw new HttpError(409, 'IN_USE', 'ابتدا محصولات این دسته را به دسته دیگری منتقل کنید.');
    const i = d.categories.findIndex((x) => x.id === req.params.id);
    if (i < 0) throw new HttpError(404, 'NOT_FOUND', 'دسته‌بندی پیدا نشد.');
    d.categories.splice(i, 1);
  }, { backup: ['categories'], label: 'before-delete-category' });
  ok(res, { deleted: req.params.id });
}));

// ---------------- تنظیمات (فقط owner) ----------------
router.get('/settings', ownerOnly, (req, res) => ok(res, db.get('settings')));
router.put('/settings', ownerOnly, ah(async (req, res) => {
  const input = parseSettings(req.body);
  const s = await db.transaction(['settings'], (d) => { d.settings = { ...d.settings, ...input, currency: d.settings.currency }; return d.settings; }, { backup: ['settings'], label: 'before-settings' });
  ok(res, s);
}));

// ---------------- آمار ساده ----------------
router.get('/stats', (req, res) => {
  const products = db.peek('products'); const orders = db.peek('orders');
  const out = {
    products: { total: products.length, active: products.filter((p) => p.active).length, outOfStock: products.filter((p) => p.stock === 0).length, lowStock: products.filter((p) => p.stock > 0 && p.stock <= 5).length },
    orders: { total: orders.length, pending: orders.filter((o) => o.status === 'pending').length, processing: orders.filter((o) => o.status === 'processing').length },
  };
  if (req.user.role === 'owner') {
    out.users = { total: db.peek('users').length, customers: db.peek('users').filter((u) => u.role === 'customer').length };
    // فقط سفارش‌هایی که پرداختشان «به‌صورت تأییدشده» paid شده‌اند؛ تا اتصال درگاه واقعی این عدد صفر است
    out.revenue = { paid: orders.filter((o) => o.paymentStatus === 'paid').reduce((s, o) => s + o.total, 0), allOrdersValue: orders.filter((o) => !['cancelled', 'unavailable'].includes(o.status)).reduce((s, o) => s + o.total, 0) };
  }
  ok(res, out);
});

module.exports = router;
