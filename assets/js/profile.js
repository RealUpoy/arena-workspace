(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var PHONE = /^(?:\+98|0098|98|0)9\d{9}$/;

  function emailAllowed() {
    return !S.auth.otpChannels || S.auth.otpChannels.email !== false;
  }
  function applyContactChannelUI() {
    var allowEmail = emailAllowed();
    var req = $('contact-req-form');
    var lbl = req ? req.querySelector('label[for="c-id"]') : null;
    var inp = $('c-id');
    if (lbl) lbl.textContent = allowEmail ? 'شماره موبایل یا ایمیل برای افزودن/تغییر' : 'شماره موبایل برای افزودن/تغییر';
    if (inp) {
      inp.setAttribute('inputmode', allowEmail ? 'email' : 'tel');
      inp.setAttribute('placeholder', allowEmail ? '09123456789 یا example@gmail.com' : '09123456789');
    }
  }

  function asFieldError(err) {
    if (err && err.code === 'DUPLICATE') return { code: 'VALIDATION', details: { phone: err.message }, message: err.message }; // فقط شماره موبایل می‌تواند تکراری باشد
    if (err && err.details && typeof err.details === 'object' && !Array.isArray(err.details)) {
      var d = Object.assign({}, err.details);
      if (d.contactPhone && !d.phone) { d.phone = d.contactPhone; delete d.contactPhone; }
      return { code: 'VALIDATION', details: d, message: err.message };
    }
    return err;
  }

  function fill(u) {
    var f = $('info-form');
    f.elements.name.value = u.name || '';
    f.elements.email.value = u.email || '';
    f.elements.phone.value = u.phone || u.contactPhone || '';
    var phoneHint = $('h-p-phone');
    if (u.phoneVerified) {
      f.elements.phone.readOnly = true;
      f.elements.phone.classList.add('readonly');
      if (phoneHint) phoneHint.textContent = 'شماره موبایل تأییدشده فقط از بخش پایین (با کد تأیید) قابل تغییر است.';
    } else {
      f.elements.phone.readOnly = false;
      f.elements.phone.classList.remove('readonly');
      if (phoneHint) phoneHint.textContent = 'اختیاری — برای ثبت سفارش نیازی به تأیید پیامکی نیست و در تکمیل سفارش هم قابل ویرایش است.';
    }
    f.elements.city.value = u.city || '';
    f.elements.address.value = u.address || '';
    f.elements.postalCode.value = u.postalCode || '';
    $('pf-avatar').textContent = (u.name || '؟').trim().charAt(0);
    $('pf-name').textContent = u.name;
    $('pf-email').textContent = u.email || u.phone || u.contactPhone;
    var cs = $('contact-state');
    if (cs) {
      var phoneTxt = 'موبایل: ' + (u.phone ? (u.phoneVerified ? u.phone + ' (تأییدشده)' : u.phone + ' (تأییدنشده)') : (u.contactPhone ? u.contactPhone + ' (شماره تماس — بدون نیاز به تأیید)' : 'ثبت نشده'));
      if (emailAllowed() || u.email) {
        cs.textContent = phoneTxt + ' — ایمیل: ' + (u.email ? (u.emailVerified ? 'تأییدشده' : 'تأییدنشده') : 'ثبت نشده');
      } else {
        cs.textContent = phoneTxt;
      }
    }
    var pc = $('pass-card'); if (pc) pc.hidden = !u.hasPassword;
    $('pf-role').replaceChildren(S.ui.statusBadge('role', u.role));
    $('pf-since').textContent = 'عضویت از ' + S.fmt.date(u.createdAt);
    $('pf-admin').hidden = !S.auth.isStaff();
  }

  function bindInfo() {
    var form = $('info-form');
    var btn = $('info-submit');
    var status = $('info-status');
    form.addEventListener('input', function (e) {
      status.textContent = '';
      if (e.target.hasAttribute && e.target.hasAttribute('aria-invalid')) {
        e.target.removeAttribute('aria-invalid');
        var er = form.querySelector('[data-error-for="' + e.target.name + '"]'); if (er) er.textContent = '';
      }
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = function (n) { return String(form.elements[n].value || '').trim(); };
      var d = {};
      if (v('name').length < 2) d.name = 'نام را وارد کنید (حداقل ۲ کاراکتر).';
      var pRaw = v('phone');
      if (!S.auth.user.phoneVerified && pRaw) {
        var pClean = S.fmt.digits(pRaw).replace(/[\s\-()]/g, '');
        if (!PHONE.test(pClean)) d.phone = 'شماره موبایل معتبر نیست (مثال: 09123456789).';
      }
      if (v('postalCode') && !/^\d{10}$/.test(S.fmt.digits(v('postalCode')))) d.postalCode = 'کد پستی باید ۱۰ رقم باشد.';
      if (Object.keys(d).length) { S.forms.show(form, { code: 'VALIDATION', details: d }); return; }
      S.forms.clear(form);
      S.util.setLoading(btn, true);
      var payload = { name: v('name'), city: v('city'), address: v('address'), postalCode: v('postalCode') };
      if (!S.auth.user.phoneVerified) payload.contactPhone = pRaw;
      S.api.patch('/api/profile', payload)
        .then(function () { return S.auth.refresh(); })
        .then(function () {
          fill(S.auth.user);
          S.ui.toast('اطلاعات حساب شما ذخیره شد.', { type: 'success' });
          status.textContent = 'ذخیره شد.';
        })
        .catch(function (err) {
          if (err.status === 401) { S.auth.requireLogin(); return; }
          if (!S.forms.show(form, asFieldError(err))) S.ui.toast(err.message, { type: 'error' });
        })
        .then(function () { S.util.setLoading(btn, false); });
    });
  }

  function bindPassword() {
    var form = $('pass-form');
    var btn = $('pass-submit');
    form.addEventListener('input', function (e) {
      if (e.target.hasAttribute && e.target.hasAttribute('aria-invalid')) {
        e.target.removeAttribute('aria-invalid');
        var er = form.querySelector('[data-error-for="' + e.target.name + '"]'); if (er) er.textContent = '';
      }
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var cur = form.elements.currentPassword.value;
      var nw = form.elements.newPassword.value;
      var d = {};
      if (!cur) d.currentPassword = 'رمز فعلی را وارد کنید.';
      if (nw.length < 8 || nw.length > 64) d.newPassword = 'رمز جدید باید ۸ تا ۶۴ کاراکتر باشد.';
      else if (!/[A-Za-z]/.test(nw) || !/\d/.test(nw)) d.newPassword = 'رمز جدید باید حداقل یک حرف انگلیسی و یک عدد داشته باشد.';
      else if (nw === cur) d.newPassword = 'رمز جدید باید با رمز فعلی متفاوت باشد.';
      if (form.elements.confirm.value !== nw) d.confirm = 'تکرار رمز با رمز جدید یکسان نیست.';
      if (Object.keys(d).length) { S.forms.show(form, { code: 'VALIDATION', details: d }); return; }
      S.forms.clear(form);
      S.util.setLoading(btn, true);
      S.api.post('/api/profile/password', { currentPassword: cur, newPassword: nw })
        .then(function (res) {
          S.api.setCsrf(res.csrfToken); // سرور نشست را عوض کرده؛ توکن CSRF تازه را نگه می‌داریم
          form.reset();
          S.ui.toast('رمز عبور تغییر کرد. نشست دستگاه‌های دیگر بسته شد.', { type: 'success' });
          return S.auth.refresh();
        })
        .catch(function (err) {
          if (err.status === 401) { S.auth.requireLogin(); return; }
          form.elements.currentPassword.value = err.code === 'BAD_PASSWORD' ? '' : form.elements.currentPassword.value;
          if (!S.forms.show(form, asFieldError(err))) S.ui.toast(err.message, { type: 'error' });
        })
        .then(function () { S.util.setLoading(btn, false); });
    });
  }

  function loadRecent() {
    var box = $('recent-orders');
    box.replaceChildren(h('div', { class: 'skeleton', style: 'height:96px;border-radius:14px' }));
    S.api.get('/api/orders/mine', { limit: 3 }).then(function (res) {
      if (!res.items.length) {
        box.replaceChildren(S.ui.state({ icon: 'clipboard-list', title: 'هنوز سفارشی ثبت نکرده‌اید', text: 'بعد از اولین خرید، سفارش‌هایتان اینجا نمایش داده می‌شود.', actions: [h('a', { class: 'btn btn-primary', href: S.url.products }, 'مشاهده محصولات')] }));
        return;
      }
      box.replaceChildren(h('div', { class: 'orders-list' }, res.items.map(S.ui.orderCard)));
    }).catch(function (err) { box.replaceChildren(S.ui.error(err, loadRecent)); });
  }

  function bindContact() {
    var req = $('contact-req-form'); var cf = $('contact-code-form'); var ident = '';
    req.addEventListener('submit', function (e) {
      e.preventDefault(); ident = req.elements.identifier.value.trim();
      var allowEmail = emailAllowed();
      if (!ident) { S.forms.show(req, { code: 'VALIDATION', details: { identifier: allowEmail ? 'شماره موبایل یا ایمیل را وارد کنید.' : 'شماره موبایل را وارد کنید.' } }); return; }
      if (!allowEmail && ident.indexOf('@') !== -1) { S.forms.show(req, { code: 'VALIDATION', details: { identifier: 'در حال حاضر تأیید ایمیل فعال نیست؛ لطفاً شماره موبایل وارد کنید.' } }); return; }
      S.util.setLoading($('c-send'), true);
      S.api.post('/api/profile/contact/request', { identifier: ident }).then(function () { cf.hidden = false; cf.elements.code.focus(); S.ui.toast('کد تأیید ارسال شد.', { type: 'success' }); })
        .catch(function (err) { if (!S.forms.show(req, asFieldError(err))) S.ui.toast(err.message, { type: 'error' }); })
        .then(function () { S.util.setLoading($('c-send'), false); });
    });
    cf.addEventListener('submit', function (e) {
      e.preventDefault(); S.util.setLoading($('c-verify'), true);
      S.api.post('/api/profile/contact/verify', { identifier: ident, code: S.fmt.digits(cf.elements.code.value).trim() })
        .then(function () { return S.auth.refresh(); }).then(function () { fill(S.auth.user); cf.reset(); cf.hidden = true; req.reset(); S.ui.toast('تأیید شد.', { type: 'success' }); })
        .catch(function (err) { if (err && err.code === 'INVALID_CODE') err = { code: 'VALIDATION', details: { code: err.message }, message: err.message }; if (!S.forms.show(cf, err)) S.ui.toast(err.message, { type: 'error' }); })
        .then(function () { S.util.setLoading($('c-verify'), false); });
    });
    $('logout-all').addEventListener('click', function () { S.auth.logoutAll().then(function () { location.href = '/login.html'; }).catch(function (err) { S.ui.toast(err.message, { type: 'error' }); }); });
  }

  S.ready.then(function () {
    if (S.auth.requireLogin()) return;
    $('pf-state').hidden = true;
    $('pf-layout').hidden = false;
    applyContactChannelUI();
    fill(S.auth.user);
    bindInfo(); bindPassword(); bindContact(); loadRecent();
    if (S.auth.user.mustChangePassword) S.ui.toast('لطفاً ابتدا رمز موقت خود را تغییر دهید.', { type: 'error' });
    $('pf-logout').addEventListener('click', function () {
      S.auth.logout().then(function () { location.href = '/'; }).catch(function (err) { S.ui.toast(err.message, { type: 'error' }); });
    });
  });
})();
