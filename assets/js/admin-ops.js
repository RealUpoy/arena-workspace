(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var A = S.admin;
  var PAY_ST = { created: 'ایجاد شد', redirected: 'منتظر پرداخت', verified: 'تأیید شد', failed: 'ناموفق', cancelled: 'لغو شد', expired: 'منقضی', uncertain: 'نامعلوم' };

  // ---- پرداخت‌ها و بازگشت وجه ----
  A.register({ id: 'payments', title: 'پرداخت‌ها و بازگشت وجه', icon: 'clipboard-list', roles: ['owner'], render: function (host, ctx) {
    var out = h('div'); host.append(out); var st = A.state.payments || (A.state.payments = { status: '' });
    var sel = h('select', { class: 'select', 'aria-label': 'وضعیت پرداخت' }, [h('option', { value: '' }, 'همه وضعیت‌ها')].concat(Object.keys(PAY_ST).map(function (k) { return h('option', { value: k }, PAY_ST[k]); }))); sel.value = st.status;
    sel.addEventListener('change', function () { st.status = sel.value; A.go('payments', 1, true); });
    out.replaceChildren(A.loading(5));
    Promise.all([S.api.get('/api/admin/payments', { status: st.status, page: ctx.page, limit: 15 }), S.api.get('/api/admin/payments/refunds/list', { limit: 10 })]).then(function (r) {
      var pays = r[0]; var refs = r[1];
      out.replaceChildren(h('h3', null, 'پرداخت‌های درگاه'), h('div', { class: 'tbl-toolbar' }, sel),
        pays.items.length ? A.table([
          { label: 'کد', cls: 'ltr', render: function (p) { return p.ref; } }, { label: 'نوع', render: function (p) { return p.purpose === 'topup' ? 'شارژ' : 'سفارش ' + (p.orderId || ''); } }, { label: 'درگاه', render: function (p) { return p.gateway + (p.mode === 'sandbox' ? ' (آزمایشی)' : ''); } },
          { label: 'مبلغ درگاه', cls: 'num', render: function (p) { return S.fmt.price(p.externalTotal); } }, { label: 'کارمزد', cls: 'num', render: function (p) { return p.feeAmount ? S.fmt.price(p.feeAmount) + ' (' + S.fmt.percent(p.feePercent) + ')' : '—'; } },
          { label: 'وضعیت', render: function (p) { return PAY_ST[p.status] || p.status; } }, { label: 'شناسه بانک', cls: 'ltr', render: function (p) { return p.refId || '—'; } },
          { label: 'زمان', cls: 'num', render: function (p) { return S.fmt.date(p.createdAt, true); } },
          { label: 'عملیات', render: function (p) { return (p.status === 'redirected' || p.status === 'uncertain' || p.status === 'created') ? h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { S.api.post('/api/admin/payments/' + encodeURIComponent(p.ref) + '/recheck', {}).then(function () { S.ui.toast('وضعیت بررسی شد.', { type: 'success' }); A.go('payments', ctx.page, true); }).catch(A.fail); } }, 'بررسی دوباره') : '—'; } }
        ], pays.items, { caption: 'پرداخت‌ها' }) : A.empty('clipboard-list', 'پرداختی ثبت نشده است', ''), A.pager('payments', pays.page, pays.pages),
        h('h3', { style: 'margin-top:24px' }, 'بازگشت وجه سفارش‌ها (به کیف پول)'),
        refs.items.length ? A.table([
          { label: 'سفارش', cls: 'ltr', render: function (x) { return x.orderId; } }, { label: 'کد بازگشت', cls: 'ltr', render: function (x) { return x.refundRef; } }, { label: 'کد تراکنش کیف پول', cls: 'ltr', render: function (x) { return x.ledgerRef; } },
          { label: 'مبلغ', cls: 'num', render: function (x) { return S.fmt.price(x.amount); } }, { label: 'وضعیت سفارش', render: function (x) { return x.orderStatus; } }, { label: 'زمان', cls: 'num', render: function (x) { return S.fmt.date(x.at, true); } }
        ], refs.items, { caption: 'بازگشت وجه' }) : h('p', { class: 'small muted' }, 'بازگشت وجهی ثبت نشده است.'));
    }).catch(function (e) { out.replaceChildren(S.ui.error(e)); });
  } });

  // ---- گزارش حسابرسی (فقط خواندنی) ----
  A.register({ id: 'audit', title: 'گزارش حسابرسی', icon: 'shield-check', roles: ['owner'], render: function (host, ctx) {
    var out = h('div'); host.append(out); out.replaceChildren(A.loading(6));
    S.api.get('/api/admin/audit', { page: ctx.page, limit: 30 }).then(function (r) {
      out.replaceChildren(h('p', { class: 'small muted' }, 'اقدام‌های حساس مدیریتی/مالی. مقدار رمز، کد، توکن و اعتبارنامه هرگز در این گزارش ثبت نمی‌شود.'),
        r.items.length ? A.table([{ label: 'زمان', cls: 'num', render: function (e) { return S.fmt.date(e.at, true); } }, { label: 'اقدام', cls: 'ltr', render: function (e) { return e.action; } }, { label: 'مجری', cls: 'ltr', render: function (e) { return e.actorId || '—'; } }, { label: 'هدف', cls: 'ltr', render: function (e) { return e.targetId || '—'; } }, { label: 'جزئیات', render: function (e) { return Object.keys(e.meta || {}).map(function (k) { return k + '=' + e.meta[k]; }).join(' ، ') || '—'; } }], r.items, { caption: 'گزارش حسابرسی' }) : A.empty('shield-check', 'رکوردی نیست', ''), A.pager('audit', r.page, r.pages));
    }).catch(function (e) { out.replaceChildren(S.ui.error(e)); });
  } });

  // ---- اعلان‌ها ----
  A.register({ id: 'notifications', title: 'مدیریت اعلان‌ها', icon: 'mail', roles: ['owner'], render: function (host, ctx) {
    var out = h('div'); host.append(out);
    var uid = h('input', { class: 'input input-ltr', 'aria-label': 'شناسه کاربر', placeholder: 'شناسه کاربر (u_…)' }); var title = h('input', { class: 'input', 'aria-label': 'عنوان', placeholder: 'عنوان اعلان', maxlength: '120' }); var body = h('input', { class: 'input', 'aria-label': 'متن', placeholder: 'متن کوتاه (اختیاری)', maxlength: '200' });
    var btn = h('button', { class: 'btn btn-primary', type: 'button' }, 'ارسال اعلان به کاربر');
    btn.addEventListener('click', function () { S.util.setLoading(btn, true); S.api.post('/api/admin/notifications', { userId: uid.value.trim(), title: title.value, body: body.value }).then(function () { S.util.setLoading(btn, false); S.ui.toast('اعلان ارسال شد.', { type: 'success' }); title.value = ''; body.value = ''; A.go('notifications', 1, true); }).catch(function (e) { S.util.setLoading(btn, false); A.fail(e); }); });
    var list = h('div'); out.replaceChildren(h('div', { class: 'stack', style: 'max-width:520px;margin-bottom:20px' }, h('p', { class: 'small muted' }, 'متن ساده؛ لینک/HTML پذیرفته نمی‌شود. محتوای حساس (مبلغ، پرداخت) در اعلان نگذارید.'), uid, title, body, btn), list); list.replaceChildren(A.loading(4));
    S.api.get('/api/admin/notifications', { page: ctx.page, limit: 25 }).then(function (r) {
      list.replaceChildren(h('p', { class: 'small muted' }, S.fmt.num(r.total) + ' اعلان — ' + S.fmt.num(r.unreadTotal) + ' خوانده‌نشده'),
        r.items.length ? A.table([{ label: 'کاربر', render: function (n) { return n.user; } }, { label: 'نوع', cls: 'ltr', render: function (n) { return n.type; } }, { label: 'عنوان', render: function (n) { return n.title; } }, { label: 'وضعیت', render: function (n) { return n.read ? 'خوانده‌شده' : 'خوانده‌نشده'; } }, { label: 'زمان', cls: 'num', render: function (n) { return S.fmt.date(n.createdAt, true); } }], r.items, { caption: 'اعلان‌های اخیر' }) : A.empty('mail', 'اعلانی نیست', ''), A.pager('notifications', r.page, r.pages));
    }).catch(function (e) { list.replaceChildren(S.ui.error(e)); });
  } });
})();
