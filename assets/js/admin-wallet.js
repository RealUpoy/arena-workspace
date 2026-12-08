(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var A = S.admin;
  var WD = { pending: 'در انتظار', processing: 'در حال پردازش', paid: 'انجام شد', rejected: 'رد شد', cancelled: 'لغو شد' };
  var METHOD = { card: 'کارت', sheba: 'شبا' };
  function st() { return A.state.wallet || (A.state.wallet = { view: 'summary', wdStatus: 'pending', userId: '', type: '' }); }
  function amt(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + S.fmt.price(Math.abs(n)); }
  function rid() { return 'adj-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }

  A.register({ id: 'wallet', title: 'کیف پول', icon: 'tag', roles: ['owner'], render: render });

  function render(host, ctx) {
    var s = st(); var out = h('div'); var token = 0;
    var views = { summary: 'خلاصه', withdrawals: 'درخواست‌های برداشت', ledger: 'دفتر کل', adjust: 'اصلاح موجودی' };
    var tabs = h('div', { class: 'row', role: 'tablist', style: 'gap:8px;flex-wrap:wrap;margin-bottom:12px' }, Object.keys(views).map(function (k) {
      return h('button', { class: 'btn btn-sm ' + (s.view === k ? 'btn-primary' : 'btn-outline'), type: 'button', role: 'tab', 'aria-selected': s.view === k ? 'true' : 'false', onclick: function () { s.view = k; A.go('wallet', 1, true); } }, views[k]);
    }));
    host.append(tabs, out);
    var id = ++token;
    function err(e) { if (id === token) out.replaceChildren(S.ui.error(e, function () { A.go('wallet', ctx.page, true); })); }

    if (s.view === 'summary') {
      S.api.get('/api/admin/wallet/summary').then(function (r) {
        out.replaceChildren(
          h('dl', { class: 'kv' }, h('dt', null, 'جمع موجودی کیف پول‌ها'), h('dd', null, S.fmt.price(r.totalBalance)), h('dt', null, 'جمع مبالغ رزروشده (برداشت)'), h('dd', null, S.fmt.price(r.totalHeld)),
            h('dt', null, 'تعداد کیف پول‌ها'), h('dd', null, S.fmt.num(r.wallets)), h('dt', null, 'برداشت‌های باز'), h('dd', null, S.fmt.num(r.pendingWithdrawals))),
          r.reconcile.ok ? h('div', { class: 'alert alert-success' }, S.icon('check-circle'), h('span', null, 'مغایرت‌گیری: موجودی همه کیف پول‌ها با دفتر کل می‌خواند.'))
            : h('div', { class: 'alert alert-danger' }, S.icon('alert-triangle'), h('span', null, 'هشدار: ناهماهنگی میان موجودی و دفتر کل! ' + r.reconcile.problems.map(function (p) { return p.issue; }).join(' | '))));
      }).catch(err);
    } else if (s.view === 'ledger') {
      var tsel = h('select', { class: 'select', 'aria-label': 'نوع تراکنش' }, [h('option', { value: '' }, 'همه انواع'), h('option', { value: 'topup' }, 'شارژ'), h('option', { value: 'order_payment' }, 'پرداخت سفارش'), h('option', { value: 'refund' }, 'بازگشت وجه'), h('option', { value: 'adjustment' }, 'اصلاح مدیر'), h('option', { value: 'withdrawal_hold' }, 'رزرو برداشت'), h('option', { value: 'withdrawal_settle' }, 'برداشت انجام‌شده'), h('option', { value: 'withdrawal_release' }, 'آزادسازی برداشت')]); tsel.value = s.type;
      tsel.addEventListener('change', function () { s.type = tsel.value; A.go('wallet', 1, true); });
      S.api.get('/api/admin/wallet/ledger', { type: s.type, page: ctx.page, limit: 25 }).then(function (r) {
        out.replaceChildren(h('div', { class: 'tbl-toolbar' }, tsel), r.items.length ? A.table([
          { label: 'کد', cls: 'ltr', render: function (e) { return e.ref; } }, { label: 'کاربر', render: function (e) { return e.user; } }, { label: 'نوع', render: function (e) { return e.typeLabel; } },
          { label: 'تغییر موجودی', cls: 'num', render: function (e) { return e.availableDelta ? amt(e.availableDelta) : '—'; } }, { label: 'تغییر رزرو', cls: 'num', render: function (e) { return e.heldDelta ? amt(e.heldDelta) : '—'; } },
          { label: 'موجودی پس از', cls: 'num', render: function (e) { return S.fmt.price(e.balanceAfter); } }, { label: 'مرتبط', render: function (e) { return e.relatedId || '—'; } },
          { label: 'دلیل', render: function (e) { return e.reason || '—'; } }, { label: 'زمان', cls: 'num', render: function (e) { return S.fmt.date(e.createdAt, true); } }
        ], r.items, { caption: 'دفتر کل' }) : A.empty('tag', 'تراکنشی نیست', ''), A.pager('wallet', r.page, r.pages));
      }).catch(err);
    } else if (s.view === 'withdrawals') {
      var ssel = h('select', { class: 'select', 'aria-label': 'وضعیت' }, [h('option', { value: '' }, 'همه')].concat(Object.keys(WD).map(function (k) { return h('option', { value: k }, WD[k]); }))); ssel.value = s.wdStatus;
      ssel.addEventListener('change', function () { s.wdStatus = ssel.value; A.go('wallet', 1, true); });
      S.api.get('/api/admin/wallet/withdrawals', { status: s.wdStatus, page: ctx.page, limit: 20 }).then(function (r) {
        out.replaceChildren(h('div', { class: 'tbl-toolbar' }, ssel), r.items.length ? A.table([
          { label: 'کد', cls: 'ltr', render: function (w) { return w.ref; } }, { label: 'کاربر', render: function (w) { return (w.user.name || '') + ' ' + (w.user.phone || w.user.email || ''); } },
          { label: 'مبلغ', cls: 'num', render: function (w) { return S.fmt.price(w.amount); } },
          { label: 'مقصد', render: function (w) { return h('span', { class: 'ltr' }, METHOD[w.method] + ': ' + w.destination + ' — ' + w.holderName); } },
          { label: 'وضعیت', render: function (w) { return WD[w.status]; } }, { label: 'کد پیگیری', cls: 'ltr', render: function (w) { return w.trackingRef || '—'; } },
          { label: 'عملیات', render: function (w) { return (w.status === 'pending' || w.status === 'processing') ? h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { review(w); } }, 'بررسی') : '—'; } }
        ], r.items, { caption: 'درخواست‌های برداشت' }) : A.empty('tag', 'درخواستی نیست', ''), A.pager('wallet', r.page, r.pages));
      }).catch(err);
    } else {
      var uid = h('input', { class: 'input input-ltr', 'aria-label': 'شناسه کاربر', placeholder: 'شناسه کاربر (u_…)' });
      var amount = h('input', { class: 'input input-ltr', 'aria-label': 'مبلغ', placeholder: 'مبلغ تومان؛ منفی = کسر', inputmode: 'numeric' });
      var reason = h('input', { class: 'input', 'aria-label': 'دلیل', placeholder: 'دلیل اصلاح (الزامی)', maxlength: '300' });
      var reqId = rid();
      var btn = h('button', { class: 'btn btn-primary', type: 'button' }, 'ثبت اصلاح');
      btn.addEventListener('click', function () {
        var n = parseInt(S.fmt.digits(amount.value).replace(/[,\s]/g, '').replace('−', '-'), 10);
        if (!Number.isInteger(n) || !n) { S.ui.toast('مبلغ نامعتبر است.', { type: 'error' }); return; }
        S.ui.confirm({ title: 'اصلاح موجودی', message: 'مبلغ ' + amt(n) + ' برای کاربر ' + uid.value.trim() + ' در دفتر کل ثبت می‌شود. دلیل و نام شما ذخیره می‌شود.', confirmText: 'ثبت', danger: n < 0 }).then(function (y) {
          if (!y) return; S.util.setLoading(btn, true);
          S.api.post('/api/admin/wallet/adjust', { userId: uid.value.trim(), amount: n, reason: reason.value, requestId: reqId }).then(function (r) { S.ui.toast('ثبت شد: ' + r.entry.ref, { type: 'success' }); reqId = rid(); amount.value = ''; reason.value = ''; S.util.setLoading(btn, false); })
            .catch(function (e) { S.util.setLoading(btn, false); A.fail(e); });
        });
      });
      out.replaceChildren(h('div', { class: 'stack', style: 'max-width:480px' }, h('p', { class: 'small muted' }, 'هر اصلاح یک ردیف تغییرناپذیر در دفتر کل می‌سازد. موجودی هرگز مستقیم ویرایش نمی‌شود.'), uid, amount, reason, btn));
    }

    function review(w) {
      var track = h('input', { class: 'input input-ltr', 'aria-label': 'کد پیگیری انتقال', placeholder: 'کد پیگیری انتقال بانکی' });
      var note = h('input', { class: 'input', 'aria-label': 'یادداشت', placeholder: 'یادداشت مدیر', maxlength: '300' });
      function act(action, confirmMsg, danger) {
        S.ui.confirm({ title: 'درخواست ' + w.ref, message: confirmMsg, confirmText: 'تأیید', danger: !!danger }).then(function (y) {
          if (!y) return;
          S.api.patch('/api/admin/wallet/withdrawals/' + encodeURIComponent(w.id), { action: action, trackingRef: track.value, adminNote: note.value }).then(function () { S.ui.toast('انجام شد.', { type: 'success' }); document.querySelector('dialog[open]') && document.querySelector('dialog[open]').close(); A.go('wallet', ctx.page, true); }).catch(A.fail);
        });
      }
      A.modal({ title: 'بررسی درخواست برداشت', content: h('div', { class: 'stack' },
        h('dl', { class: 'kv' }, h('dt', null, 'مبلغ'), h('dd', null, S.fmt.price(w.amount)), h('dt', null, METHOD[w.method]), h('dd', { class: 'ltr' }, w.destination), h('dt', null, 'صاحب حساب'), h('dd', null, w.holderName)),
        h('p', { class: 'small muted' }, 'انتقال وجه را خودتان از بانک انجام دهید؛ سیستم هیچ انتقال بانکی انجام نمی‌دهد. فقط پس از انتقال واقعی «تکمیل» را بزنید.'), track, note,
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
          w.status === 'pending' ? h('button', { class: 'btn btn-outline', type: 'button', onclick: function () { act('processing', 'وضعیت به «در حال پردازش» تغییر می‌کند.'); } }, 'شروع پردازش') : null,
          h('button', { class: 'btn btn-primary', type: 'button', onclick: function () { act('complete', 'تأیید می‌کنید که ' + S.fmt.price(w.amount) + ' واقعاً به مقصد منتقل شده است؟ (کد پیگیری الزامی)'); } }, 'تکمیل (انتقال انجام شد)'),
          h('button', { class: 'btn btn-danger', type: 'button', onclick: function () { act('reject', 'درخواست رد و مبلغ رزروشده به کیف پول کاربر برگردانده می‌شود.', true); } }, 'رد درخواست'))) });
    }
  }
})();
