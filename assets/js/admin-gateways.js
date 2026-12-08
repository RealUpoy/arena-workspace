(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var A = S.admin;
  var STATUS = { active: ['فعال', 'badge-success'], inactive: ['غیرفعال', 'badge-muted'], needs_configuration: ['نیازمند پیکربندی', 'badge-warning'], unsupported: ['پشتیبانی‌نشده', 'badge-danger'] };

  A.register({ id: 'gateways', title: 'مدیریت درگاه‌های پرداخت', icon: 'plug', roles: ['owner'], render: render });

  function render(host, ctx) {
    var out = h('div'); host.append(out); var id = 0;
    function load() {
      var my = ++id; out.replaceChildren(A.loading(4));
      Promise.all([S.api.get('/api/admin/gateways'), S.api.get('/api/admin/payments', { limit: 8 })]).then(function (r) {
        if (my !== id) return; var data = r[0];
        var warn = data.encryptionReady ? null : h('div', { class: 'alert alert-danger', role: 'alert' }, S.icon('alert-triangle'), h('span', null, 'کلید رمزنگاری سرور (GATEWAY_ENCRYPTION_KEY) تنظیم نشده است؛ تا تنظیم آن نمی‌توان اعتبارنامه درگاه ذخیره کرد. راهنما: docs/GATEWAY_CONFIGURATION_FA.md'));
        var add = h('button', { class: 'btn btn-primary', type: 'button', onclick: function () { form(null, data.providers); } }, S.icon('plus'), ' افزودن درگاه');
        var table = data.items.length ? A.table([
          { label: 'ترتیب', cls: 'num', render: function (g) { return S.fmt.num(g.sortOrder); } },
          { label: 'درگاه', render: function (g) { return h('div', null, h('b', null, g.displayName), h('p', { class: 'small muted' }, g.providerName + ' — ' + (g.mode === 'sandbox' ? 'آزمایشی (sandbox)' : 'واقعی (production)'))); } },
          { label: 'کارمزد', cls: 'num', render: function (g) { return g.feeEnabled ? S.fmt.percent(g.feePercent) : 'غیرفعال'; } },
          { label: 'وضعیت', render: function (g) { var s = STATUS[g.status] || [g.status, 'badge-muted']; return h('div', null, h('span', { class: 'badge ' + s[1] }, s[0]), g.missing.length ? h('p', { class: 'small muted' }, 'ناقص: ' + g.missing.join('، ')) : null); } },
          { label: 'عملیات', render: function (g) {
            return h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
              h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { form(g, data.providers); } }, 'ویرایش'),
              g.active ? h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { toggle(g, false); } }, 'غیرفعال‌سازی')
                : h('button', { class: 'btn btn-outline btn-sm', type: 'button', disabled: g.status === 'unsupported' || g.status === 'needs_configuration' ? '' : null, onclick: function () { toggle(g, true); } }, 'فعال‌سازی'),
              g.supported ? h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { test(g); } }, 'تست اتصال') : null,
              h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { diag(g); } }, 'گزارش خطاها'),
              h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { remove(g); } }, 'حذف'));
          } }
        ], data.items, { caption: 'درگاه‌های پرداخت' }) : A.empty('plug', 'هنوز درگاهی تعریف نشده است', 'با «افزودن درگاه» شروع کنید. فقط ارائه‌دهندگانی با آداپتور پیاده‌سازی‌شده قابل فعال‌سازی‌اند.');
        var pays = r[1].items.length ? A.table([
          { label: 'کد', cls: 'ltr', render: function (p) { return p.ref; } }, { label: 'نوع', render: function (p) { return p.purpose === 'topup' ? 'شارژ' : 'سفارش'; } }, { label: 'درگاه', render: function (p) { return p.gateway; } },
          { label: 'مبلغ درگاه', cls: 'num', render: function (p) { return S.fmt.price(p.externalTotal); } }, { label: 'کارمزد', cls: 'num', render: function (p) { return p.feeAmount ? S.fmt.price(p.feeAmount) : '—'; } },
          { label: 'وضعیت', render: function (p) { return p.status; } }, { label: 'زمان', cls: 'num', render: function (p) { return S.fmt.date(p.createdAt, true); } }
        ], r[1].items, { caption: 'پرداخت‌های اخیر' }) : null;
        out.replaceChildren(warn, h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' }, h('p', { class: 'small muted' }, 'اعتبارنامه‌ها رمزنگاری ذخیره می‌شوند و هرگز نمایش داده نمی‌شوند. کارمزد هر درگاه فقط روی مبلغی که از همان درگاه پرداخت می‌شود اعمال می‌شود.'), add), table, pays ? h('h3', { style: 'margin-top:24px' }, 'پرداخت‌های اخیر') : null, pays);
      }).catch(function (e) { if (my === id) out.replaceChildren(S.ui.error(e, load)); });
    }
    function toggle(g, on) { S.api.post('/api/admin/gateways/' + encodeURIComponent(g.id) + (on ? '/activate' : '/deactivate'), {}).then(function () { S.ui.toast(on ? 'درگاه فعال شد.' : 'درگاه غیرفعال شد.', { type: 'success' }); load(); }).catch(A.fail); }
    function test(g) { S.api.post('/api/admin/gateways/' + encodeURIComponent(g.id) + '/test', {}).then(function (r) { S.ui.toast(r.message, { type: r.ok ? 'success' : 'error' }); }).catch(A.fail); }
    function remove(g) {
      S.ui.confirm({ title: 'حذف درگاه', message: '«' + g.displayName + '» از checkout حذف و آرشیو می‌شود. سفارش‌ها و پرداخت‌های قبلی دست‌نخورده می‌مانند.', confirmText: 'حذف', danger: true })
        .then(function (y) { if (y) S.api.del('/api/admin/gateways/' + encodeURIComponent(g.id)).then(function () { S.ui.toast('درگاه حذف (آرشیو) شد.', { type: 'success' }); load(); }).catch(A.fail); });
    }
    function diag(g) {
      var body = h('div', null, A.loading(3)); A.modal({ title: 'گزارش وضعیت: ' + g.displayName, content: body });
      S.api.get('/api/admin/gateways/' + encodeURIComponent(g.id) + '/diagnostics').then(function (r) {
        body.replaceChildren(h('p', null, 'موفق: ' + S.fmt.num(r.totals.verified) + ' — ناموفق: ' + S.fmt.num(r.totals.failed) + ' — در انتظار: ' + S.fmt.num(r.totals.pending) + ' — نامعلوم: ' + S.fmt.num(r.totals.uncertain)),
          r.recent.length ? A.table([{ label: 'کد', cls: 'ltr', render: function (p) { return p.ref; } }, { label: 'وضعیت', render: function (p) { return p.status; } }, { label: 'خطاها', render: function (p) { return p.errors.map(function (e) { return e.code + ': ' + e.message; }).join(' | ') || '—'; } }], r.recent, { caption: 'خطاهای اخیر' }) : h('p', { class: 'small muted' }, 'خطایی ثبت نشده است. (هیچ اعتبارنامه‌ای در این گزارش نمایش داده نمی‌شود.)'));
      }).catch(function (e) { body.replaceChildren(S.ui.error(e)); });
    }
    function form(g, providers) {
      var edit = !!g; var prov = edit ? providers.filter(function (p) { return p.id === g.provider; })[0] : providers[0];
      var provSel = A.field({ label: 'ارائه‌دهنده', name: 'provider', options: providers.map(function (p) { return { value: p.id, label: p.name + (p.supported ? '' : ' (آداپتور پیاده‌سازی نشده)') }; }), value: prov.id });
      if (edit) provSel.input.disabled = true;
      var name = A.field({ label: 'نام نمایشی در checkout', name: 'displayName', value: g ? g.displayName : '', attrs: { maxlength: '60' } });
      var desc = A.field({ label: 'توضیح کوتاه (اختیاری)', name: 'description', value: g ? g.description : '', attrs: { maxlength: '200' } });
      var mode = A.field({ label: 'حالت', name: 'mode', options: [{ value: 'sandbox', label: 'آزمایشی (sandbox)' }, { value: 'production', label: 'واقعی (production)' }], value: g ? g.mode : 'sandbox' });
      var order = A.field({ label: 'ترتیب نمایش (عدد کمتر = بالاتر)', name: 'sortOrder', value: g ? g.sortOrder : 100, ltr: true, attrs: { inputmode: 'numeric' } });
      var feeOn = h('input', { type: 'checkbox', id: 'gw-fee-on', checked: g ? g.feeEnabled : false });
      var fee = A.field({ label: 'درصد کارمزد درگاه (اعشار مجاز، مثلاً ۲٫۵؛ حداکثر ۵۰)', name: 'feePercent', value: g ? g.feePercent : 0, ltr: true, attrs: { inputmode: 'decimal', maxlength: '5' } });
      var credBox = h('div', { class: 'stack' }); var credInputs = {};
      function drawCreds(pid) {
        var p = providers.filter(function (x) { return x.id === pid; })[0]; credInputs = {}; credBox.replaceChildren();
        if (!p.supported) { credBox.append(h('div', { class: 'alert alert-warning' }, S.icon('alert-triangle'), h('span', null, 'آداپتور این ارائه‌دهنده هنوز پیاده‌سازی نشده است؛ فقط پیکربندی ذخیره می‌شود و نمی‌تواند فعال شود. راهنمای توسعه: docs/GATEWAY_PROVIDER_DEVELOPMENT.md'))); return; }
        p.fields.forEach(function (f) {
          var cur = edit ? g.fields.filter(function (x) { return x.key === f.key; })[0] : null;
          var fld = A.field({ label: f.label + (f.required ? ' *' : ''), name: 'cred.' + f.key, ltr: true, hint: (cur && cur.set ? 'ذخیره‌شده: ' + (cur.hint || '••••') + ' — برای تغییر مقدار جدید وارد کنید، خالی = بدون تغییر. ' : '') + (f.help || ''), attrs: { autocomplete: 'off', type: f.secret ? 'password' : 'text', maxlength: '300' } });
          credInputs[f.key] = fld.input; credBox.append(fld.el);
        });
      }
      provSel.input.addEventListener('change', function () { drawCreds(provSel.input.value); });
      drawCreds(prov.id);
      var formEl = h('form', { class: 'stack', novalidate: '' }, h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: '' }),
        h('div', { class: 'form-grid' }, provSel.el, name.el, desc.el, mode.el, order.el), credBox,
        h('fieldset', { class: 'stack' }, h('legend', null, 'کارمزد این درگاه'), h('label', { class: 'row', for: 'gw-fee-on', style: 'gap:8px' }, feeOn, 'کارمزد فعال باشد'), fee.el, h('p', { class: 'small muted' }, 'کارمزد فقط روی مبلغ پرداخت‌شده از همین درگاه محاسبه می‌شود (نه سهم کیف پول) و جدا از کمیسیون محصول، ارسال و تخفیف است.')),
        h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn btn-primary', type: 'submit' }, edit ? 'ذخیره' : 'افزودن درگاه')));
      A.modal({ title: edit ? 'ویرایش درگاه' : 'افزودن درگاه پرداخت', content: formEl });
      formEl.addEventListener('submit', function (e) {
        e.preventDefault(); S.forms.clear(formEl);
        var creds = {}; Object.keys(credInputs).forEach(function (k) { if (credInputs[k].value.trim()) creds[k] = credInputs[k].value.trim(); });
        var payload = { displayName: name.input.value, description: desc.input.value, mode: mode.input.value, sortOrder: A.toInt(order.input.value), feeEnabled: feeOn.checked, feePercent: fee.input.value.trim(), credentials: creds };
        if (!edit) payload.provider = provSel.input.value;
        var btn = formEl.querySelector('button[type=submit]'); S.util.setLoading(btn, true);
        var req = edit ? S.api.patch('/api/admin/gateways/' + encodeURIComponent(g.id), payload) : S.api.post('/api/admin/gateways', payload);
        req.then(function () { var d = document.querySelector('dialog[open]'); if (d) d.close(); S.ui.toast('ذخیره شد.', { type: 'success' }); load(); })
          .catch(function (er) { S.util.setLoading(btn, false); if (er && er.details) { var mapped = {}; Object.keys(er.details).forEach(function (k) { mapped[k.replace(/^credentials\./, '')] = er.details[k]; }); er.details = mapped; } if (!S.forms.show(formEl, er)) A.fail(er); });
      });
    }
    load();
  }
})();
