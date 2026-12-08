'use strict';
/*
  سئوی فنی: robots.txt، sitemap.xml، canonical، OpenGraph، JSON-LD (WebSite/Organization، Product، BreadcrumbList)، noindex صفحه‌های خصوصی.
  آدرس پایه فقط از PUBLIC_URL (هرگز از هدر Host در production — جلوگیری از Host-header poisoning).
  ⚠ هیچ تضمینی برای ایندکس/رتبه در گوگل وجود ندارد.
*/
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const db = require('./db');
const { publicProduct } = require('./pricing');
const rt = require('./services/richtext');

const PRIVATE = new Set(['cart', 'checkout', 'login', 'register', 'profile', 'orders', 'tickets', 'notifications', 'wallet', 'admin', '404']);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jsonLd = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function baseUrl(req) {
  if (cfg.PUBLIC_URL) return cfg.PUBLIC_URL.replace(/\/+$/, '');
  if (!cfg.IS_PROD && req) return `${req.protocol}://${req.get('host')}`; // فقط توسعه
  return '';
}
const abs = (base, p) => (base ? base + p : p);
const imgUrl = (base, rel) => (rel ? abs(base, '/' + String(rel).replace(/^\/+/, '')) : '');
const shopName = () => (db.peek('settings') && db.peek('settings').storeName) || 'فروشگاه';
const short = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// ---- متای هر صفحه ----
function metaFor(name, req) {
  const base = baseUrl(req); const store = shopName(); const meta = { robots: PRIVATE.has(name) ? 'noindex, nofollow' : '', status: 200, ld: [] };
  if (name === 'index') {
    meta.canonical = abs(base, '/');
    meta.ld.push({ '@context': 'https://schema.org', '@type': 'WebSite', name: store, url: abs(base, '/'), inLanguage: 'fa-IR' }, { '@context': 'https://schema.org', '@type': 'Organization', name: store, url: abs(base, '/') });
  } else if (name === 'products') {
    const slug = typeof req.query.category === 'string' ? req.query.category : '';
    const cat = slug && db.peek('categories').find((c) => c.slug === slug);
    meta.canonical = abs(base, '/products.html' + (cat ? '?category=' + encodeURIComponent(cat.slug) : '')); // فیلتر/صفحه‌بندی/مرتب‌سازی به canonical نمی‌رود
    if (cat) { meta.title = `${cat.name} — ${store}`; meta.description = `خرید ${cat.name} از ${store}`; }
  } else if (name === 'product-details') {
    const slug = typeof req.query.slug === 'string' ? req.query.slug.slice(0, 120) : '';
    const raw = slug && db.peek('products').find((p) => p.active && p.slug === slug);
    if (!raw) { meta.status = 404; meta.robots = 'noindex, nofollow'; return meta; }
    const cats = new Map(db.peek('categories').map((c) => [c.id, c])); const p = publicProduct(raw, cats);
    const url = abs(base, '/product-details.html?slug=' + encodeURIComponent(p.slug));
    meta.title = `${p.name} — ${store}`; meta.description = short(p.description || `خرید ${p.name} از ${store}`, 160); meta.canonical = url; meta.ogType = 'product'; meta.image = imgUrl(base, p.image);
    // قیمت داخلی «تومان» است؛ در schema.org ارز ISO ریال (IRR) لازم است ⇒ یک‌بار ×۱۰ فقط برای همین خروجی
    meta.ld.push({ '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: short(p.description || p.name, 300), sku: p.id, ...(meta.image ? { image: [meta.image] } : {}), ...(p.category ? { category: p.category.name } : {}),
      offers: { '@type': 'Offer', url, priceCurrency: 'IRR', price: String(p.finalPrice * 10), availability: p.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', itemCondition: 'https://schema.org/NewCondition' } });
    meta.ld.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'خانه', item: abs(base, '/') },
      ...(p.category ? [{ '@type': 'ListItem', position: 2, name: p.category.name, item: abs(base, '/products.html?category=' + encodeURIComponent(p.category.slug)) }] : []),
      { '@type': 'ListItem', position: p.category ? 3 : 2, name: p.name, item: url }] });
  } else if (name === 'terms') {
    const page = require('./routes/pages').getPage('terms'); meta.canonical = abs(base, '/terms.html'); meta.title = `${page.title} — ${store}`; meta.description = rt.plain(page.blocks, 160);
  } else if (!PRIVATE.has(name)) meta.canonical = abs(base, `/${name}.html`);
  return meta;
}

