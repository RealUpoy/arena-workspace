(function () {
  'use strict';
  var S = window.Shop; var h = S.h; var A = S.admin;
  var LIMIT = 15;
  var STATUS = { open: 'باز', pending: 'در حال بررسی', answered: 'پاسخ داده شده', closed: 'بسته' };
  var CATS = { general: 'عمومی', order: 'سفارش', payment: 'پرداخت', account: 'حساب کاربری', other: 'سایر' };
  var PRI = { low: 'کم', normal: 'عادی', high: 'بالا' };
  var BADGE = { open: 'badge-info', pending: 'badge-warning', answered: 'badge-success', closed: 'badge-muted' };
  function st() { return A.state.tickets || (A.state.tickets = { search: '', status: '', category: '', unread: false }); }
  function opts(map, all) { return [h('option', { value: '' }, all)].concat(Object.keys(map).map(function (k) { return h('option', { value: k }, map[k]); })); }

  A.register({ id: 'tickets', title: 'تیکت‌ها', icon: 'headphones', render: render });

  function render(host, ctx) {
    var s = st(); var token = 0; var out = h('div');
    var search = h('input', { class: 'input', type: 'search', placeholder: 'موضوع، نام، ایمیل یا شناسه…', 'aria-label': 'جستجوی تیکت', maxlength: '80' }); search.value = s.search;
    var status = h('select', { class: 'select', 'aria-label': 'فیلتر وضعیت' }, opts(STATUS, 'همه وضعیت‌ها')); status.value = s.status;
    var cat = h('select', { class: 'select', 'aria-label': 'فیلتر دسته' }, opts(CATS, 'همه دسته‌ها')); cat.value = s.category;
    var unread = h('input', { type: 'checkbox', id: 'tk-unread' }); unread.checked = s.unread;
    host.append(h('div', { class: 'tbl-toolbar' }, h('div', { class: 'search-box' }, search), status, cat, h('label', { for: 'tk-unread', class: 'row', style: 'gap:6px' }, unread, 'فقط خوانده‌نشده')), out);
    function refresh(reset) { if (reset && ctx.page !== 1) A.go('tickets', 1, true); else load(); }
    search.addEventListener('input', A.debounce(function () { s.search = search.value.trim(); refresh(true); }, 300));
    status.addEventListener('change', function () { s.status = status.value; refresh(true); });
    cat.addEventListener('change', function () { s.category = cat.value; refresh(true); });
    unread.addEventListener('change', function () { s.unread = unread.checked; refresh(true); });

    function load() {
      var id = ++token; out.replaceChildren(A.loading(5));
      S.api.get('/api/admin/tickets', { search: s.search, status: s.status, category: s.category, unread: s.unread ? '1' : '', page: ctx.page, limit: LIMIT }).then(function (res) {
        if (id !== token) return;
        if (!res.items.length) { out.replaceChildren(A.empty('users', 'تیکتی پیدا نشد', 'فیلترها را تغییر دهید.')); return; }
        var cols = [
          { label: 'موضوع', render: function (t) { return h('div', null, t.unread ? h('span', { class: 'badge badge-danger', style: 'margin-inline-end:6px' }, 'جدید') : null, h('b', null, t.subject)); } },
          { label: 'کاربر', render: function (t) { return t.user ? t.user.name || t.user.email || t.user.phone : '—'; } },
          { label: 'دسته', render: function (t) { return CATS[t.category] || t.category; } },
          { label: 'اولویت', render: function (t) { return PRI[t.priority] || t.priority; } },
          { label: 'وضعیت', render: function (t) { return h('span', { class: 'badge ' + (BADGE[t.status] || 'badge-muted') }, STATUS[t.status]); } },
          { label: 'آخرین بروزرسانی', cls: 'num', render: function (t) { return S.fmt.date(t.updatedAt, true); } },
          { label: 'عملیات', render: function (t) { return h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () { openTicket(t.id); } }, 'مشاهده و پاسخ'); } }
        ];
        out.replaceChildren(h('p', { class: 'small muted', style: 'margin-bottom:8px' }, S.fmt.num(res.total) + ' تیکت' + (res.unreadTotal ? ' — ' + S.fmt.num(res.unreadTotal) + ' خوانده‌نشده' : '')), A.table(cols, res.items, { caption: 'فهرست تیکت‌ها' }), A.pager('tickets', res.page, res.pages));
      }).catch(function (err) { if (id !== token) return; out.replaceChildren(S.ui.error(err, load)); });
    }

    function openTicket(tid) {
      var body = h('div', { class: 'dialog-scroll' }, A.loading(4));
      A.modal({ title: 'تیکت', content: body, onClose: load });
      function draw() {
        S.api.get('/api/admin/tickets/' + encodeURIComponent(tid)).then(function (r) {
          var t = r.ticket;
          var stSel = h('select', { class: 'select', 'aria-label': 'وضعیت' }, opts(STATUS, '').slice(1)); stSel.value = t.status;
          var priSel = h('select', { class: 'select', 'aria-label': 'اولویت' }, opts(PRI, '').slice(1)); priSel.value = t.priority;
          var catSel = h('select', { class: 'select', 'aria-label': 'دسته' }, opts(CATS, '').slice(1)); catSel.value = t.category;
          var save = h('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: function () {
            S.api.patch('/api/admin/tickets/' + encodeURIComponent(tid), { status: stSel.value, priority: priSel.value, category: catSel.value }).then(function () { S.ui.toast('ذخیره شد.', { type: 'success' }); draw(); }).catch(A.fail);
          } }, 'ذخیره وضعیت/اولویت/دسته');
          var ta = h('textarea', { class: 'textarea', rows: '4', maxlength: '4000', 'aria-label': 'پاسخ', placeholder: 'پاسخ به کاربر…' });
          var send = h('button', { class: 'btn btn-primary', type: 'button', onclick: function () {
            S.util.setLoading(send, true);
            S.api.post('/api/admin/tickets/' + encodeURIComponent(tid) + '/reply', { body: ta.value }).then(draw).catch(function (e) { S.util.setLoading(send, false); A.fail(e); });
          } }, 'ارسال پاسخ');
          body.replaceChildren(
            h('p', null, h('b', null, t.subject), ' — ', t.user ? (t.user.name || '') + ' ' + (t.user.email || '') + ' ' + (t.user.phone || '') : ''),
            h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin:8px 0' }, stSel, priSel, catSel, save),
            h('div', { class: 'stack' }, t.messages.map(function (m) {
              return h('div', { class: 'card' }, h('p', { class: 'small muted' }, (m.from === 'user' ? 'کاربر' : 'پشتیبانی') + ' — ' + S.fmt.date(m.at, true)), h('p', { style: 'white-space:pre-wrap;overflow-wrap:anywhere' }, m.body));
            })),
            h('div', { class: 'stack', style: 'margin-top:12px' }, ta, send));
        }).catch(function (err) { body.replaceChildren(S.ui.error(err)); });
      }
      draw();
    }
    load();
    var qid = S.util.params().get('id'); if (qid && !s._opened) { s._opened = true; openTicket(qid); }
  }
})();
