(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var root = $('pd-root');
  var params = S.util.params();
  var key = (params.get('slug') || params.get('id') || '').trim();
  var unsubscribeCart = null;

  function storeName() { return (S.state.settings && S.state.settings.storeName) || 'فروشگاه نمونه'; }
  function setMeta(text) {
    var m = document.querySelector('meta[name="description"]');
    if (m && text) m.setAttribute('content', text.replace(/\s+/g, ' ').slice(0, 160));
  }

  function notFound(err) {
    var network = err && err.status === 0;
    var other = err && err.status && err.status !== 404;
    document.title = (network ? 'خطا در بارگذاری' : 'محصول پیدا نشد') + ' — ' + storeName();
    S.ui.breadcrumb($('breadcrumb'), [{ label: 'خانه', href: '/' }, { label: 'محصولات', href: '/products.html' }, { label: network || other ? 'خطا' : 'محصول پیدا نشد' }]);
    root.setAttribute('aria-busy', 'false');
    if (network || other) { root.replaceChildren(S.ui.error(err, load, 'h1')); return; }
    root.replaceChildren(S.ui.state({
      level: 'h1', icon: 'search', title: 'این محصول پیدا نشد',
      text: 'ممکن است محصول حذف یا غیرفعال شده باشد یا آدرس درست نباشد.',
      actions: [h('a', { class: 'btn btn-primary', href: '/products.html' }, 'مشاهده همه محصولات'), h('a', { class: 'btn btn-outline', href: '/' }, 'صفحه اصلی')]
    }));
    $('related').hidden = true;
  }

  function skeleton() {
    root.setAttribute('aria-busy', 'true');
    root.replaceChildren(h('div', { class: 'pd', 'aria-hidden': 'true' },
      h('div', { class: 'skeleton sk-block', style: 'aspect-ratio:1/1' }),
      h('div', { class: 'pd-info' },
        h('div', { class: 'skeleton sk-line w40' }), h('div', { class: 'skeleton', style: 'height:34px;width:85%' }),
        h('div', { class: 'skeleton', style: 'height:42px;width:50%' }), h('div', { class: 'skeleton sk-block', style: 'height:140px' }))));
  }

  function buildGallery(p) {
    var images = [p.image].concat(p.gallery || []).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    var idx = 0;
    var main = S.picture(images[0], images[0] === p.image ? p.imageSet : null, p.name, { width: '800', height: '800', decoding: 'async', fetchpriority: 'high' }, '(max-width: 900px) 100vw, 600px');
    var mainImg = main.tagName === 'PICTURE' ? main.querySelector('img') : main;
    var status = h('p', { class: 'sr-only', 'aria-live': 'polite' });
    var thumbs = [];
    function select(i, moveFocus) {
      idx = (i + images.length) % images.length;
      mainImg.removeAttribute('data-fb');
      // <picture>: منبع‌های AVIF/WebP فقط برای تصویر اصلی‌اند؛ هنگام تعویض تصویر گالری حذف می‌شوند تا <img> جدید نمایش داده شود
      if (main.tagName === 'PICTURE') { Array.prototype.slice.call(main.querySelectorAll('source')).forEach(function (n) { n.remove(); }); }
      mainImg.src = S.url.img(images[idx]);
      thumbs.forEach(function (t, j) { t.setAttribute('aria-pressed', j === idx ? 'true' : 'false'); });
      status.textContent = 'تصویر ' + S.fmt.num(idx + 1) + ' از ' + S.fmt.num(images.length);
      if (moveFocus && thumbs[idx]) thumbs[idx].focus();
    }
    var flags = h('div', { class: 'gallery-flags' }, p.discountPercent > 0 ? h('span', { class: 'badge badge-sale' }, S.fmt.percent(p.discountPercent) + ' تخفیف') : null);
    var mainBox = h('div', { class: 'gallery-main' }, main, flags);
    var wrap = h('div', { class: 'gallery' }, mainBox, status);
    if (images.length > 1) {
      mainBox.appendChild(h('button', { class: 'btn btn-icon gallery-nav gallery-prev', type: 'button', 'aria-label': 'تصویر قبلی', onclick: function () { select(idx - 1); } }, S.icon('chevron-right')));
      mainBox.appendChild(h('button', { class: 'btn btn-icon gallery-nav gallery-next', type: 'button', 'aria-label': 'تصویر بعدی', onclick: function () { select(idx + 1); } }, S.icon('chevron-left')));
      thumbs = images.map(function (src, i) {
        return h('button', { class: 'thumb', type: 'button', 'aria-label': 'نمایش تصویر ' + S.fmt.num(i + 1) + ' از ' + S.fmt.num(images.length), 'aria-pressed': i === 0 ? 'true' : 'false', onclick: function () { select(i); } },
          h('img', { src: S.url.img(src), alt: '', width: '72', height: '72', loading: 'lazy' }));
      });
      var list = h('div', { class: 'thumbs', role: 'group', 'aria-label': 'تصاویر محصول' }, thumbs);
      list.addEventListener('keydown', function (e) { // جهت‌های RTL: چپ = بعدی، راست = قبلی
        if (e.key === 'ArrowLeft') { e.preventDefault(); select(idx + 1, true); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); select(idx - 1, true); }
      });
      wrap.appendChild(list);
    }
    return wrap;
  }

  function buildBuy(p) {
    var maxTotal = Math.min(p.stock, 99);
    var qty = h('input', { type: 'text', inputmode: 'numeric', value: '1', 'aria-label': 'تعداد', autocomplete: 'off', maxlength: '2', id: 'pd-qty' });
    var minus = h('button', { type: 'button', 'aria-label': 'کاهش تعداد' }, S.icon('minus'));
    var plus = h('button', { type: 'button', 'aria-label': 'افزایش تعداد' }, S.icon('plus'));
    var addBtn = h('button', { class: 'btn btn-accent btn-lg btn-add', type: 'button' }, S.icon('cart'), 'افزودن به سبد خرید');
    var note = h('p', { class: 'pd-note', 'aria-live': 'polite' });

    function remaining() { return Math.max(0, maxTotal - S.cart.qtyOf(p.id)); }
    function value() { var n = parseInt(S.fmt.digits(qty.value), 10); return Number.isInteger(n) && n > 0 ? n : 1; }
    function setQty(n) {
      var rem = remaining();
      n = Math.max(1, Math.min(n, Math.max(1, rem)));
      qty.value = S.fmt.num(n);
      minus.disabled = n <= 1 || rem === 0;
      plus.disabled = n >= rem;
    }
    function refresh() {
      var inCart = S.cart.qtyOf(p.id);
      var rem = remaining();
      setQty(value());
      addBtn.disabled = rem === 0;
      qty.disabled = rem === 0;
      note.replaceChildren();
      if (inCart > 0) {
        note.appendChild(document.createTextNode(S.fmt.num(inCart) + ' عدد از این کالا در سبد شماست. '));
        note.appendChild(h('a', { href: S.url.cart }, 'مشاهده سبد خرید'));
        if (rem === 0) note.appendChild(document.createTextNode(' (به حداکثر موجودی رسیده‌اید.)'));
      }
    }
    minus.addEventListener('click', function () { setQty(value() - 1); });
    plus.addEventListener('click', function () { setQty(value() + 1); });
    qty.addEventListener('change', function () { setQty(value()); });
    qty.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowUp') { e.preventDefault(); setQty(value() + 1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setQty(value() - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); addBtn.click(); }
    });
    addBtn.addEventListener('click', function () {
      var n = value();
      if (S.ui.addToCart(p, n)) setQty(1);
    });
    if (unsubscribeCart) unsubscribeCart();
    unsubscribeCart = S.cart.subscribe(refresh);
    refresh();
    return h('div', { class: 'pd-buy' },
      h('div', { class: 'pd-buy-row' }, h('div', { class: 'qty' }, minus, qty, plus), addBtn),
      note);
  }

  function render(data) {
    var p = data.product;
    root.setAttribute('aria-busy', 'false');
    document.title = p.name + ' — ' + storeName();
    setMeta(p.description || (p.name + ' — ' + (p.category ? p.category.name : '')));
    var crumbs = [{ label: 'خانه', href: '/' }, { label: 'محصولات', href: '/products.html' }];
    if (p.category) crumbs.push({ label: p.category.name, href: S.url.category(p.category.slug) });
    crumbs.push({ label: p.name });
    S.ui.breadcrumb($('breadcrumb'), crumbs);

    var sale = p.discountPercent > 0;
    var stock;
    if (!p.inStock) stock = h('p', { class: 'stock-line stock-out' }, S.icon('alert-circle'), 'ناموجود');
    else if (p.stock <= 5) stock = h('p', { class: 'stock-line stock-low' }, S.icon('alert-triangle'), 'تنها ' + S.fmt.num(p.stock) + ' عدد باقی مانده');
    else stock = h('p', { class: 'stock-line stock-ok' }, S.icon('check-circle'), 'موجود در انبار');

    var priceBlock = h('div', null,
      h('div', { class: 'pd-price' },
        h('span', { class: 'now' }, S.fmt.num(p.finalPrice), h('small', null, 'تومان')),
        sale ? h('del', { class: 'old' }, S.fmt.price(p.price)) : null),
      sale ? h('p', { class: 'pd-save' }, 'سود شما از این خرید: ' + S.fmt.price(p.price - p.finalPrice) + ' (' + S.fmt.percent(p.discountPercent) + ' تخفیف)') : null);

    var buy = p.inStock
      ? buildBuy(p)
      : h('div', { class: 'pd-buy' }, h('p', { class: 'pd-note' }, 'این کالا فعلاً ناموجود است. بعداً دوباره سر بزنید یا محصولات مشابه را ببینید.'),
          h('button', { class: 'btn btn-outline btn-lg', type: 'button', disabled: true }, 'ناموجود'));

    var meta = h('dl', { class: 'meta-list' },
      h('dt', null, 'دسته‌بندی'), h('dd', null, p.category ? h('a', { href: S.url.category(p.category.slug) }, p.category.name) : '—'),
      h('dt', null, 'وضعیت'), h('dd', null, p.inStock ? 'موجود' : 'ناموجود'),
      h('dt', null, 'تاریخ افزودن'), h('dd', null, S.fmt.date(p.createdAt) || '—'));

    root.replaceChildren(h('div', { class: 'pd' },
      buildGallery(p),
      h('div', { class: 'pd-info' },
        p.category ? h('a', { class: 'pd-cat', href: S.url.category(p.category.slug) }, p.category.name) : null,
        h('h1', { id: 'pd-title', tabindex: '-1' }, p.name),
        priceBlock, stock,
        p.description ? h('p', { class: 'pd-desc' }, p.description) : null,
        buy, meta)));

    var rel = data.related || [];
    $('related').hidden = rel.length === 0;
    var grid = $('related-grid');
    grid.replaceChildren.apply(grid, rel.map(S.ui.productCard));
  }

  function load() {
    if (!key || key.length > 200) { notFound(null); return; }
    skeleton();
    S.api.get('/api/products/' + encodeURIComponent(key))
      .then(function (data) { render(data); S.ready.then(function () { document.title = data.product.name + ' — ' + storeName(); }); })
      .catch(notFound);
  }
  load();
})();
