
(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var A = (S.admin = { tabs: {}, state: {}, cur: null });
  var NAV = ['overview', 'products', 'orders', 'users', 'tickets', 'wallet', 'gateways', 'payments', 'coupons', 'notifications', 'terms', 'audit', 'categories', 'settings'];
  var seq = 0;
  var fid = 0;
  var mid = 0;

  A.register = function (def) { A.tabs[def.id] = def; };
  A.nextSeq = function () { return ++seq; };

  /* ---------- ابزارها ---------- */
  A.toInt = function (v) {
    var t = S.fmt.digits(String(v === null || v === undefined ? '' : v)).replace(/[\s,٬،]/g, '');
    return /^\d+$/.test(t) ? Number(t) : NaN;
  };
  A.fail = function (err) {
    if (err && err.status === 401) { S.auth.requireLogin(); return; }
    S.ui.toast((err && err.message) || 'خطای نامشخص.', { type: 'error' });
  };
  A.loading = function (rows) {
    var out = [];
    for (var i = 0; i < (rows || 4); i++) out.push(h('div', { class: 'skeleton', style: 'height:46px;margin-bottom:8px;border-radius:10px' }));
    return h('div', { 'aria-hidden': 'true' }, out);
  };
  A.stat = function (label, value, sub, cls) {
    return h('div', { class: 'stat-card' + (cls ? ' ' + cls : '') }, h('span', { class: 'label' }, label), h('span', { class: 'value' }, value), sub ? h('span', { class: 'sub' }, sub) : null);
  };

  A.modal = function (o) {
    var id = 'am' + (++mid);
    var dlg = h('dialog', { class: 'dialog' + (o.wide ? ' dialog-wide' : ''), 'aria-labelledby': id });
    dlg.appendChild(h('div', { class: 'dialog-head' }, h('h2', { id: id }, o.title),
      h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'بستن', onclick: function () { dlg.close('x'); } }, S.icon('x'))));
    dlg.appendChild(o.content);
    dlg.addEventListener('close', function () { dlg.remove(); if (o.onClose) o.onClose(dlg.returnValue); });
    if (o.backdropClose !== false) dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close('backdrop'); });
    document.body.appendChild(dlg);
    dlg.showModal();
    return { el: dlg, close: function (v) { dlg.close(v || 'x'); } };
  };

  A.field = function (o) {
    var id = 'af' + (++fid);
    var input;
    var describe = id + 'e' + (o.hint ? ' ' + id + 'h' : '');
    if (o.options) {
      input = h('select', { class: 'select', id: id, name: o.name, 'aria-describedby': describe },
        o.options.map(function (op) { return h('option', { value: op.value }, op.label); }));
      input.value = o.value === undefined || o.value === null ? '' : String(o.value);
    } else if (o.textarea) {
      input = h('textarea', { class: 'textarea', id: id, name: o.name, rows: o.rows || 3, maxlength: o.maxlength || null, 'aria-describedby': describe }, o.value || '');
    } else {
      input = h('input', Object.assign({ class: 'input' + (o.ltr ? ' input-ltr' : ''), id: id, name: o.name, type: o.type || 'text', 'aria-describedby': describe, autocomplete: 'off' }, o.attrs || {}));
      input.value = o.value === undefined || o.value === null ? '' : String(o.value);
    }
    var el = h('div', { class: 'field' + (o.full ? ' full' : '') },
      h('label', { for: id }, o.label, o.required ? h('span', { class: 'req', 'aria-hidden': 'true' }, '*') : null),
      input,
      o.hint ? h('p', { class: 'field-hint', id: id + 'h' }, o.hint) : null,
      h('p', { class: 'field-error', id: id + 'e', 'data-error-for': o.name, role: 'alert' }));
    input.addEventListener('input', function () {
      if (input.hasAttribute('aria-invalid')) { input.removeAttribute('aria-invalid'); var e = $(id + 'e'); if (e) e.textContent = ''; }
    });
    return { el: el, input: input };
  };

  A.table = function (cols, rows, o) {
    o = o || {};
    var head = h('tr', null, cols.map(function (c) {
      var th = h('th', { scope: 'col', class: c.cls || null, 'aria-sort': c.key && o.sort && o.sort.key === c.key ? (o.sort.dir === 'asc' ? 'ascending' : 'descending') : null });
      if (c.key && o.onSort) th.appendChild(h('button', { class: 'sort-btn', type: 'button', onclick: function () { o.onSort(c.key); } }, c.label));
      else th.appendChild(document.createTextNode(c.label));
      return th;
    }));
    var body = rows.map(function (r) {
      return h('tr', null, cols.map(function (c) { return h('td', { class: c.cls || null }, c.render(r)); }));
    });
    return h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, o.caption ? h('caption', { class: 'sr-only' }, o.caption) : null, h('thead', null, head), h('tbody', null, body)));
  };

  A.pager = function (tab, page, pages) {
    var nodes = S.ui.pagination(page, pages,
      function (p) { return '/admin.html?tab=' + tab + (p > 1 ? '&page=' + p : ''); },
      function (p) { A.go(tab, p); });
    return h('nav', { class: 'pagination', 'aria-label': 'صفحه‌بندی' }, nodes);
  };
  A.empty = function (icon, title, text) { return S.ui.state({ icon: icon, title: title, text: text }); };
  A.debounce = S.util.debounce;

  function allowedTabs() {
    var role = S.auth.user.role;
    return NAV.filter(function (id) { var t = A.tabs[id]; return t && (!t.roles || t.roles.indexOf(role) !== -1); });
  }
  function parse() {
    var q = S.util.params();
    var page = parseInt(S.fmt.digits(q.get('page') || '1'), 10);
    return { tab: q.get('tab') || 'overview', page: Number.isInteger(page) && page > 0 ? page : 1 };
  }
  function urlFor(tab, page) { return '/admin.html?tab=' + tab + (page > 1 ? '&page=' + page : ''); }

  function buildNav(active) {
    var nav = $('admin-nav');
    nav.replaceChildren.apply(nav, allowedTabs().map(function (id) {
      var t = A.tabs[id];
      var a = h('a', { href: urlFor(id, 1), 'aria-current': id === active ? 'page' : null }, S.icon(t.icon), h('span', null, t.title));
      a.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault(); A.go(id, 1);
      });
      return a;
    }));
  }

  function show(tab, page, focus) {
    var tabs = allowedTabs();
    if (tabs.indexOf(tab) === -1) { tab = 'overview'; page = 1; if (location.search !== '?tab=overview') history.replaceState(null, '', urlFor(tab, 1)); }
    var def = A.tabs[tab];
    A.cur = { tab: tab, page: page };
    buildNav(tab);
    $('admin-title').textContent = def.title;
    document.title = def.title + ' — پنل مدیریت';
    var host = $('admin-root');
    host.replaceChildren();
    def.render(host, { page: page, go: function (p) { A.go(tab, p); }, reload: function () { show(tab, A.cur.page); } });
    if (focus) $('admin-title').focus({ preventScroll: true });
  }
  A.go = function (tab, page, replace) {
    page = page || 1;
    history[replace ? 'replaceState' : 'pushState'](null, '', urlFor(tab, page));
    show(tab, page, true);
    window.scrollTo({ top: 0 });
  };
  A.reload = function () { if (A.cur) show(A.cur.tab, A.cur.page); };

  A.start = function () { S.ready.then(boot); };
  function boot() {
    if (S.auth.requireRole(['owner', 'admin'])) return;
    var u = S.auth.user;
    $('admin-who').textContent = u.name + ' — ' + S.labels.role[u.role];
    var tb = $('admin-theme');
    function themeIcon() {
      var dark = document.documentElement.getAttribute('data-theme') === 'dark';
      tb.replaceChildren(S.icon(dark ? 'sun' : 'moon'));
      tb.setAttribute('aria-label', dark ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک');
    }
    tb.addEventListener('click', function () { S.setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); themeIcon(); });
    themeIcon();
    $('admin-logout').addEventListener('click', function () {
      S.auth.logout().then(function () { location.href = '/'; }).catch(A.fail);
    });
    window.addEventListener('popstate', function () { var p = parse(); show(p.tab, p.page, false); });
    var p0 = parse();
    show(p0.tab, p0.page, false);
  }
})();
