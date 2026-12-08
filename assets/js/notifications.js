(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var $ = function (id) { return document.getElementById(id); };
  var root = $('od-root');
  function load() {
    root.setAttribute('aria-busy', 'true');
    S.api.get('/api/notifications', { limit: 50 }).then(function (res) {
      root.setAttribute('aria-busy', 'false');
      $('od-sub').textContent = res.unread ? S.fmt.num(res.unread) + ' اعلان خوانده‌نشده' : 'همه اعلان‌ها خوانده شده‌اند';
      S.ui.breadcrumb($('breadcrumb'), [{ label: 'خانه', href: '/' }, { label: 'اعلان‌ها' }]);
      if (!res.items.length) { root.replaceChildren(h('div', { class: 'state' }, h('p', null, 'اعلانی وجود ندارد.'))); return; }
      var all = h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { S.api.post('/api/notifications/read-all', {}).then(load).catch(function (e) { S.ui.toast(e.message, { type: 'error' }); }); } }, 'علامت‌گذاری همه به‌عنوان خوانده‌شده');
      var list = h('div', { class: 'stack' }, res.items.map(function (n) {
        var open = function (ev) { ev.preventDefault(); S.api.post('/api/notifications/' + encodeURIComponent(n.id) + '/read', {}).catch(function () {}).then(function () { if (n.link && n.link.charAt(0) === '/' && n.link.charAt(1) !== '/') location.href = n.link; else load(); }); };
        return h('a', { class: 'card', href: n.link || '#', onclick: open, style: 'display:block;text-decoration:none;color:inherit;' + (n.read ? '' : 'border-inline-start:4px solid var(--primary,#0b4a5a)') },
          h('b', null, n.title), n.body ? h('p', { class: 'small' }, n.body) : null, h('p', { class: 'small muted' }, S.fmt.date(n.createdAt, true)));
      }));
      root.replaceChildren(all, list);
    }).catch(function (e) { root.replaceChildren(S.ui.error(e, load)); });
  }
  S.ready.then(function () { if (S.auth.requireLogin()) return; load(); });
})();
