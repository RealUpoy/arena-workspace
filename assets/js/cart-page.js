(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var root = $('cart-root');
  var notes = $('cart-notes');
  var live = $('cart-live');
  var sub = $('cart-sub');
  var data = null;      
  var seq = 0;
  var internal = false; 
  var timer = null;

  function announce(m) { live.textContent = ''; setTimeout(function () { live.textContent = m; }, 40); }
  function num(n) { return S.fmt.num(n); }

  function showNotes(msgs) {
    notes.replaceChildren();
    if (!msgs.length) return;
    notes.appendChild(h('div', { class: 'alert alert-warning', role: 'status', style: 'margin-bottom:1rem' }, S.icon('alert-triangle'), h('div', null, msgs.map(function (m) { return h('p', null, m); }))));
  }

  function renderEmpty() {
    data = null;
    root.setAttribute('aria-busy', 'false');
    sub.textContent = '';
    notes.replaceChildren();
    root.replaceChildren(S.ui.state({
      icon: 'cart', title: 'سبد خرید شما خالی است',
      text: 'محصولی به سبد اضافه نکرده‌اید. از فروشگاه دیدن کنید و کالای موردنظرتان را اضافه کنید.',
      actions: [h('a', { class: 'btn btn-primary', href: S.url.products }, 'مشاهده محصولات')]
    }));
  }

  function skeleton() {
    root.setAttribute('aria-busy', 'true');
    root.replaceChildren(h('div', { class: 'cart-layout', 'aria-hidden': 'true' },
      h('div', { class: 'cart-list' }, [1, 2].map(function () { return h('div', { class: 'skeleton', style: 'height:112px;border-radius:14px' }); })),
      h('div', { class: 'skeleton', style: 'height:260px;border-radius:14px' })));
  }

  function buildLine(l) {
    var cap = Math.min(l.stock, 99);
    var qty = h('input', { type: 'text', inputmode: 'numeric', value: num(l.quantity), maxlength: '2', autocomplete: 'off', 'aria-label': 'تعداد ' + l.name });
    var minus = h('button', { type: 'button', 'aria-label': 'کاهش تعداد ' + l.name }, S.icon('minus'));
    var plus = h('button', { type: 'button', 'aria-label': 'افزایش تعداد ' + l.name }, S.icon('plus'));
    var totalNum = h('span', null, num(l.lineTotal));
    var li = h('li', { class: 'cart-item', dataset: { id: l.productId } });

    function refreshButtons() { minus.disabled = l.quantity <= 1; plus.disabled = l.quantity >= cap; }
    function set(n) {
      n = Math.max(1, Math.min(n, cap));
      internal = true; S.cart.setQty(l.productId, n, l.stock); internal = false;
      l.quantity = n; l.lineTotal = l.unitFinal * n;
      qty.value = num(n); totalNum.textContent = num(l.lineTotal);
      refreshButtons(); renderSummary();
      announce('تعداد «' + l.name + '» ' + num(n) + ' شد.');
      schedule();
    }
    minus.addEventListener('click', function () { set(l.quantity - 1); });
    plus.addEventListener('click', function () { set(l.quantity + 1); });
    qty.addEventListener('change', function () { var n = parseInt(S.fmt.digits(qty.value), 10); set(Number.isInteger(n) && n > 0 ? n : l.quantity); });
    qty.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowUp') { e.preventDefault(); set(l.quantity + 1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); set(l.quantity - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); qty.dispatchEvent(new Event('change')); }
    });
    var remove = h('button', { class: 'btn btn-ghost btn-icon ci-remove', type: 'button', 'aria-label': 'حذف «' + l.name + '» از سبد', onclick: function () { removeLine(l, li); } }, S.icon('trash'));
    var href = S.url.product(l);
    li.append(
      h('a', { class: 'ci-media', href: href, tabindex: '-1', 'aria-hidden': 'true' }, h('img', { src: S.url.img(l.image), alt: '', width: '88', height: '88', loading: 'lazy' })),
      h('div', { class: 'ci-main' },
        h('a', { class: 'ci-name', href: href }, l.name),
        h('div', { class: 'ci-unit' }, h('span', null, 'هر عدد: ' + S.fmt.price(l.unitFinal)), l.discountPercent > 0 ? h('del', null, S.fmt.num(l.unitPrice)) : null, l.discountPercent > 0 ? h('span', { class: 'badge badge-sale' }, S.fmt.percent(l.discountPercent)) : null),
        l.stock <= 5 ? h('span', { class: 'ci-warn' }, 'تنها ' + num(l.stock) + ' عدد باقی مانده') : null),
      h('div', { class: 'ci-controls' },
        h('div', { class: 'qty qty-sm ci-qty' }, minus, qty, plus),
        h('div', { class: 'ci-total' }, totalNum, h('small', null, 'تومان')),
        remove));
    refreshButtons();
    return li;
  }

  function removeLine(l, li) {
    var next = li.nextElementSibling || li.previousElementSibling;
    internal = true; S.cart.remove(l.productId); internal = false;
    data.lines = data.lines.filter(function (x) { return x.productId !== l.productId; });
    announce('«' + l.name + '» از سبد حذف شد.');
    if (!data.lines.length) { renderEmpty(); var t = $('cart-title'); if (t) t.focus(); return; }
    li.remove();
    sub.textContent = num(S.cart.count()) + ' کالا در سبد شما';
    renderSummary();
    var f = next && next.querySelector('.ci-remove'); if (f) f.focus();
    schedule();
  }

  function totals() {
    var subtotal = 0, discount = 0;
    data.lines.forEach(function (l) { subtotal += l.unitPrice * l.quantity; discount += (l.unitPrice - l.unitFinal) * l.quantity; });
    return { subtotal: subtotal, discount: discount, goods: subtotal - discount };
  }
  function renderSummary() {
    var host = $('cart-summary-body');
    if (!host || !data) return;
    var t = totals();
    var thr = S.state.settings && S.state.settings.freeShippingThreshold;
    var free = null;
    if (thr > 0) {
      if (t.goods >= thr) free = h('p', { class: 'free-note ok' }, S.icon('check-circle'), 'ارسال سفارش شما رایگان است.');
      else free = h('div', { class: 'free-note' },
        h('span', null, 'با ' + S.fmt.price(thr - t.goods) + ' خرید بیشتر، ارسال رایگان می‌شود.'),
        h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'پیشرفت تا ارسال رایگان', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(t.goods / thr * 100)) }, h('span', { style: 'width:' + Math.min(100, Math.round(t.goods / thr * 100)) + '%' })));
    }
    host.replaceChildren.apply(host, [
      h('dl', { class: 'sum-list' },
        h('div', { class: 'sum-row' }, h('dt', null, 'قیمت کالاها (' + num(S.cart.count()) + ' عدد)'), h('dd', null, S.fmt.price(t.subtotal))),
        t.discount > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'تخفیف'), h('dd', { class: 'discount' }, S.fmt.price(t.discount))) : null,
        h('div', { class: 'sum-row' }, h('dt', null, 'هزینه ارسال'), h('dd', null, 'در مرحله بعد')),
        h('div', { class: 'sum-row total' }, h('dt', null, 'جمع کالاها'), h('dd', null, S.fmt.price(t.goods)))),
      free,
      h('a', { class: 'btn btn-accent btn-lg btn-block', href: S.url.checkout }, 'ادامه و تکمیل خرید', S.icon('arrow-left')),
      S.auth.user ? null : h('p', { class: 'pd-note' }, 'برای ثبت سفارش باید وارد حساب کاربری شوید؛ در مرحله بعد به صفحه ورود می‌روید و سبد شما حفظ می‌شود.')
    ].filter(Boolean));
  }

  function render() {
    root.setAttribute('aria-busy', 'false');
    sub.textContent = num(S.cart.count()) + ' کالا در سبد شما';
    var list = h('ul', { class: 'cart-list', 'aria-label': 'کالاهای سبد خرید' }, data.lines.map(buildLine));
    root.replaceChildren(h('div', { class: 'cart-layout' },
      h('section', { 'aria-labelledby': 'cart-title' }, list,
        h('div', { class: 'cart-actions' },
          h('a', { class: 'btn btn-outline', href: S.url.products }, S.icon('arrow-right'), 'ادامه خرید'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: clearAll }, S.icon('trash'), 'خالی کردن سبد'))),
      h('aside', { class: 'cart-summary card', 'aria-label': 'خلاصه سبد خرید' }, h('h2', null, 'خلاصه سبد'), h('div', { id: 'cart-summary-body' }))));
    renderSummary();
  }

  function clearAll() {
    S.ui.confirm({ title: 'خالی کردن سبد خرید', message: 'همه کالاهای سبد حذف می‌شوند. ادامه می‌دهید؟', confirmText: 'بله، خالی شود', danger: true }).then(function (yes) {
      if (!yes) return;
      internal = true; S.cart.clear(); internal = false;
      renderEmpty(); announce('سبد خرید خالی شد.');
      var t = $('cart-title'); if (t) t.focus();
    });
  }

  function isStale(res, issues) {
    var ids = {};
    issues.forEach(function (i) { if (i.productId) ids[i.productId] = true; });
    var linesById = {};
    res.lines.forEach(function (l) { linesById[l.productId] = l; });
    var a = res.lines.some(function (l) { return !ids[l.productId] && S.cart.qtyOf(l.productId) !== l.quantity; });
    var b = S.cart.items().some(function (c) { return !linesById[c.productId] && !ids[c.productId]; });
    return a || b;
  }
  function sameAsCurrent(lines) {
    if (!data || data.lines.length !== lines.length) return false;
    return lines.every(function (l) {
      var c = data.lines.filter(function (x) { return x.productId === l.productId; })[0];
      return c && c.quantity === l.quantity && c.unitFinal === l.unitFinal && c.unitPrice === l.unitPrice && c.stock === l.stock;
    });
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(function () { refresh({ light: true }); }, 400); }

  function refresh(opts) {
    opts = opts || {};
    var id = ++seq;
    if (!S.cart.count()) { renderEmpty(); return Promise.resolve(); }
    if (!data) skeleton();
    return S.cart.validate().then(function (res) {
      if (id !== seq) return;
      var issues = (res.issues || []).filter(function (i) { return i.code !== 'bad_shipping'; });
      if (isStale(res, issues)) return;
      var msgs = issues.map(S.cart.issueText);
      if (issues.length) { internal = true; S.cart.reconcile(res); internal = false; }
      if (msgs.length) showNotes(msgs); else if (!opts.light) showNotes([]);
      if (!res.lines.length) { renderEmpty(); if (msgs.length) showNotes(msgs); return; }
      if (opts.light && sameAsCurrent(res.lines)) { renderSummary(); return; } // داده‌ی فعلی (که ردیف‌ها به آن وصل‌اند) نگه داشته می‌شود
      data = res;
      render();
    }).catch(function (err) {
      if (id !== seq) return;
      root.setAttribute('aria-busy', 'false');
      root.replaceChildren(S.ui.error(err, function () { refresh(); }));
    });
  }

  S.cart.subscribe(function () { if (!internal) { data = null; refresh(); } });
  S.ready.then(function () { refresh(); if (data) renderSummary(); });
})();
