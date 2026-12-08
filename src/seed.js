'use strict';
// داده‌های نمونه (تمام‌شان ساختگی‌اند) + تولید تصاویر placeholder محلی (SVG) تا به فایل ناموجود ارجاع ندهیم.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const { nowIso } = require('./util');

const CATS = [
  { id: 'cat_electronics', name: 'لوازم الکترونیکی', slug: 'electronics', sortOrder: 1, c1: '#4f46e5', c2: '#06b6d4' },
  { id: 'cat_accessories', name: 'لوازم جانبی', slug: 'accessories', sortOrder: 2, c1: '#0d9488', c2: '#84cc16' },
  { id: 'cat_clothing', name: 'پوشاک', slug: 'clothing', sortOrder: 3, c1: '#db2777', c2: '#f59e0b' },
  { id: 'cat_home', name: 'خانه و آشپزخانه', slug: 'home', sortOrder: 4, c1: '#ea580c', c2: '#facc15' },
];

// [slug, نام, توضیح, دسته, قیمت (تومان), درصد تخفیف, موجودی, ویژه, فروش, فعال]
const P = [
  ['wireless-headphone-ava', 'هدفون بی‌سیم نویزکنسل مدل آوا', 'هدفون بی‌سیم با حذف نویز فعال، ۳۰ ساعت شارژدهی و اتصال هم‌زمان به دو دستگاه.', 'electronics', 4850000, 15, 24, true, 58, true],
  ['smartwatch-octa', 'ساعت هوشمند سری اکتا', 'نمایشگر آمولد ۱.۴ اینچ، پایش ضربان قلب و خواب، ضدآب تا عمق ۵۰ متر.', 'electronics', 6200000, 0, 12, true, 41, true],
  ['bluetooth-speaker-raad', 'اسپیکر بلوتوثی قابل حمل رعد', 'اسپیکر ضدآب با صدای قدرتمند، ۱۲ ساعت پخش پیوسته و قابلیت اتصال استریو.', 'electronics', 2350000, 20, 40, false, 77, true],
  ['powerbank-20000', 'پاوربانک ۲۰۰۰۰ میلی‌آمپر شارژ سریع', 'دو خروجی USB-C و USB-A با شارژ سریع ۲۲.۵ واتی و نمایشگر درصد شارژ.', 'electronics', 1450000, 0, 60, false, 95, true],
  ['laptop-bag-15', 'کیف لپ‌تاپ ضدآب ۱۵ اینچ', 'کیف دوشی با پارچه ضدآب، جیب‌های سازمان‌دهی‌شده و بند قابل تنظیم.', 'accessories', 1180000, 10, 35, false, 33, true],
  ['braided-usbc-cable', 'کابل شارژ بافته‌شده تایپ‌سی (۲ متر)', 'کابل مقاوم با روکش نایلونی بافته، مناسب شارژ سریع و انتقال داده.', 'accessories', 245000, 0, 150, false, 210, true],
  ['usbc-hub-7port', 'هاب USB-C هفت‌پورت', 'شامل HDMI 4K، خروجی شبکه، کارت‌خوان و سه پورت USB 3.0 در بدنه آلومینیومی.', 'accessories', 1920000, 0, 18, true, 27, true],
  ['cotton-hoodie-melange', 'هودی نخی مدل ملانژ', 'هودی نخی نرم با آستر ملایم و دوخت مقاوم، مناسب پاییز و زمستان.', 'clothing', 1690000, 25, 50, false, 64, true],
  ['linen-shirt-long', 'پیراهن کتان آستین‌بلند', 'پیراهن کتان خنک و سبک با دوخت استاندارد و رنگ‌بندی ساده.', 'clothing', 1150000, 0, 30, false, 19, true],
  ['light-sneakers', 'کفش کتانی راحتی سبک', 'کفش پیاده‌روی با زیره طبی و رویه تنفس‌پذیر، سبک و انعطاف‌پذیر.', 'clothing', 2780000, 12, 22, true, 48, true],
  ['ceramic-cookware-7pc', 'ست قابلمه سرامیکی ۷ تکه', 'پوشش سرامیکی نچسب، مناسب انواع اجاق از جمله القایی، همراه درب شیشه‌ای.', 'home', 5400000, 18, 9, false, 15, true],
  ['led-desk-lamp', 'چراغ مطالعه LED رومیزی', 'سه حالت نور و پنج سطح روشنایی با شارژ USB (نمونه ناموجود برای آزمایش).', 'home', 890000, 0, 0, false, 52, true],
  ['handheld-console-soon', 'کنسول بازی دستی (به‌زودی)', 'نمونه محصول غیرفعال برای آزمایش پنل ادمین؛ در فروشگاه نمایش داده نمی‌شود.', 'electronics', 7900000, 0, 5, false, 0, false],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function svg(c1, c2, label, seed) {
  const r = (n) => ((seed * 37 + n * 53) % 100) / 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" role="img" aria-label="${esc(label)}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
<rect width="800" height="800" fill="url(#g)"/>
<circle cx="${180 + r(1) * 200}" cy="${180 + r(2) * 120}" r="${150 + r(3) * 60}" fill="#fff" opacity=".14"/>
<circle cx="${520 + r(4) * 160}" cy="${520 + r(5) * 120}" r="${120 + r(6) * 80}" fill="#fff" opacity=".12"/>
<rect x="250" y="250" width="300" height="300" rx="56" fill="#fff" opacity=".9"/>
<rect x="300" y="300" width="200" height="200" rx="36" fill="${c1}" opacity=".85"/>
</svg>
`;
}

function ensureAssets() {
  const pdir = path.join(cfg.ASSETS_DIR, 'images', 'products');
  const phdir = path.join(cfg.ASSETS_DIR, 'images', 'placeholders');
  fs.mkdirSync(pdir, { recursive: true }); fs.mkdirSync(phdir, { recursive: true });
  const cat = (id) => CATS.find((c) => c.id === 'cat_' + id);
  P.forEach((p, i) => {
    const f = path.join(pdir, p[0] + '.svg');
    if (!fs.existsSync(f)) fs.writeFileSync(f, svg(cat(p[3]).c1, cat(p[3]).c2, cat(p[3]).name, i + 1));
  });
  const none = path.join(phdir, 'no-image.svg');
  if (!fs.existsSync(none)) {
    fs.writeFileSync(none, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" role="img" aria-label="بدون تصویر"><rect width="800" height="800" fill="#e2e8f0"/><rect x="250" y="260" width="300" height="240" rx="28" fill="none" stroke="#94a3b8" stroke-width="22"/><circle cx="330" cy="340" r="28" fill="#94a3b8"/><path d="M270 480l90-90 70 70 50-50 70 70" fill="none" stroke="#94a3b8" stroke-width="22" stroke-linejoin="round" stroke-linecap="round"/></svg>\n`);
  }
}

async function seedCatalog() {
  ensureAssets();
  return db.transaction(['categories', 'products'], (d) => {
    let added = 0;
    if (d.categories.length === 0) d.categories = CATS.map(({ c1, c2, ...c }) => c);
    if (d.products.length === 0) {
      const base = Date.now();
      P.forEach((p, i) => {
        const t = new Date(base - i * 36 * 3600e3).toISOString();
        d.products.push({
          id: 'p_seed' + String(i + 1).padStart(2, '0'), slug: p[0], name: p[1], description: p[2], categoryId: 'cat_' + p[3],
          price: p[4], discountPercent: p[5], stock: p[6], image: `assets/images/products/${p[0]}.svg`, gallery: [],
          active: p[9], featured: p[7], soldCount: p[8], createdAt: t, updatedAt: t,
        });
        added++;
      });
    }
    return added;
  });
}

module.exports = { ensureAssets, seedCatalog, CATS };
