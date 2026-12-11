# تست‌ها

همهٔ تست‌های Node روی **پوشهٔ موقت** اجرا می‌شوند (به `database/` شما دست نمی‌زنند) و بدون اینترنت کار می‌کنند. پیامک/ایمیل «جعلی» است و درگاه پرداخت «mock» است.

| فرمان | نوع | پوشش |
|---|---|---|
| `npm run selftest` | unit | دیتابیس، نشست، اعتبارسنجی، قیمت‌گذاری، پیکربندی |
| `npm run test:stage1` | integration | OTP موبایل/ایمیل، نشست ۴۸ ساعته، بازیابی، شرط ایمیل یا موبایل تأییدشده |
| `npm run test:stage2` | integration | تیکت‌ها و اعلان‌ها، IDOR |
| `npm run test:stage3` | integration | کیف پول، دفتر کل، برداشت، بازگشت وجه، هم‌زمانی |
| `npm run test:stage4` | unit + integration + **mock** زرین‌پال | درگاه‌ها، کارمزد، چرخهٔ پرداخت، شارژ، پرداخت ترکیبی، کد تخفیف، کمیسیون |
| `npm run test:db` | شبیه‌سازی کرش | ژورنال دیتابیس و بازیابی |
| `npm run test:stage5` | integration + unit | امنیت، قوانین قابل‌ویرایش، SEO، آپلود/تصویر (sharp واقعی اگر نصب باشد) |
| `npm run test:stage6` | integration | اعلان‌های امنیتی، مدیریت اعلان‌ها، حسابرسی، بازگشت وجه، نرمال‌سازی متن |
| `npm run test:all` | همهٔ بالا | |
| `npm run bench:auth` | اندازه‌گیری | سرعت ورود |

## تست مرورگر (Chromium واقعی با Playwright — اختیاری؛ نیاز به نصب Playwright و Chromium)
```
node scripts/browser-fixture.js 3555 /tmp/fixture.json &     # سرور تست با دادهٔ موقت، پیامک/ایمیل/درگاه جعلی
python3 scripts/browser-stage4.py /tmp/fixture.json           # checkout، کارمزد، درگاه mock، پنل درگاه‌ها
python3 scripts/browser-stage5.py /tmp/fixture.json           # قوانین، XSS، SEO، تصویر واقعی
python3 scripts/browser-stage6.py /tmp/fixture.json           # ثبت‌نام/ورود OTP، تیکت، کیف پول، بازگشت وجه، دسترس‌پذیری (آخر اجرا شود)
```
پیش از هر بار اجرای مجموعهٔ کامل، fixture را دوباره بسازید (داده‌ها تغییر می‌کنند).

## آنچه تست نشده
زرین‌پال سندباکس/واقعی، Melipayamak واقعی، تحویل واقعی SMTP، ابزارهای گوگل، مرورگرهای Firefox/Safari، ابزار خوانندهٔ صفحه، تست بار. جزئیات: `docs/PROGRESS.md`.
