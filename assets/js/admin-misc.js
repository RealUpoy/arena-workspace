(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var A = S.admin;

  function showErr(form, err) {
    if (S.forms.show(form, err)) return;
    var g = form.querySelector('[data-form-error]');
    if (g && err && err.details && typeof err.details === 'object' && !Array.isArray(err.details)) {
      g.textContent = Object.keys(err.details).map(function (k) { return err.details[k]; }).join(' — '); g.hidden = false; g.focus();
    }
  }
  function reloadCategories() {
    return S.api.get('/api/categories').then(function (c) { S.state.categories = c; return c; });
  }

  A.register({ id: 'overview', title: 'نمای کلی', icon: 'bar-chart', render: function (host) {
    host.replaceChildren(A.loading(5));
    Promise.all([
      S.api.get('/api/admin/stats'),
      S.api.get('/api/admin/products', { status: 'out_of_stock', limit: 5, sort: 'sold', dir: 'desc' }),
      S.api.get('/api/admin/products', { status: 'low_stock', limit: 5 }),
      S.api.get('/api/admin/orders', { limit: 5 })
    ]).then(function (r) {
      var st = r[0], out = r[1], low = r[2], orders = r[3];
      var cards = [
        A.stat('محصولات', S.fmt.num(st.products.total), S.fmt.num(st.products.active) + ' فعال'),
        A.stat('ناموجود', S.fmt.num(st.products.outOfStock), 'نیازمند شارژ انبار', st.products.outOfStock ? 'bad' : ''),
        A.stat('موجودی کم', S.fmt.num(st.products.lowStock), '۵ عدد یا کمتر', st.products.lowStock ? 'warn' : ''),
        A.stat('سفارش‌ها', S.fmt.num(st.orders.total), S.fmt.num(st.orders.pending) + ' در انتظار پردازش، ' + S.fmt.num(st.orders.processing) + ' در حال پردازش')
      ];
      if (st.users) cards.push(A.stat('کاربران', S.fmt.num(st.users.total), S.fmt.num(st.users.customers) + ' مشتری'));
      if (st.revenue) {
        cards.push(A.stat('پرداخت تأییدشده', S.fmt.price(st.revenue.paid), 'تا اتصال درگاه واقعی صفر است'));
        cards.push(A.stat('ارزش سفارش‌ها', S.fmt.price(st.revenue.allOrdersValue), 'غیرلغوشده؛ شامل پرداخت‌نشده‌ها'));
      }
      var attention = out.items.concat(low.items);
      host.replaceChildren(
        h('div', { class: 'stat-grid' }, cards),
        h('div', { class: 'admin-grid-2' },
          h('section', { class: 'card', 'aria-labelledby': 'ov-att' },
            h('h2', { class: 'card-title', id: 'ov-att' }, 'نیازمند توجه (موجودی)'),
            attention.length ? h('ul', { class: 'od-items' }, attention.map(function (p) {
              return h('li', { class: 'od-item' }, h('img', { src: S.url.img(p.image), alt: '', width: '56', height: '56' }), h('div', { class: 'name' }, p.name),
                h('span', { class: 'badge ' + (p.stock === 0 ? 'badge-danger' : 'badge-warning') }, p.stock === 0 ? 'ناموجود' : S.fmt.num(p.stock) + ' عدد'));
            })) : h('p', { class: 'muted' }, 'همه محصولات موجودی کافی دارند.'),
            h('p', { style: 'margin-top:12px' }, h('a', { href: '/admin.html?tab=products', onclick: function (e) { e.preventDefault(); A.go('products', 1); } }, 'مدیریت محصولات'))),
          h('section', { class: 'card', 'aria-labelledby': 'ov-ord' },
            h('h2', { class: 'card-title', id: 'ov-ord' }, 'آخرین سفارش‌ها'),
            orders.items.length ? h('ul', { class: 'od-items' }, orders.items.map(function (o) {
              return h('li', { class: 'od-item', style: 'grid-template-columns:minmax(0,1fr) auto' },
                h('div', null, h('div', { class: 'name mono' }, o.id), h('div', { class: 'sub' }, o.customerSnapshot.name + ' — ' + S.fmt.price(o.total))), S.ui.statusBadge('orderStatus', o.status));
            })) : h('p', { class: 'muted' }, 'هنوز سفارشی ثبت نشده است.'),
            h('p', { style: 'margin-top:12px' }, h('a', { href: '/admin.html?tab=orders', onclick: function (e) { e.preventDefault(); A.go('orders', 1); } }, 'همه سفارش‌ها')))));
    }).catch(function (err) { host.replaceChildren(S.ui.error(err, function () { A.reload(); })); });
  } });

  A.register({ id: 'categories', title: 'دسته‌بندی‌ها', icon: 'grid', render: function (host) {
    var out = h('div');
    host.append(h('div', { class: 'tbl-toolbar' }, h('button', { class: 'btn btn-primary push', type: 'button', onclick: function () { openForm(null); } }, S.icon('plus'), 'افزودن دسته‌بندی')),
      h('p', { class: 'small muted', style: 'margin-bottom:12px' }, 'شمارنده فقط محصولات «فعال» را می‌شمارد. دسته‌ای که محصول (فعال یا غیرفعال) دارد حذف نمی‌شود.'), out);
    function load() {
      out.replaceChildren(A.loading(4));
      reloadCategories().then(function (cats) {
        if (!cats.length) { out.replaceChildren(A.empty('grid', 'دسته‌بندی‌ای وجود ندارد', 'با دکمه «افزودن دسته‌بندی» شروع کنید.')); return; }
        out.replaceChildren(A.table([
          { label: 'نام', render: function (c) { return h('b', null, c.name); } },
          { label: 'نامک', render: function (c) { return h('span', { class: 'mono' }, c.slug); } },
          { label: 'محصولات فعال', cls: 'num', render: function (c) { return S.fmt.num(c.productCount); } },
          { label: 'عملیات', render: function (c) {
            return h('div', { class: 'actions' },
              h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', 'aria-label': 'ویرایش «' + c.name + '»', onclick: function () { openForm(c); } }, S.icon('edit')),
              h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', 'aria-label': 'حذف «' + c.name + '»', onclick: function () { remove(c); } }, S.icon('trash')));
          } }
        ], cats, { caption: 'دسته‌بندی‌ها' }));
      }).catch(function (err) { out.replaceChildren(S.ui.error(err, load)); });
    }
    function remove(c) {
      S.ui.confirm({ title: 'حذف دسته‌بندی', message: 'دسته «' + c.name + '» حذف می‌شود. (اگر محصولی در آن باشد، حذف انجام نمی‌شود.)', confirmText: 'بله، حذف شود', danger: true }).then(function (yes) {
        if (!yes) return;
        S.api.del('/api/admin/categories/' + encodeURIComponent(c.id), { confirm: 'yes' }).then(function () { S.ui.toast('دسته‌بندی حذف شد.', { type: 'success' }); load(); }).catch(A.fail);
      });
    }
    function openForm(c) {
      var fName = A.field({ label: 'نام دسته‌بندی', name: 'name', required: true, value: c ? c.name : '', attrs: { maxlength: '60' } });
      var fSlug = A.field({ label: 'نامک (slug)', name: 'slug', ltr: true, value: c ? c.slug : '', hint: 'اختیاری؛ اگر خالی بماند از نام ساخته می‌شود.', attrs: { maxlength: '60' } });
      var submit = h('button', { class: 'btn btn-primary', type: 'submit' }, c ? 'ذخیره' : 'افزودن');
      var cancel = h('button', { class: 'btn btn-outline', type: 'button' }, 'انصراف');
      var form = h('form', { novalidate: true }, h('div', { class: 'dialog-scroll' }, h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: true }), fName.el, fSlug.el), h('div', { class: 'dialog-foot' }, submit, cancel));
      var m = A.modal({ title: c ? 'ویرایش دسته‌بندی' : 'افزودن دسته‌بندی', content: form, backdropClose: false });
      cancel.addEventListener('click', function () { m.close('cancel'); });
      fName.input.focus();
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var name = fName.input.value.trim();
        if (name.length < 2) { S.forms.show(form, { code: 'VALIDATION', details: { name: 'نام دسته‌بندی را وارد کنید (حداقل ۲ کاراکتر).' } }); return; }
        S.forms.clear(form);
        var payload = { name: name }; var slug = fSlug.input.value.trim(); if (slug) payload.slug = slug;
        S.util.setLoading(submit, true);
        (c ? S.api.patch('/api/admin/categories/' + encodeURIComponent(c.id), payload) : S.api.post('/api/admin/categories', payload)).then(function () {
          m.close('saved'); S.ui.toast(c ? 'دسته‌بندی ذخیره شد.' : 'دسته‌بندی افزوده شد.', { type: 'success' }); load();
        }).catch(function (err) { S.util.setLoading(submit, false); if (err.code === 'DUPLICATE') err = { code: 'VALIDATION', details: { slug: err.message } }; showErr(form, err); });
      });
    }
    load();
  } });

  A.register({ id: 'settings', title: 'تنظیمات فروشگاه', icon: 'settings', roles: ['owner'], render: function (host) {
    host.replaceChildren(A.loading(5));
    S.api.get('/api/admin/settings').then(function (cfg) { build(host, cfg); }).catch(function (err) { host.replaceChildren(S.ui.error(err, function () { A.reload(); })); });
  } });

  function build(host, cfg) {
    var fName = A.field({ label: 'نام فروشگاه', name: 'storeName', required: true, value: cfg.storeName, attrs: { maxlength: '80' } });
    var fFree = A.field({ label: 'حداقل خرید برای ارسال رایگان (تومان)', name: 'freeShippingThreshold', value: cfg.freeShippingThreshold, ltr: true, hint: '۰ یعنی ارسال رایگان غیرفعال است.', attrs: { inputmode: 'numeric', maxlength: '12' } });
    var fTerms = A.field({ label: 'متن تأیید قوانین (در صفحه پرداخت)', name: 'termsText', textarea: true, rows: 2, maxlength: 500, value: cfg.termsText, full: true });
    var rowsBox = h('div', { class: 'stack' });
    var rows = [];

    function addRow(m) {
      m = m || { id: '', name: '', cost: 0, etaDays: '', enabled: true };
      var r = {
        id: A.field({ label: 'شناسه (انگلیسی)', name: 'ship-id', value: m.id, ltr: true, attrs: { maxlength: '30' } }),
        name: A.field({ label: 'نام روش', name: 'ship-name', value: m.name, attrs: { maxlength: '60' } }),
        cost: A.field({ label: 'هزینه (تومان)', name: 'ship-cost', value: m.cost, ltr: true, attrs: { inputmode: 'numeric', maxlength: '9' } }),
        eta: A.field({ label: 'زمان تحویل', name: 'ship-eta', value: m.etaDays, attrs: { maxlength: '40' } }),
        en: h('input', { type: 'checkbox' })
      };
      r.en.checked = m.enabled !== false;
      var del = h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', 'aria-label': 'حذف این روش ارسال' }, S.icon('trash'));
      r.el = h('div', { class: 'ship-row' }, r.id.el, r.name.el, r.cost.el, r.eta.el, h('label', { class: 'check', style: 'padding-bottom:10px' }, r.en, h('span', null, 'فعال')), del);
      del.addEventListener('click', function () { rows.splice(rows.indexOf(r), 1); r.el.remove(); sync(); });
      rows.push(r); rowsBox.appendChild(r.el); sync();
    }
    var addBtn = h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { addRow(); } }, S.icon('plus'), 'افزودن روش ارسال');
    function sync() { addBtn.disabled = rows.length >= 6; }
    cfg.shippingMethods.forEach(addRow);

    var submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'ذخیره تنظیمات');
    var form = h('form', { novalidate: true, class: 'card stack' },
      h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: true }),
      h('div', { class: 'form-grid' }, fName.el, fFree.el, fTerms.el),
      h('fieldset', { class: 'fieldset-box' }, h('legend', null, 'روش‌های ارسال (۱ تا ۶ مورد)'), rowsBox, h('div', null, addBtn)),
      h('div', null, submit),
      h('p', { class: 'small muted' }, 'روش‌های پرداخت از تنظیمات سرور می‌آید (src/payments.js و فایل .env): درگاه واقعی هنوز متصل نیست.'));
    host.replaceChildren(form);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = {};
      var name = fName.input.value.trim();
      var free = A.toInt(fFree.input.value || '0');
      if (name.length < 2) d.storeName = 'نام فروشگاه را وارد کنید.';
      if (!Number.isFinite(free)) d.freeShippingThreshold = 'مبلغ را فقط با عدد وارد کنید.';
      var methods = [];
      var ids = {};
      var problem = '';
      rows.forEach(function (r, i) {
        var id = r.id.input.value.trim(); var nm = r.name.input.value.trim(); var cost = A.toInt(r.cost.input.value || '0');
        if (!/^[a-z0-9_-]{1,30}$/.test(id)) problem = 'شناسه روش ارسال ' + S.fmt.num(i + 1) + ' باید فقط حروف کوچک انگلیسی، عدد، خط تیره یا زیرخط باشد.';
        else if (ids[id]) problem = 'شناسه روش‌های ارسال نباید تکراری باشد.';
        else if (nm.length < 2) problem = 'نام روش ارسال ' + S.fmt.num(i + 1) + ' را وارد کنید.';
        else if (!Number.isFinite(cost)) problem = 'هزینه روش ارسال ' + S.fmt.num(i + 1) + ' باید عدد باشد.';
        ids[id] = true;
        methods.push({ id: id, name: nm, cost: cost, etaDays: r.eta.input.value.trim(), enabled: r.en.checked });
      });
      if (!problem && (!methods.length || !methods.some(function (m) { return m.enabled; }))) problem = 'حداقل یک روش ارسال فعال لازم است.';
      if (Object.keys(d).length || problem) {
        S.forms.show(form, { code: 'VALIDATION', details: d });
        if (problem) { var g = form.querySelector('[data-form-error]'); g.textContent = problem; g.hidden = false; g.focus(); }
        return;
      }
      S.forms.clear(form);
      S.util.setLoading(submit, true);
      S.api.put('/api/admin/settings', { storeName: name, freeShippingThreshold: free, termsText: fTerms.input.value.trim(), shippingMethods: methods }).then(function () {
        S.ui.toast('تنظیمات ذخیره شد.', { type: 'success' });
        return S.api.get('/api/settings/public').then(function (s) { S.state.settings = s; });
      }).catch(function (err) { showErr(form, err); }).then(function () { S.util.setLoading(submit, false); });
    });
  }
})();
