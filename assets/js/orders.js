(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var root = $('od-root');
  var pager = $('od-pagination');
  var seq = 0;
  var LIMIT = 10;

  function crumbs(items) { S.ui.breadcrumb($('breadcrumb'), items); }
  function setTitle(t) { $('od-title').textContent = t; document.title = t + ' — ' + ((S.state.settings && S.state.settings.storeName) || 'فروشگاه نمونه'); }

  function pageParam() { var n = parseInt(S.fmt.digits(S.util.params().get('page') || '1'), 10); return Number.isInteger(n) && n > 0 ? n : 1; }
  function hrefFor(p) { return '/orders.html' + (p > 1 ? '?page=' + p : ''); }

  function loadList(focus) {
    var id = ++seq;
    setTitle('سفارش‌های من');
    crumbs([{ label: 'خانه', href: '/' }, { label: 'سفارش‌های من' }]);
    root.setAttribute('aria-busy', 'true');
    pager.replaceChildren();
    root.replaceChildren(h('div', { class: 'orders-list', 'aria-hidden': 'true' }, [1, 2, 3].map(function () { return h('div', { class: 'skeleton', style: 'height:130px;border-radius:14px' }); })));
    S.api.get('/api/orders/mine', { page: pageParam(), limit: LIMIT }).then(function (res) {
      if (id !== seq) return;
      root.setAttribute('aria-busy', 'false');
      $('od-sub').textContent = res.total ? S.fmt.num(res.total) + ' سفارش' + (res.pages > 1 ? ' — صفحه ' + S.fmt.num(res.page) + ' از ' + S.fmt.num(res.pages) : '') : '';
      if (!res.items.length) {
        root.replaceChildren(S.ui.state({ icon: 'clipboard-list', title: 'هنوز سفارشی ثبت نکرده‌اید', text: 'بعد از اولین خرید، سفارش‌های شما اینجا نمایش داده می‌شود.', actions: [h('a', { class: 'btn btn-primary', href: S.url.products }, 'مشاهده محصولات')] }));
        return;
      }
      root.replaceChildren(h('div', { class: 'orders-list' }, res.items.map(S.ui.orderCard)));
      pager.replaceChildren.apply(pager, S.ui.pagination(res.page, res.pages, hrefFor, function (p) { history.pushState(null, '', hrefFor(p)); loadList(true); }));
      if (focus) { var t = $('od-title'); t.focus({ preventScroll: true }); t.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    }).catch(function (err) {
      if (id !== seq) return;
      if (err.status === 401) { S.auth.requireLogin(); return; }
      root.setAttribute('aria-busy', 'false');
      root.replaceChildren(S.ui.error(err, function () { loadList(false); }));
    });
  }

  function loadDetail(oid) {
    var id = ++seq;
    pager.replaceChildren();
    $('od-sub').textContent = '';
    setTitle('جزئیات سفارش');
    crumbs([{ label: 'خانه', href: '/' }, { label: 'سفارش‌های من', href: '/orders.html' }, { label: oid }]);
    root.setAttribute('aria-busy', 'true');
    root.replaceChildren(h('div', { class: 'skeleton', style: 'height:260px;border-radius:14px' }));
    S.api.get('/api/orders/' + encodeURIComponent(oid)).then(function (o) {
      if (id !== seq) return;
      renderDetail(o);
    }).catch(function (err) {
      if (id !== seq) return;
      if (err.status === 401) { S.auth.requireLogin(); return; }
      root.setAttribute('aria-busy', 'false');
      if (err.status === 404) {
        setTitle('سفارش پیدا نشد');
        root.replaceChildren(S.ui.state({ icon: 'search', title: 'این سفارش پیدا نشد', text: 'ممکن است شماره سفارش اشتباه باشد یا این سفارش متعلق به حساب دیگری باشد.', actions: [h('a', { class: 'btn btn-primary', href: '/orders.html' }, 'همه سفارش‌های من')] }));
      } else root.replaceChildren(S.ui.error(err, function () { loadDetail(oid); }));
    });
  }

  function row(dt, dd, cls) { return h('div', { class: 'sum-row' + (cls ? ' ' + cls : '') }, h('dt', null, dt), h('dd', null, dd)); }

  function renderDetail(o) {
    root.setAttribute('aria-busy', 'false');
    setTitle('سفارش ' + o.id);
    var a = o.shippingAddress;
    var cancellable = o.status === 'pending' && o.paymentStatus === 'unpaid';
    var items = h('ul', { class: 'od-items' }, o.items.map(function (it) {
      return h('li', { class: 'od-item' },
        h('img', { src: S.url.img(it.image), alt: '', width: '56', height: '56', loading: 'lazy' }),
        h('div', null, h('div', { class: 'name' }, it.name),
          h('div', { class: 'sub' }, S.fmt.num(it.quantity) + ' × ' + S.fmt.price(it.unitFinal) + (it.discountPercent > 0 ? ' (' + S.fmt.percent(it.discountPercent) + ' تخفیف)' : ''))),
        h('div', { class: 'sum' }, S.fmt.price(it.lineTotal)));
    }));
    var timeline = h('ol', { class: 'timeline' }, (o.statusHistory || []).map(function (s) {
      return h('li', null, h('div', { class: 't-title' }, S.labels.orderStatus[s.status] || s.status), h('div', { class: 't-date' }, S.fmt.date(s.at, true)));
    }));
    var payAlert = o.paymentStatus === 'paid' ? null : h('div', { class: 'alert alert-warning' }, S.icon('alert-triangle'),
      h('span', null, o.simulated
        ? 'این سفارش با «پرداخت آزمایشی» ثبت شده است؛ هیچ مبلغی دریافت نشده و وضعیت پرداخت «پرداخت‌نشده» است.'
        : 'پرداخت این سفارش هنوز تأیید نشده است.'));
    var ps = o.paymentSnapshot;
    var gwPay = (o.payments || []).filter(function (x) { return x.method === 'gateway'; })[0];
    var payBox = ps ? h('div', { class: 'card' }, h('h2', { class: 'card-title' }, 'جزئیات مبالغ و پرداخت'), h('dl', { class: 'sum-list' },
      h('div', { class: 'sum-row' }, h('dt', null, 'روش پرداخت'), h('dd', null, ps.method === 'gateway' ? (ps.gatewayName || 'درگاه') : ps.method === 'wallet' ? 'کیف پول' : 'آزمایشی')),
      o.couponDiscount > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'کد تخفیف ' + (o.coupon ? o.coupon.code : '')), h('dd', { class: 'discount' }, S.fmt.price(o.couponDiscount))) : null,
      o.serviceFee > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'کمیسیون/کارمزد خدمات'), h('dd', null, S.fmt.price(o.serviceFee))) : null,
      h('div', { class: 'sum-row' }, h('dt', null, 'جمع سفارش'), h('dd', null, S.fmt.price(o.total))),
      ps.walletPortion > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'پرداخت از کیف پول'), h('dd', null, S.fmt.price(ps.walletPortion))) : null,
      ps.method === 'gateway' ? h('div', { class: 'sum-row' }, h('dt', null, 'کارمزد درگاه' + (ps.feeBps > 0 ? ' (' + S.fmt.percent(ps.feeBps / 100) + ')' : '')), h('dd', null, ps.feeAmount > 0 ? S.fmt.price(ps.feeAmount) : 'ندارد')) : null,
      ps.method === 'gateway' ? h('div', { class: 'sum-row total' }, h('dt', null, 'مبلغ پرداخت‌شده/قابل پرداخت از درگاه'), h('dd', null, S.fmt.price(ps.externalTotal))) : null,
      gwPay && gwPay.ref ? h('div', { class: 'sum-row' }, h('dt', null, 'کد پیگیری بانکی'), h('dd', { class: 'ltr' }, gwPay.ref)) : null)) : null;
    var pendingBox = o.paymentStatus === 'pending' ? h('div', { class: 'alert alert-warning', role: 'status' }, S.icon('alert-triangle'), h('span', null, 'پرداخت این سفارش هنوز تأیید نشده است. اگر پرداخت را انجام داده‌اید چند لحظه صبر کنید. '),
      o.paymentRef ? h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { S.api.post('/api/payments/' + encodeURIComponent(o.paymentRef) + '/recheck', {}).then(function () { loadDetail(o.id); }).catch(function (e) { S.ui.toast(e.message, { type: 'error' }); }); } }, 'بررسی وضعیت پرداخت') : null) : null;
    var refundBox = o.refund && o.refund.status === 'completed'
      ? h('div', { class: 'alert alert-success', role: 'status' }, S.icon('check-circle'), h('span', null,
        (o.status === 'unavailable' ? 'متأسفیم؛ کالای این سفارش موجود نبود و سفارش لغو شد. ' : 'این سفارش لغو شد. ') +
        'کل مبلغ پرداخت‌شده (' + S.fmt.price(o.refund.amount) + ') به کیف پول شما بازگردانده شد. کد پیگیری بازگشت: ' + o.refund.ref + ' — '),
        h('a', { href: '/wallet.html' }, 'مشاهده کیف پول'))
      : (o.status === 'unavailable' ? h('div', { class: 'alert alert-warning' }, S.icon('alert-triangle'), h('span', null, 'کالای این سفارش موجود نبود و سفارش لغو شد.')) : null);
    var actions = [h('a', { class: 'btn btn-outline', href: '/orders.html' }, S.icon('arrow-right'), 'بازگشت به سفارش‌ها')];
    if (cancellable) actions.push(h('button', { class: 'btn btn-danger', type: 'button', id: 'cancel-btn', onclick: function () { cancel(o); } }, S.icon('x'), 'لغو سفارش'));

    root.replaceChildren(h('div', { class: 'order-detail' },
      h('div', { class: 'stack' },
        h('div', { class: 'card' },
          h('div', { class: 'oc-head' }, h('span', { class: 'small muted' }, 'وضعیت سفارش'), h('div', { class: 'oc-badges' }, S.ui.statusBadge('orderStatus', o.status), S.ui.statusBadge('paymentStatus', o.paymentStatus))),
          h('p', { class: 'small muted' }, 'ثبت شده در ' + S.fmt.date(o.createdAt, true))),
        pendingBox, refundBox, payBox, payAlert,
        h('div', { class: 'card' }, h('h2', { class: 'card-title' }, 'کالاهای سفارش'), items),
        h('div', { class: 'card' }, h('h2', { class: 'card-title' }, 'روند سفارش'), timeline),
        h('div', { class: 'row' }, actions)),
      h('aside', { class: 'stack', 'aria-label': 'خلاصه مالی و ارسال' },
        h('div', { class: 'card' }, h('h2', { class: 'card-title' }, 'خلاصه پرداخت'),
          h('dl', { class: 'sum-list' },
            row('قیمت کالاها', S.fmt.price(o.subtotal)),
            o.discount > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'تخفیف'), h('dd', { class: 'discount' }, S.fmt.price(o.discount))) : null,
            row('هزینه ارسال', o.shippingCost ? S.fmt.price(o.shippingCost) : 'رایگان'),
            row('مبلغ نهایی', S.fmt.price(o.total), 'total'))),
        h('div', { class: 'card' }, h('h2', { class: 'card-title' }, 'ارسال'),
          h('dl', { class: 'meta-list' },
            h('dt', null, 'روش ارسال'), h('dd', null, o.shippingMethod.name),
            h('dt', null, 'گیرنده'), h('dd', null, a.fullName),
            h('dt', null, 'موبایل'), h('dd', { class: 'ltr' }, a.phone)),
          h('p', { class: 'addr' }, [a.province, a.city].filter(Boolean).join('، ') + '، ' + a.address),
          h('p', { class: 'small muted' }, 'کد پستی: ' + a.postalCode)),
        o.note ? h('div', { class: 'card' }, h('h2', { class: 'card-title' }, 'توضیحات شما'), h('p', null, o.note)) : null)));
    $('od-title').focus({ preventScroll: true });
  }

  function cancel(o) {
    S.ui.confirm({ title: 'لغو سفارش', message: 'سفارش ' + o.id + ' لغو می‌شود و موجودی کالاها به فروشگاه برمی‌گردد. این کار قابل بازگشت نیست.', confirmText: 'بله، لغو شود', cancelText: 'انصراف', danger: true }).then(function (yes) {
      if (!yes) return;
      var btn = $('cancel-btn'); S.util.setLoading(btn, true);
      S.api.post('/api/orders/' + encodeURIComponent(o.id) + '/cancel').then(function (updated) {
        S.ui.toast('سفارش لغو شد.', { type: 'success' });
        renderDetail(updated);
      }).catch(function (err) {
        S.util.setLoading(btn, false);
        S.ui.toast(err.message, { type: 'error' });
        if (err.code === 'NOT_CANCELLABLE' || err.status === 404) loadDetail(o.id); // وضعیت تازه را نشان بده
      });
    });
  }

  function route(focus) {
    var oid = (S.util.params().get('id') || '').trim();
    if (oid) loadDetail(oid.slice(0, 80)); else loadList(focus);
  }

  // بازگشت از درگاه: فقط یک «راهنمای نمایشی»؛ وضعیت واقعی همیشه از سرور خوانده می‌شود
  function payReturn() {
    var pr = S.util.params().get('pay'); if (!pr) return;
    if (pr === 'success') { S.cart.clear(); S.ui.toast('پرداخت شما ثبت شد؛ وضعیت نهایی در همین صفحه نمایش داده می‌شود.', { type: 'success' }); }
    else if (pr === 'failed') S.ui.toast('پرداخت انجام نشد. مبلغی از شما کسر نشده است؛ سفارش لغو شد. می‌توانید دوباره تلاش کنید.', { type: 'error' });
    else if (pr === 'pending') S.ui.toast('نتیجه پرداخت هنوز مشخص نیست. چند لحظه بعد وضعیت را بررسی کنید.', { type: 'warning' });
    try { var u = new URL(location.href); u.searchParams.delete('pay'); history.replaceState(null, '', u.pathname + u.search); } catch (e) { /* ignore */ }
  }
  S.ready.then(function () {
    if (S.auth.requireLogin()) return;
    payReturn();
    window.addEventListener('popstate', function () { route(false); });
    route(false);
  });
})();
