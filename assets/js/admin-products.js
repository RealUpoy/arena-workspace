(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var A = S.admin;
  var LIMIT = 15;
  var DEFAULT_IMG = 'assets/images/placeholders/no-image.svg';
  var TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  var MAX_MB = 3; // با MAX_UPLOAD_MB در .env هماهنگ باشد (سرور در هر حال بررسی می‌کند)
  var MAX_GALLERY = 8;

  function st() { return A.state.products || (A.state.products = { search: '', categoryId: '', status: '', sort: 'createdAt', dir: 'desc' }); }

  A.register({ id: 'products', title: 'محصولات', icon: 'package', render: render });

  function render(host, ctx) {
    var s = st();
    var token = 0;
    var out = h('div');

    var search = h('input', { class: 'input', type: 'search', placeholder: 'جستجوی نام محصول…', 'aria-label': 'جستجوی محصول', maxlength: '80' });
    search.value = s.search;
    var cat = h('select', { class: 'select', 'aria-label': 'فیلتر دسته‌بندی' }, [h('option', { value: '' }, 'همه دسته‌ها')].concat(S.state.categories.map(function (c) { return h('option', { value: c.id }, c.name); })));
    cat.value = s.categoryId;
    var status = h('select', { class: 'select', 'aria-label': 'فیلتر وضعیت' }, [['', 'همه وضعیت‌ها'], ['active', 'فعال'], ['inactive', 'غیرفعال'], ['out_of_stock', 'ناموجود'], ['low_stock', 'موجودی کم (۵ یا کمتر)']].map(function (o) { return h('option', { value: o[0] }, o[1]); }));
    status.value = s.status;
    host.append(h('div', { class: 'tbl-toolbar' },
      h('div', { class: 'search-box' }, search), cat, status,
      h('button', { class: 'btn btn-primary push', type: 'button', onclick: function () { openForm(null, load); } }, S.icon('plus'), 'افزودن محصول')), out);

    function refresh(reset) { if (reset && ctx.page !== 1) A.go('products', 1, true); else load(); }
    search.addEventListener('input', A.debounce(function () { s.search = search.value.trim(); refresh(true); }, 300));
    cat.addEventListener('change', function () { s.categoryId = cat.value; refresh(true); });
    status.addEventListener('change', function () { s.status = status.value; refresh(true); });

    function load() {
      var id = ++token;
      out.setAttribute('aria-busy', 'true');
      out.replaceChildren(A.loading(6));
      S.api.get('/api/admin/products', { search: s.search, categoryId: s.categoryId, status: s.status, sort: s.sort, dir: s.dir, page: ctx.page, limit: LIMIT }).then(function (res) {
        if (id !== token) return;
        out.setAttribute('aria-busy', 'false');
        if (res.page !== ctx.page) { ctx.page = res.page; A.cur.page = res.page; history.replaceState(null, '', '/admin.html?tab=products' + (res.page > 1 ? '&page=' + res.page : '')); }
        draw(res);
      }).catch(function (err) { if (id !== token) return; out.replaceChildren(S.ui.error(err, load)); });
    }

    function draw(res) {
      if (!res.items.length) {
        out.replaceChildren(A.empty('package', 'محصولی پیدا نشد', s.search || s.categoryId || s.status ? 'فیلترها را تغییر دهید.' : 'اولین محصول را با دکمه «افزودن محصول» بسازید.'));
        return;
      }
      var cols = [
        { label: 'محصول', key: 'name', render: function (p) {
          return h('div', { class: 'cell-prod' }, h('img', { src: S.url.img(p.image), alt: '', width: '46', height: '46', loading: 'lazy' }),
            h('div', null, h('b', null, p.name), h('small', null, p.slug), p.featured ? h('span', { class: 'badge badge-sale' }, 'ویژه') : null));
        } },
        { label: 'دسته', render: function (p) { return p.category ? p.category.name : '—'; } },
        { label: 'قیمت (تومان)', key: 'price', cls: 'num', render: function (p) {
          return p.discountPercent > 0
            ? h('div', null, h('b', null, S.fmt.num(p.finalPrice)), ' ', h('del', { class: 'muted small' }, S.fmt.num(p.price)), ' ', h('span', { class: 'badge badge-sale' }, S.fmt.percent(p.discountPercent)))
            : S.fmt.num(p.price);
        } },
        { label: 'موجودی', key: 'stock', cls: 'num', render: function (p) {
          return p.stock === 0 ? h('span', { class: 'badge badge-danger' }, 'ناموجود') : p.stock <= 5 ? h('span', { class: 'badge badge-warning' }, S.fmt.num(p.stock) + ' (کم)') : S.fmt.num(p.stock);
        } },
        { label: 'فروش', key: 'sold', cls: 'num', render: function (p) { return S.fmt.num(p.soldCount); } },
        { label: 'وضعیت', render: function (p) {
          var sw = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': p.active ? 'true' : 'false', 'aria-label': (p.active ? 'غیرفعال‌کردن «' : 'فعال‌کردن «') + p.name + '»' });
          sw.addEventListener('click', function () { toggle(p, sw); });
          return h('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, sw, h('span', { class: 'small ' + (p.active ? '' : 'muted') }, p.active ? 'فعال' : 'غیرفعال'));
        } },
        { label: 'تاریخ ثبت', key: 'createdAt', cls: 'num', render: function (p) { return S.fmt.date(p.createdAt); } },
        { label: 'عملیات', render: function (p) {
          return h('div', { class: 'actions' },
            h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', 'aria-label': 'ویرایش «' + p.name + '»', onclick: function () { openForm(p, load); } }, S.icon('edit')),
            h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', 'aria-label': 'حذف «' + p.name + '»', onclick: function () { remove(p); } }, S.icon('trash')));
        } }
      ];
      out.replaceChildren(
        h('p', { class: 'small muted', style: 'margin-bottom:8px' }, S.fmt.num(res.total) + ' محصول'),
        A.table(cols, res.items, { caption: 'فهرست محصولات', sort: { key: s.sort, dir: s.dir }, onSort: function (key) {
          if (s.sort === key) s.dir = s.dir === 'asc' ? 'desc' : 'asc'; else { s.sort = key; s.dir = key === 'name' ? 'asc' : 'desc'; }
          refresh(true);
        } }),
        A.pager('products', res.page, res.pages));
    }

    function toggle(p, sw) {
      sw.disabled = true;
      S.api.patch('/api/admin/products/' + encodeURIComponent(p.id), { active: !p.active })
        .then(function () { S.ui.toast('«' + p.name + '» ' + (p.active ? 'غیرفعال' : 'فعال') + ' شد.', { type: 'success' }); load(); })
        .catch(function (err) { A.fail(err); load(); });
    }
    function remove(p) {
      S.ui.confirm({ title: 'حذف محصول', message: '«' + p.name + '» برای همیشه حذف می‌شود (تصاویر آپلودی آن هم پاک می‌شوند). سفارش‌های قبلی این محصول دست‌نخورده می‌مانند. از لیست محصولات پشتیبان خودکار گرفته می‌شود.', confirmText: 'بله، حذف شود', danger: true }).then(function (yes) {
        if (!yes) return;
        S.api.del('/api/admin/products/' + encodeURIComponent(p.id), { confirm: 'yes' })
          .then(function () { S.ui.toast('محصول حذف شد.', { type: 'success' }); load(); })
          .catch(A.fail);
      });
    }
    load();
  }

  function openForm(p, onSaved) {
    var editing = !!p;
    var img = { main: p ? p.image : DEFAULT_IMG, gallery: p ? p.gallery.slice() : [], fresh: [] };
    var saved = false;

    var fName = A.field({ label: 'نام محصول', name: 'name', required: true, value: p ? p.name : '', attrs: { maxlength: '120' } });
    var fSlug = A.field({ label: 'نامک (slug) در آدرس', name: 'slug', value: p ? p.slug : '', ltr: true, hint: 'اختیاری؛ اگر خالی بماند از نام ساخته می‌شود.', attrs: { maxlength: '80' } });
    var fCat = A.field({ label: 'دسته‌بندی', name: 'categoryId', required: true, value: p ? p.categoryId : '', options: [{ value: '', label: 'انتخاب کنید' }].concat(S.state.categories.map(function (c) { return { value: c.id, label: c.name }; })) });
    var fPrice = A.field({ label: 'قیمت (تومان)', name: 'price', required: true, value: p ? p.price : '', ltr: true, attrs: { inputmode: 'numeric', maxlength: '12' } });
    var fDisc = A.field({ label: 'درصد تخفیف (۰ تا ۹۰)', name: 'discountPercent', value: p ? p.discountPercent : 0, ltr: true, attrs: { inputmode: 'numeric', maxlength: '2' } });
    var fComm = A.field({ label: 'کمیسیون/کارمزد خدمات محصول (٪، مثلاً ۲٫۵)', name: 'commissionPercent', value: p ? (p.commissionPercent || 0) : 0, ltr: true, hint: p && p.commissionAmount ? 'مبلغ محاسبه‌شده روی قیمت نهایی: ' + S.fmt.price(p.commissionAmount) : 'صفر = بدون کمیسیون. در checkout به‌صورت یک خط جدا نمایش داده می‌شود.', attrs: { inputmode: 'decimal', maxlength: '5' } });
    var fStock = A.field({ label: 'موجودی انبار', name: 'stock', required: true, value: p ? p.stock : '', ltr: true, attrs: { inputmode: 'numeric', maxlength: '7' } });
    var fDesc = A.field({ label: 'توضیحات', name: 'description', textarea: true, rows: 4, maxlength: 3000, value: p ? p.description : '', full: true });
    var active = h('input', { type: 'checkbox', name: 'active' }); active.checked = p ? p.active : true;
    var featured = h('input', { type: 'checkbox', name: 'featured' }); featured.checked = p ? p.featured : false;

    var mainImg = h('img', { alt: 'پیش‌نمایش تصویر اصلی', width: '120', height: '120' });
    var mainBox = h('div', { class: 'img-preview' }, mainImg);
    var mainPath = h('p', { class: 'path-note' });
    var mainFile = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true, 'aria-label': 'انتخاب فایل تصویر اصلی' });
    var resetBtn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'حذف تصویر');
    function drawMain() {
      mainImg.removeAttribute('data-fb');
      mainImg.src = S.url.img(img.main);
      mainPath.textContent = img.main === DEFAULT_IMG ? 'تصویر پیش‌فرض (بدون تصویر)' : img.main;
      resetBtn.hidden = img.main === DEFAULT_IMG;
    }
    function discard(path) {
      var i = img.fresh.indexOf(path);
      if (i === -1) return Promise.resolve();
      img.fresh.splice(i, 1);
      return S.api.del('/api/admin/uploads/product-image', { path: path }).catch(function () { /* بهترین تلاش */ });
    }
    function upload(file) {
      if (TYPES.indexOf(file.type) === -1) return Promise.reject({ message: 'فقط تصویر JPEG، PNG یا WebP مجاز است.' });
      if (file.size > MAX_MB * 1048576) return Promise.reject({ message: 'حجم تصویر باید کمتر از ' + S.fmt.num(MAX_MB) + ' مگابایت باشد.' });
      var fd = new FormData();
      fd.append('image', file);
      return S.api.upload('/api/admin/uploads/product-image', fd).then(function (r) { img.fresh.push(r.path); return r.path; });
    }
    mainFile.addEventListener('change', function () {
      var f = mainFile.files && mainFile.files[0];
      mainFile.value = '';
      if (!f) return;
      var local = URL.createObjectURL(f);
      mainImg.src = local; mainBox.classList.add('busy');
      upload(f).then(function (path) {
        var old = img.main;
        img.main = path;
        return discard(old);
      }).catch(A.fail).then(function () { mainBox.classList.remove('busy'); URL.revokeObjectURL(local); drawMain(); });
    });
    resetBtn.addEventListener('click', function () { var old = img.main; img.main = DEFAULT_IMG; discard(old); drawMain(); });

    var galleryBox = h('div', { class: 'gallery-edit' });
    var galFile = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, hidden: true, 'aria-label': 'انتخاب فایل‌های گالری' });
    var addGal = h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { galFile.click(); } }, S.icon('plus'), 'افزودن تصویر به گالری');
    function drawGallery() {
      galleryBox.replaceChildren.apply(galleryBox, img.gallery.map(function (path, i) {
        return h('div', { class: 'g-item' }, h('img', { src: S.url.img(path), alt: 'تصویر گالری ' + S.fmt.num(i + 1), width: '84', height: '84' }),
          h('button', { type: 'button', 'aria-label': 'حذف تصویر گالری ' + S.fmt.num(i + 1), onclick: function () { img.gallery.splice(i, 1); discard(path); drawGallery(); } }, S.icon('x')));
      }));
      addGal.disabled = img.gallery.length >= MAX_GALLERY;
    }
    galFile.addEventListener('change', function () {
      var files = Array.prototype.slice.call(galFile.files || [], 0, MAX_GALLERY - img.gallery.length);
      galFile.value = '';
      addGal.disabled = true;
      files.reduce(function (chain, f) {
        return chain.then(function () { return upload(f).then(function (path) { img.gallery.push(path); drawGallery(); }).catch(A.fail); });
      }, Promise.resolve()).then(drawGallery);
    });

    drawMain(); drawGallery();

    var formErr = h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: true });
    var submit = h('button', { class: 'btn btn-primary', type: 'submit' }, editing ? 'ذخیره تغییرات' : 'افزودن محصول');
    var cancel = h('button', { class: 'btn btn-outline', type: 'button' }, 'انصراف');
    var form = h('form', { novalidate: true },
      h('div', { class: 'dialog-scroll' }, formErr,
        h('div', { class: 'form-grid' }, fName.el, fSlug.el, fCat.el, fPrice.el, fDisc.el, fComm.el, fStock.el, fDesc.el),
        h('div', { class: 'row' },
          h('label', { class: 'check' }, active, h('span', null, 'فعال (در فروشگاه نمایش داده شود)')),
          h('label', { class: 'check' }, featured, h('span', null, 'محصول ویژه (در صفحه اصلی)'))),
        h('fieldset', { class: 'fieldset-box' }, h('legend', null, 'تصویر اصلی'),
          h('div', { class: 'img-main' }, mainBox,
            h('div', { class: 'stack' }, h('div', { class: 'row' }, h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { mainFile.click(); } }, S.icon('upload'), 'انتخاب تصویر'), resetBtn, mainFile),
              h('p', { class: 'field-hint' }, 'JPEG، PNG یا WebP و حداکثر ' + S.fmt.num(MAX_MB) + ' مگابایت.'), mainPath)),
          h('p', { class: 'field-error', 'data-error-for': 'image', role: 'alert' })),
        h('fieldset', { class: 'fieldset-box' }, h('legend', null, 'گالری تصاویر (اختیاری، حداکثر ' + S.fmt.num(MAX_GALLERY) + ' تصویر)'),
          galleryBox, h('div', null, addGal, galFile),
          h('p', { class: 'field-error', 'data-error-for': 'gallery', role: 'alert' }))),
      h('div', { class: 'dialog-foot' }, submit, cancel));

    var modal = A.modal({
      title: editing ? 'ویرایش محصول' : 'افزودن محصول', wide: true, content: form, backdropClose: false,
      onClose: function () { if (!saved) img.fresh.slice().forEach(discard); } // تصاویر آپلودشده‌ی ذخیره‌نشده پاک می‌شوند
    });
    cancel.addEventListener('click', function () { modal.close('cancel'); });
    fName.input.focus();

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = {};
      var name = fName.input.value.trim();
      var price = A.toInt(fPrice.input.value);
      var stock = A.toInt(fStock.input.value);
      var commRaw = fComm.input.value.trim();
      if (!/^[0-9۰-۹]{1,2}([.٫][0-9۰-۹]{1,2})?$/.test(commRaw)) d.commissionPercent = 'درصد کمیسیون بین ۰ تا ۵۰ با حداکثر دو رقم اعشار باشد.';
      var discRaw = fDisc.input.value.trim();
      var disc = discRaw === '' ? 0 : A.toInt(discRaw);
      if (name.length < 2) d.name = 'نام محصول را وارد کنید (حداقل ۲ کاراکتر).';
      if (!fCat.input.value) d.categoryId = 'دسته‌بندی را انتخاب کنید.';
      if (!Number.isFinite(price)) d.price = 'قیمت را فقط با عدد وارد کنید.';
      if (!Number.isFinite(stock)) d.stock = 'موجودی را فقط با عدد وارد کنید.';
      if (!Number.isFinite(disc) || disc > 90) d.discountPercent = 'تخفیف باید عددی بین ۰ تا ۹۰ باشد.';
      if (Object.keys(d).length) { S.forms.show(form, { code: 'VALIDATION', details: d }); return; }
      S.forms.clear(form);
      var payload = { name: name, description: fDesc.input.value, categoryId: fCat.input.value, price: price, discountPercent: disc, commissionPercent: commRaw, stock: stock, active: active.checked, featured: featured.checked, image: img.main, gallery: img.gallery };
      var slug = fSlug.input.value.trim();
      if (slug) payload.slug = slug;
      S.util.setLoading(submit, true);
      var req = editing ? S.api.patch('/api/admin/products/' + encodeURIComponent(p.id), payload) : S.api.post('/api/admin/products', payload);
      req.then(function () {
        saved = true; img.fresh = [];
        modal.close('saved');
        S.ui.toast(editing ? 'تغییرات ذخیره شد.' : 'محصول افزوده شد.', { type: 'success' });
        if (onSaved) onSaved();
      }).catch(function (err) {
        S.util.setLoading(submit, false);
        if (err.status === 401) { A.fail(err); return; }
        if (!S.forms.show(form, err)) S.ui.toast(err.message, { type: 'error' });
      });
    });
  }
})();
