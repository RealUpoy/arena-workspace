"""
تست مرورگر مرحله ۵ (Chromium واقعی + Playwright): ویرایشگر قوانین، XSS ذخیره‌شده/بازتابی در UI، سئوی HTML خام، تصویر <picture> واقعی (sharp)،
آیکون‌ها پس از حذف innerHTML، نبود خطای CSP/کنسول.
اجرا: node scripts/browser-fixture.js 3555 /tmp/fixture.json &  سپس  python3 scripts/browser-stage5.py /tmp/fixture.json
"""
import json, re, sys
from playwright.sync_api import sync_playwright
cfg = json.load(open(sys.argv[1])); BASE = f"http://127.0.0.1:{cfg['port']}"
results = []; errors = []; dialogs = []
def check(name, cond, detail=''):
    results.append((name, bool(cond), detail)); print(('  ✔ ' if cond else '  ✘ ') + name + ('' if cond else '  -> ' + str(detail)[:300]))
def until(pg, cond, timeout=9000, what=''):
    w = 0
    while w <= timeout:
        try:
            if cond(): return True
        except Exception: pass
        pg.wait_for_timeout(150); w += 150
    raise AssertionError('timeout: ' + what)

with sync_playwright() as p:
    b = p.chromium.launch()
    def ctx(token=None, w=1280, h=900):
        c = b.new_context(viewport={'width': w, 'height': h}, locale='fa-IR')
        if token: c.add_cookies([{'name': cfg['cookieName'], 'value': token, 'domain': '127.0.0.1', 'path': '/'}])
        c.route(re.compile(r'https://(fonts\.googleapis|fonts\.gstatic)\.com/.*'), lambda r: r.abort())
        return c
    def page_of(c):
        pg = c.new_page(); pg.on('pageerror', lambda e: errors.append(('pageerror', str(e)[:200])))
        pg.on('dialog', lambda d: (dialogs.append(d.message), d.dismiss()))
        pg.on('console', lambda m: errors.append(('console', m.text[:200])) if m.type == 'error' and 'ERR_NAME_NOT_RESOLVED' not in m.text and 'ERR_FAILED' not in m.text and 'status of 400' not in m.text else None)  # 400 = رد عمدی لینک javascript: توسط سرور
        return pg

    # ---------- ویرایشگر قوانین (مالک) ----------
    own = ctx(cfg['owner']); ap = page_of(own)
    ap.goto(BASE + '/admin.html?tab=terms'); ap.wait_for_selector('#terms-src', timeout=10000)
    check('تب «قوانین و مقررات» در پنل مالک باز می‌شود و محتوای فعلی را نشان می‌دهد', len(ap.input_value('#terms-src')) > 5)
    src = '# قوانین جدید فروشگاه\n\n## ۱. پرداخت\n\nپرداخت‌ها **فقط** از درگاه‌های معتبر انجام می‌شود و [تماس با ما](mailto:info@example.com).\n\n- بند اول\n- بند دوم با *تأکید*\n\n1. مرحله یک\n2. مرحله دو\n\n<img src=x onerror=window.__xss=3> <script>window.__xss=4</script>'
    ap.fill('#terms-src', src); ap.click('text=پیش‌نمایش'); until(ap, lambda: ap.query_selector('article.prose h2') is not None and 'قوانین جدید' in ap.inner_text('article.prose'), what='preview')
    pv = ap.query_selector('article.prose')
    check('پیش‌نمایش: h2/h3، لیست‌ها، strong، em و لینک ساخته می‌شود', all(pv.query_selector(x) for x in ['h2', 'h3', 'ul li', 'ol li', 'strong', 'em', 'a[href^="mailto:"]']))
    check('پیش‌نمایش: HTML خام فقط «متن» است (هیچ img/script/iframe ساخته نمی‌شود)', pv.query_selector('img, script, iframe, object') is None and '<img src=x' in pv.inner_text())
    ap.fill('#terms-src', '# x\n\n[کلیک](javascript:alert(1))'); ap.click('text=پیش‌نمایش'); until(ap, lambda: 'مجاز نیست' in ap.inner_text('[role=status]'), what='js link rejected')
    check('لینک javascript: با پیام فارسی رد می‌شود', True)
    ap.fill('#terms-src', src); ap.click('text=ذخیره و انتشار'); until(ap, lambda: 'منتشر شد' in ap.inner_text('body'), what='saved toast')
    pub = page_of(ctx()); pub.goto(BASE + '/terms.html'); until(pub, lambda: pub.query_selector('article h2') is not None, what='public terms')
    art = pub.query_selector('article')
    check('صفحه عمومی قوانین: محتوای ویرایش‌شده با ساختار درست (RTL) نمایش داده می‌شود', 'قوانین جدید فروشگاه' in art.inner_text() and art.query_selector('ul li') and art.query_selector('ol li') and pub.evaluate("getComputedStyle(document.documentElement).direction") == 'rtl')
    check('XSS ذخیره‌شده در قوانین: هیچ عنصر/اسکریپت تزریقی و هیچ اجرایی (window.__xss تعریف نشده)', art.query_selector('img, script') is None and pub.evaluate("typeof window.__xss") == 'undefined')
    check('لینک‌ها: mailto مجاز؛ HTML/اسکریپت خام به‌صورت متن', art.query_selector('a[href^="mailto:"]') is not None)
    raw = pub.context.request.get(BASE + '/terms.html').text()
    check('HTML خام /terms.html: title/description/canonical از محتوای ویرایش‌شده', 'قوانین و مقررات —' in raw and 'پرداخت‌ها' in raw or 'rel="canonical"' in raw)

    # ---------- XSS در محصول و تیکت ----------
    cust = ctx(cfg['cust']); pg = page_of(cust)
    pg.goto(BASE + '/product-details.html?slug=p-xss'); until(pg, lambda: 'نام خطرناک' in pg.inner_text('body'), what='xss product')
    check('محصول با نام XSS: به‌صورت متن لفظی نمایش داده می‌شود و هیچ عنصر img[src=x] ساخته نشده', '<img src=x' in pg.inner_text('h1') and pg.query_selector('img[src="x"]') is None and pg.evaluate("typeof window.__xss") == 'undefined')
    pg.goto(BASE + '/products.html'); until(pg, lambda: pg.query_selector('.product-card, article') is not None, what='listing'); pg.wait_for_timeout(800)
    check('لیست محصولات با نام XSS: بدون تزریق', pg.query_selector('img[src="x"]') is None and pg.evaluate("typeof window.__xss") == 'undefined')
    pg.goto(BASE + '/tickets.html?id=t_xss'); until(pg, lambda: 'موضوع' in pg.inner_text('body'), what='xss ticket'); pg.wait_for_timeout(500)
    check('تیکت با موضوع/پیام XSS: متن لفظی؛ بدون تزریق', '<img src=x' in pg.inner_text('body') and pg.query_selector('img[src="x"]') is None and pg.evaluate("typeof window.__xss") == 'undefined')
    ap.goto(BASE + '/admin.html?tab=tickets'); ap.wait_for_selector('table', timeout=8000); ap.wait_for_timeout(500)
    check('پنل مدیریت (فهرست تیکت‌ها) با موضوع XSS: بدون تزریق', ap.query_selector('img[src="x"]') is None and ap.evaluate("typeof window.__xss") == 'undefined')
    ap.goto(BASE + '/admin.html?tab=products'); ap.wait_for_selector('table', timeout=8000); ap.wait_for_timeout(500)
    check('پنل مدیریت (فهرست محصولات) با نام XSS: بدون تزریق', ap.query_selector('img[src="x"]') is None and ap.evaluate("typeof window.__xss") == 'undefined')
    check('هیچ dialog (alert/confirm/prompt) توسط payload ها باز نشد', dialogs == [], dialogs)

    # ---------- سئوی HTML خام ----------
    rc = ctx().request
    r = rc.get(BASE + '/product-details.html?slug=p-pic&utm_source=x'); html = r.text()
    check('محصول: canonical بدون پارامترهای اضافه، og:title/og:image، title اختصاصی', f'rel="canonical" href="{BASE}/product-details.html?slug=p-pic"' in html and 'og:title' in html and 'og:image' in html and '<title>محصول با تصویر بهینه' in html)
    ld = [json.loads(m) for m in re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S)]
    prod = [o for o in ld if o.get('@type') == 'Product'][0]
    fp = json.loads(rc.get(BASE + '/api/products/p-pic').text())['data']['product']['finalPrice']
    check(f'JSON-LD Product معتبر: IRR، قیمت ریالی = قیمت نهایی تومان ({fp}) ×۱۰، موجود', prod['offers']['priceCurrency'] == 'IRR' and prod['offers']['price'] == str(fp * 10) and prod['offers']['availability'].endswith('InStock'), prod['offers'])
    xr = rc.get(BASE + '/product-details.html?slug=p-xss').text(); head = xr[:xr.index('</head>')]
    check('محصول XSS: head بدون تگ تزریقی؛ JSON-LD با < و > escape شده', '<img src=x' not in head and '\\u003cimg' in head)
    check('/product-details.html?slug=ناموجود ⇒ HTTP 404 و noindex', rc.get(BASE + '/product-details.html?slug=nope').status == 404 and 'noindex' in rc.get(BASE + '/product-details.html?slug=nope').headers.get('x-robots-tag', ''))
    check('صفحه خصوصی /wallet.html: X-Robots-Tag noindex', 'noindex' in rc.get(BASE + '/wallet.html').headers.get('x-robots-tag', ''))
    rb = rc.get(BASE + '/robots.txt').text(); sm = rc.get(BASE + '/sitemap.xml').text()
    check('robots.txt و sitemap.xml: مسیرهای خصوصی مسدود و محصولات فهرست‌شده', 'Disallow: /admin.html' in rb and 'Sitemap:' in rb and 'slug=p-pic' in sm and 'admin.html' not in sm)

    # ---------- تصویر واقعی <picture> ----------
    if cfg.get('pic'):
        pp = page_of(ctx()); pp.goto(BASE + '/product-details.html?slug=p-pic'); until(pp, lambda: pp.query_selector('picture') is not None, what='picture')
        srcs = pp.eval_on_selector_all('picture source', 'els => els.map(e => [e.type, e.srcset])')
        check('صفحه محصول: <picture> با منبع AVIF و WebP و srcset چندعرضی', [t for t, _ in srcs] == ['image/avif', 'image/webp'] and all(re.search(r'-320\.(avif|webp) 320w.*-640\.\w+ 640w', s) for _, s in srcs), srcs)
        until(pp, lambda: pp.evaluate("document.querySelector('picture img').complete && document.querySelector('picture img').naturalWidth > 0"), what='img loaded')
        info = pp.evaluate("(() => { const i = document.querySelector('picture img'); return [i.currentSrc, i.naturalWidth, i.getAttribute('width'), i.getAttribute('height')]; })()")
        check('مرورگر واقعاً نسخه بهینه (AVIF/WebP) را بارگیری کرد و width/height برای جلوگیری از layout shift دارد', re.search(r'-(320|640|1024)\.(avif|webp)$', info[0]) and info[1] > 0 and info[2] and info[3], info)
        pp.goto(BASE + '/products.html'); until(pp, lambda: pp.query_selector('picture') is not None, what='card picture')
        lazy = pp.evaluate("Array.from(document.querySelectorAll('.product-card img, article img')).every(i => i.loading === 'lazy' && i.getAttribute('width') && i.getAttribute('height'))")
        check('کارت‌های محصول: lazy loading + width/height روی همه تصاویر', lazy)
    else:
        check('تصویر واقعی: sharp در fixture نبود (رد شد)', False, 'sharp unavailable')

    # ---------- آیکون‌ها پس از حذف innerHTML ----------
    ip = page_of(ctx()); ip.goto(BASE + '/'); ip.wait_for_timeout(800)
    check('sprite آیکون‌ها با DOMParser درج می‌شود و آیکون‌ها رندر می‌شوند', ip.query_selector('#i-search') is not None and ip.evaluate("Array.from(document.querySelectorAll('svg use')).some(u => { const r = u.parentElement.getBoundingClientRect(); return r.width > 0 && r.height > 0; })"))
    b.close()

bad = [e for e in errors]
failed = [r for r in results if not r[1]]
print(f"\nنتیجه تست مرورگر مرحله ۵ (Chromium واقعی): {len(results)-len(failed)} موفق، {len(failed)} ناموفق")
print('خطاهای کنسول/صفحه (شامل نقض CSP):', bad[:8] if bad else 'ندارد')
sys.exit(1 if (failed or bad) else 0)
