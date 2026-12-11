"""
تست مرورگر مرحله ۶ — سناریوهای انتها‌به‌انتها با Chromium واقعی (Playwright) + بررسی دسترس‌پذیری پایه.
پیامک/ایمیل جعلی (کدها فقط از پورت جانبی fixture خوانده می‌شود)؛ درگاه پرداخت پیوند نمی‌خورد (این‌جا فقط پرداخت با کیف پول).
اجرا: node scripts/browser-fixture.js 3555 /tmp/fixture.json &  سپس  python3 scripts/browser-stage6.py /tmp/fixture.json
"""
import json, re, sys, time, urllib.request
from playwright.sync_api import sync_playwright
cfg = json.load(open(sys.argv[1])); BASE = f"http://127.0.0.1:{cfg['port']}"; SIDE = f"http://127.0.0.1:{cfg['port']+1}"
results = []; errors = []; dialogs = []
def check(name, cond, detail=''):
    results.append((name, bool(cond), detail)); print(('  ✔ ' if cond else '  ✘ ') + name + ('' if cond else '  -> ' + str(detail)[:400]))
def digits(s): return s.translate(str.maketrans('۰۱۲۳۴۵۶۷۸۹٬٫', '0123456789,.'))
def until(pg, cond, timeout=10000, what=''):
    w = 0
    while w <= timeout:
        try:
            if cond(): return True
        except Exception: pass
        pg.wait_for_timeout(150); w += 150
    raise AssertionError('timeout: ' + what)
def otp(target, pg=None):
    for _ in range(40):
        c = json.loads(urllib.request.urlopen(f"{SIDE}/otp?target={target}").read())['code']
        if c: return c
        time.sleep(0.15)
    raise AssertionError('no otp for ' + target)

