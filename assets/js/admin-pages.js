(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var A = S.admin;
  A.register({ id: 'terms', title: 'قوانین و مقررات', icon: 'edit', roles: ['owner'], render: render });
  function render(host) {
    var out = h('div'); host.append(out);
    S.api.get('/api/admin/pages/terms').then(function (p) {
      var ta = h('textarea', { class: 'textarea', id: 'terms-src', rows: '18', maxlength: '60000', 'aria-label': 'متن قوانین', style: 'width:100%;font-family:inherit;line-height:1.9' }); ta.value = p.source;
      var prev = h('article', { class: 'card prose', 'aria-live': 'polite', style: 'line-height:2' });
      var msg = h('p', { class: 'small', role: 'status' });
      var save = h('button', { class: 'btn btn-primary', type: 'button' }, 'ذخیره و انتشار');
      var pbtn = h('button', { class: 'btn btn-outline', type: 'button' }, 'پیش‌نمایش');
      function preview() { return S.api.post('/api/admin/pages/terms/preview', { source: ta.value }).then(function (r) { prev.replaceChildren(S.richtext.render(r.blocks)); msg.textContent = ''; return true; }).catch(function (e) { msg.textContent = e.message || 'متن نامعتبر است.'; msg.className = 'small field-error'; return false; }); }
      pbtn.addEventListener('click', preview);
      save.addEventListener('click', function () {
        preview().then(function (okp) { if (!okp) return; S.util.setLoading(save, true);
          S.api.put('/api/admin/pages/terms', { source: ta.value }).then(function () { S.util.setLoading(save, false); S.ui.toast('صفحه قوانین منتشر شد.', { type: 'success' }); }).catch(function (e) { S.util.setLoading(save, false); A.fail(e); }); });
      });
      out.replaceChildren(
        h('div', { class: 'alert alert-info', role: 'note' }, S.icon('info'), h('span', null, 'راهنما: «# عنوان» (تیتر)، «## زیرتیتر»، «- مورد» (فهرست)، «1. مورد» (شماره‌دار)، «**پررنگ**»، «*مورب*»، «[متن](https://آدرس)». خط خالی = پاراگراف جدید. HTML پذیرفته نمی‌شود و به‌صورت متن عادی نمایش داده می‌شود. نسخه‌های قبلی تا ۱۰ ویرایش آخر نگهداری می‌شوند.')),
        ta, h('div', { class: 'row', style: 'gap:8px;margin:10px 0' }, pbtn, save, h('a', { class: 'btn btn-ghost', href: '/terms.html', target: '_blank', rel: 'noopener' }, 'مشاهده صفحه عمومی')), msg,
        h('h3', null, 'پیش‌نمایش'), prev);
      prev.appendChild(S.richtext.render(p.blocks));
    }).catch(function (e) { out.replaceChildren(S.ui.error(e)); });
  }
})();
