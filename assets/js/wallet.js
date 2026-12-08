(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var $ = function (id) { return document.getElementById(id); };
  var root = $('od-root'); var pager = $('od-pagination');
  var WD_LABEL = { pending: 'در انتظار بررسی', processing: 'در حال پردازش', paid: 'انجام شد', rejected: 'رد شد', cancelled: 'لغو شد' };
  var WD_BADGE = { pending: 'badge-info', processing: 'badge-warning', paid: 'badge-success', rejected: 'badge-danger', cancelled: 'badge-muted' };
  var page = parseInt(S.fmt.digits(S.util.params().get('page') || '1'), 10) || 1;

  function amt(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + S.fmt.price(Math.abs(n)); }
  function table(cols, rows, caption) {
    return h('div', { class: 'table-wrap', style: 'overflow-x:auto' }, h('table', { class: 'table' }, h('caption', { class: 'sr-only' }, caption),
      h('thead', null, h('tr', null, cols.map(function (c) { return h('th', { scope: 'col' }, c.label); }))),
      h('tbody', null, rows.map(function (r) { return h('tr', null, cols.map(function (c) { return h('td', { class: c.cls || '' }, c.render(r)); })); }))));
  }

  function withdrawForm(info, reload) {
    var form = h('form', { class: 'card stack', novalidate: '', style: 'max-width:520px' },
      h('h2', { class: 'card-title' }, 'درخواست برداشت'),
      h('p', { class: 'small muted' }, 'درخواست توسط مدیر فروشگاه بررسی و انتقال به‌صورت دستی انجام می‌شود. مبلغ تا زمان بررسی رزرو می‌شود (حداقل ' + S.fmt.price(info.minWithdrawal) + ').'),
      h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: '' }),
      h('div', { class: 'field' }, h('label', { for: 'wd-amount' }, 'مبلغ (تومان)'), h('input', { class: 'input input-ltr', id: 'wd-amount', name: 'amount', inputmode: 'numeric' }), h('p', { class: 'field-error', 'data-error-for': 'amount' })),
      h('div', { class: 'field' }, h('label', { for: 'wd-method' }, 'نوع مقصد'), h('select', { class: 'select', id: 'wd-method', name: 'method' }, h('option', { value: 'card' }, 'شماره کارت'), h('option', { value: 'sheba' }, 'شماره شبا (IR…)'))),
      h('div', { class: 'field' }, h('label', { for: 'wd-dest' }, 'شماره کارت / شبا'), h('input', { class: 'input input-ltr', id: 'wd-dest', name: 'destination', inputmode: 'numeric', autocomplete: 'off', maxlength: '34' }), h('p', { class: 'field-error', 'data-error-for': 'destination' })),
      h('div', { class: 'field' }, h('label', { for: 'wd-holder' }, 'نام صاحب حساب'), h('input', { class: 'input', id: 'wd-holder', name: 'holderName', maxlength: '80' }), h('p', { class: 'field-error', 'data-error-for': 'holderName' })),
      info.canWithdraw ? null : h('p', { class: 'alert alert-warning' }, 'برای برداشت ابتدا شماره موبایل خود را در پروفایل تأیید کنید.'),
      h('button', { class: 'btn btn-primary', type: 'submit', disabled: info.canWithdraw ? null : '' }, 'ثبت درخواست برداشت'));
    form.addEventListener('submit', function (e) {
      e.preventDefault(); S.forms.clear(form);
      var amount = parseInt(S.fmt.digits(form.elements.amount.value).replace(/[,\s]/g, ''), 10);
      if (!Number.isInteger(amount) || amount <= 0) { S.forms.show(form, { code: 'VALIDATION', details: { amount: 'مبلغ را به‌صورت عدد صحیح وارد کنید.' } }); return; }
      S.ui.confirm({ title: 'ثبت درخواست برداشت', message: S.fmt.price(amount) + ' از موجودی شما رزرو و برای بررسی ارسال می‌شود.', confirmText: 'ثبت درخواست' }).then(function (yes) {
        if (!yes) return; var btn = form.querySelector('button[type=submit]'); S.util.setLoading(btn, true);
        S.api.post('/api/wallet/withdrawals', { amount: amount, method: form.elements.method.value, destination: form.elements.destination.value, holderName: form.elements.holderName.value })
          .then(function () { S.ui.toast('درخواست برداشت ثبت شد.', { type: 'success' }); reload(); })
          .catch(function (er) { S.util.setLoading(btn, false); if (!S.forms.show(form, er)) S.ui.toast(er.message, { type: 'error' }); });
      });
    });
    return form;
  }

  var gws = [];
  function topupCard(list) {
    if (!list.length) return h('div', { class: 'card', style: 'min-width:220px;flex:1' }, h('p', { class: 'small muted' }, 'شارژ کیف پول'), h('p', { class: 'small' }, 'در حال حاضر درگاه پرداخت فعالی برای شارژ وجود ندارد.'));
    var sel = h('select', { class: 'select', 'aria-label': 'درگاه' }, list.map(function (g) { return h('option', { value: g.id }, g.displayName + (g.feeEnabled ? ' (کارمزد ' + S.fmt.percent(g.feePercent) + ')' : '')); }));
    var amount = h('input', { class: 'input input-ltr', inputmode: 'numeric', placeholder: 'مبلغ شارژ (تومان)', 'aria-label': 'مبلغ شارژ' });
    var info = h('p', { class: 'small', role: 'status' });
    var btn = h('button', { class: 'btn btn-primary', type: 'button' }, 'پرداخت و شارژ');
    function amt() { var n = parseInt(S.fmt.digits(amount.value).replace(/[,\s]/g, ''), 10); return Number.isInteger(n) ? n : NaN; }
    function preview() { var n = amt(); if (!Number.isInteger(n) || n < 10000) { info.textContent = 'حداقل مبلغ شارژ ۱۰٬۰۰۰ تومان است.'; return; }
      S.api.post('/api/wallet/topup/quote', { amount: n, gatewayId: sel.value }).then(function (q) { info.textContent = 'مبلغ شارژ: ' + S.fmt.price(q.amount) + ' — کارمزد درگاه: ' + (q.feeAmount > 0 ? S.fmt.price(q.feeAmount) : 'ندارد') + ' — مبلغ قابل پرداخت: ' + S.fmt.price(q.payable); }).catch(function (e) { info.textContent = e.message; }); }
    amount.addEventListener('input', preview); sel.addEventListener('change', preview);
    btn.addEventListener('click', function () { var n = amt(); if (!Number.isInteger(n)) { info.textContent = 'مبلغ را وارد کنید.'; return; } S.util.setLoading(btn, true);
      S.api.post('/api/wallet/topup', { amount: n, gatewayId: sel.value }).then(function (r) { if (/^https:\/\//.test(r.redirectUrl)) location.href = r.redirectUrl; else { S.util.setLoading(btn, false); S.ui.toast('آدرس درگاه نامعتبر است.', { type: 'error' }); } })
        .catch(function (e) { S.util.setLoading(btn, false); S.ui.toast(e.message, { type: 'error' }); }); });
    return h('div', { class: 'card stack', style: 'min-width:260px;flex:1' }, h('p', { class: 'small muted' }, 'شارژ کیف پول'), sel, amount, info, btn, h('p', { class: 'small muted' }, 'موجودی فقط پس از تأیید سروری پرداخت افزایش می‌یابد.'));
  }
  function payReturn() {
    var pr = S.util.params().get('pay'); if (!pr) return;
    if (pr === 'success') S.ui.toast('پرداخت تأیید شد و کیف پول شما شارژ شد.', { type: 'success' }); else if (pr === 'failed') S.ui.toast('پرداخت انجام نشد. مبلغی از شما کسر نشده است.', { type: 'error' }); else S.ui.toast('نتیجه پرداخت هنوز مشخص نیست؛ کمی بعد موجودی را بررسی کنید.', { type: 'warning' });
    try { var u = new URL(location.href); u.searchParams.delete('pay'); u.searchParams.delete('ref'); history.replaceState(null, '', u.pathname + u.search); } catch (e) { /* ignore */ }
  }
  function load() {
    root.setAttribute('aria-busy', 'true');
    S.ui.breadcrumb($('breadcrumb'), [{ label: 'خانه', href: '/' }, { label: 'کیف پول' }]);
    Promise.all([S.api.get('/api/checkout/gateways').then(function (r) { gws = r.items || []; }).catch(function () { gws = []; }), S.api.get('/api/wallet'), S.api.get('/api/wallet/transactions', { page: page, limit: 15 }), S.api.get('/api/wallet/withdrawals')]).then(function (r) {
      var info = r[1]; var tx = r[2]; var wds = r[3].items;
      root.setAttribute('aria-busy', 'false');
      $('od-sub').textContent = 'واحد پول: تومان';
      var cards = h('div', { class: 'row', style: 'gap:16px;flex-wrap:wrap;margin-bottom:20px' },
        h('div', { class: 'card', style: 'min-width:220px' }, h('p', { class: 'small muted' }, 'موجودی قابل استفاده'), h('p', { style: 'font-size:1.6rem;font-weight:700' }, S.fmt.price(info.balance))),
        h('div', { class: 'card', style: 'min-width:220px' }, h('p', { class: 'small muted' }, 'در انتظار برداشت (رزرو)'), h('p', { style: 'font-size:1.2rem' }, S.fmt.price(info.held))),
        topupCard(gws));
      var txTable = tx.items.length ? table([
        { label: 'کد تراکنش', cls: 'ltr', render: function (e) { return e.ref; } },
        { label: 'نوع', render: function (e) { return e.typeLabel; } },
        { label: 'مبلغ', cls: 'num', render: function (e) { return amt(e.availableDelta !== 0 ? e.availableDelta : e.heldDelta); } },
        { label: 'موجودی پس از تراکنش', cls: 'num', render: function (e) { return S.fmt.price(e.balanceAfter); } },
        { label: 'وضعیت', render: function () { return 'ثبت‌شده'; } },
        { label: 'مرتبط', render: function (e) { return e.relatedType === 'order' ? h('a', { href: '/orders.html?id=' + encodeURIComponent(e.relatedId) }, 'سفارش ' + e.relatedId) : e.relatedType === 'withdrawal' ? 'درخواست برداشت' : '—'; } },
        { label: 'تاریخ', cls: 'num', render: function (e) { return S.fmt.date(e.createdAt, true); } }
      ], tx.items, 'تراکنش‌های کیف پول') : h('div', { class: 'state' }, h('p', null, 'هنوز تراکنشی ندارید.'));
      var wdTable = wds.length ? table([
        { label: 'کد', cls: 'ltr', render: function (w) { return w.ref; } },
        { label: 'مبلغ', cls: 'num', render: function (w) { return S.fmt.price(w.amount); } },
        { label: 'مقصد', cls: 'ltr', render: function (w) { return w.destination; } },
        { label: 'وضعیت', render: function (w) { return h('span', { class: 'badge ' + (WD_BADGE[w.status] || 'badge-muted') }, WD_LABEL[w.status] || w.status); } },
        { label: 'کد پیگیری', cls: 'ltr', render: function (w) { return w.trackingRef || '—'; } },
        { label: 'تاریخ', cls: 'num', render: function (w) { return S.fmt.date(w.createdAt, true); } },
        { label: '', render: function (w) { return w.status === 'pending' ? h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { S.api.post('/api/wallet/withdrawals/' + encodeURIComponent(w.id) + '/cancel', {}).then(load).catch(function (e) { S.ui.toast(e.message, { type: 'error' }); }); } }, 'لغو') : ''; } }
      ], wds, 'درخواست‌های برداشت') : h('p', { class: 'small muted' }, 'درخواست برداشتی ثبت نشده است.');
      root.replaceChildren(cards, h('h2', { class: 'card-title' }, 'تراکنش‌ها'), txTable, h('h2', { class: 'card-title', style: 'margin-top:24px' }, 'درخواست‌های برداشت'), wdTable, h('div', { style: 'margin-top:24px' }, withdrawForm(info, load)));
      pager.replaceChildren();
      if (tx.pages > 1) { var nav = []; for (var p = 1; p <= tx.pages; p++) nav.push(h('a', { class: 'page-link', href: '/wallet.html?page=' + p, 'aria-current': p === tx.page ? 'page' : null }, S.fmt.num(p))); pager.replaceChildren.apply(pager, nav); }
    }).catch(function (e) { root.replaceChildren(S.ui.error(e, load)); });
  }
  S.ready.then(function () { if (S.auth.requireLogin()) return; payReturn(); load(); });
})();
