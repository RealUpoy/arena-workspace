(function () {
  'use strict';
  var S = window.Shop;
  var $ = function (id) { return document.getElementById(id); };
  var nextParam = S.util.params().get('next');
  var next = S.auth.safeNext(nextParam, '/');
  var cross = $('to-register') || $('to-login');
  if (cross && nextParam && next !== '/') cross.setAttribute('href', cross.getAttribute('href') + '?next=' + encodeURIComponent(next));

  var box = $('otp-box');
  var stepId = $('otp-step-id'); var stepCode = $('otp-step-code'); var stepName = $('otp-step-name');
  var identifier = '';
  var timer = null;

  function emailAllowed() {
    return !S.auth.otpChannels || S.auth.otpChannels.email !== false;
  }
  function applyChannelUI() {
    var allowEmail = emailAllowed();
    var mode = box && box.getAttribute('data-mode');
    var input = $('o-id');
    var lbl = stepId ? stepId.querySelector('label[for="o-id"]') : null;
    var lead = $('otp-lead');
    var back = $('otp-back');
    if (allowEmail) {
      if (lbl) lbl.textContent = 'شماره موبایل یا ایمیل';
      if (input) { input.setAttribute('inputmode', 'email'); input.setAttribute('placeholder', '09123456789 یا example@gmail.com'); }
      if (lead) lead.textContent = mode === 'register'
        ? 'شماره موبایل یا ایمیل خود را وارد کنید؛ کد تأیید ارسال می‌شود و بقیه اطلاعات را بعداً کامل می‌کنید.'
        : 'شماره موبایل یا ایمیل خود را وارد کنید؛ کد تأیید برایتان ارسال می‌شود. نیازی به رمز عبور نیست.';
      if (back) back.textContent = 'ویرایش شماره/ایمیل';
    } else {
      if (lbl) lbl.textContent = 'شماره موبایل';
      if (input) { input.setAttribute('inputmode', 'tel'); input.setAttribute('placeholder', '09123456789'); }
      if (lead) lead.textContent = mode === 'register'
        ? 'فقط شماره موبایل لازم است. کد تأیید برایتان پیامک می‌شود و بقیه اطلاعات را بعداً کامل می‌کنید.'
        : 'شماره موبایل خود را وارد کنید؛ کد تأیید برایتان پیامک می‌شود. نیازی به رمز عبور نیست.';
      if (back) back.textContent = 'ویرایش شماره';
    }
  }

  function go() { location.replace(next); }
  function afterLogin(d) {
    if (d.user && d.user.mustChangePassword) { location.replace('/profile.html?pw=1'); return; }
    if (d.isNew || !d.user.name) { show(stepName); $('o-name').focus(); return; }
    go();
  }
  S.ready.then(function () {
    applyChannelUI();
    if (S.auth.user && !S.auth.user.mustChangePassword) go();
  });

  function show(step) {
    [stepId, stepCode, stepName].forEach(function (f) { f.hidden = f !== step; });
    var lead = $('otp-lead'); if (lead) lead.hidden = step !== stepId;
    S.forms.clear(step);
  }
  function fail(form, btn, err) {
    S.util.setLoading(btn, false);
    if (!S.forms.show(form, err)) S.ui.toast(err.message || 'خطا', { type: 'error' });
  }
  function countdown(sec) {
    var b = $('otp-resend'); clearInterval(timer); b.disabled = true;
    function tick() { if (sec <= 0) { clearInterval(timer); b.disabled = false; b.textContent = 'ارسال دوباره کد'; return; } b.textContent = 'ارسال دوباره (' + sec + ' ثانیه)'; sec--; }
    tick(); timer = setInterval(tick, 1000);
  }
  function request(btn, form) {
    S.util.setLoading(btn, true);
    return S.auth.requestOtp(identifier).then(function (r) {
      S.util.setLoading(btn, false);
      $('otp-sent-to').textContent = 'کد تأیید برای ' + identifier + ' ارسال شد (اگر دریافت نکردید، پس از چند لحظه دوباره درخواست دهید).';
      show(stepCode); $('o-code').value = ''; $('o-code').focus(); countdown((r && r.resendAfter) || 60);
    }).catch(function (err) {
      if (err && err.code === 'OTP_RATE_LIMIT' && err.details && err.details.retryAfter) { err.message = 'لطفاً ' + err.details.retryAfter + ' ثانیه صبر کنید و دوباره تلاش کنید.'; }
      fail(form, btn, err);
    });
  }

  stepId.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = stepId.elements.identifier.value.trim();
    var allowEmail = emailAllowed();
    if (!v) {
      S.forms.show(stepId, { code: 'VALIDATION', details: { identifier: allowEmail ? 'شماره موبایل یا ایمیل را وارد کنید.' : 'شماره موبایل را وارد کنید.' } });
      return;
    }
    if (!allowEmail && v.indexOf('@') !== -1) {
      S.forms.show(stepId, { code: 'VALIDATION', details: { identifier: 'در حال حاضر ورود با ایمیل فعال نیست؛ لطفاً شماره موبایل وارد کنید.' } });
      return;
    }
    identifier = v; S.forms.clear(stepId); request($('otp-send'), stepId);
  });
  $('otp-resend').addEventListener('click', function () { request($('otp-resend'), stepCode); });
  $('otp-back').addEventListener('click', function () { clearInterval(timer); show(stepId); });
  stepCode.addEventListener('submit', function (e) {
    e.preventDefault();
    var c = S.fmt.digits(stepCode.elements.code.value).replace(/\s/g, '');
    if (!/^\d{4,10}$/.test(c)) { S.forms.show(stepCode, { code: 'VALIDATION', details: { code: 'کد را به‌صورت عدد وارد کنید.' } }); return; }
    S.forms.clear(stepCode); S.util.setLoading($('otp-verify'), true);
    S.auth.verifyOtp(identifier, c).then(afterLogin).catch(function (err) {
      if (err && err.code === 'INVALID_CODE') err = { code: 'VALIDATION', details: { code: err.message }, message: err.message };
      fail(stepCode, $('otp-verify'), err);
    });
  });
  stepName.addEventListener('submit', function (e) {
    e.preventDefault();
    var n = stepName.elements.name.value.trim();
    if (n.length < 2) { S.forms.show(stepName, { code: 'VALIDATION', details: { name: 'نام را وارد کنید (حداقل ۲ کاراکتر).' } }); return; }
    S.util.setLoading($('otp-name-save'), true);
    S.api.patch('/api/profile', { name: n }).then(function () { return S.auth.refresh(); }).then(go).catch(function (err) { fail(stepName, $('otp-name-save'), err); });
  });
  $('otp-skip-name').addEventListener('click', go);

  // ورود با رمز (فقط مدیران/حساب‌های قدیمی)
  var pw = $('login-form');
  if (pw) pw.addEventListener('submit', function (e) {
    e.preventDefault();
    var id = pw.elements.identifier.value.trim(); var p = pw.elements.password.value;
    if (!id || !p) { S.forms.show(pw, { code: 'VALIDATION', details: { identifier: id ? '' : 'الزامی است', password: p ? '' : 'الزامی است' } }); return; }
    S.util.setLoading($('login-submit'), true);
    S.api.post('/api/auth/login', { identifier: id, password: p }).then(function (d) { return S.auth.refresh().then(function () { afterLogin({ user: d.user }); }); })
      .catch(function (err) { pw.elements.password.value = ''; fail(pw, $('login-submit'), err); });
  });
  void box;
})();