const cache = new Map();
function readHtml(root, name) {
  const f = path.join(root, name + '.html'); const st = fs.statSync(f); const c = cache.get(f);
  if (c && c.m === st.mtimeMs) return c.t;
  const t = fs.readFileSync(f, 'utf8'); cache.set(f, { m: st.mtimeMs, t }); return t;
}

function inject(html, meta, name, req) {
  let out = html;
  if (meta.title) out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(meta.title)}</title>`);
  if (meta.description) out = /<meta name="description"[^>]*>/.test(out) ? out.replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(meta.description)}">`) : out;
  const t = []; const get = (re, d) => { const m = re.exec(out); return m ? m[1] : d; };
  const title = meta.title || get(/<title>([\s\S]*?)<\/title>/, ''); const desc = meta.description || get(/<meta name="description" content="([^"]*)"/, '');
  if (meta.canonical) t.push(`<link rel="canonical" href="${esc(meta.canonical)}">`);
  if (meta.robots) t.push(`<meta name="robots" content="${esc(meta.robots)}">`);
  if (!meta.robots) {
    t.push(`<meta property="og:type" content="${esc(meta.ogType || 'website')}">`, `<meta property="og:site_name" content="${esc(shopName())}">`, `<meta property="og:locale" content="fa_IR">`, `<meta property="og:title" content="${title.startsWith('&') ? title : esc(title.replace(/&amp;/g, '&'))}">`);
    if (desc) t.push(`<meta property="og:description" content="${desc.includes('&') ? desc : esc(desc)}">`);
    if (meta.canonical) t.push(`<meta property="og:url" content="${esc(meta.canonical)}">`);
    if (meta.image) t.push(`<meta property="og:image" content="${esc(meta.image)}">`);
    t.push(`<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}">`);
  }
  if (name === 'index' && process.env.GOOGLE_SITE_VERIFICATION && /^[A-Za-z0-9_-]{20,100}$/.test(process.env.GOOGLE_SITE_VERIFICATION)) t.push(`<meta name="google-site-verification" content="${esc(process.env.GOOGLE_SITE_VERIFICATION)}">`);
  for (const o of meta.ld) t.push(`<script type="application/ld+json">${jsonLd(o)}</script>`);
  return out.replace('</head>', t.join('\n  ') + '\n</head>');
}

function robotsTxt(req) {
  const base = baseUrl(req);
  const dis = ['/admin.html', '/api/', '/cart.html', '/checkout.html', '/login.html', '/register.html', '/profile.html', '/orders.html', '/wallet.html', '/tickets.html', '/notifications.html'];
  return ['User-agent: *', 'Allow: /', ...dis.map((d) => 'Disallow: ' + d), ...(base ? ['', `Sitemap: ${base}/sitemap.xml`] : []), ''].join('\n');
}

function sitemapXml(req) {
  const base = baseUrl(req); const urls = [];
  const add = (loc, lastmod) => { if (urls.length < 50000) urls.push(`<url><loc>${esc(loc)}</loc>${lastmod ? `<lastmod>${esc(String(lastmod).slice(0, 10))}</lastmod>` : ''}</url>`); };
  add(abs(base, '/')); add(abs(base, '/products.html')); add(abs(base, '/terms.html'), require('./routes/pages').getPage('terms').updatedAt);
  const prods = db.peek('products').filter((p) => p.active);
  const catIds = new Set(prods.map((p) => p.categoryId));
  for (const c of db.peek('categories')) if (catIds.has(c.id)) add(abs(base, '/products.html?category=' + encodeURIComponent(c.slug)));
  for (const p of prods) add(abs(base, '/product-details.html?slug=' + encodeURIComponent(p.slug)), p.updatedAt || p.createdAt);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

module.exports = { metaFor, inject, readHtml, robotsTxt, sitemapXml, baseUrl, PRIVATE, jsonLd };
