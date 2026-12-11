(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var PROVINCES = ['آذربایجان شرقی', 'آذربایجان غربی', 'اردبیل', 'اصفهان', 'البرز', 'ایلام', 'بوشهر', 'تهران', 'چهارمحال و بختیاری', 'خراسان جنوبی', 'خراسان رضوی', 'خراسان شمالی', 'خوزستان', 'زنجان', 'سمنان', 'سیستان و بلوچستان', 'فارس', 'قزوین', 'قم', 'کردستان', 'کرمان', 'کرمانشاه', 'کهگیلویه و بویراحمد', 'گلستان', 'گیلان', 'لرستان', 'مازندران', 'مرکزی', 'هرمزگان', 'همدان', 'یزد'];
  var form = $('co-form');
  var stateBox = $('co-state');
  var settings = null;
  var result = null;
  var seq = 0;
  var submitting = false;
  var shipPriceEls = {};
  var gateways = []; var quoteData = null; var couponCode = ''; var useWallet = false; var walletBalance = 0; var quoteSeq = 0;

  function num(n) { return S.fmt.num(n); }
  function field(name) { return form.elements[name]; }
  function showState(node) { stateBox.hidden = false; stateBox.replaceChildren(node); form.hidden = true; }
  function selectedShipping() {
    var r = form.querySelector('input[name="shippingMethod"]:checked');
    if (r) return r.value;
    var first = settings.shippingMethods[0];
    return first ? first.id : undefined;
  }
  function selectedPaymentValue() { var r = form.querySelector('input[name="paymentMethod"]:checked'); return r ? r.value : ''; }
  // مقدارهای رادیو: 'wallet' | 'dev_simulated' | 'gateway:<id>'
  function selectedPayment() { var v = selectedPaymentValue(); return v.indexOf('gateway:') === 0 ? 'gateway' : v; }
  function selectedGateway() { var v = selectedPaymentValue(); return v.indexOf('gateway:') === 0 ? v.slice(8) : undefined; }

  function requestId() {
    var base = null;
    try { base = sessionStorage.getItem('shop_co_req'); } catch (e) { /* ignore */ }
    if (!base) {
      base = Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4);
      try { sessionStorage.setItem('shop_co_req', base); } catch (e) { /* ignore */ }
    }
    var src = JSON.stringify(S.cart.items().sort(function (a, b) { return a.productId < b.productId ? -1 : 1; })) + '|' + selectedShipping();
    var hsh = 0;
    for (var i = 0; i < src.length; i++) hsh = (hsh * 31 + src.charCodeAt(i)) >>> 0;
    return ('co-' + base + '-' + hsh.toString(36)).slice(0, 60);
  }

  function buildProvinces() {
    var sel = field('address.province');
    PROVINCES.forEach(function (p) { sel.appendChild(h('option', { value: p }, p)); });
  }
  function buildShipping() {
    var host = $('shipping-list');
    var legend = host.querySelector('legend');
    var rows = [legend];
    shipPriceEls = {};
    settings.shippingMethods.forEach(function (m, i) {
      var price = h('span', { class: 'ch-price' }, S.fmt.price(m.cost));
      shipPriceEls[m.id] = { el: price, cost: m.cost };
      rows.push(h('label', { class: 'choice' },
        h('input', { type: 'radio', name: 'shippingMethod', value: m.id, checked: i === 0, onchange: function () { clearFieldError('shippingMethod'); refresh(); } }),
        h('span', { class: 'ch-body' }, h('span', { class: 'ch-title' }, m.name), m.etaDays ? h('span', { class: 'ch-sub' }, 'زمان تحویل: ' + m.etaDays) : null),
        price));
    });
    host.replaceChildren.apply(host, rows);
  }
  function buildPayment() {
    var host = $('payment-list');
    var legend = host.querySelector('legend');
    var prev = selectedPaymentValue();
    var options = [];
    gateways.forEach(function (g) {
      options.push({ value: 'gateway:' + g.id, title: g.displayName, sub: (g.description || (g.kind === 'bnpl' ? 'پرداخت اقساطی' : 'پرداخت اینترنتی امن')) + (g.mode === 'sandbox' ? ' — حالت آزمایشی' : ''), fee: g.feeEnabled ? g.feePercent : 0, bnpl: g.kind === 'bnpl' });
    });
    (settings.paymentMethods || []).filter(function (m) { return m.enabled; }).forEach(function (m) {
      options.push({ value: m.id, title: m.name, sub: m.id === 'wallet' ? (walletBalance > 0 ? 'موجودی شما: ' + S.fmt.price(walletBalance) : 'موجودی فعلی: ' + S.fmt.price(0)) : (m.reason || '') });
    });
    var chosen = options.some(function (o) { return o.value === prev; }) ? prev : (options[0] && options[0].value);
    var rows = [legend];
    options.forEach(function (o) {
      rows.push(h('label', { class: 'choice' },
        h('input', { type: 'radio', name: 'paymentMethod', value: o.value, checked: o.value === chosen, onchange: function () { clearFieldError('paymentMethod'); payNote(); doQuote(); } }),
        h('span', { class: 'ch-body' }, h('span', { class: 'ch-title' }, o.title, o.bnpl ? h('span', { class: 'badge badge-info', style: 'margin-inline-start:6px' }, 'اقساطی') : null),
          h('span', { class: 'ch-sub' }, o.sub)),
        o.value.indexOf('gateway:') === 0 ? h('span', { class: 'ch-price', 'data-fee-for': o.value }, o.fee > 0 ? 'کارمزد ' + S.fmt.percent(o.fee) : 'بدون کارمزد') : null));
    });
    host.replaceChildren.apply(host, rows);
    payNote();
    if (!options.length) $('pay-note').replaceChildren(h('div', { class: 'alert alert-danger' }, S.icon('alert-circle'), h('span', null, 'در حال حاضر هیچ روش پرداختی فعال نیست؛ ثبت سفارش ممکن نیست.')));
    buildExtras();
  }
  function payNote() {
    var box = $('pay-note');
    if (selectedPayment() === 'dev_simulated') {
      box.replaceChildren(h('div', { class: 'alert alert-warning' }, S.icon('alert-triangle'),
        h('span', null, 'پرداخت آزمایشی (فقط توسعه): سفارش ثبت می‌شود اما هیچ مبلغی دریافت نمی‌شود و وضعیت پرداخت «پرداخت‌نشده» می‌ماند.')));
    } else box.replaceChildren();
    var w = $('wallet-toggle-row'); if (w) w.hidden = !(selectedPayment() === 'gateway' && walletBalance > 0);
  }
  // کد تخفیف + استفاده از کیف پول (ترکیبی). همه مبلغ‌ها از /api/checkout/quote می‌آید.
  function buildExtras() {
    var host = $('pay-extra'); if (!host) { host = h('div', { id: 'pay-extra', class: 'stack', style: 'margin-top:12px' }); $('pay-note').after(host); }
    var input = h('input', { class: 'input input-ltr', id: 'coupon-input', placeholder: 'کد تخفیف', maxlength: '40', autocomplete: 'off', value: couponCode, 'aria-describedby': 'coupon-msg' });
    var btn = h('button', { class: 'btn btn-outline', type: 'button', onclick: function () { couponCode = input.value.trim(); doQuote(); } }, 'اعمال کد');
    var wallet = h('label', { class: 'row', id: 'wallet-toggle-row', style: 'gap:8px', hidden: !(selectedPayment() === 'gateway' && walletBalance > 0) },
      h('input', { type: 'checkbox', id: 'use-wallet', checked: useWallet, onchange: function (e) { useWallet = e.target.checked; doQuote(); } }),
      h('span', null, 'استفاده از موجودی کیف پول (' + S.fmt.price(walletBalance) + ') — کارمزد درگاه فقط روی باقی‌مانده محاسبه می‌شود'));
    host.replaceChildren(h('div', { class: 'row', style: 'gap:8px' }, input, btn), h('p', { class: 'small', id: 'coupon-msg', role: 'status' }), wallet, h('div', { id: 'quote-issues' }));
  }
  function loadExtras() {
    return Promise.all([
      S.api.get('/api/checkout/gateways').then(function (r) { gateways = r.items || []; }).catch(function () { gateways = []; }),
      S.api.get('/api/wallet').then(function (w) { walletBalance = w.balance || 0; }).catch(function () { walletBalance = 0; })
    ]).then(function () { buildPayment(); doQuote(); });
  }
  function doQuote() {
    if (!result || !result.lines || !result.lines.length) return Promise.resolve();
    var id = ++quoteSeq;
    return S.api.post('/api/checkout/quote', { items: S.cart.items(), shippingMethod: selectedShipping(), paymentMethod: selectedPayment() || undefined, gatewayId: selectedGateway(), useWallet: useWallet && selectedPayment() === 'gateway', couponCode: couponCode })
      .then(function (q) { if (id !== quoteSeq) return; quoteData = q; renderTotals(); })
      .catch(function () { if (id !== quoteSeq) return; quoteData = null; renderTotals(); });
  }
  // نمایش خلاصه سفارش با اعداد «سروری»؛ کارمزد درگاه جدا و برچسب‌دار
  function renderTotals() {
    var q = quoteData; var body = $('sum-body'); if (!q || !body) return;
    var cm = $('coupon-msg'); var qi = $('quote-issues');
    var cIssue = (q.issues || []).filter(function (i) { return i.code === 'coupon_invalid'; })[0];
    if (cm) { cm.textContent = cIssue ? cIssue.text : (q.coupon ? 'کد «' + q.coupon.code + '» اعمال شد (' + S.fmt.percent(q.coupon.percent) + ')' : ''); cm.className = 'small ' + (cIssue ? 'field-error' : ''); }
    var others = (q.issues || []).filter(function (i) { return i.code !== 'coupon_invalid' && i.text; });
    if (qi) qi.replaceChildren.apply(qi, others.map(function (i) { return h('div', { class: 'alert alert-warning', role: 'status' }, S.icon('alert-triangle'), h('span', null, i.text)); }));
    var p = q.payment; var rows = [];
    rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'قیمت کالاها'), h('dd', null, S.fmt.price(q.subtotal))));
    if (q.productDiscount > 0) rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'تخفیف محصولات'), h('dd', { class: 'discount' }, S.fmt.price(q.productDiscount))));
    if (q.couponDiscount > 0) rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'کد تخفیف ' + q.coupon.code), h('dd', { class: 'discount' }, S.fmt.price(q.couponDiscount))));
    if (q.commissionTotal > 0) rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'کمیسیون/کارمزد خدمات'), h('dd', null, S.fmt.price(q.commissionTotal))));
    rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'هزینه ارسال'), h('dd', null, q.freeShipping ? 'رایگان' : S.fmt.price(q.shipping))));
    rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'جمع سفارش'), h('dd', null, S.fmt.price(q.orderTotal))));
    if (p && p.walletUsed > 0) rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'پرداخت از کیف پول'), h('dd', null, S.fmt.price(p.walletUsed))));
    if (p && p.method === 'gateway' && p.gateway) {
      rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'مبلغ از طریق ' + p.gateway.displayName), h('dd', null, S.fmt.price(p.externalBase))));
      rows.push(h('div', { class: 'sum-row' }, h('dt', null, 'کارمزد درگاه ' + p.gateway.displayName + (p.feePercent > 0 ? ' (' + S.fmt.percent(p.feePercent) + ')' : '')), h('dd', null, p.feeAmount > 0 ? S.fmt.price(p.feeAmount) : 'ندارد')));
    }
    var payable = p ? p.payable : q.orderTotal;
    rows.push(h('div', { class: 'sum-row total' }, h('dt', null, 'مبلغ قابل پرداخت'), h('dd', null, S.fmt.price(p && p.method === 'gateway' ? p.externalTotal : (p ? payable - p.walletUsed : payable)))));
    body.replaceChildren(h('dl', { class: 'sum-list' }, rows));
    // کارمزد هر درگاه روی کارت‌ها (فقط برای درگاه انتخاب‌شده مبلغ دقیق)
    document.querySelectorAll('[data-fee-for]').forEach(function (el) { el.textContent = el.getAttribute('data-fee-for') === 'gateway:' + selectedGateway() && p && p.method === 'gateway' && p.feeAmount > 0 ? 'کارمزد ' + S.fmt.price(p.feeAmount) : el.textContent; });
    $('co-submit').disabled = !q.ok || submitting;
  }
  function prefill() {
    var u = S.auth.user;
    field('address.fullName').value = u.name || '';
    field('address.phone').value = u.phone || u.contactPhone || '';
    field('address.city').value = u.city || '';
    field('address.address').value = u.address || '';
    field('address.postalCode').value = u.postalCode || '';
  }

  function renderSummary() {
    var lines = $('sum-lines');
    lines.replaceChildren.apply(lines, result.lines.map(function (l) {
      return h('li', { class: 'sl' },
        h('img', { src: S.url.img(l.image), alt: '', width: '52', height: '52', loading: 'lazy' }),
        h('div', null, h('span', { class: 'sl-name' }, l.name), h('span', { class: 'sl-qty' }, num(l.quantity) + ' عدد')),
        h('span', { class: 'sl-price' }, S.fmt.price(l.lineTotal)));
    }));
    var body = $('sum-body');
    body.replaceChildren(h('dl', { class: 'sum-list' },
      h('div', { class: 'sum-row' }, h('dt', null, 'قیمت کالاها'), h('dd', null, S.fmt.price(result.subtotal))),
      result.discount > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'تخفیف'), h('dd', { class: 'discount' }, S.fmt.price(result.discount))) : null,
      h('div', { class: 'sum-row' }, h('dt', null, 'هزینه ارسال'), h('dd', null, result.freeShipping ? 'رایگان' : S.fmt.price(result.shipping))),
      h('div', { class: 'sum-row total' }, h('dt', null, 'مبلغ نهایی'), h('dd', null, S.fmt.price(result.total)))));
    Object.keys(shipPriceEls).forEach(function (id) { shipPriceEls[id].el.textContent = result.freeShipping ? 'رایگان' : S.fmt.price(shipPriceEls[id].cost); });
    $('co-submit').disabled = !result.ok || submitting;
    doQuote();
  }
  function showIssues(msgs) {
    var box = $('co-issues');
    box.replaceChildren();
    if (!msgs.length) return;
    box.appendChild(h('div', { class: 'alert alert-warning', role: 'status' }, S.icon('alert-triangle'),
      h('div', null, msgs.map(function (m) { return h('p', null, m); }), h('p', null, h('a', { href: S.url.cart }, 'بازگشت به سبد خرید')))));
  }

  function validateCart(ship) {
    return S.cart.validate(ship).then(function (res) {
      var issues = (res.issues || []).filter(function (i) { return i.code !== 'bad_shipping'; });
      if (!issues.length) return { result: res, messages: [] };
      var msgs = issues.map(S.cart.issueText);
      S.cart.reconcile(res);
      if (!S.cart.count()) return { result: { lines: [], ok: false, issues: [] }, messages: msgs };
      return S.cart.validate(ship).then(function (r2) { return { result: r2, messages: msgs }; });
    });
  }
  function showEmpty(msgs) {
    showState(S.ui.state({ icon: 'cart', title: 'سبد خرید شما خالی است', text: 'برای ثبت سفارش ابتدا کالایی به سبد اضافه کنید.', actions: [h('a', { class: 'btn btn-primary', href: S.url.products }, 'مشاهده محصولات')] }));
    if (msgs && msgs.length) stateBox.appendChild(h('div', { class: 'alert alert-warning' }, S.icon('alert-triangle'), h('div', null, msgs.map(function (m) { return h('p', null, m); }))));
  }

  function refresh() {
    var id = ++seq;
    $('co-submit').disabled = true;
    return validateCart(selectedShipping()).then(function (r) {
      if (id !== seq) return;
      if (!r.result.lines.length) { showEmpty(r.messages); return; }
      result = r.result;
      if (r.messages.length) showIssues(r.messages); else if (!submitting) showIssues([]);
      renderSummary();
    }).catch(function (err) {
      if (id !== seq) return;
      $('co-issues').replaceChildren(h('div', { class: 'alert alert-danger', role: 'alert' }, S.icon('alert-circle'), h('span', null, err.message + ' '), h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: refresh }, 'تلاش دوباره')));
    });
  }

  function clearFieldError(name) {
    var e = form.querySelector('[data-error-for="' + name + '"]'); if (e) e.textContent = '';
    var f = form.querySelector('[name="' + name + '"]'); if (f && f.removeAttribute) f.removeAttribute('aria-invalid');
  }
  function validate() {
    var d = {};
    var v = function (n) { return String(field(n).value || '').trim(); };
    if (v('address.fullName').length < 2) d['address.fullName'] = 'نام و نام خانوادگی گیرنده را وارد کنید.';
    var phone = S.fmt.digits(v('address.phone')).replace(/[\s\-()]/g, '');
    if (!/^(?:\+98|0098|98|0)9\d{9}$/.test(phone)) d['address.phone'] = 'شماره موبایل معتبر نیست (مثال: 09123456789).';
    if (!v('address.province')) d['address.province'] = 'استان را انتخاب کنید.';
    if (v('address.city').length < 2) d['address.city'] = 'شهر را وارد کنید.';
    if (v('address.address').length < 8) d['address.address'] = 'آدرس کامل را (حداقل ۸ کاراکتر) وارد کنید.';
    if (!/^\d{10}$/.test(S.fmt.digits(v('address.postalCode')))) d['address.postalCode'] = 'کد پستی باید ۱۰ رقم باشد.';
    if (!selectedShipping()) d.shippingMethod = 'یک روش ارسال انتخاب کنید.';
    if (!selectedPayment()) d.paymentMethod = 'یک روش پرداخت انتخاب کنید.';
    if (!field('acceptTerms').checked) d.acceptTerms = 'برای ثبت سفارش باید قوانین را بپذیرید.';
    return d;
  }

  function submit(e) {
    e.preventDefault();
    if (submitting) return;
    var details = validate();
    if (Object.keys(details).length) { S.forms.show(form, { code: 'VALIDATION', details: details }); return; }
    S.forms.clear(form);
    var btn = $('co-submit');
    submitting = true; S.util.setLoading(btn, true);
    var payload = {
      items: S.cart.items(), shippingMethod: selectedShipping(), paymentMethod: selectedPayment(), gatewayId: selectedGateway(), couponCode: couponCode || undefined, useWallet: useWallet && selectedPayment() === 'gateway',
      acceptTerms: true, note: String(field('note').value || '').trim(), requestId: requestId(),
      address: {
        fullName: field('address.fullName').value, phone: field('address.phone').value, province: field('address.province').value,
        city: field('address.city').value, address: field('address.address').value, postalCode: field('address.postalCode').value
      }
    };
    if (!payload.note) delete payload.note;
    S.api.post('/api/orders', payload).then(function (res) {
      try { sessionStorage.removeItem('shop_co_req'); } catch (x) { /* ignore */ }
      if (res.payment && res.payment.redirectUrl && /^https:\/\//.test(res.payment.redirectUrl)) { // سبد تا تأیید پرداخت پاک نمی‌شود
        S.ui.toast('در حال انتقال به درگاه پرداخت…', { type: 'info' }); location.href = res.payment.redirectUrl; return;
      }
      S.cart.clear();
      showSuccess(res);
    }).catch(function (err) {
      submitting = false; S.util.setLoading(btn, false);
      if (err.status === 401) { S.ui.toast('نشست شما منقضی شده است. دوباره وارد شوید.', { type: 'warning' }); setTimeout(function () { S.auth.requireLogin(); }, 600); return; }
      if (err.code === 'GATEWAY_ERROR' || err.code === 'GATEWAY_UNAVAILABLE' || err.code === 'COUPON_INVALID' || err.code === 'AMOUNT_TOO_LOW') { S.ui.toast(err.message, { type: 'error' }); loadExtras(); return; }
      if (err.code === 'INSUFFICIENT_BALANCE') { S.ui.toast('موجودی کیف پول برای پرداخت این سفارش کافی نیست. از روش دیگری استفاده کنید.', { type: 'warning' }); return; }
      if (err.code === 'CONTACT_NOT_VERIFIED' || err.code === 'PHONE_NOT_VERIFIED') { S.ui.toast(err.message, { type: 'warning' }); setTimeout(function () { location.href = '/profile.html#h-contact'; }, 1200); return; }
      if (err.code === 'PASSWORD_CHANGE_REQUIRED') { location.href = '/profile.html?pw=1'; return; }
      if (err.code === 'CART_INVALID') {
        var msgs = Array.isArray(err.details) ? err.details.map(S.cart.issueText) : ['سبد خرید با موجودی فعلی همخوانی نداشت.'];
        refresh().then(function () { showIssues(msgs); var b = $('co-issues'); if (b) b.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
        return;
      }
      if (!S.forms.show(form, err)) S.ui.toast(err.message, { type: 'error' });
      renderSummary();
    });
  }

  function showSuccess(res) {
    var o = res.order;
    form.hidden = true; stateBox.hidden = true;
    var box = $('co-success');
    document.title = 'سفارش ثبت شد — ' + ((S.state.settings && S.state.settings.storeName) || 'فروشگاه نمونه');
    $('co-title').textContent = 'سفارش شما ثبت شد';
    box.hidden = false;
    box.replaceChildren(h('div', { class: 'success-panel' },
      h('div', { class: 'success-head' },
        h('div', { class: 'state-icon' }, S.icon('check-circle')),
        h('h2', { style: 'font-size:1.5rem' }, res.duplicate ? 'این سفارش قبلاً ثبت شده بود' : 'از خرید شما سپاسگزاریم'),
        h('p', { class: 'muted' }, 'شماره سفارش: '), h('p', { class: 'order-id' }, o.id)),
      h('div', { class: 'alert alert-warning', role: 'status' }, S.icon('alert-triangle'), h('span', null, res.payment.message)),
      h('div', { class: 'card' },
        h('h3', { class: 'card-title' }, 'خلاصه سفارش'),
        h('ul', { class: 'summary-lines' }, o.items.map(function (it) {
          return h('li', { class: 'sl' }, h('img', { src: S.url.img(it.image), alt: '', width: '52', height: '52' }),
            h('div', null, h('span', { class: 'sl-name' }, it.name), h('span', { class: 'sl-qty' }, num(it.quantity) + ' عدد')), h('span', { class: 'sl-price' }, S.fmt.price(it.lineTotal)));
        })),
        h('hr'),
        h('dl', { class: 'sum-list' },
          h('div', { class: 'sum-row' }, h('dt', null, 'قیمت کالاها'), h('dd', null, S.fmt.price(o.subtotal))),
          o.discount > 0 ? h('div', { class: 'sum-row' }, h('dt', null, 'تخفیف'), h('dd', { class: 'discount' }, S.fmt.price(o.discount))) : null,
          h('div', { class: 'sum-row' }, h('dt', null, 'ارسال (' + o.shippingMethod.name + ')'), h('dd', null, o.shippingCost ? S.fmt.price(o.shippingCost) : 'رایگان')),
          h('div', { class: 'sum-row total' }, h('dt', null, 'مبلغ نهایی'), h('dd', null, S.fmt.price(o.total))),
          h('div', { class: 'sum-row' }, h('dt', null, 'وضعیت سفارش'), h('dd', null, h('span', { class: 'badge badge-info' }, 'در انتظار پردازش'))),
          h('div', { class: 'sum-row' }, h('dt', null, 'وضعیت پرداخت'), h('dd', null, h('span', { class: 'badge badge-warning' }, 'پرداخت‌نشده'))),
          h('div', { class: 'sum-row' }, h('dt', null, 'تحویل به'), h('dd', null, o.shippingAddress.fullName + '، ' + o.shippingAddress.city)))),
      h('div', { class: 'row row-center' },
        h('a', { class: 'btn btn-primary', href: S.url.orders + '?id=' + encodeURIComponent(o.id) }, S.icon('clipboard-list'), 'مشاهده این سفارش'),
        h('a', { class: 'btn btn-outline', href: S.url.orders }, 'همه سفارش‌های من'),
        h('a', { class: 'btn btn-outline', href: S.url.products }, 'ادامه خرید'))));
    var t = $('co-title'); t.focus(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  S.ready.then(function () {
    if (S.auth.requireLogin()) return;
    settings = S.state.settings;
    if (!settings) {
      showState(S.ui.error({ message: 'تنظیمات فروشگاه بارگذاری نشد. اتصال به سرور را بررسی کنید.' }, function () { location.reload(); }));
      return;
    }
    if (!S.cart.count()) { showEmpty(); return; }
    if (!settings.shippingMethods || !settings.shippingMethods.length) {
      showState(S.ui.state({ icon: 'alert-circle', role: 'alert', title: 'ثبت سفارش فعلاً ممکن نیست', text: 'هیچ روش ارسال فعالی تعریف نشده است. با مدیر فروشگاه تماس بگیرید.' }));
      return;
    }
    buildProvinces(); buildShipping(); buildPayment(); loadExtras(); prefill();
    $('terms-text').textContent = settings.termsText || 'قوانین و مقررات فروشگاه را می‌پذیرم.';
    form.addEventListener('submit', submit);
    form.addEventListener('input', function (e) { var n = e.target.name; if (n && e.target.hasAttribute && e.target.hasAttribute('aria-invalid')) clearFieldError(n); });
    form.addEventListener('change', function (e) { if (e.target.name === 'acceptTerms') clearFieldError('acceptTerms'); });
    stateBox.hidden = true; form.hidden = false;
    refresh();
  });
})();
