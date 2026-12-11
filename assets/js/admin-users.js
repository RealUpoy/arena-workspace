
(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var A = S.admin;
  var LIMIT = 15;
  function st() { return A.state.users || (A.state.users = { search: '', role: '', status: '' }); }

  A.register({ id: 'users', title: 'کاربران', icon: 'users', render: render });

  function render(host, ctx) {
    var s = st();
    var me = S.auth.user;
    var isOwner = me.role === 'owner';
    var token = 0;
    var out = h('div');
    var search = h('input', { class: 'input', type: 'search', placeholder: 'نام، ایمیل یا موبایل…', 'aria-label': 'جستجوی کاربر', maxlength: '80' });
    search.value = s.search;
    var role = h('select', { class: 'select', 'aria-label': 'فیلتر نقش' }, [h('option', { value: '' }, 'همه نقش‌ها')].concat(Object.keys(S.labels.role).map(function (k) { return h('option', { value: k }, S.labels.role[k]); })));
    role.value = s.role;
    var status = h('select', { class: 'select', 'aria-label': 'فیلتر وضعیت حساب' }, [['', 'همه وضعیت‌ها'], ['active', 'فعال'], ['inactive', 'غیرفعال']].map(function (o) { return h('option', { value: o[0] }, o[1]); }));
    status.value = s.status;
    host.append(h('div', { class: 'tbl-toolbar' }, h('div', { class: 'search-box' }, search), isOwner ? role : null, status));
    if (!isOwner) host.append(h('p', { class: 'small muted', style: 'margin-bottom:12px' }, 'به‌عنوان ادمین فقط مشتری‌ها را می‌بینید و می‌توانید حساب آن‌ها را فعال یا غیرفعال کنید.'));
    host.append(out);

    function refresh(reset) { if (reset && ctx.page !== 1) A.go('users', 1, true); else load(); }
    search.addEventListener('input', A.debounce(function () { s.search = search.value.trim(); refresh(true); }, 300));
    role.addEventListener('change', function () { s.role = role.value; refresh(true); });
    status.addEventListener('change', function () { s.status = status.value; refresh(true); });

    function load() {
      var id = ++token;
      out.setAttribute('aria-busy', 'true');
      out.replaceChildren(A.loading(6));
      S.api.get('/api/admin/users', { search: s.search, role: isOwner ? s.role : '', status: s.status, page: ctx.page, limit: LIMIT }).then(function (res) {
        if (id !== token) return;
        out.setAttribute('aria-busy', 'false');
        if (res.page !== ctx.page) { ctx.page = res.page; A.cur.page = res.page; history.replaceState(null, '', '/admin.html?tab=users' + (res.page > 1 ? '&page=' + res.page : '')); }
        draw(res);
      }).catch(function (err) { if (id !== token) return; out.replaceChildren(S.ui.error(err, load)); });
    }

    function draw(res) {
      if (!res.items.length) { out.replaceChildren(A.empty('users', 'کاربری پیدا نشد', 'فیلترها را تغییر دهید.')); return; }
      var cols = [
        { label: 'نام', render: function (u) { return h('div', null, h('b', null, u.name), u.id === me.id ? h('span', { class: 'badge badge-info', style: 'margin-inline-start:6px' }, 'شما') : null); } },
        { label: 'ایمیل', render: function (u) { return h('span', { class: 'ltr' }, u.email); } },
        { label: 'موبایل', render: function (u) { return h('span', { class: 'ltr' }, u.phone || u.contactPhone || '—'); } },
        { label: 'نقش', render: function (u) { return isOwner && u.id !== me.id ? roleSelect(u) : S.ui.statusBadge('role', u.role); } },
        { label: 'وضعیت', render: function (u) {
          var b = h('span', { class: 'badge ' + (u.active ? 'badge-success' : 'badge-danger') }, u.active ? 'فعال' : 'غیرفعال');
          if (u.id === me.id) return b;
          return h('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, b,
            h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: function () { toggle(u); }, 'aria-label': (u.active ? 'غیرفعال‌کردن حساب ' : 'فعال‌کردن حساب ') + u.name }, u.active ? 'غیرفعال کن' : 'فعال کن'));
        } },
        { label: 'تاریخ عضویت', cls: 'num', render: function (u) { return S.fmt.date(u.createdAt); } },
        { label: 'عملیات', render: function (u) { return h('div', { class: 'actions' }, h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { details(u); }, 'aria-label': 'جزئیات ' + u.name }, 'جزئیات')); } }
      ];
      out.replaceChildren(h('p', { class: 'small muted', style: 'margin-bottom:8px' }, S.fmt.num(res.total) + ' کاربر'), A.table(cols, res.items, { caption: 'فهرست کاربران' }), A.pager('users', res.page, res.pages));
    }

    function roleSelect(u) {
      var sel = h('select', { class: 'select', 'aria-label': 'نقش ' + u.name, style: 'min-height:38px;min-width:120px' }, Object.keys(S.labels.role).map(function (k) { return h('option', { value: k }, S.labels.role[k]); }));
      sel.value = u.role;
      sel.addEventListener('change', function () {
        var to = sel.value;
        if (to === u.role) return;
        S.ui.confirm({
          title: 'تغییر نقش کاربر',
          message: 'نقش «' + u.name + '» از «' + S.labels.role[u.role] + '» به «' + S.labels.role[to] + '» تغییر می‌کند و نشست‌های فعال او بسته می‌شود.' + (to === 'owner' ? ' مالک به همه بخش‌ها، از جمله مدیریت نقش‌ها، دسترسی کامل دارد.' : ''),
          confirmText: 'تغییر نقش', danger: to === 'owner' || u.role === 'owner'
        }).then(function (yes) {
          if (!yes) { sel.value = u.role; return; }
          S.api.patch('/api/admin/users/' + encodeURIComponent(u.id) + '/role', { role: to })
            .then(function () { S.ui.toast('نقش کاربر تغییر کرد.', { type: 'success' }); load(); })
            .catch(function (err) { sel.value = u.role; A.fail(err); });
        });
      });
      return sel;
    }

    function toggle(u) {
      function go() {
        S.api.patch('/api/admin/users/' + encodeURIComponent(u.id) + '/status', { active: !u.active })
          .then(function () { S.ui.toast('حساب «' + u.name + '» ' + (u.active ? 'غیرفعال' : 'فعال') + ' شد.', { type: 'success' }); load(); })
          .catch(function (err) { A.fail(err); load(); });
      }
      if (u.active) S.ui.confirm({ title: 'غیرفعال‌کردن حساب', message: '«' + u.name + '» دیگر نمی‌تواند وارد شود و نشست‌های فعالش بسته می‌شود. سفارش‌های قبلی او حفظ می‌شود.', confirmText: 'بله، غیرفعال شود', danger: true }).then(function (yes) { if (yes) go(); });
      else go();
    }

    function securityActions(x, owner) {
      var base = '/api/admin/users/' + encodeURIComponent(x.id);
      function act(label, path, title, msg, danger) {
        return h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () {
          S.ui.confirm({ title: title, message: msg, confirmText: label, danger: !!danger }).then(function (yes) {
            if (!yes) return;
            S.api.post(base + path, {}).then(function (r) {
              S.ui.toast(path === '/recover' ? (r.notified ? 'نشست‌ها بسته شد و به کاربر ایمیل ارسال شد.' : 'نشست‌ها بسته شد (ایمیل ارسال نشد: کاربر ایمیل تأییدشده ندارد).') : path === '/temp-password' ? 'رمز موقت به ایمیل کاربر ارسال شد.' : 'نشست‌های کاربر بسته شد.', { type: 'success' });
            }).catch(A.fail);
          });
        } }, label);
      }
      return h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:16px' },
        act('بستن همه نشست‌ها', '/revoke-sessions', 'بستن نشست‌ها', 'همه نشست‌های فعال «' + x.name + '» بسته می‌شود.', false),
        owner ? act('بازیابی حساب (OTP)', '/recover', 'بازیابی حساب', 'نشست‌ها بسته می‌شود و به کاربر اطلاع داده می‌شود که با کد تأیید وارد شود.', false) : null,
        owner && x.hasPassword ? act('ارسال رمز موقت', '/temp-password', 'رمز موقت', 'رمز موقت فقط به ایمیل تأییدشده کاربر ارسال می‌شود و او باید آن را تغییر دهد. رمز فعلی بی‌اعتبار می‌شود.', true) : null);
    }

    function details(u) {
      var body = h('div', { class: 'dialog-scroll' }, A.loading(4));
      A.modal({ title: 'جزئیات کاربر', content: body });
      S.api.get('/api/admin/users/' + encodeURIComponent(u.id)).then(function (r) {
        var x = r.user;
        body.replaceChildren(h('dl', { class: 'kv' },
          h('dt', null, 'نام'), h('dd', null, x.name),
          h('dt', null, 'ایمیل'), h('dd', { class: 'ltr' }, x.email),
          h('dt', null, 'موبایل'), h('dd', { class: 'ltr' }, x.phone || x.contactPhone || '—'),
          h('dt', null, 'شهر'), h('dd', null, x.city || '—'),
          h('dt', null, 'آدرس'), h('dd', null, x.address || '—'),
          h('dt', null, 'کد پستی'), h('dd', { class: 'ltr' }, x.postalCode || '—'),
          h('dt', null, 'نقش'), h('dd', null, S.ui.statusBadge('role', x.role)),
          h('dt', null, 'وضعیت حساب'), h('dd', null, x.active ? 'فعال' : 'غیرفعال'),
          h('dt', null, 'تاریخ عضویت'), h('dd', null, S.fmt.date(x.createdAt, true)),
          h('dt', null, 'آخرین ورود'), h('dd', null, x.lastLoginAt ? S.fmt.date(x.lastLoginAt, true) : '—'),
          h('dt', null, 'تعداد سفارش‌ها'), h('dd', null, S.fmt.num(r.orderCount)),
          h('dt', null, 'جمع سفارش‌های غیرلغوشده'), h('dd', null, S.fmt.price(r.totalOrdered)),
          h('dt', null, 'تأیید موبایل / ایمیل'), h('dd', null, (x.phoneVerified ? 'موبایل تأییدشده' : 'موبایل تأییدنشده') + ' — ' + (x.emailVerified ? 'ایمیل تأییدشده' : 'ایمیل تأییدنشده')),
          h('dt', null, 'نشست‌های فعال'), h('dd', null, S.fmt.num(r.activeSessions)),
          r.wallet ? h('dt', null, 'کیف پول') : null, r.wallet ? h('dd', null, S.fmt.price(r.wallet.balance) + (r.wallet.held ? ' (رزرو: ' + S.fmt.price(r.wallet.held) + ')' : '') + (r.wallet.recent.length ? ' — آخرین تراکنش‌ها: ' + r.wallet.recent.map(function (e) { return e.ref + ' ' + (e.availableDelta || e.heldDelta); }).join('، ') : '')) : null,
          h('dt', null, 'آخرین سفارش‌ها'), h('dd', null, (r.recentOrders || []).length ? r.recentOrders.map(function (o) { return S.fmt.date(o.createdAt) + ' — ' + S.fmt.price(o.total); }).join('، ') : '—'),
          h('dt', null, 'فعالیت اخیر'), h('dd', null, (r.recentActivity || []).length ? r.recentActivity.map(function (e) { return S.fmt.date(e.at, true) + ': ' + e.action; }).join(' | ') : '—')),
          securityActions(x, isOwner));
      }).catch(function (err) { body.replaceChildren(S.ui.error(err)); });
    }
    load();
  }
})();
