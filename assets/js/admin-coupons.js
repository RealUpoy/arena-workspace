(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var A = S.admin;
  A.register({ id: 'coupons', title: 'کدهای تخفیف', icon: 'tag', roles: ['owner'], render: render });
  function render(host) {
    var out = h('div'); host.append(out); var id = 0;
    function load() {
      var my = ++id; out.replaceChildren(A.loading(4));
      S.api.get('/api/admin/coupons').then(function (r) {
        if (my !== id) return;
        var add = h('button', { class: 'btn btn-primary', type: 'button', onclick: function () { form(null); } }, S.icon('plus'), ' کد تخفیف جدید');
        var table = r.items.length ? A.table([
          { label: 'کد', cls: 'ltr', render: function (c) { return h('b', null, c.code); } }, { label: 'درصد', cls: 'num', render: function (c) { return S.fmt.percent(c.percent); } },
          { label: 'مصرف', cls: 'num', render: function (c) { return S.fmt.num(c.usedCount) + (c.maxUses ? ' / ' + S.fmt.num(c.maxUses) : ' / ∞'); } },
          { label: 'حداقل سفارش', cls: 'num', render: function (c) { return c.minOrder ? S.fmt.price(c.minOrder) : '—'; } },
          { label: 'انقضا', cls: 'num', render: function (c) { return c.expiresAt ? S.fmt.date(c.expiresAt) : 'ندارد'; } },
          { label: 'وضعیت', render: function (c) { return h('span', { class: 'badge ' + (c.active ? 'badge-success' : 'badge-muted') }, c.active ? 'فعال' : 'غیرفعال'); } },
          { label: 'عملیات', render: function (c) { return h('div', { class: 'row', style: 'gap:6px' },
            h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { form(c); } }, 'ویرایش'),
            h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { usages(c); } }, 'تاریخچه'),
            h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { S.api.patch('/api/admin/coupons/' + encodeURIComponent(c.id), { active: !c.active }).then(load).catch(A.fail); } }, c.active ? 'غیرفعال' : 'فعال'),
            h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { S.ui.confirm({ title: 'حذف کد', message: 'کد «' + c.code + '» آرشیو می‌شود؛ تاریخچه استفاده حفظ می‌شود.', confirmText: 'حذف', danger: true }).then(function (y) { if (y) S.api.del('/api/admin/coupons/' + encodeURIComponent(c.id)).then(load).catch(A.fail); }); } }, 'حذف')); } }
        ], r.items, { caption: 'کدهای تخفیف' }) : A.empty('tag', 'کد تخفیفی ندارید', 'کد درصدی بسازید تا مشتریان در checkout وارد کنند. این کدها جدا از تخفیف خود محصولات است.');
        out.replaceChildren(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' }, h('p', { class: 'small muted' }, 'کد روی مبلغ کالاها «پس از تخفیف محصول» اعمال می‌شود (قبل از ارسال، کمیسیون و کارمزد درگاه).'), add), table);
      }).catch(function (e) { if (my === id) out.replaceChildren(S.ui.error(e, load)); });
    }
    function usages(c) {
      var body = h('div', null, A.loading(3)); A.modal({ title: 'تاریخچه استفاده: ' + c.code, content: body });
      S.api.get('/api/admin/coupons/' + encodeURIComponent(c.id) + '/usages').then(function (r) {
        body.replaceChildren(r.items.length ? A.table([{ label: 'سفارش', cls: 'ltr', render: function (u) { return u.orderId; } }, { label: 'تخفیف', cls: 'num', render: function (u) { return S.fmt.price(u.amount); } }, { label: 'وضعیت', render: function (u) { return u.status === 'applied' ? 'اعمال‌شده' : 'آزادشده'; } }, { label: 'زمان', cls: 'num', render: function (u) { return S.fmt.date(u.at, true); } }], r.items, { caption: 'استفاده‌ها' }) : h('p', { class: 'small muted' }, 'هنوز استفاده‌ای ثبت نشده است.'));
      }).catch(function (e) { body.replaceChildren(S.ui.error(e)); });
    }
    function form(c) {
      var edit = !!c;
      var code = A.field({ label: 'کد (حروف انگلیسی/عدد، ۳ تا ۳۲)', name: 'code', value: c ? c.code : '', ltr: true, attrs: { maxlength: '32' } });
      var pct = A.field({ label: 'درصد تخفیف (۰٫۰۱ تا ۹۰)', name: 'percent', value: c ? c.percent : '', ltr: true, attrs: { inputmode: 'decimal' } });
      var exp = A.field({ label: 'تاریخ انقضا (اختیاری، مثل 2027-03-20)', name: 'expiresAt', value: c && c.expiresAt ? c.expiresAt.slice(0, 10) : '', ltr: true });
      var max = A.field({ label: 'حداکثر دفعات استفاده (خالی = نامحدود)', name: 'maxUses', value: c && c.maxUses ? c.maxUses : '', ltr: true, attrs: { inputmode: 'numeric' } });
      var min = A.field({ label: 'حداقل مبلغ کالاها (تومان)', name: 'minOrder', value: c ? c.minOrder : 0, ltr: true, attrs: { inputmode: 'numeric' } });
      var act = h('input', { type: 'checkbox', id: 'cp-active', checked: c ? c.active : true });
      var f = h('form', { class: 'stack', novalidate: '' }, h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: '' }), h('div', { class: 'form-grid' }, code.el, pct.el, exp.el, max.el, min.el), h('label', { class: 'row', for: 'cp-active', style: 'gap:8px' }, act, 'فعال باشد'), h('button', { class: 'btn btn-primary', type: 'submit' }, edit ? 'ذخیره' : 'ایجاد'));
      A.modal({ title: edit ? 'ویرایش کد تخفیف' : 'کد تخفیف جدید', content: f });
      f.addEventListener('submit', function (e) {
        e.preventDefault(); S.forms.clear(f);
        var payload = { code: code.input.value, percent: pct.input.value.trim(), expiresAt: exp.input.value.trim() || null, maxUses: max.input.value.trim() ? A.toInt(max.input.value) : null, minOrder: min.input.value.trim() ? A.toInt(min.input.value) : 0, active: act.checked };
        var btn = f.querySelector('button[type=submit]'); S.util.setLoading(btn, true);
        (edit ? S.api.patch('/api/admin/coupons/' + encodeURIComponent(c.id), payload) : S.api.post('/api/admin/coupons', payload))
          .then(function () { var d = document.querySelector('dialog[open]'); if (d) d.close(); load(); }).catch(function (er) { S.util.setLoading(btn, false); if (!S.forms.show(f, er)) A.fail(er); });
      });
    }
    load();
  }
})();
