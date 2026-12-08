(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var A = S.admin;
  var LIMIT = 15;
  var NEXT = { pending: ['processing', 'cancelled', 'unavailable'], processing: ['shipped', 'cancelled', 'unavailable'], shipped: ['delivered'], delivered: [], cancelled: [], unavailable: [] };

  function st() { return A.state.orders || (A.state.orders = { search: '', status: '', paymentStatus: '' }); }
  function opts(map, firstLabel) { return [h('option', { value: '' }, firstLabel)].concat(Object.keys(map).map(function (k) { return h('option', { value: k }, map[k]); })); }

  A.register({ id: 'orders', title: 'سفارش‌ها', icon: 'clipboard-list', render: render });

  function render(host, ctx) {
    var s = st();
    var token = 0;
    var out = h('div');
    var search = h('input', { class: 'input', type: 'search', placeholder: 'شماره سفارش، نام، ایمیل یا موبایل…', 'aria-label': 'جستجوی سفارش', maxlength: '80' });
    search.value = s.search;
    var status = h('select', { class: 'select', 'aria-label': 'فیلتر وضعیت سفارش' }, opts(S.labels.orderStatus, 'همه وضعیت‌های سفارش'));
    status.value = s.status;
    var pay = h('select', { class: 'select', 'aria-label': 'فیلتر وضعیت پرداخت' }, opts(S.labels.paymentStatus, 'همه وضعیت‌های پرداخت'));
    pay.value = s.paymentStatus;
    host.append(h('div', { class: 'tbl-toolbar' }, h('div', { class: 'search-box' }, search), status, pay), out);

    function refresh(reset) { if (reset && ctx.page !== 1) A.go('orders', 1, true); else load(); }
    search.addEventListener('input', A.debounce(function () { s.search = search.value.trim(); refresh(true); }, 300));
    status.addEventListener('change', function () { s.status = status.value; refresh(true); });
    pay.addEventListener('change', function () { s.paymentStatus = pay.value; refresh(true); });

    function load() {
      var id = ++token;
      out.setAttribute('aria-busy', 'true');
      out.replaceChildren(A.loading(6));
      S.api.get('/api/admin/orders', { search: s.search, status: s.status, paymentStatus: s.paymentStatus, page: ctx.page, limit: LIMIT }).then(function (res) {
        if (id !== token) return;
        out.setAttribute('aria-busy', 'false');
        if (res.page !== ctx.page) { ctx.page = res.page; A.cur.page = res.page; history.replaceState(null, '', '/admin.html?tab=orders' + (res.page > 1 ? '&page=' + res.page : '')); }
        draw(res);
      }).catch(function (err) { if (id !== token) return; out.replaceChildren(S.ui.error(err, load)); });
    }
    function draw(res) {
      if (!res.items.length) { out.replaceChildren(A.empty('clipboard-list', 'سفارشی پیدا نشد', s.search || s.status || s.paymentStatus ? 'فیلترها را تغییر دهید.' : 'هنوز سفارشی ثبت نشده است.')); return; }
      var cols = [
        { label: 'شماره سفارش', render: function (o) { return h('button', { class: 'link mono', type: 'button', onclick: function () { openDetail(o.id, load); }, 'aria-label': 'جزئیات سفارش ' + o.id }, o.id); } },
        { label: 'مشتری', render: function (o) { return h('div', null, h('b', null, o.customerSnapshot.name), h('div', { class: 'small muted ltr' }, o.customerSnapshot.email)); } },
        { label: 'تاریخ', cls: 'num', render: function (o) { return S.fmt.date(o.createdAt, true); } },
        { label: 'مبلغ نهایی', cls: 'num', render: function (o) { return S.fmt.price(o.total); } },
        { label: 'وضعیت سفارش', render: function (o) { return S.ui.statusBadge('orderStatus', o.status); } },
        { label: 'وضعیت پرداخت', render: function (o) { return S.ui.statusBadge('paymentStatus', o.paymentStatus); } },
        { label: 'عملیات', render: function (o) { return h('div', { class: 'actions' }, h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { openDetail(o.id, load); }, 'aria-label': 'مشاهده سفارش ' + o.id }, 'مشاهده')); } }
      ];
      out.replaceChildren(h('p', { class: 'small muted', style: 'margin-bottom:8px' }, S.fmt.num(res.total) + ' سفارش'), A.table(cols, res.items, { caption: 'فهرست سفارش‌ها' }), A.pager('orders', res.page, res.pages));
    }
    load();
  }

  function openDetail(orderId, onChanged) {
    var body = h('div', { class: 'dialog-scroll' }, A.loading(5));
    A.modal({ title: 'جزئیات سفارش', wide: true, content: body });

    function load() {
      S.api.get('/api/admin/orders/' + encodeURIComponent(orderId)).then(fill).catch(function (err) { body.replaceChildren(S.ui.error(err, load)); });
    }
    function fill(o) {
      var a = o.shippingAddress;
      var next = NEXT[o.status] || [];
      var sel = h('select', { class: 'select', 'aria-label': 'وضعیت جدید سفارش', style: 'max-width:220px' }, next.map(function (k) { return h('option', { value: k }, S.labels.orderStatus[k]); }));
      var btn = h('button', { class: 'btn btn-primary', type: 'button' }, 'ثبت وضعیت جدید');
      btn.addEventListener('click', function () {
        var to = sel.value;
        function go() {
          S.util.setLoading(btn, true);
          S.api.patch('/api/admin/orders/' + encodeURIComponent(o.id) + '/status', { status: to }).then(function () {
            S.ui.toast('وضعیت سفارش «' + S.labels.orderStatus[to] + '» شد.', { type: 'success' });
            if (onChanged) onChanged();
            load();
          }).catch(function (err) { S.util.setLoading(btn, false); A.fail(err); });
        }
        if (to === 'unavailable') {
          S.ui.confirm({ title: 'کالا ناموجود', message: 'سفارش ' + o.id + ' لغو می‌شود' + (o.paymentStatus === 'paid' ? ' و کل مبلغ پرداخت‌شده (' + S.fmt.price(o.paidAmount || o.total) + ') یک‌بار به کیف پول مشتری بازگردانده می‌شود.' : '.') + ' موجودی انبار خودکار تغییر نمی‌کند. این کار قابل بازگشت نیست.', confirmText: 'ثبت «ناموجود»', danger: true }).then(function (yes) { if (yes) go(); });
        } else if (to === 'cancelled') {
          S.ui.confirm({ title: 'لغو سفارش', message: 'سفارش ' + o.id + ' لغو می‌شود و موجودی کالاها به انبار برمی‌گردد. این کار قابل بازگشت نیست.' + (o.paymentStatus === 'paid' ? ' کل مبلغ پرداخت‌شده به کیف پول مشتری بازگردانده می‌شود.' : ''), confirmText: 'بله، لغو شود', danger: true }).then(function (yes) { if (yes) go(); });
        } else go();
      });
      var control = next.length
        ? h('div', { class: 'row' }, sel, btn)
        : h('p', { class: 'muted' }, 'این سفارش در وضعیت نهایی است و دیگر قابل تغییر نیست.');

      body.replaceChildren.apply(body, [
        h('div', { class: 'row', style: 'justify-content:space-between' },
          h('div', null, h('b', { class: 'mono' }, o.id), h('div', { class: 'small muted' }, 'ثبت‌شده در ' + S.fmt.date(o.createdAt, true))),
          h('div', { class: 'oc-badges' }, S.ui.statusBadge('orderStatus', o.status), S.ui.statusBadge('paymentStatus', o.paymentStatus))),
        o.paymentStatus === 'paid' ? null : h('div', { class: 'alert alert-warning' }, S.icon('alert-triangle'), h('span', null, (o.simulated ? 'این سفارش با «پرداخت آزمایشی» ثبت شده است. ' : '') + 'وضعیت پرداخت از این‌جا قابل تغییر نیست؛ فقط تأیید معتبر درگاه پرداخت (پس از اتصال) آن را «پرداخت‌شده» می‌کند.')),
        h('div', { class: 'admin-grid-2' },
          h('div', { class: 'card' }, h('h3', { class: 'card-title' }, 'مشتری و ارسال'),
            h('dl', { class: 'kv' },
              h('dt', null, 'مشتری'), h('dd', null, o.customerSnapshot.name),
              h('dt', null, 'ایمیل'), h('dd', { class: 'ltr' }, o.customerSnapshot.email),
              h('dt', null, 'گیرنده'), h('dd', null, a.fullName),
              h('dt', null, 'موبایل'), h('dd', { class: 'ltr' }, a.phone),
              h('dt', null, 'روش ارسال'), h('dd', null, o.shippingMethod.name),
              h('dt', null, 'آدرس'), h('dd', null, [a.province, a.city].filter(Boolean).join('، ') + '، ' + a.address),
              h('dt', null, 'کد پستی'), h('dd', { class: 'ltr' }, a.postalCode),
              o.note ? h('dt', null, 'یادداشت مشتری') : null, o.note ? h('dd', null, o.note) : null)),
          h('div', { class: 'card' }, h('h3', { class: 'card-title' }, 'مبالغ'),
            h('dl', { class: 'sum-list' },
              h('div', { class: 'sum-row' }, h('dt', null, 'قیمت کالاها'), h('dd', null, S.fmt.price(o.subtotal))),
              o.discount > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'تخفیف'), h('dd', { class: 'discount' }, S.fmt.price(o.discount))) : null,
              h('div', { class: 'sum-row' }, h('dt', null, 'هزینه ارسال'), h('dd', null, o.shippingCost ? S.fmt.price(o.shippingCost) : 'رایگان')),
              h('div', { class: 'sum-row total' }, h('dt', null, 'مبلغ نهایی'), h('dd', null, S.fmt.price(o.total)))))),
        h('div', { class: 'card' }, h('h3', { class: 'card-title' }, 'کالاها'),
          h('ul', { class: 'od-items' }, o.items.map(function (it) {
            return h('li', { class: 'od-item' }, h('img', { src: S.url.img(it.image), alt: '', width: '56', height: '56', loading: 'lazy' }),
              h('div', null, h('div', { class: 'name' }, it.name), h('div', { class: 'sub' }, S.fmt.num(it.quantity) + ' × ' + S.fmt.price(it.unitFinal) + (it.discountPercent > 0 ? ' (' + S.fmt.percent(it.discountPercent) + ' تخفیف)' : ''))),
              h('div', { class: 'sum' }, S.fmt.price(it.lineTotal)));
          }))),
        h('div', { class: 'admin-grid-2' },
          h('div', { class: 'card' }, h('h3', { class: 'card-title' }, 'روند سفارش'),
            h('ol', { class: 'timeline' }, (o.statusHistory || []).map(function (x) { return h('li', null, h('div', { class: 't-title' }, S.labels.orderStatus[x.status] || x.status), h('div', { class: 't-date' }, S.fmt.date(x.at, true))); }))),
          h('div', { class: 'card' }, h('h3', { class: 'card-title' }, 'تغییر وضعیت ارسال'), control))
      ].filter(Boolean));
    }
    load();
  }
})();
