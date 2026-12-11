
(function () {
  'use strict';
  var S = (window.Shop = window.Shop || {});
  var DEFAULT_NAME = 'فروشگاه نمونه';
  var CONTACT_EMAIL = 'info@example.com';
  var state = (S.state = { categories: [], settings: null });

  function append(el, kids) {
    kids.forEach(function (k) {
      if (Array.isArray(k)) return append(el, k);
      if (k === null || k === undefined || k === false) return;
      el.appendChild(k && k.nodeType ? k : document.createTextNode(String(k)));
    });
  }
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.keys(v).forEach(function (d) { el.dataset[d] = v[d]; });
      else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    });
    append(el, Array.prototype.slice.call(arguments, 2));
    return el;
  }
  S.h = h;

  var nf;
  try { nf = new Intl.NumberFormat('fa-IR'); } catch (e) { nf = { format: String }; }
  S.fmt = {
    num: function (n) { n = Number(n); return Number.isFinite(n) ? nf.format(n) : ''; },
    price: function (n) { n = Number(n); return Number.isFinite(n) ? nf.format(Math.round(n)) + ' تومان' : ''; },
    percent: function (n) { return S.fmt.num(n) + '٪'; },
    // ارقام فارسی/عربی → لاتین (برای فیلدهای عددی)
    digits: function (s) { return String(s === null || s === undefined ? '' : s).replace(/[۰-۹]/g, function (c) { return String(c.charCodeAt(0) - 0x06f0); }).replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); }); },
    date: function (iso, withTime) {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      try { return new Intl.DateTimeFormat('fa-IR', withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d); }
      catch (e) { return d.toLocaleDateString(); }
    }
  };

  var NO_IMAGE = 'assets/images/placeholders/no-image.svg';
  S.url = {
    home: '/', products: '/products.html', cart: '/cart.html', checkout: '/checkout.html',
    login: '/login.html', register: '/register.html', profile: '/profile.html', orders: '/orders.html', tickets: '/tickets.html', wallet: '/wallet.html', notifications: '/notifications.html', admin: '/admin.html',
    product: function (p) { return '/product-details.html?slug=' + encodeURIComponent(p.slug); },
    category: function (slug) { return '/products.html?category=' + encodeURIComponent(slug); },
    img: function (path) { return '/' + String(path || NO_IMAGE).replace(/^\/+/, ''); }
  };
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && !t.dataset.fb) { t.dataset.fb = '1'; t.src = '/' + NO_IMAGE; }
  }, true);

  S.util = {
    params: function () { return new URLSearchParams(location.search); },
    debounce: function (fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; },
    setLoading: function (btn, on) {
      if (!btn) return;
      btn.classList.toggle('is-loading', !!on);
      btn.toggleAttribute('disabled', !!on);
      if (on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
    }
  };

  S.forms = {
    clear: function (form) {
      form.querySelectorAll('[data-error-for]').forEach(function (el) { el.textContent = ''; });
      form.querySelectorAll('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
      var g = form.querySelector('[data-form-error]');
      if (g) { g.textContent = ''; g.hidden = true; }
    },
    show: function (form, err) {
      S.forms.clear(form);
      var first = null;
      var details = err && err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? err.details : null;
      var shown = false;
      if (details) Object.keys(details).forEach(function (k) {
        var msg = details[k];
        if (typeof msg !== 'string') return;
        var holder = form.querySelector('[data-error-for="' + k + '"]');
        var input = form.querySelector('[name="' + k + '"]');
        if (!holder) return;
        holder.textContent = msg; shown = true;
        if (input) { input.setAttribute('aria-invalid', 'true'); if (!first) first = input; }
      });
      var g = form.querySelector('[data-form-error]');
      if (g && (!shown || (err && err.code !== 'VALIDATION'))) { g.textContent = err && err.message ? err.message : 'خطای نامشخص.'; g.hidden = false; }
      if (first) first.focus(); else if (g && !g.hidden) g.focus();
      return shown;
    }
  };

  function toastRegion() {
    var r = document.getElementById('toast-region');
    if (!r) { r = h('div', { id: 'toast-region', class: 'toast-region', 'aria-live': 'polite' }); document.body.appendChild(r); }
    return r;
  }
  var ICON_BY_TYPE = { success: 'check-circle', error: 'alert-circle', warning: 'alert-triangle', info: 'info' };
  function toast(message, opts) {
    opts = opts || {};
    var type = opts.type || 'info';
    var timer;
    function close() { clearTimeout(timer); if (el.parentNode) el.parentNode.removeChild(el); }
    var msg = h('p', { class: 'toast-msg' }, message);
    if (opts.action) msg.appendChild(h('a', { href: opts.action.href }, opts.action.label));
    var el = h('div', { class: 'toast toast-' + type, role: type === 'error' ? 'alert' : 'status' },
      S.icon(ICON_BY_TYPE[type] || 'info'), msg,
      h('button', { class: 'toast-close', type: 'button', 'aria-label': 'بستن اعلان', onclick: close }, S.icon('x')));
    var region = toastRegion();
    region.appendChild(el);
    while (region.children.length > 4) region.removeChild(region.firstChild);
    var ms = opts.timeout === undefined ? (type === 'error' ? 7000 : 4500) : opts.timeout;
    if (ms > 0) {
      timer = setTimeout(close, ms);
      el.addEventListener('mouseenter', function () { clearTimeout(timer); });
      el.addEventListener('mouseleave', function () { timer = setTimeout(close, 2500); });
    }
    return close;
  }

  var dlgSeq = 0;
  function confirmDialog(o) {
    o = o || {};
    return new Promise(function (resolve) {
      var id = 'dlg' + (++dlgSeq);
      var cancelBtn = h('button', { class: 'btn btn-outline', type: 'submit', value: 'cancel' }, o.cancelText || 'انصراف');
      var okBtn = h('button', { class: 'btn ' + (o.danger ? 'btn-danger' : 'btn-primary'), type: 'submit', value: 'ok' }, o.confirmText || 'تأیید');
      var dlg = h('dialog', { class: 'dialog', 'aria-labelledby': id + 't', 'aria-describedby': id + 'd' },
        h('form', { method: 'dialog' },
          h('div', { class: 'dialog-body' }, h('h2', { id: id + 't' }, o.title || 'آیا مطمئن هستید؟'), h('p', { id: id + 'd' }, o.message || '')),
          h('div', { class: 'dialog-actions' }, okBtn, cancelBtn)));
      dlg.addEventListener('close', function () { var ok = dlg.returnValue === 'ok'; dlg.remove(); resolve(ok); });
      dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close('cancel'); });
      document.body.appendChild(dlg);
      if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
      (o.danger ? cancelBtn : okBtn).focus(); // برای عملیات خطرناک، فوکوس روی «انصراف»
    });
  }

  function stateBlock(o) {
    return h('div', { class: 'state', role: o.role || 'status' },
      h('div', { class: 'state-icon' }, S.icon(o.icon || 'info')),
      h(o.level || 'h3', null, o.title),
      o.text ? h('p', null, o.text) : null,
      o.actions && o.actions.length ? h('div', { class: 'row row-center' }, o.actions) : null);
  }
  function errorBlock(err, retry, level) {
    return stateBlock({
      level: level, icon: 'alert-circle', role: 'alert', title: 'بارگذاری انجام نشد',
      text: (err && err.message) || 'مشکلی پیش آمد. دوباره تلاش کنید.',
      actions: retry ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: retry }, S.icon('rotate-ccw'), 'تلاش دوباره')] : null
    });
  }
  function skeletonCards(n) {
    var out = [];
    for (var i = 0; i < n; i++) {
      out.push(h('div', { class: 'sk-card', 'aria-hidden': 'true' },
        h('div', { class: 'skeleton sk-img' }),
        h('div', { class: 'sk-body' }, h('div', { class: 'skeleton sk-line w80' }), h('div', { class: 'skeleton sk-line w60' }), h('div', { class: 'skeleton sk-line w40' }))));
    }
    return out;
  }

  function addToCart(p, qty) {
    if (!p.inStock) { toast('این کالا فعلاً ناموجود است.', { type: 'error' }); return false; }
    var r = S.cart.add(p.id, qty || 1, p.stock);
    if (r.added === 0) { toast('همه موجودی این کالا (' + S.fmt.num(p.stock) + ' عدد) در سبد شماست.', { type: 'warning', action: { href: S.url.cart, label: 'مشاهده سبد' } }); return false; }
    if (r.clamped) toast('فقط ' + S.fmt.num(p.stock) + ' عدد موجود بود؛ تعداد به حداکثر موجودی رسید.', { type: 'warning', action: { href: S.url.cart, label: 'مشاهده سبد' } });
    else toast('«' + p.name + '» به سبد اضافه شد.', { type: 'success', action: { href: S.url.cart, label: 'مشاهده سبد' } });
    return true;
  }

  // <picture> با AVIF/WebP واکنش‌گرا (فقط وقتی نسخه‌ها ساخته شده‌اند)؛ وگرنه همان <img> با width/height ثابت (بدون layout shift)
  S.picture = function (path, set, alt, attrs, sizes) {
    var img = h('img', Object.assign({ src: S.url.img(path), alt: alt || '' }, attrs || {}));
    if (!set || !set.widths || !set.widths.length || !/^\/uploads\/products\/[A-Za-z0-9]+$/.test(set.base || '')) return img;
    function ss(fmt) { return set.widths.map(function (w) { return set.base + '-' + w + '.' + fmt + ' ' + w + 'w'; }).join(', '); }
    var sz = sizes || '(max-width: 640px) 50vw, 400px';
    return h('picture', null, h('source', { type: 'image/avif', srcset: ss('avif'), sizes: sz }), h('source', { type: 'image/webp', srcset: ss('webp'), sizes: sz }), img);
  };
  function productCard(p) {
    var href = S.url.product(p);
    var sale = p.discountPercent > 0;
    var add = p.inStock
      ? h('button', { class: 'btn btn-accent btn-sm p-add', type: 'button', 'aria-label': 'افزودن «' + p.name + '» به سبد خرید', onclick: function () { addToCart(p, 1); } }, S.icon('cart'), 'افزودن به سبد')
      : h('button', { class: 'btn btn-outline btn-sm p-add', type: 'button', disabled: true }, 'ناموجود');
    return h('article', { class: 'p-card' },
      h('a', { class: 'p-media', href: href, tabindex: '-1', 'aria-hidden': 'true' },
        S.picture(p.image, p.imageSet, '', { width: '400', height: '400', loading: 'lazy', decoding: 'async' }),
        sale ? h('div', { class: 'p-flags' }, h('span', { class: 'badge badge-sale' }, S.fmt.percent(p.discountPercent) + ' تخفیف')) : null,
        p.inStock ? null : h('div', { class: 'p-soldout' }, h('span', null, 'ناموجود'))),
      h('div', { class: 'p-body' },
        h('span', { class: 'p-cat' }, p.category ? p.category.name : ''),
        h('h3', { class: 'p-title' }, h('a', { class: 'p-link', href: href }, p.name)),
        h('p', { class: 'p-stock' }, p.inStock && p.stock <= 5 ? 'تنها ' + S.fmt.num(p.stock) + ' عدد باقی مانده' : ''),
        h('div', { class: 'p-foot' },
          h('div', { class: 'price' },
            h('span', { class: 'price-now' }, h('span', null, S.fmt.num(p.finalPrice)), h('small', null, 'تومان')),
            sale ? h('del', { class: 'price-old' }, S.fmt.num(p.price)) : null),
          add)));
  }


  function breadcrumb(host, items) {
    host.replaceChildren.apply(host, items.map(function (it, i) {
      var last = i === items.length - 1;
      return h('li', null, it.href && !last ? h('a', { href: it.href }, it.label) : h('span', { 'aria-current': last ? 'page' : null }, it.label));
    }));
  }

  function pagination(page, pages, hrefFor, onGo) {
    if (pages <= 1) return [];
    function link(p, content, label, current) {
      var a = h('a', { class: 'btn btn-outline', href: hrefFor(p), 'aria-label': label, 'aria-current': current ? 'page' : null }, content);
      if (onGo) a.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault(); onGo(p);
      });
      return a;
    }
    function off(content) { return h('span', { class: 'btn btn-outline', 'aria-disabled': 'true' }, content); }
    var out = [];
    var prevC = [S.icon('chevron-right'), h('span', { class: 'btn-text' }, 'قبلی')];
    var nextC = [h('span', { class: 'btn-text' }, 'بعدی'), S.icon('chevron-left')];
    out.push(page > 1 ? link(page - 1, prevC, 'صفحه قبلی') : off(prevC));
    var set = {}; [1, pages, page - 1, page, page + 1].forEach(function (p) { if (p >= 1 && p <= pages) set[p] = true; });
    var nums = Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
    nums.forEach(function (p, i) {
      if (i > 0 && p - nums[i - 1] > 1) out.push(h('span', { class: 'gap', 'aria-hidden': 'true' }, '…'));
      out.push(link(p, S.fmt.num(p), 'صفحه ' + S.fmt.num(p), p === page));
    });
    out.push(page < pages ? link(page + 1, nextC, 'صفحه بعدی') : off(nextC));
    return out;
  }


  S.labels = {
    orderStatus: { pending: 'در انتظار پردازش', processing: 'در حال پردازش', shipped: 'ارسال‌شده', delivered: 'تحویل‌شده', cancelled: 'لغوشده', unavailable: 'کالا ناموجود' },
    paymentStatus: { unpaid: 'پرداخت‌نشده', pending: 'در انتظار پرداخت', paid: 'پرداخت‌شده', failed: 'ناموفق', refunded: 'بازگشت‌شده' },
    role: { customer: 'مشتری', admin: 'ادمین', owner: 'مالک' }
  };
  var BADGE_CLASS = {
    orderStatus: { pending: 'badge-info', processing: 'badge-info', shipped: 'badge-warning', delivered: 'badge-success', cancelled: 'badge-danger', unavailable: 'badge-danger' },
    paymentStatus: { unpaid: 'badge-warning', pending: 'badge-info', paid: 'badge-success', failed: 'badge-danger', refunded: 'badge-muted' },
    role: { customer: 'badge-muted', admin: 'badge-info', owner: 'badge-sale' }
  };
  function statusBadge(kind, value) {
    return h('span', { class: 'badge ' + ((BADGE_CLASS[kind] && BADGE_CLASS[kind][value]) || 'badge-muted') }, (S.labels[kind] && S.labels[kind][value]) || value);
  }


  function orderCard(o) {
    var href = '/orders.html?id=' + encodeURIComponent(o.id);
    var count = o.items.reduce(function (s, i) { return s + i.quantity; }, 0);
    var thumbs = o.items.slice(0, 4).map(function (i) { return h('img', { src: S.url.img(i.image), alt: '', width: '46', height: '46', loading: 'lazy' }); });
    if (o.items.length > 4) thumbs.push(h('span', { class: 'oc-more' }, '+' + S.fmt.num(o.items.length - 4)));
    return h('article', { class: 'order-card' },
      h('div', { class: 'oc-head' },
        h('a', { class: 'oc-id', href: href }, o.id),
        h('div', { class: 'oc-badges' }, statusBadge('orderStatus', o.status), statusBadge('paymentStatus', o.paymentStatus))),
      h('div', { class: 'oc-body' },
        h('div', { class: 'oc-thumbs', 'aria-hidden': 'true' }, thumbs),
        h('div', { class: 'oc-meta' },
          h('span', null, 'تاریخ ثبت: ', h('b', null, S.fmt.date(o.createdAt, true))),
          h('span', null, 'تعداد: ', h('b', null, S.fmt.num(count) + ' کالا')),
          h('span', null, 'مبلغ نهایی: ', h('b', null, S.fmt.price(o.total)))),
        h('a', { class: 'btn btn-outline btn-sm', href: href, 'aria-label': 'جزئیات سفارش ' + o.id }, 'جزئیات', S.icon('arrow-left'))));
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-toggle-password]');
    if (!btn) return;
    var input = document.getElementById(btn.getAttribute('data-toggle-password'));
    if (!input) return;
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور');
    var use = btn.querySelector('use'); if (use) use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
  });

  S.ui = { orderCard: orderCard, statusBadge: statusBadge, breadcrumb: breadcrumb, pagination: pagination, toast: toast, confirm: confirmDialog, state: stateBlock, error: errorBlock, skeletonCards: skeletonCards, productCard: productCard, addToCart: addToCart };

  var lastFocusBeforeDrawer = null;

  function currentPage() { return { path: location.pathname, q: new URLSearchParams(location.search) }; }
  function isCurrentLink(kind, slug) {
    var c = currentPage();
    if (kind === 'home') return c.path === '/' || c.path === '/index.html';
    if (c.path !== '/products.html') return false;
    if (kind === 'all') return !c.q.get('category') && !c.q.get('discounted');
    if (kind === 'sale') return c.q.get('discounted') === '1' || c.q.get('discounted') === 'true';
    if (kind === 'cat') return c.q.get('category') === slug;
    return false;
  }
  function navLink(href, text, current, cls) {
    return h('a', { href: href, class: cls || null, 'aria-current': current ? 'page' : null }, text);
  }
  var CAT_ICONS = { electronics: 'headphones', accessories: 'plug', clothing: 'shirt', home: 'home' };
  S.catIcon = function (slug) { return CAT_ICONS[slug] || 'grid'; };

  function setTheme(next) {
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('shop_theme', next); } catch (e) { /* ignore */ }
    render();
  }

  function doLogout() {
    S.auth.logout().then(function () {
      if (document.body.getAttribute('data-auth') === 'required') { location.href = '/'; return; }
      toast('از حساب کاربری خارج شدید.', { type: 'success' });
    }).catch(function (err) { toast(err.message, { type: 'error' }); });
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  /* لوگوی فروشگاه: مربع رنگی + کیف خرید (SVG باید با createElementNS ساخته شود) */
  function logoMark() {
    var s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('class', 'brand-mark'); s.setAttribute('viewBox', '0 0 32 32'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    var r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('width', '32'); r.setAttribute('height', '32'); r.setAttribute('rx', '9'); r.setAttribute('fill', 'currentColor');
    var u = document.createElementNS(SVG_NS, 'use');
    u.setAttribute('href', '#i-logo'); u.setAttribute('fill', 'none'); u.setAttribute('stroke', '#fff');
    u.setAttribute('stroke-width', '2'); u.setAttribute('stroke-linecap', 'round'); u.setAttribute('stroke-linejoin', 'round');
    s.appendChild(r); s.appendChild(u);
    return s;
  }

  function buildHeader() {
    var user = S.auth.user;
    var settings = state.settings;
    var name = (settings && settings.storeName) || DEFAULT_NAME;
    var count = S.cart.count();
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    var searchValue = S.util.params().get('search') || '';
    var thr = settings && settings.freeShippingThreshold;

    var brand = h('a', { class: 'brand', href: '/', 'aria-label': name + ' — صفحه اصلی' }, logoMark(), h('span', { class: 'brand-name' }, name));

    var search = h('form', { class: 'search', role: 'search', action: '/products.html', method: 'get' },
      h('label', { class: 'sr-only', for: 'hdr-search' }, 'جستجوی محصول'),
      h('input', { id: 'hdr-search', class: 'input', type: 'search', name: 'search', placeholder: 'جستجوی محصول…', autocomplete: 'off', maxlength: '80', value: searchValue }),
      h('button', { class: 'search-btn', type: 'submit', 'aria-label': 'جستجو' }, S.icon('search')));

    var themeBtn = h('button', { class: 'btn btn-ghost btn-icon theme-toggle', type: 'button', 'aria-label': dark ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک', onclick: function () { setTheme(dark ? 'light' : 'dark'); } }, S.icon(dark ? 'sun' : 'moon'));

    var cartLink = h('a', { class: 'btn btn-ghost btn-icon cart-link', href: S.url.cart, 'aria-label': count ? 'سبد خرید، ' + S.fmt.num(count) + ' کالا' : 'سبد خرید' },
      S.icon('cart'), h('span', { class: 'cart-badge', 'data-cart-count': '', hidden: count === 0 }, S.fmt.num(count)));

    var account;
    if (user) {
      var items = [
        h('a', { href: S.url.profile, role: 'menuitem' }, S.icon('user'), 'پروفایل من'),
        h('a', { href: S.url.orders, role: 'menuitem' }, S.icon('clipboard-list'), 'سفارش‌های من'),
        h('a', { href: S.url.wallet, role: 'menuitem' }, S.icon('tag'), 'کیف پول'),
        h('a', { href: S.url.tickets, role: 'menuitem' }, S.icon('headphones'), 'تیکت‌های من'),
        h('a', { href: S.url.notifications, role: 'menuitem' }, S.icon('mail'), 'اعلان‌ها', h('span', { class: 'cart-badge', 'data-notif-count': '', hidden: '' }))
      ];
      if (S.auth.isStaff()) items.push(h('a', { href: S.url.admin, role: 'menuitem' }, S.icon('layout-dashboard'), 'پنل مدیریت'));
      items.push(h('button', { type: 'button', role: 'menuitem', onclick: doLogout }, S.icon('log-out'), 'خروج از حساب'));
      account = h('div', { class: 'account' },
        h('button', { class: 'btn btn-ghost account-btn', type: 'button', id: 'account-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'account-menu', 'aria-label': 'منوی حساب کاربری' },
          S.icon('user'), h('span', { class: 'account-name' }, user.name || user.phone || 'حساب کاربری'), S.icon('chevron-down', { class: 'chev' })),
        h('div', { class: 'menu', id: 'account-menu', role: 'menu', 'aria-labelledby': 'account-btn', hidden: true },
          h('div', { class: 'menu-head' }, h('strong', null, user.name || 'کاربر'), h('span', null, user.email || user.phone || '')), items));
    } else {
      account = h('div', { class: 'row', style: 'gap:0.25rem;flex-wrap:nowrap' },
        h('a', { class: 'btn btn-ghost login-link', href: S.url.login, 'aria-label': 'ورود به حساب کاربری' }, h('span', { class: 'login-text' }, 'ورود'), S.icon('user', { class: 'login-icon' })),
        h('a', { class: 'btn btn-primary hide-md', href: S.url.register }, 'ثبت‌نام'));
    }

    var navToggle = h('button', { class: 'btn btn-ghost btn-icon nav-toggle', type: 'button', 'aria-label': 'باز کردن منو', 'aria-expanded': 'false', 'aria-controls': 'mobile-nav', onclick: openDrawer }, S.icon('menu'));

    var catItems = [h('li', null, navLink(S.url.products, 'همه محصولات', isCurrentLink('all')))];
    state.categories.forEach(function (c) { catItems.push(h('li', null, navLink(S.url.category(c.slug), c.name, isCurrentLink('cat', c.slug)))); });
    catItems.push(h('li', null, navLink(S.url.products + '?discounted=1', 'تخفیف‌ها', isCurrentLink('sale'), 'nav-sale')));

    return [
      thr > 0 ? h('div', { class: 'topbar' }, h('p', { class: 'container' }, S.icon('truck'), 'ارسال رایگان بالای ' + S.fmt.price(thr))) : null,
      h('header', { class: 'site-header' },
        h('div', { class: 'container header-row' }, navToggle, brand, search, h('div', { class: 'header-actions' }, themeBtn, cartLink, account)),
        h('nav', { class: 'cat-nav', 'aria-label': 'دسته‌بندی محصولات' }, h('div', { class: 'container' }, h('ul', null, catItems)))),
      buildDrawer(name, user)
    ];
  }

  function buildDrawer(name, user) {
    var links = [
      h('a', { href: '/', 'aria-current': isCurrentLink('home') ? 'page' : null }, S.icon('home'), 'صفحه اصلی'),
      h('a', { href: S.url.products, 'aria-current': isCurrentLink('all') ? 'page' : null }, S.icon('grid'), 'همه محصولات'),
      h('a', { href: S.url.products + '?discounted=1', 'aria-current': isCurrentLink('sale') ? 'page' : null }, S.icon('tag'), 'تخفیف‌ها')
    ];
    if (state.categories.length) {
      links.push(h('h3', null, 'دسته‌بندی‌ها'));
      state.categories.forEach(function (c) { links.push(h('a', { href: S.url.category(c.slug), 'aria-current': isCurrentLink('cat', c.slug) ? 'page' : null }, S.icon(S.catIcon(c.slug)), c.name)); });
    }
    links.push(h('h3', null, 'حساب کاربری'));
    if (user) {
      links.push(h('a', { href: S.url.profile }, S.icon('user'), 'پروفایل من'), h('a', { href: S.url.orders }, S.icon('clipboard-list'), 'سفارش‌های من'), h('a', { href: S.url.wallet }, S.icon('tag'), 'کیف پول'), h('a', { href: S.url.tickets }, S.icon('headphones'), 'تیکت‌های من'), h('a', { href: S.url.notifications }, S.icon('mail'), 'اعلان‌ها'));
      if (S.auth.isStaff()) links.push(h('a', { href: S.url.admin }, S.icon('layout-dashboard'), 'پنل مدیریت'));
      links.push(h('button', { type: 'button', onclick: doLogout }, S.icon('log-out'), 'خروج از حساب'));
    } else {
      links.push(h('a', { href: S.url.login }, S.icon('user'), 'ورود'), h('a', { href: S.url.register }, S.icon('plus'), 'ثبت‌نام'));
    }
    links.push(h('a', { href: S.url.cart }, S.icon('cart'), 'سبد خرید'));
    var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    links.push(h('h3', null, 'نمایش'), h('button', { type: 'button', onclick: function () { setTheme(isDark ? 'light' : 'dark'); } }, S.icon(isDark ? 'sun' : 'moon'), isDark ? 'حالت روشن' : 'حالت تاریک'));
    return h('div', { class: 'drawer', id: 'mobile-nav', hidden: true },
      h('div', { class: 'drawer-overlay', onclick: closeDrawer }),
      h('div', { class: 'drawer-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'منوی اصلی' },
        h('div', { class: 'drawer-head' }, h('strong', null, name), h('button', { class: 'btn btn-ghost btn-icon', type: 'button', id: 'drawer-close', 'aria-label': 'بستن منو', onclick: closeDrawer }, S.icon('x'))),
        h('nav', { class: 'drawer-nav', 'aria-label': 'منوی موبایل' }, links)));
  }

  function openDrawer() {
    var d = document.getElementById('mobile-nav');
    if (!d) return;
    lastFocusBeforeDrawer = document.activeElement;
    d.hidden = false;
    document.body.classList.add('nav-open');
    var t = document.querySelector('.nav-toggle'); if (t) t.setAttribute('aria-expanded', 'true');
    var c = document.getElementById('drawer-close'); if (c) c.focus();
  }
  function closeDrawer() {
    var d = document.getElementById('mobile-nav');
    if (!d || d.hidden) return;
    d.hidden = true;
    document.body.classList.remove('nav-open');
    var t = document.querySelector('.nav-toggle'); if (t) t.setAttribute('aria-expanded', 'false');
    if (lastFocusBeforeDrawer && document.contains(lastFocusBeforeDrawer)) lastFocusBeforeDrawer.focus();
  }

  function buildFooter() {
    var settings = state.settings;
    var name = (settings && settings.storeName) || DEFAULT_NAME;
    var user = S.auth.user;
    var year;
    try { year = new Intl.DateTimeFormat('fa-IR', { year: 'numeric' }).format(new Date()); } catch (e) { year = String(new Date().getFullYear()); }
    var shopLinks = [h('li', null, h('a', { href: S.url.products }, 'همه محصولات')), h('li', null, h('a', { href: S.url.products + '?discounted=1' }, 'تخفیف‌ها'))];
    state.categories.slice(0, 4).forEach(function (c) { shopLinks.push(h('li', null, h('a', { href: S.url.category(c.slug) }, c.name))); });
    var acc = user
      ? [h('li', null, h('a', { href: S.url.profile }, 'پروفایل من')), h('li', null, h('a', { href: S.url.orders }, 'سفارش‌های من')), h('li', null, h('a', { href: S.url.tickets }, 'تیکت‌های من'))]
      : [h('li', null, h('a', { href: S.url.login }, 'ورود')), h('li', null, h('a', { href: S.url.register }, 'ثبت‌نام'))];
    acc.push(h('li', null, h('a', { href: S.url.cart }, 'سبد خرید')));
    acc.push(h('li', null, h('a', { href: '/terms.html' }, 'قوانین و مقررات')));
    return h('footer', { class: 'site-footer' },
      h('div', { class: 'container' },
        h('div', { class: 'footer-grid' },
          h('div', { class: 'footer-brand' },
            h('a', { class: 'brand', href: '/' }, logoMark(), h('span', null, name)),
            h('p', null, 'قیمت نهایی، تخفیف و موجودی هر کالا پیش از ثبت سفارش روشن است و هنگام پرداخت دوباره از سرور بررسی می‌شود.')),
          h('div', null, h('h3', null, 'فروشگاه'), h('ul', null, shopLinks)),
          h('div', null, h('h3', null, 'حساب کاربری'), h('ul', null, acc)),
          h('div', null, h('h3', null, 'تماس با ما'), h('ul', null,
            h('li', null, h('a', { href: 'mailto:' + CONTACT_EMAIL }, S.icon('mail'), ' ' + CONTACT_EMAIL))),
            h('p', { class: 'small', style: 'margin-top:0.75rem;opacity:.8' }, 'پشتیبانی و پیگیری سفارش‌ها از بخش تیکت‌های حساب کاربری انجام می‌شود.'))),
        h('div', { class: 'footer-bottom' }, h('span', null, '© ' + year + ' ' + name), h('span', null, 'تمامی حقوق برای ' + name + ' محفوظ است'))));
  }

  function render() {
    var hh = document.getElementById('site-header');
    var ff = document.getElementById('site-footer');
    var prevSearch = document.getElementById('hdr-search');
    var typed = prevSearch && document.activeElement === prevSearch ? prevSearch.value : null;
    document.body.classList.remove('nav-open');
    if (hh) { hh.replaceChildren.apply(hh, buildHeader().filter(Boolean)); }
    if (ff) { ff.replaceChildren(buildFooter()); }
    if (typed !== null) { var ns = document.getElementById('hdr-search'); if (ns) { ns.value = typed; ns.focus(); } }
    updateCartBadges();
  }

  function updateCartBadges() {
    var n = S.cart.count();
    document.querySelectorAll('[data-cart-count]').forEach(function (b) { b.textContent = S.fmt.num(n); b.hidden = n === 0; });
    var link = document.querySelector('.cart-link');
    if (link) link.setAttribute('aria-label', n ? 'سبد خرید، ' + S.fmt.num(n) + ' کالا' : 'سبد خرید');
  }

  var bound = false;
  function bindGlobal() {
    if (bound) return; bound = true;
    document.addEventListener('click', function (e) {
      var btn = document.getElementById('account-btn');
      var menu = document.getElementById('account-menu');
      if (!btn || !menu) return;
      if (btn.contains(e.target)) { var open = menu.hidden; menu.hidden = !open; btn.setAttribute('aria-expanded', open ? 'true' : 'false'); if (open) { var f = menu.querySelector('a,button'); if (f) f.focus(); } }
      else if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
    });
    document.addEventListener('keydown', function (e) {
      var menu = document.getElementById('account-menu');
      var btn = document.getElementById('account-btn');
      var drawer = document.getElementById('mobile-nav');
      if (e.key === 'Escape') {
        if (menu && !menu.hidden) { menu.hidden = true; if (btn) { btn.setAttribute('aria-expanded', 'false'); btn.focus(); } }
        else if (drawer && !drawer.hidden) closeDrawer();
      }
      if (menu && !menu.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        var items = Array.prototype.slice.call(menu.querySelectorAll('a,button'));
        var i = items.indexOf(document.activeElement);
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      }
      if (e.key === 'Tab' && drawer && !drawer.hidden) { // محدودکردن Tab داخل منوی موبایل
        var f = Array.prototype.slice.call(drawer.querySelectorAll('a,button')).filter(function (x) { return !x.disabled; });
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    window.addEventListener('resize', S.util.debounce(function () { if (window.innerWidth > 900) closeDrawer(); }, 150));
  }

  // شمارنده اعلان‌های خوانده‌نشده (فقط عدد؛ بدون محتوا)
  function refreshNotifBadge() {
    if (!S.auth.user) return;
    S.api.get('/api/notifications/unread-count').then(function (r) {
      document.querySelectorAll('[data-notif-count]').forEach(function (el) { el.textContent = S.fmt.num(r.unread); el.hidden = !r.unread; });
    }).catch(function () {});
  }
  S.refreshNotifBadge = refreshNotifBadge;

  function boot() {
    bindGlobal();
    toastRegion();
    render();
    S.cart.subscribe(updateCartBadges);
    S.ready = Promise.all([
      S.auth.refresh().catch(function () { return null; }),
      S.api.get('/api/categories').then(function (c) { state.categories = c; }).catch(function () { /* هدر بدون دسته‌ها نمایش داده می‌شود */ }),
      S.api.get('/api/settings/public').then(function (s) { state.settings = s; }).catch(function () { /* پیش‌فرض‌ها */ })
    ]).then(function () {
      render();
      S.auth.subscribe(render);
      refreshNotifBadge();
      return state;
    });
  }
  S.layout = { render: render };
  S.setTheme = setTheme;
  boot();
})();
