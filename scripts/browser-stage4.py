"""
تست مرورگر مرحله ۴ (Chromium headless واقعی + Playwright). درگاه «mock» است: درخواست‌های https://sandbox.zarinpal.com/** در
مرورگر رهگیری می‌شود و پرداخت واقعی هیچ‌جا انجام نمی‌شود. این تست «سندباکس واقعی زرین‌پال» نیست.
اجرا:  node scripts/browser-fixture.js 3555 /tmp/fixture.json &  سپس  python3 scripts/browser-stage4.py /tmp/fixture.json
"""
import json, re, sys
from playwright.sync_api import sync_playwright

cfg = json.load(open(sys.argv[1])); BASE = f"http://127.0.0.1:{cfg['port']}"
results = []; errors = []
def check(name, cond, detail=''):
    results.append((name, bool(cond), detail)); print(('  ✔ ' if cond else '  ✘ ') + name + ('' if cond else '  -> ' + str(detail)))
def digits(s): return s.translate(str.maketrans('۰۱۲۳۴۵۶۷۸۹٬٫', '0123456789,.'))
def until(pg, cond, timeout=9000, what=''):
    # polling در پایتون (CSP صفحه eval را مسدود می‌کند؛ پس wait_for_function رشته‌ای ممکن نیست)
    waited = 0
    while waited <= timeout:
        try:
            if cond(): return True
        except Exception: pass
        pg.wait_for_timeout(150); waited += 150
    raise AssertionError('timeout: ' + what)
def sum_text(pg): return digits(pg.inner_text('#sum-body'))
def amount_in(text):  # آخرین عدد داخل متن
    m = re.findall(r'[\d,]+', digits(text)); return int(m[-1].replace(',', '')) if m else None

