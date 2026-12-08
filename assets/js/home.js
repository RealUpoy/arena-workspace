/* صفحه اصلی: همه محصولات از API بارگذاری می‌شوند (هیچ محصولی داخل HTML ثابت نیست). */
(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };

  function renderHero(products) {
    var host = $('hero-tiles');
    if (!host) return;
    host.replaceChildren();
    products.slice(0, 3).forEach(function (p, i) {
      host.appendChild(h('a', { class: 'tile tile-' + (i + 1), href: S.url.product(p), 'aria-label': p.name + '، ' + S.fmt.price(p.finalPrice) },
        S.picture(p.image, p.imageSet, '', { width: '400', height: '400', decoding: 'async', loading: 'lazy' }),
        h('span', { class: 'tile-cap' }, h('b', null, p.name), h('span', null, S.fmt.price(p.finalPrice)))));
    });
    host.hidden = products.length === 0;
  }

  function loadSection(id, params, opts) {
    var host = $(id);
    if (!host) return Promise.resolve(null);
    var grid = host.querySelector('.product-grid');
    grid.replaceChildren.apply(grid, S.ui.skeletonCards(opts.count || 4));
    grid.setAttribute('aria-busy', 'true');
    return S.api.get('/api/products', params).then(function (res) {
      grid.removeAttribute('aria-busy');
      if (!res.items.length) {
        if (opts.hideIfEmpty) { host.hidden = true; return res; }
        grid.replaceChildren(S.ui.state({ icon: 'package', title: 'فعلاً محصولی در این بخش نیست', text: 'به‌زودی محصولات جدید اضافه می‌شود.' }));
        return res;
      }
      grid.replaceChildren.apply(grid, res.items.map(S.ui.productCard));
      return res;
    }).catch(function (err) {
      grid.removeAttribute('aria-busy');
      grid.replaceChildren(S.ui.error(err, function () { loadSection(id, params, opts); }));
      return null;
    });
  }

  function renderCategories() {
    var sec = $('home-categories'); var row = $('cat-row');
    var cats = S.state.categories;
    if (!cats.length) { sec.hidden = true; return; }
    row.replaceChildren.apply(row, cats.map(function (c) {
      return h('a', { class: 'cat-tile', href: S.url.category(c.slug) },
        h('span', { class: 'cat-icon' }, S.icon(S.catIcon(c.slug))),
        h('span', { class: 'cat-name' }, c.name),
        h('span', { class: 'cat-count' }, S.fmt.num(c.productCount) + ' کالا'));
    }));
    sec.hidden = false;
  }

  function renderBenefits() {
    var el = $('benefit-ship'); var s = S.state.settings;
    if (el && s && s.freeShippingThreshold > 0) el.textContent = 'سفارش‌های بالای ' + S.fmt.price(s.freeShippingThreshold) + ' بدون هزینه ارسال می‌شوند.';
  }

  /* ---------- خبرنامه ----------
     TODO (نیازمند سرویس ایمیل/SMTP): ارسال واقعی خبرنامه و ذخیره ایمیل در سرور هنوز پیاده‌سازی نشده است.
     فعلاً فقط اعتبارسنجی در مرورگر انجام می‌شود و ایمیل در localStorage همین دستگاه می‌ماند (shop_newsletter). */
  var EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
  function initNewsletter() {
    var form = $('newsletter-form');
    if (!form) return;
    var input = form.elements.email;
    var err = form.querySelector('[data-error-for="email"]');
    var status = $('nl-status');
    function setError(msg) {
      err.textContent = msg;
      if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }
    input.addEventListener('input', function () { if (input.hasAttribute('aria-invalid')) setError(''); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      status.replaceChildren();
      var v = input.value.trim().toLowerCase();
      if (!v) { setError('ایمیل خود را وارد کنید.'); input.focus(); return; }
      if (v.length > 254 || !EMAIL.test(v)) { setError('ایمیل واردشده معتبر نیست. نمونه: name@example.com'); input.focus(); return; }
      var list = [];
      try { list = JSON.parse(localStorage.getItem('shop_newsletter') || '[]'); if (!Array.isArray(list)) list = []; } catch (x) { list = []; }
      if (list.indexOf(v) !== -1) { setError('این ایمیل قبلاً در همین دستگاه ثبت شده است.'); input.focus(); return; }
      list.push(v);
      try { localStorage.setItem('shop_newsletter', JSON.stringify(list.slice(-20))); } catch (x) { /* ignore */ }
      setError('');
      form.reset();
      status.appendChild(h('div', { class: 'alert alert-success' }, S.icon('check-circle'), h('span', null, 'ایمیل شما ثبت شد. (در نسخه نمایشی فقط روی همین دستگاه ذخیره می‌شود.)')));
    });
  }

  /* ---------- شروع ---------- */
  var featuredP = loadSection('home-featured', { featured: true, sort: 'popular', limit: 8 }, { count: 4 });
  var newP = loadSection('home-new', { sort: 'newest', limit: 8 }, { count: 4 });
  loadSection('home-sale', { discounted: true, sort: 'discount', limit: 8 }, { count: 4, hideIfEmpty: true });
  Promise.all([featuredP, newP]).then(function (r) {
    var pick = r[0] && r[0].items.length >= 3 ? r[0].items : (r[1] ? r[1].items : []);
    renderHero(pick);
  });
  S.ready.then(function () { renderCategories(); renderBenefits(); });
  initNewsletter();
})();
