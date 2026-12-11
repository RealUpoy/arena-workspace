# سئوی فنی و Google Search Console

> هیچ تضمینی برای ایندکس‌شدن یا رتبهٔ گوگل وجود ندارد؛ این‌ها فقط پیش‌نیازهای فنی‌اند.

## آنچه پیاده‌سازی شده (و تست شده)
| مورد | رفتار |
|---|---|
| `/robots.txt` | صفحه‌های خصوصی (admin، cart، checkout، login، register، profile، orders، wallet، tickets، notifications) و `/api/` مسدود؛ خط `Sitemap:` از `PUBLIC_URL` ساخته می‌شود |
| `/sitemap.xml` | خانه، محصولات، قوانین، دسته‌های دارای محصول، محصولات «فعال» با `lastmod`؛ حداکثر ۵۰٬۰۰۰ آدرس |
| canonical | هر صفحهٔ عمومی؛ پارامترهای اضافه (`utm_*`, `page`, `sort`, `q`) از canonical حذف می‌شود؛ دسته نامعتبر ⇒ canonical بدون دسته |
| title / description / OpenGraph / Twitter | صفحهٔ محصول، دسته، قوانین (از محتوای ویرایش‌شده)، خانه |
| JSON-LD | خانه: `WebSite` + `Organization`؛ محصول: `Product` (+`Offer`) و `BreadcrumbList` |
| noindex | صفحه‌های خصوصی و پاسخ‌های `/api` (هم هدر `X-Robots-Tag` و هم meta)؛ ۴۰۴ ها |
| ۴۰۴ واقعی | محصول ناموجود/غیرفعال/بدون slug ⇒ کد HTTP 404 (نه «۲۰۰ با پیام خطا») |
| امنیت | آدرس پایه فقط از `PUBLIC_URL` (هدر Host در production نادیده است)؛ همهٔ مقدارهای پویا escape می‌شوند؛ JSON-LD با `<`، `>`، `&` امن‌سازی می‌شود (تست XSS دارد) |

### ارز در JSON-LD
قیمت داخلی سایت «تومان» است ولی schema.org ارز ISO می‌خواهد؛ فقط برای همین خروجی `priceCurrency: "IRR"` و `price = تومان × ۱۰` (ریال) نوشته می‌شود.

### دامنهٔ canonical
`PUBLIC_URL` را روی دامنهٔ ترجیحی بگذارید (مثلاً `https://example.com`). تا مطمئن نشده‌اید کدام دامنه (با/بدون www) اصلی است، مقدار را عوض نکنید و ریدایرکت دامنهٔ دیگر را در هاست/پروکسی تنظیم کنید. در production اگر `PUBLIC_URL` خالی باشد، canonical و sitemap آدرس مطلق نمی‌سازند.

## راه‌اندازی Search Console (شما انجام دهید)
۱. در search.google.com/search-console یک «Property» از نوع **Domain** یا **URL prefix** (`https://دامنه‌شما/`) بسازید.
۲. یکی از دو روش تأیید مالکیت:
   * **متا تگ:** گوگل `<meta name="google-site-verification" content="XXXX">` می‌دهد. فقط مقدار `content` را در تنظیمات هاست به‌صورت `GOOGLE_SITE_VERIFICATION=XXXX` بگذارید و سرور را ری‌استارت کنید؛ تگ در صفحهٔ اصلی درج می‌شود.
   * **فایل HTML:** گوگل نام فایلی مثل `google1234abcd5678efgh.html` می‌دهد. `GOOGLE_VERIFICATION_FILE=google1234abcd5678efgh.html` را تنظیم کنید؛ سرور همان مسیر را با محتوای لازم می‌سازد (نیازی به آپلود فایل نیست).
   (توکن واقعی در پروژه نیست؛ مقدارهای بالا نمونه‌اند. اگر مقدار فرمت نامعتبر باشد نادیده گرفته می‌شود.)
۳. «Verify» را بزنید. بعد: Sitemaps ← `sitemap.xml` را ثبت کنید.
۴. برای چند صفحهٔ مهم «URL Inspection» ← «Request indexing». از «Rich Results Test» برای آدرس یک محصول استفاده کنید (در محیط ساخت اجرا **نشده**).
۵. نکته: صفحه‌های محصول پویا هستند ولی متا/JSON-LD آن‌ها در HTML اولیه سرور درج می‌شود (بدون نیاز به اجرای جاوااسکریپت).

## محدودیت‌های شناخته‌شده
* آدرس محصول هنوز `product-details.html?slug=…` است (تغییر به مسیر تمیز `/product/slug` نیاز به بازنویسی مسیرها و ریدایرکت ۳۰۱ دارد؛ انجام نشد).
* `hreflang`، صفحه‌بندی `rel=prev/next` و sitemap تصویر پیاده‌سازی نشده.
* هیچ آزمون واقعی با ابزارهای گوگل (Rich Results Test، PageSpeed) اجرا نشده است.
