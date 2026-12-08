# ساختار داده‌ها و قواعد اعتبارسنجی

مبلغ‌ها همه **عدد صحیح به تومان** هستند. تاریخ‌ها رشته‌ی ISO (UTC). قواعد «رکورد» در `src/schemas.js` (هنگام ذخیره) و قواعد «ورودی کاربر» در `src/input.js` (هنگام دریافت درخواست) اعمال می‌شود.

## کاربر (`users.json`)

| فیلد | نوع | قاعده |
|---|---|---|
| `id` | رشته | یکتا (مثل `u_ab12cd34ef56`) |
| `name` | رشته | ۲ تا ۶۰ کاراکتر |
| `email` | رشته | حروف کوچک، یکتا، الگوی ایمیل (دامنه‌ی `.local` مجاز) |
| `phone` | رشته | یکتا؛ فقط موبایل ایران (`09…`؛ ورودی `+98…`/`98…`/ارقام فارسی نرمال می‌شود)؛ برای owner خالی |
| `city`، `address`، `postalCode` | رشته | شهر ≤۶۰، آدرس ≤۳۰۰، کد پستی ۱۰ رقم یا خالی |
| `passwordHash` | رشته | هش bcrypt؛ **هرگز در پاسخ API نمی‌آید** |
| `role` | رشته | `customer` \| `admin` \| `owner` |
| `active` | بولین | حساب غیرفعال نمی‌تواند وارد شود |
| `createdAt`، `updatedAt`، `lastLoginAt` | رشته | |

رمز عبور (ثبت‌نام/تغییر): ۸ تا ۶۴ کاراکتر، حداقل یک حرف انگلیسی و یک عدد. owner: حداقل ۱۰.

## محصول (`products.json`)

| فیلد | نوع | قاعده |
|---|---|---|
| `id` | رشته | یکتا (`p_…`) |
| `slug` | رشته | یکتا؛ حروف/عدد/خط تیره (فارسی هم مجاز)؛ اگر خالی باشد از نام ساخته می‌شود |
| `name` | رشته | ۲ تا ۱۲۰ |
| `description` | رشته | ≤۳۰۰۰ |
| `categoryId` | رشته | باید دسته‌ای موجود باشد |
| `price` | عدد صحیح | ۰ تا ۱۰٬۰۰۰٬۰۰۰٬۰۰۰ |
| `discountPercent` | عدد صحیح | ۰ تا ۹۰ (قیمت نهایی = `round(price × (۱۰۰ − تخفیف) / ۱۰۰)`) |
| `stock` | عدد صحیح | ۰ تا ۱٬۰۰۰٬۰۰۰ |
| `image` | رشته | مسیر **نسبی**: `uploads/products/<نام تصادفی>.jpg|png|webp` یا `assets/images/(products\|placeholders)/<نام>.(jpg|png|webp|svg)`؛ فایل باید وجود داشته باشد |
| `gallery` | آرایه | تا ۸ مسیر با همان قاعده |
| `active`، `featured` | بولین | |
| `soldCount` | عدد صحیح | با هر سفارش زیاد و با لغو کم می‌شود (برای «پرفروش‌ترین») |
| `createdAt`، `updatedAt` | رشته | |

## دسته‌بندی (`categories.json`)

`id` (یکتا)، `name` (۲ تا ۶۰)، `slug` (یکتا)، `sortOrder`. حذف دسته‌ای که محصول دارد ممکن نیست.

## سفارش (`orders.json`)

| فیلد | توضیح |
|---|---|
| `id` | `ORD-YYYYMMDD-XXXXXX` یکتا |
| `requestId` | (اختیاری) شناسه‌ی جلوگیری از ثبت تکراری |
| `customerId` | شناسه‌ی کاربر |
| `customerSnapshot` | `{ name, email, phone }` هنگام ثبت |
| `items[]` | هر مورد: `productId`، `name`، `slug`، `image`، `unitPrice`، `discountPercent`، `unitFinal`، `quantity`، `lineTotal` — «عکس‌برداری» قیمت؛ با تغییر قیمت محصول عوض نمی‌شود |
| `shippingAddress` | `{ fullName, phone, province, city, address, postalCode }` |
| `shippingMethod` | `{ id, name, cost }` |
| `subtotal`، `discount`، `shippingCost`، `total` | همه در سرور محاسبه می‌شود |
| `status` | `pending` → `processing` → `shipped` → `delivered`؛ لغو فقط از `pending` و `processing` (`cancelled`) |
| `paymentStatus` | `unpaid` \| `pending` \| `paid` \| `failed` \| `refunded` — **جدا از `status`**؛ فعلاً فقط `unpaid` ساخته می‌شود |
| `paymentMethod`، `simulated` | روش انتخابی؛ `simulated=true` یعنی پرداخت آزمایشی |
| `note` | توضیح مشتری (≤۳۰۰) |
| `statusHistory[]` | `{ status, at, by }` |
| `createdAt`، `updatedAt` | |

قواعد ثبت: سبد ۱ تا ۵۰ آیتم، هر تعداد ۱ تا ۹۹؛ تعداد نباید از موجودی بیشتر باشد؛ پذیرش قوانین الزامی؛ موجودی با ثبت رزرو و با لغو برگردانده می‌شود.

## تنظیمات (`settings.json`)

`storeName` (۲ تا ۸۰)، `currency`، `freeShippingThreshold` (عدد صحیح ≥۰؛ ۰ = غیرفعال)، `termsText` (≤۵۰۰)، `shippingMethods[]` (۱ تا ۶ مورد: `id` حروف کوچک/عدد/`-`/`_`، `name`، `cost`، `etaDays`، `enabled`؛ حداقل یکی فعال).

## نشست (`sessions.json`)

`idHash` (SHA-256 توکن؛ توکن خام ذخیره نمی‌شود)، `userId`، `csrf`، `createdAt`، `lastSeen`، `expiresAt` (میلی‌ثانیه).