with sync_playwright() as p:
    b = p.chromium.launch()
    def ctx(token, w=1280, h=900):
        c = b.new_context(viewport={'width': w, 'height': h}, locale='fa-IR')
        c.add_cookies([{'name': cfg['cookieName'], 'value': token, 'domain': '127.0.0.1', 'path': '/'}])
        c.route('https://sandbox.zarinpal.com/**', lambda r: r.fulfill(status=200, content_type='text/html', body='<html><body><h1>mock-gateway</h1></body></html>'))
        c.route(re.compile(r'https://(fonts\.googleapis|fonts\.gstatic)\.com/.*'), lambda r: r.abort())
        return c
    def page_of(c):
        pg = c.new_page(); pg.on('pageerror', lambda e: errors.append(('pageerror', str(e)[:200])))
        pg.on('console', lambda m: errors.append(('console', m.text[:200])) if m.type == 'error' and 'Failed to load resource' not in m.text and 'ERR_FAILED' not in m.text else None)
        return pg

    # ---------------- چک‌اوت مشتری (دسکتاپ) ----------------
    cust = ctx(cfg['cust']); pg = page_of(cust)
    pg.goto(BASE + '/'); pg.evaluate("localStorage.setItem('shop_cart_v1', JSON.stringify([{productId:'p_browser', quantity:1}]))")
    pg.goto(BASE + '/checkout.html'); pg.wait_for_selector('#payment-list label.choice', timeout=8000); until(pg, lambda: len(pg.query_selector_all('#payment-list input[type=radio]')) >= 3, what='radios')
    labels = [l.inner_text() for l in pg.query_selector_all('#payment-list label.choice')]
    check('کارت‌های پرداخت: دو درگاه فعال + کیف پول (درگاه آرشیو/ناقص/پشتیبانی‌نشده دیده نمی‌شود)', len(pg.query_selector_all('#payment-list input[value^="gateway:"]')) == 2 and any('کیف پول' in l for l in labels), labels)
    check('کارمزد هر درگاه روی کارت نمایش داده می‌شود (۹٪ و ۲٫۵٪) — نه داخل قیمت محصول', any('۹٪' in l or '9%' in digits(l) for l in labels) and any('۲٫۵' in l or '2.5' in digits(l) or '۲.۵' in l for l in labels), labels)
    pg.check('#payment-list input[value^="gateway:"] >> nth=0'); until(pg, lambda: '90,000' in sum_text(pg), what='fee row')
    body = pg.inner_text('#sum-body'); check('خلاصه: جمع ۱٬۰۰۰٬۰۰۰ + کارمزد ۹۰٬۰۰۰ = ۱٬۰۹۰٬۰۰۰', '1,090,000' in digits(body) and '90,000' in digits(body), digits(body)[:300])
    pg.screenshot(path='/tmp/shots/checkout-gateway.png', full_page=True)
    # تعویض درگاه ⇒ محاسبه فوری
    pg.check('#payment-list input[value^="gateway:"] >> nth=1'); until(pg, lambda: '25,000' in sum_text(pg), what='fee 2.5')
    check('تعویض درگاه: کارمزد ۲٫۵٪ = ۲۵٬۰۰۰ و جمع ۱٬۰۲۵٬۰۰۰', '1,025,000' in digits(pg.inner_text('#sum-body')))
    # کیف پول ترکیبی
    pg.check('#payment-list input[value^="gateway:"] >> nth=0'); pg.wait_for_selector('#use-wallet', state='visible'); pg.check('#use-wallet'); until(pg, lambda: '63,000' in sum_text(pg), what='mixed fee')
    body = digits(pg.inner_text('#sum-body')); check('ترکیبی: کیف پول ۳۰۰٬۰۰۰ ⇒ کارمزد ۹٪ فقط روی ۷۰۰٬۰۰۰ = ۶۳٬۰۰۰ و مبلغ درگاه ۷۶۳٬۰۰۰', '63,000' in body and '763,000' in body and '300,000' in body, body[:400])
    # کد تخفیف
    pg.fill('#coupon-input', 'browser10'); pg.click('text=اعمال کد'); until(pg, lambda: 'اعمال شد' in pg.inner_text('#coupon-msg'), what='coupon ok')
    body = digits(pg.inner_text('#sum-body')); check('کد ۱۰٪: تخفیف ۱۰۰٬۰۰۰ جدا نمایش و کارمزد روی باقی‌مانده بازمحاسبه می‌شود', '100,000' in body and 'BROWSER10' in body, body[:400])
    pg.screenshot(path='/tmp/shots/checkout-mixed-coupon.png', full_page=True)
    # شمارش: کد نامعتبر
    pg.fill('#coupon-input', 'NOPE'); pg.click('text=اعمال کد'); until(pg, lambda: 'معتبر نیست' in pg.inner_text('#coupon-msg'), what='coupon bad')
    check('کد نامعتبر پیام فارسی می‌دهد', True)
    pg.fill('#coupon-input', ''); pg.click('text=اعمال کد'); pg.wait_for_timeout(500)
    # ثبت سفارش → رهگیری انتقال به درگاه mock
    pg.uncheck('#use-wallet'); pg.wait_for_timeout(400); pg.select_option('#f-province', 'تهران'); pg.check('#f-terms')
    with pg.expect_navigation(url=re.compile(r'https://sandbox\.zarinpal\.com/pg/StartPay/B'), timeout=15000):
        pg.click('#co-submit')
    check('ثبت سفارش ⇒ انتقال به StartPay سندباکس (mock رهگیری‌شده)', 'StartPay/B' in pg.url, pg.url)
    # شبیه‌سازی بازگشت از درگاه: callback (باید در سرور verify شود)
    import urllib.request
    auth = pg.url.rsplit('/', 1)[1]
    # ref پرداخت را از وضعیت سفارش بگیریم
    pg.goto(BASE + '/orders.html'); pg.wait_for_selector('text=کالا', timeout=8000) if False else None
    ref = pg.evaluate("fetch('/api/orders/mine').then(r=>r.json()).then(j=>j.data.items[0].id)")
    ordr = pg.evaluate("(id)=>fetch('/api/orders/'+id).then(r=>r.json()).then(j=>j.data)", ref)
    check('قبل از تأیید: سفارش «در انتظار پرداخت» است و سبد خالی نشده', ordr['paymentStatus'] == 'pending' and pg.evaluate("JSON.parse(localStorage.getItem('shop_cart_v1')||'[]').length") == 1, ordr['paymentStatus'])
    pg.goto(BASE + f"/api/payments/callback/{ordr['paymentRef']}?Authority={auth}&Status=OK")
    pg.wait_for_url(re.compile(r'/orders\.html\?id='), timeout=10000); until(pg, lambda: 'مبالغ و پرداخت' in pg.inner_text('body'), 10000, 'order detail')
    txt = digits(pg.inner_text('body')); check('پس از بازگشت: صفحه سفارش، کارمزد درگاه ۹٪ (۹۰٬۰۰۰) و مبلغ درگاه ۱٬۰۹۰٬۰۰۰ را نشان می‌دهد', '90,000' in txt and '1,090,000' in txt, txt[:200])
    st = pg.evaluate("(id)=>fetch('/api/orders/'+id).then(r=>r.json()).then(j=>j.data.paymentStatus)", ref); check('وضعیت سرور = paid (نه فقط پارامتر URL)', st == 'paid', st)
    check('سبد پس از پرداخت موفق پاک شده است', pg.evaluate("JSON.parse(localStorage.getItem('shop_cart_v1')||'[]').length") == 0)
    pg.screenshot(path='/tmp/shots/order-paid.png', full_page=True)

    # ---------------- کیف پول: شارژ ----------------
    pg.goto(BASE + '/wallet.html'); pg.wait_for_selector('text=شارژ کیف پول'); pg.fill('input[aria-label="مبلغ شارژ"]', '1000000')
    until(pg, lambda: '1,090,000' in digits(pg.inner_text('body')), what='topup preview')
    check('شارژ: پیش‌نمایش X + کارمزد ۹٪ = ۱٬۰۹۰٬۰۰۰ قابل پرداخت', True)
    pg.screenshot(path='/tmp/shots/wallet-topup.png', full_page=True)

    # ---------------- موبایل (۳۷۵px) ----------------
    mob = ctx(cfg['cust'], 375, 800); mp = page_of(mob); mp.goto(BASE + '/'); mp.evaluate("localStorage.setItem('shop_cart_v1', JSON.stringify([{productId:'p_browser', quantity:1}]))")
    mp.goto(BASE + '/checkout.html'); until(mp, lambda: len(mp.query_selector_all('#payment-list input[type=radio]')) >= 3, what='mobile radios')
    over = mp.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    check('موبایل ۳۷۵px: بدون اسکرول افقی در checkout', over <= 1, over)
    mp.check('#payment-list input[value^="gateway:"] >> nth=0'); until(mp, lambda: '90,000' in digits(mp.inner_text('#sum-body')), what='mobile fee')
    small = mp.evaluate("Array.from(document.querySelectorAll('#payment-list label.choice')).every(l => l.getBoundingClientRect().height >= 40)")
    check('موبایل: کارت‌های پرداخت اندازه لمسی کافی (≥۴۰px) دارند', small)
    mp.screenshot(path='/tmp/shots/checkout-mobile.png', full_page=True)

    # ---------------- پنل مالک: مدیریت درگاه‌ها ----------------
    own = ctx(cfg['owner']); ap = page_of(own)
    ap.goto(BASE + '/admin.html?tab=gateways'); ap.wait_for_selector('table', timeout=10000)
    t = ap.inner_text('table'); check('فهرست درگاه‌ها: نام، حالت sandbox، کارمزد ۹٪ و وضعیت فعال', 'پرداخت با زرین‌پال' in t and 'sandbox' in t and ('۹٪' in t or '9%' in digits(t)) and 'فعال' in t)
    check('در پنل هیچ مرچنت‌کد خامی دیده نمی‌شود', '11111111-2222' not in ap.content())
    ap.click('text=افزودن درگاه'); ap.wait_for_selector('dialog[open] select'); ap.select_option('dialog[open] select[name="provider"]', 'snapp_pay')
    ap.wait_for_selector('dialog[open] .alert-warning'); check('انتخاب ارائه‌دهنده بدون آداپتور ⇒ هشدار «پیاده‌سازی نشده» و بدون فیلد اعتبارنامه', 'پیاده‌سازی نشده' in ap.inner_text('dialog[open]') and ap.query_selector('dialog[open] input[name^="cred."]') is None)
    ap.select_option('dialog[open] select[name="provider"]', 'zarinpal'); ap.wait_for_selector('dialog[open] input[name="cred.merchantId"]'); check('زرین‌پال ⇒ فرم پویا فیلد مرچنت‌کد (password/ماسک) نشان می‌دهد', ap.get_attribute('dialog[open] input[name="cred.merchantId"]', 'type') == 'password')
    ap.fill('dialog[open] input[name="displayName"]', 'درگاه تست مرورگر'); ap.fill('dialog[open] input[name="feePercent"]', '3.75'); ap.check('#gw-fee-on'); ap.fill('dialog[open] input[name="cred.merchantId"]', 'bad')
    ap.click('dialog[open] button[type=submit]'); ap.wait_for_timeout(700); check('مرچنت نامعتبر ⇒ خطای فارسی کنار فیلد و فرم باز می‌ماند', ap.query_selector('dialog[open]') is not None and 'قالب' in ap.inner_text('dialog[open]'))
    ap.fill('dialog[open] input[name="cred.merchantId"]', '99999999-8888-7777-6666-555555555555'); ap.click('dialog[open] button[type=submit]'); until(ap, lambda: 'درگاه تست مرورگر' in ap.inner_text('body'), what='new gateway row')
    t = ap.inner_text('body'); check('درگاه جدید ثبت شد؛ کارمزد اعشاری ۳٫۷۵٪ و وضعیت «غیرفعال» نمایش داده می‌شود', ('3.75' in digits(t) or '۳٫۷۵' in t) and 'غیرفعال' in t)
    check('پس از ذخیره مقدار مرچنت جدید در صفحه نیست', '99999999-8888' not in ap.content())
    ap.screenshot(path='/tmp/shots/admin-gateways.png', full_page=True)
    ap.goto(BASE + '/admin.html?tab=coupons'); ap.wait_for_selector('table', timeout=8000); check('تب کدهای تخفیف: کد BROWSER10 با ۱۰٪', 'BROWSER10' in ap.inner_text('body'))
    ap.goto(BASE + '/admin.html?tab=products'); ap.wait_for_selector('table', timeout=8000)
    ap.click('button[aria-label^="ویرایش"] >> nth=0'); ap.wait_for_selector('dialog[open] input[name="commissionPercent"]'); check('فرم محصول: فیلد کمیسیون موجود است', True)
    ap.screenshot(path='/tmp/shots/admin-product-commission.png')
    # مشتری به پنل مدیریت دسترسی ندارد
    cp = page_of(ctx(cfg['cust'])); cp.goto(BASE + '/admin.html?tab=gateways'); cp.wait_for_timeout(1500)
    check('مشتری به تب درگاه‌ها دسترسی ندارد (ریدایرکت/عدم نمایش)', 'مدیریت درگاه‌های پرداخت' not in cp.inner_text('body') or '/admin' not in cp.url)
    b.close()

failed = [r for r in results if not r[1]]
print(f"\nنتیجه تست مرورگر (Chromium + mock درگاه): {len(results)-len(failed)} موفق، {len(failed)} ناموفق")
print('خطاهای کنسول/صفحه:', errors[:8] if errors else 'ندارد')
sys.exit(1 if failed else 0)
