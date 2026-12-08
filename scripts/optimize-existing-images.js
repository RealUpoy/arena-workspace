'use strict';
// npm run images:backfill — برای تصاویر محصولاتِ «از قبل آپلودشده» نسخه‌های AVIF/WebP واکنش‌گرا می‌سازد.
// فایل‌های اصلی «دست‌نخورده» می‌مانند (فقط نسخه‌های جدید کنار آن‌ها نوشته می‌شود). نیاز: sharp (npm install). سرور باید خاموش باشد.
const fs = require('fs'); const path = require('path');
const db = require('../src/db'); const cfg = require('../src/config'); const images = require('../src/services/images');
(async () => {
  if (db.serverRunning()) { console.error('ابتدا سرور را خاموش کنید.'); process.exit(1); }
  if (!images.available()) { console.error('sharp نصب نیست: npm install sharp'); process.exit(1); }
  await db.init(); await images.loadManifests();
  const paths = new Set(); for (const p of db.peek('products')) { if (p.image) paths.add(p.image); for (const g of p.gallery || []) paths.add(g); }
  let done = 0; let skipped = 0; let failed = 0;
  for (const rel of paths) {
    if (!/^uploads\/products\/[A-Za-z0-9]{8,64}\.(?:jpe?g|png|webp)$/.test(rel)) { skipped++; continue; }
    if (images.imageSet(rel)) { skipped++; continue; }
    const file = path.join(cfg.UPLOAD_DIR, path.basename(rel)); let buf;
    try { buf = fs.readFileSync(file); } catch { failed++; continue; }
    if (!images.checkDimensions(buf).ok) { failed++; console.warn('رد شد (ابعاد/فرمت):', rel); continue; }
    await images.scheduleVariants(buf, path.basename(rel));
    if (images.imageSet(rel)) done++; else failed++;
  }
  console.log(`✔ نسخه ساخته شد: ${done} — ردشده/قبلاً انجام‌شده: ${skipped} — ناموفق: ${failed}`);
  process.exit(failed ? 1 : 0);
})();