with sync_playwright() as p:
    b = p.chromium.launch()
    def ctx(token=None, w=1280, h=900):
        c = b.new_context(viewport={'width': w, 'height': h}, locale='fa-IR')
        if token: c.add_cookies([{'name': cfg['cookieName'], 'value': token, 'domain': '127.0.0.1', 'path': '/'}])
        c.route(re.compile(r'https://(fonts\.googleapis|fonts\.gstatic)\.com/.*'), lambda r: r.abort())
        return c
    def page_of(c):
        pg = c.new_page(); pg.on('pageerror', lambda e: errors.append(('pageerror', str(e)[:200]))); pg.on('dialog', lambda d: (dialogs.append(d.message), d.dismiss()))
        pg.on('console', lambda m: errors.append(('console', m.text[:200])) if m.type == 'error' and 'ERR_NAME_NOT_RESOLVED' not in m.text and 'ERR_FAILED' not in m.text and not re.search(r'status of (400|401|403|404|409|429)', m.text) else None)
        return pg
    def menu_user(pg): return pg.evaluate("Shop.auth.user ? Shop.auth.user.name + '|' + (Shop.auth.user.phoneVerified ? 'pv' : 'nopv') : null")
    def confirm(pg, label='تأیید'):
        pg.click(f'dialog[open] button[value="ok"]')

    # ============ ۱) ثبت‌نام با موبایل (۳ مرحله) ============
    c1 = ctx(); pg = page_of(c1); phone = '09130001122'
    pg.goto(BASE + '/register.html'); pg.fill('#o-id', phone); pg.click('#otp-send'); until(pg, lambda: pg.is_visible('#o-code'), what='code step')
    pg.fill('#o-code', '000000'); pg.click('#otp-verify'); until(pg, lambda: 'نادرست' in pg.inner_text('#otp-step-code') or 'منقضی' in pg.inner_text('#otp-step-code'), what='bad code msg')
    check('کد نادرست: پیام فارسی و ماندن در مرحلهٔ کد', pg.is_visible('#o-code'))
    pg.fill('#o-code', otp(phone)); pg.click('#otp-verify'); until(pg, lambda: pg.is_visible('#o-name'), what='name step')
    pg.fill('#o-name', 'کاربر موبایلی'); pg.click('#otp-name-save'); until(pg, lambda: pg.url.rstrip('/') == BASE or pg.url == BASE + '/', what='redirect home'); pg.wait_for_timeout(600)
    check('ثبت‌نام موبایلی ۳ مرحله‌ای: وارد شد و نام ذخیره شد، موبایل تأییدشده', menu_user(pg) == 'کاربر موبایلی|pv', menu_user(pg))
    ck = [x for x in c1.cookies() if x['name'] == cfg['cookieName']][0]; left = ck['expires'] - time.time()
    check('کوکی نشست: HttpOnly، SameSite، انقضای ≈ ۴۸ ساعت', ck['httpOnly'] and ck['sameSite'] in ('Lax', 'Strict') and 47.8 * 3600 < left < 48.2 * 3600, (ck['httpOnly'], ck['sameSite'], left / 3600))
    check('توکن نشست در localStorage/sessionStorage نیست', pg.evaluate("JSON.stringify(Object.assign({}, localStorage, sessionStorage))").find(ck['value'][:12]) == -1)
    # خروج و ورود دوباره (حساب موجود: بدون مرحلهٔ نام)
    pg.click('[aria-label="منوی حساب کاربری"]'); pg.click('text=خروج از حساب >> nth=0'); until(pg, lambda: pg.evaluate("Shop.auth.user") is None, what='logout')
    check('خروج: نشست باطل (API /me بدون کاربر)', pg.evaluate("fetch('/api/auth/me').then(r=>r.json()).then(j=>j.data.user)") is None)
    pg.goto(BASE + '/login.html'); pg.fill('#o-id', '+98' + phone[1:]); pg.click('#otp-send'); until(pg, lambda: pg.is_visible('#o-code')); pg.fill('#o-code', otp(phone)); pg.click('#otp-verify'); until(pg, lambda: pg.url.rstrip('/') == BASE, what='login redirect'); pg.wait_for_timeout(500)
    check('ورود دوباره (قالب +98): همان حساب، بدون مرحلهٔ نام', menu_user(pg) == 'کاربر موبایلی|pv', menu_user(pg))

    # ============ ۲) ثبت‌نام با ایمیل + خرید با شماره گیرنده (بدون نیاز به OTP موبایل) ============
    c2 = ctx(); pg = page_of(c2); email = 'e2e.user@example.com'
    pg.goto(BASE + '/register.html'); pg.fill('#o-id', email); pg.click('#otp-send'); until(pg, lambda: pg.is_visible('#o-code')); pg.fill('#o-code', otp(email)); pg.click('#otp-verify'); until(pg, lambda: pg.is_visible('#otp-skip-name')); pg.click('#otp-skip-name'); until(pg, lambda: pg.url.rstrip('/') == BASE); pg.wait_for_timeout(500)
    check('ثبت‌نام ایمیلی با رد کردن مرحلهٔ نام (تکمیل بعدی در پروفایل)', (menu_user(pg) or '').endswith('nopv'), menu_user(pg))
    pg.evaluate("localStorage.setItem('shop_cart_v1', JSON.stringify([{productId:'p_cheap', quantity:1}]))"); pg.goto(BASE + '/checkout.html'); pg.wait_for_selector('#f-fullName')
    pg.fill('#f-fullName', 'کاربر ایمیلی'); pg.fill('#f-phone', '09130009999'); pg.select_option('#f-province', 'تهران'); pg.fill('#f-city', 'تهران'); pg.fill('#f-address', 'خیابان آزمایش پلاک ۱ واحد ۲'); pg.fill('#f-postal', '1234567890')
    until(pg, lambda: len(pg.query_selector_all('#payment-list input[type=radio]')) >= 2, what='payment options'); pg.check('#payment-list input[value="dev_simulated"]'); pg.check('#f-terms'); pg.click('#co-submit')
    until(pg, lambda: 'سفارش شما ثبت شد' in pg.inner_text('body'), 12000, 'email user order success without phone OTP')
    check('خرید کاربر ایمیلی فقط با شماره تحویل‌گیرنده (بدون OTP موبایل): ثبت شد', 'سفارش شما ثبت شد' in pg.inner_text('body'))
    pg.goto(BASE + '/profile.html#h-contact'); until(pg, lambda: pg.is_visible('#c-id')); pg.fill('#c-id', '09130009999'); pg.click('#c-send'); until(pg, lambda: pg.is_visible('#c-code')); pg.fill('#c-code', otp('09130009999')); pg.click('#c-verify'); until(pg, lambda: 'تأییدشده' in pg.inner_text('#contact-state'), what='contact verified')
    check('تأیید اختیاری موبایل در پروفایل با OTP: وضعیت «تأییدشده»', 'موبایل: 09130009999 (تأییدشده)' in digits(pg.inner_text('#contact-state')) or 'تأییدشده' in pg.inner_text('#contact-state'))

    # ============ ۳) تیکت: کاربر ↔ مدیر + اعلان ============
    pg.goto(BASE + '/tickets.html'); pg.wait_for_selector('#tk-subject'); pg.fill('#tk-subject', 'مشکل در ارسال سفارش'); pg.select_option('#tk-cat', 'order'); pg.fill('#tk-msg', 'سلام، سفارش من هنوز ارسال نشده است.'); pg.click('text=ارسال تیکت'); until(pg, lambda: 'id=' in pg.url and 'سلام' in pg.inner_text('body'), what='ticket created')
    tid = re.search(r'id=([^&]+)', pg.url).group(1); check('ایجاد تیکت در UI: صفحهٔ گفتگو با وضعیت «باز»', 'باز' in pg.inner_text('body'))
    own = ctx(cfg['owner']); ap = page_of(own); ap.goto(BASE + f'/admin.html?tab=tickets&id={tid}'); until(ap, lambda: ap.query_selector('dialog[open] textarea') is not None, what='admin ticket dialog')
    ap.fill('dialog[open] textarea', 'سلام، سفارش شما امروز ارسال می‌شود.'); ap.click('dialog[open] >> text=ارسال پاسخ'); until(ap, lambda: 'امروز ارسال می‌شود' in ap.inner_text('dialog[open]'), what='admin reply shown')
    pg.goto(BASE + '/notifications.html'); until(pg, lambda: 'پاسخ جدید به تیکت' in pg.inner_text('body'), what='notification'); check('اعلان درون‌سایتی پاسخ پشتیبانی برای کاربر (بدون متن پیام)', 'امروز ارسال می‌شود' not in pg.inner_text('body'))
    badge = pg.evaluate("(document.querySelector('[data-notif-count]')||{}).textContent||''"); check('شمارندهٔ اعلان خوانده‌نشده در منوی حساب', digits(badge).strip() not in ('', '0'), badge)
    pg.click('text=پاسخ جدید به تیکت شما'); until(pg, lambda: 'tickets.html' in pg.url and 'امروز ارسال می‌شود' in pg.inner_text('body'), what='go to ticket'); check('کلیک اعلان ⇒ تیکت با پاسخ پشتیبانی', True)
    pg.fill('#tk-reply', 'ممنون از پاسخ شما.'); pg.click('text=ارسال پاسخ'); until(pg, lambda: 'ممنون از پاسخ' in pg.inner_text('body'), what='user reply')
    ap.goto(BASE + '/admin.html?tab=tickets'); ap.wait_for_selector('table'); check('مدیر: تیکت با پاسخ تازهٔ کاربر «جدید» است', 'جدید' in ap.inner_text('table'))

    # ============ ۴) کیف پول: برداشت، تأیید مالک، پرداخت با کیف پول، بازگشت وجه ============
    c3 = ctx(cfg['cust']); cp = page_of(c3); cp.goto(BASE + '/wallet.html'); until(cp, lambda: '300,000' in digits(cp.inner_text('body')), what='wallet balance')
    check('کیف پول: موجودی ۳۰۰٬۰۰۰ تومان و تراکنش ثبت‌شده با کد یکتا نمایش داده می‌شود', re.search(r'WT-[A-Z0-9-]+', cp.inner_text('body')) is not None)
    cp.fill('#wd-amount', '100000'); cp.select_option('#wd-method', 'card'); cp.fill('#wd-dest', '6037997000000011'); cp.fill('#wd-holder', 'مشتری تست'); cp.click('text=ثبت درخواست برداشت'); until(cp, lambda: cp.query_selector('dialog[open]') is not None); confirm(cp)
    until(cp, lambda: 'شماره کارت نامعتبر' in cp.inner_text('body'), what='bad card msg'); check('برداشت با کارت نامعتبر (Luhn): خطای فارسی کنار فیلد', True)
    cp.fill('#wd-dest', '6037997000000019'); cp.click('text=ثبت درخواست برداشت'); until(cp, lambda: cp.query_selector('dialog[open]') is not None); confirm(cp); until(cp, lambda: 'در انتظار بررسی' in cp.inner_text('body'), what='withdrawal pending')
    check('درخواست برداشت ثبت شد؛ کارت ماسک‌شده و موجودی آزاد ۲۰۰٬۰۰۰', '6037' in cp.inner_text('body') and '997000000019' not in cp.inner_text('body') and '200,000' in digits(cp.inner_text('body')))
    ap.goto(BASE + '/admin.html?tab=wallet'); ap.click('text=درخواست‌های برداشت'); until(ap, lambda: ap.query_selector('table') is not None and 'مشتری تست' in ap.inner_text('table'), what='admin withdrawals'); ap.click('table >> text=بررسی >> nth=0'); until(ap, lambda: ap.query_selector('dialog[open]') is not None)
    ap.fill('dialog[open] input[aria-label="کد پیگیری انتقال"]', 'TRK-E2E-1'); ap.click('dialog[open] >> text=تکمیل (انتقال انجام شد)'); until(ap, lambda: ap.query_selector('dialog[open] button[value="ok"]') is not None); ap.click('dialog[open] button[value="ok"]'); ap.wait_for_timeout(800)
    cp.reload(); until(cp, lambda: 'انجام شد' in cp.inner_text('body') and 'TRK-E2E-1' in cp.inner_text('body'), what='withdrawal paid'); check('پس از تأیید مالک: وضعیت «انجام شد» و کد پیگیری برای مشتری', True)
    cp.evaluate("localStorage.setItem('shop_cart_v1', JSON.stringify([{productId:'p_cheap', quantity:1}]))"); cp.goto(BASE + '/checkout.html'); until(cp, lambda: len(cp.query_selector_all('#payment-list input[type=radio]')) >= 2)
    cp.select_option('#f-province', 'تهران'); cp.check('#payment-list input[value="wallet"]'); cp.check('#f-terms'); until(cp, lambda: not cp.is_disabled('#co-submit'), what='submit enabled'); cp.click('#co-submit'); until(cp, lambda: cp.query_selector('text=سفارش شما ثبت شد') is not None or 'orders.html' in cp.url or 'ثبت شد' in cp.inner_text('body'), 12000, 'order placed')
    cp.goto(BASE + '/orders.html'); until(cp, lambda: cp.query_selector('table, .order-card, a[href*="orders.html?id="]') is not None, what='orders list'); oid = cp.evaluate("fetch('/api/orders/mine').then(r=>r.json()).then(j=>j.data.items[0].id)"); cp.goto(BASE + f'/orders.html?id={oid}'); until(cp, lambda: 'پرداخت' in cp.inner_text('body'))
    paid = cp.evaluate("(id)=>fetch('/api/orders/'+id).then(r=>r.json()).then(j=>[j.data.paymentStatus, j.data.paidAmount, j.data.gatewayFee])", oid); check('پرداخت با کیف پول در UI: سفارش پرداخت‌شده، کارمزد درگاه ۰', paid[0] == 'paid' and paid[2] == 0, paid)
    bal0 = cp.evaluate("fetch('/api/wallet').then(r=>r.json()).then(j=>j.data.balance)")
    ap.goto(BASE + '/admin.html?tab=orders'); ap.wait_for_selector('table'); ap.click(f'button[aria-label="جزئیات سفارش {oid}"]'); until(ap, lambda: ap.query_selector('dialog[open] select[aria-label="وضعیت جدید سفارش"]') is not None, what='status select'); ap.select_option('dialog[open] select[aria-label="وضعیت جدید سفارش"]', 'unavailable'); ap.click('dialog[open] button:has-text("ثبت وضعیت جدید")'); until(ap, lambda: ap.query_selector('dialog[open] button[value="ok"]') is not None); ap.click('dialog[open] button[value="ok"]'); ap.wait_for_timeout(1200)
    cp.goto(BASE + f'/orders.html?id={oid}'); until(cp, lambda: 'کل مبلغ پرداخت‌شده' in cp.inner_text('body'), what='refund banner')
    bal1 = cp.evaluate("fetch('/api/wallet').then(r=>r.json()).then(j=>j.data.balance)"); check('«کالا ناموجود» توسط مالک: پیام بازگشت کل مبلغ به کیف پول برای مشتری + موجودی دقیقاً +۵۰٬۰۰۰', bal1 - bal0 == 50000 and 'RF-' in cp.inner_text('body'), (bal0, bal1))

    # ============ ۵) مدیریت کاربر: بستن نشست‌ها ============
    ap.goto(BASE + '/admin.html?tab=users'); ap.wait_for_selector('table'); ap.fill('input[aria-label="جستجوی کاربر"]', 'u_cust@example.com'); ap.wait_for_timeout(1000)
    ap.click('button[aria-label^="جزئیات"] >> nth=0'); until(ap, lambda: 'کیف پول' in ap.inner_text('dialog[open]') or ap.query_selector('dialog[open] button:has-text("بستن همه نشست‌ها")') is not None, what='user detail')
    check('جزئیات کاربر (مالک): کیف پول، نشست‌های فعال و دکمه‌های امنیتی', 'نشست‌های فعال' in ap.inner_text('dialog[open]') and ap.query_selector('dialog[open] button:has-text("بستن همه نشست‌ها")') is not None and ap.query_selector('dialog[open] button:has-text("بازیابی حساب")') is not None)
    ap.click('dialog[open] button:has-text("بستن همه نشست‌ها")'); until(ap, lambda: ap.query_selector('dialog[open] button[value="ok"]') is not None); ap.click('dialog[open] button[value="ok"]'); ap.wait_for_timeout(900)
    cp.goto(BASE + '/'); cp.wait_for_timeout(700); check('پس از «بستن نشست‌ها» توسط مالک: مشتری دیگر وارد نیست', cp.evaluate("Shop.auth.user") is None)
    for tab in ['payments', 'audit', 'notifications']:
        ap.goto(BASE + f'/admin.html?tab={tab}'); ap.wait_for_timeout(900)
    ap.goto(BASE + '/admin.html?tab=audit'); until(ap, lambda: 'admin.revoke_sessions' in ap.inner_text('body'), what='audit rows'); check('گزارش حسابرسی نمایش داده می‌شود و اقدام «بستن نشست» ثبت شده است', True)
    ap.goto(BASE + '/admin.html?tab=payments'); until(ap, lambda: 'RF-' in ap.inner_text('body'), what='refund row'); check('تب پرداخت‌ها و بازگشت وجه: رکورد بازگشت وجه با کد RF-', True)

    # ============ ۶) دسترس‌پذیری پایه (خودکار) ============
    A11Y = """() => {
      const out = []; const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const name = (e) => (e.getAttribute('aria-label') || '').trim() || (e.getAttribute('aria-labelledby') && Array.from(e.getAttribute('aria-labelledby').split(' ')).map(i => (document.getElementById(i) || {}).textContent || '').join('').trim()) || (e.id && document.querySelector('label[for="' + CSS.escape(e.id) + '"]') ? 'L' : '') || (e.closest('label') ? 'L' : '') || (e.getAttribute('title') || '').trim() || (e.textContent || '').trim() || (e.querySelector('img[alt]') && e.querySelector('img[alt]').alt.trim()) || (e.getAttribute('placeholder') && e.tagName !== 'BUTTON' ? '' : '');
      const html = document.documentElement; if (html.lang !== 'fa') out.push('lang=' + html.lang); if (getComputedStyle(html).direction !== 'rtl') out.push('dir');
      if (!document.querySelector('meta[name=viewport]')) out.push('viewport');
      if (!document.querySelector('main, [role=main]')) out.push('no main');
      const h1 = Array.from(document.querySelectorAll('h1')).filter(vis); if (h1.length !== 1) out.push('h1 count ' + h1.length);
      document.querySelectorAll('img').forEach(i => { if (!i.hasAttribute('alt')) out.push('img no alt ' + (i.src || '').slice(-30)); });
      document.querySelectorAll('input:not([type=hidden]), select, textarea').forEach(e => { if (vis(e) && !name(e)) out.push('field no label #' + e.id + ' name=' + e.name); });
      document.querySelectorAll('button, a[href]').forEach(e => { if (e.closest('[aria-hidden="true"]')) return; /* الگوی استاندارد: لینک تکراری تصویر کارت، پنهان از AT و خارج از ترتیب Tab */ if (vis(e) && !name(e)) out.push('no accessible name: ' + e.outerHTML.slice(0, 70)); });
      const ids = {}; document.querySelectorAll('[id]').forEach(e => { ids[e.id] = (ids[e.id] || 0) + 1; }); Object.keys(ids).forEach(k => { if (ids[k] > 1) out.push('dup id ' + k); });
      return out;
    }"""
    CONTRAST = """() => {
      const lum = (c) => { const m = c.match(/\\d+(\\.\\d+)?/g).map(Number); const a = m.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; };
      const bgOf = (e) => { while (e) { const c = getComputedStyle(e).backgroundColor; const m = c.match(/[\\d.]+/g); if (m && (m.length < 4 || Number(m[3]) > 0.5)) return c; e = e.parentElement; } return 'rgb(255,255,255)'; };
      const res = []; const els = Array.from(document.querySelectorAll('main p, main h1, main h2, main a, main button, main label, main li, main td')).filter(e => e.innerText && e.innerText.trim().length > 1 && e.getBoundingClientRect().width > 0).slice(0, 60);
      const overImage = (e) => { while (e) { const bi = getComputedStyle(e).backgroundImage; if (bi && bi !== 'none') return true; if (e.matches && e.matches('.tile, .tile-cap')) return true; e = e.parentElement; } return false; };
      els.forEach(e => { if (overImage(e)) return; /* متن روی تصویر/گرادیان: کنتراست خودکار محاسبه نمی‌شود (محدودیت شناخته‌شده) */ const fg = getComputedStyle(e).color; const bg = bgOf(e); const l1 = lum(fg); const l2 = lum(bg); const r = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); const fs = parseFloat(getComputedStyle(e).fontSize); const need = fs >= 24 ? 3 : 4.5; if (r < need) res.push(e.tagName + ' "' + e.innerText.trim().slice(0, 25) + '" ' + r.toFixed(2) + ' < ' + need); });
      return res;
    }"""
    a11y_pages = [('/', None), ('/products.html', None), ('/product-details.html?slug=p-pic', None), ('/login.html', None), ('/register.html', None), ('/cart.html', None), ('/terms.html', None), ('/404-nothing', None),
                  ('/checkout.html', 'cust'), ('/profile.html', 'cust'), ('/wallet.html', 'cust'), ('/tickets.html', 'cust'), ('/orders.html', 'cust'), ('/notifications.html', 'cust'),
                  ('/admin.html?tab=gateways', 'owner'), ('/admin.html?tab=wallet', 'owner'), ('/admin.html?tab=terms', 'owner'), ('/admin.html?tab=coupons', 'owner'), ('/admin.html?tab=payments', 'owner'), ('/admin.html?tab=audit', 'owner')]
    # نشست مشتری با بستن نشست‌ها باطل شد؛ نشست تازه با OTP
    cust2 = ctx(); cpg = page_of(cust2); cpg.goto(BASE + '/login.html'); cpg.fill('#o-id', '09121112233'); cpg.click('#otp-send'); until(cpg, lambda: cpg.is_visible('#o-code')); cpg.fill('#o-code', otp('09121112233')); cpg.click('#otp-verify'); until(cpg, lambda: cpg.url.rstrip('/') == BASE); cpg.wait_for_timeout(400)
    ctxs = {None: ctx(), 'cust': cust2, 'owner': own}
    issues = {}; contrast = {}; overflow = {}
    for url, who in a11y_pages:
        pgx = page_of(ctxs[who]); pgx.set_viewport_size({'width': 1280, 'height': 900}); pgx.goto(BASE + url); pgx.wait_for_timeout(1300)
        iss = pgx.evaluate(A11Y)
        if iss: issues[url] = iss[:6]
        if '404-nothing' not in url: contrast[url] = pgx.evaluate(CONTRAST)[:4]
        pgx.set_viewport_size({'width': 375, 'height': 800}); pgx.wait_for_timeout(300); ov = pgx.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        if ov > 1: overflow[url] = ov
        pgx.close()
    check(f'دسترس‌پذیری پایه روی {len(a11y_pages)} صفحه (lang/dir/viewport/main، یک h1، alt تصاویر، برچسب فیلدها، نام دکمه/لینک، idهای یکتا)', not issues, issues)
    check('بدون اسکرول افقی در عرض ۳۷۵px در همهٔ صفحات (از جمله پنل مدیریت)', not overflow, overflow)
    bad_c = {k: v for k, v in contrast.items() if v}; check('کنتراست رنگ متن (WCAG AA، نمونه‌گیری ۶۰ عنصر هر صفحه؛ متن روی تصویر/گرادیان استثنا)', not bad_c, bad_c)
    # صفحه‌کلید: اولین Tab روی عنصر قابل‌مشاهده با نشانگر فوکوس
    kp = page_of(ctx()); kp.goto(BASE + '/login.html'); kp.keyboard.press('Tab'); kp.wait_for_timeout(200)
    foc = kp.evaluate("(() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e); return [e.tagName, s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0, s.boxShadow !== 'none']; })()")
    check('صفحه‌کلید: اولین Tab به یک عنصر می‌رسد و نشانگر فوکوس (outline/box-shadow) دارد', foc and (foc[1] or foc[2]), foc)
    until(kp, lambda: True); kp.keyboard.press('Tab'); kp.keyboard.press('Tab'); kp.keyboard.press('Tab')
    check('Tab گیر نمی‌کند و فوکوس همچنان روی عنصر تعاملی است', kp.evaluate("document.activeElement && document.activeElement !== document.body"))
    b.close()

failed = [r for r in results if not r[1]]
print(f"\nنتیجه تست مرورگر مرحله ۶ (Chromium واقعی، E2E): {len(results)-len(failed)} موفق، {len(failed)} ناموفق")
print('خطاهای کنسول/صفحه:', errors[:8] if errors else 'ندارد'); print('dialog های ناخواسته:', dialogs if dialogs else 'ندارد')
sys.exit(1 if (failed or errors or dialogs) else 0)
