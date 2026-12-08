'use strict';
/*
  بهینه‌سازی تصویر. کتابخانه: sharp (اختیاری؛ در optionalDependencies). اگر نصب نباشد: اعتبارسنجی کامل ادامه دارد ولی
  تصویر «همان‌طور که هست» ذخیره می‌شود و هیچ نسخه بهینه‌ای ساخته نمی‌شود (هشدار یک‌بار در لاگ).
  ⚠ در محیط توسعه اینترنت نبود؛ sharp نصب/اجرا نشد. منطق با «sharp جعلی» تست شده (نام‌گذاری/صف/manifest/خطا)، نه کیفیت واقعی تصویر.

  با sharp:
   • تصویر اصلی «دوباره‌کدگذاری» می‌شود (حداکثر ۲۴۰۰px، بدون EXIF/GPS، چرخش طبق EXIF اعمال می‌شود). این هم متادیتا را پاک می‌کند
     و هم هر محتوای اضافه/polyglot انتهای فایل را حذف می‌کند.
   • نسخه‌های واکنش‌گرا AVIF و WebP با عرض‌های ۳۲۰/۶۴۰/۱۰۲۴ (بدون بزرگ‌کردن) در «پس‌زمینه» (صف تک‌رشته‌ای) ساخته می‌شود تا درخواست آپلود بلاک نشود.
   • manifest در حافظه + فایل نقطه‌دار (.manifest-<name>.json که استاتیک سرو نمی‌شود) تا پس از ری‌استارت هم بماند.
*/
const fsp = require('fs/promises');
const path = require('path');
const cfg = require('../config');

const WIDTHS = [320, 640, 1024]; const MAIN_MAX = 2400; const MAX_PIXELS = 40_000_000; const MAX_SIDE = 12000;
let sharpMod = null; let tried = false; let override = null; // override: null=واقعی
const manifests = new Map(); let queue = Promise.resolve(); let pending = 0;

function getSharp() {
  if (override !== null) return override || null; // false = شبیه‌سازی «sharp نصب نیست» (فقط تست)
  if (!tried) { tried = true; try { sharpMod = require('sharp'); sharpMod.concurrency && sharpMod.concurrency(1); } catch { console.warn('[images] sharp نصب نیست؛ بهینه‌سازی تصویر غیرفعال است (npm install sharp).'); } }
  return sharpMod;
}
const setSharp = (s) => { override = s === undefined ? null : s; }; // null = sharp واقعی؛ false = غایب؛ تابع = جعلی
const available = () => !!getSharp();

// ابعاد از «هدر» فایل (بدون رمزگشایی کامل) — محافظ در برابر decompression bomb حتی بدون sharp
function dimensions(buf) {
  try {
    if (buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG') return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1]; if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const k = buf.toString('ascii', 12, 16);
      if (k === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (k === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (k === 'VP8L') { const b = buf.readUInt32LE(21); return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) }; }
    }
  } catch { /* نامعتبر */ }
  return null;
}
function checkDimensions(buf) {
  const d = dimensions(buf);
  if (!d || !d.w || !d.h) return { ok: false, reason: 'ابعاد تصویر خوانده نشد (فایل خراب یا نامعتبر).' };
  if (d.w > MAX_SIDE || d.h > MAX_SIDE || d.w * d.h > MAX_PIXELS) return { ok: false, reason: 'ابعاد تصویر بیش‌ازحد بزرگ است.' };
  return { ok: true, ...d };
}

const baseOf = (rel) => path.basename(String(rel)).replace(/\.[^.]+$/, '');
const manifestFile = (base) => path.join(cfg.UPLOAD_DIR, `.manifest-${base}.json`);

// تصویر اصلی: دوباره‌کدگذاری امن (sync نسبت به درخواست آپلود؛ یک تصویر)
async function sanitizeOriginal(buf, ext) {
  const sh = getSharp(); if (!sh) return { buffer: buf, optimized: false };
  let p = sh(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).rotate().resize({ width: MAIN_MAX, height: MAIN_MAX, fit: 'inside', withoutEnlargement: true });
  p = ext === 'png' ? p.png({ compressionLevel: 9 }) : ext === 'webp' ? p.webp({ quality: 82 }) : p.jpeg({ quality: 82, mozjpeg: true });
  return { buffer: await p.toBuffer(), optimized: true };
}

// نسخه‌های واکنش‌گرا: در پس‌زمینه
function scheduleVariants(buffer, name) {
  const sh = getSharp(); if (!sh) return null;
  const base = baseOf(name); pending++;
  queue = queue.then(async () => {
    const meta = await sh(buffer, { limitInputPixels: MAX_PIXELS }).metadata();
    const widths = WIDTHS.filter((w) => w < meta.width).concat(meta.width <= WIDTHS[WIDTHS.length - 1] ? [meta.width] : [WIDTHS[WIDTHS.length - 1]]).filter((w, i, a) => a.indexOf(w) === i).sort((a, b) => a - b);
    for (const w of widths) {
      const resize = () => sh(buffer, { limitInputPixels: MAX_PIXELS }).rotate().resize({ width: w, withoutEnlargement: true });
      await resize().webp({ quality: 80 }).toFile(path.join(cfg.UPLOAD_DIR, `${base}-${w}.webp`));
      await resize().avif({ quality: 50 }).toFile(path.join(cfg.UPLOAD_DIR, `${base}-${w}.avif`));
    }
    const man = { width: meta.width, height: meta.height, widths, formats: ['avif', 'webp'] };
    await fsp.writeFile(manifestFile(base), JSON.stringify(man));
    manifests.set(base, man);
  }).catch((e) => { console.error('[images] ساخت نسخه‌ها ناموفق:', e && e.message ? String(e.message).slice(0, 120) : 'ERR'); })
    .finally(() => { pending--; });
  return queue;
}

// برای نمایش: { width, height, widths, formats, base } یا null (تا آماده‌شدن/بدون sharp ⇒ تصویر اصلی)
function imageSet(rel) {
  if (typeof rel !== 'string' || !rel.startsWith('uploads/products/')) return null;
  const m = manifests.get(baseOf(rel)); if (!m) return null;
  return { width: m.width, height: m.height, widths: m.widths, formats: m.formats, base: '/uploads/products/' + baseOf(rel) };
}
async function loadManifests() {
  try { for (const f of await fsp.readdir(cfg.UPLOAD_DIR)) { const m = /^\.manifest-([A-Za-z0-9]+)\.json$/.exec(f); if (m) { try { manifests.set(m[1], JSON.parse(await fsp.readFile(path.join(cfg.UPLOAD_DIR, f), 'utf8'))); } catch { /* خراب */ } } } } catch { /* پوشه نیست */ }
}
async function removeVariants(rel) {
  const base = baseOf(rel); const man = manifests.get(base); manifests.delete(base);
  await fsp.unlink(manifestFile(base)).catch(() => {});
  if (man) for (const w of man.widths) for (const f of man.formats) await fsp.unlink(path.join(cfg.UPLOAD_DIR, `${base}-${w}.${f}`)).catch(() => {});
}
const idle = async () => { await queue; };
const stats = () => ({ available: available(), pending, manifests: manifests.size });

module.exports = { sanitizeOriginal, scheduleVariants, imageSet, loadManifests, removeVariants, checkDimensions, dimensions, available, setSharp, idle, stats, WIDTHS };
