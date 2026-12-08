'use strict';
// صفحه‌های محتوایی قابل‌ویرایش توسط مالک (فعلاً: قوانین و مقررات). خواندن عمومی؛ نوشتن فقط owner.
const express = require('express');
const db = require('../db');
const rt = require('../services/richtext');
const audit = require('../services/audit');
const { requireAuth, requireRole } = require('../middleware');
const { ok, ah } = require('../http');
const { HttpError } = require('../errors');
const { nowIso, fa } = require('../util');

const SLUGS = { terms: { title: 'قوانین و مقررات' } };
const HISTORY = 10;

// ساخت سند پیش‌فرض: متن تأیید قوانین موجود در تنظیمات «حفظ» می‌شود (محتوای قبلی از بین نمی‌رود)
function defaults(slug) {
  const s = db.peek('settings');
  const base = slug === 'terms' && s && s.termsText ? s.termsText : '';
  const source = `# ${SLUGS[slug].title}\n\n${base || 'این صفحه را مالک فروشگاه از پنل مدیریت ویرایش می‌کند.'}`;
  const parsed = rt.parse(source);
  return { id: slug, title: SLUGS[slug].title, source: parsed.source, blocks: parsed.blocks, updatedAt: nowIso(), updatedBy: null, history: [] };
}
const getPage = (slug) => db.peek('pages').find((p) => p.id === slug) || defaults(slug);
const pub = (p) => ({ slug: p.id, title: p.title, blocks: p.blocks, updatedAt: p.updatedAt });

const publicRouter = express.Router();
publicRouter.get('/:slug', (req, res) => {
  if (!SLUGS[req.params.slug]) throw new HttpError(404, 'NOT_FOUND', 'صفحه پیدا نشد.');
  res.set('Cache-Control', 'public, max-age=60'); ok(res, pub(getPage(req.params.slug)));
});

const admin = express.Router();
admin.use(requireAuth, requireRole('owner'));
admin.get('/:slug', (req, res) => { if (!SLUGS[req.params.slug]) throw new HttpError(404, 'NOT_FOUND', 'صفحه پیدا نشد.'); const p = getPage(req.params.slug); ok(res, { ...pub(p), source: p.source, history: (p.history || []).map((h) => ({ at: h.at, by: h.by })) }); });
// پیش‌نمایش: همان پارسر سرور؛ چیزی ذخیره نمی‌شود
admin.post('/:slug/preview', (req, res) => { if (!SLUGS[req.params.slug]) throw new HttpError(404, 'NOT_FOUND', 'صفحه پیدا نشد.'); ok(res, { blocks: rt.parse(req.body && req.body.source).blocks }); });
admin.put('/:slug', ah(async (req, res) => {
  const slug = req.params.slug; if (!SLUGS[slug]) throw new HttpError(404, 'NOT_FOUND', 'صفحه پیدا نشد.');
  const parsed = rt.parse(req.body && req.body.source);
  const page = await db.transaction(['pages', 'audit_log', 'settings'], (d) => {
    let p = d.pages.find((x) => x.id === slug); const t = nowIso();
    if (!p) { p = { ...defaults(slug) }; d.pages.push(p); }
    p.history = [{ at: p.updatedAt, by: p.updatedBy, source: p.source }, ...(p.history || [])].slice(0, HISTORY); // نسخه قبلی حفظ می‌شود
    p.source = parsed.source; p.blocks = parsed.blocks; p.updatedAt = t; p.updatedBy = req.user.id;
    audit.add(d, req.user.id, 'page.update', slug, { chars: parsed.source.length });
    return p;
  });
  ok(res, { ...pub(page), source: page.source });
}));
module.exports = { publicRouter, admin, getPage, SLUGS };
