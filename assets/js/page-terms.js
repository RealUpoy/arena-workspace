(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var $ = function (id) { return document.getElementById(id); };
  var root = $('od-root');
  function load() {
    root.setAttribute('aria-busy', 'true');
    S.ui.breadcrumb($('breadcrumb'), [{ label: 'خانه', href: '/' }, { label: 'قوانین و مقررات' }]);
    S.api.get('/api/pages/terms').then(function (p) {
      root.setAttribute('aria-busy', 'false'); $('od-sub').textContent = 'آخرین به‌روزرسانی: ' + S.fmt.date(p.updatedAt);
      var box = h('article', { class: 'card prose', style: 'max-width:820px;line-height:2' }); box.appendChild(S.richtext.render(p.blocks)); root.replaceChildren(box);
    }).catch(function (e) { root.replaceChildren(S.ui.error(e, load)); });
  }
  S.ready.then(load);
})();
