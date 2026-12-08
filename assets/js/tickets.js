(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var root = $('od-root');
  var pager = $('od-pagination');
  var meta = { categories: {}, statuses: {} };
  var BADGE = { open: 'badge-info', pending: 'badge-warning', answered: 'badge-success', closed: 'badge-muted' };
  var seq = 0;

  function setTitle(t) { $('od-title').textContent = t; document.title = t + ' — ' + ((S.state.settings && S.state.settings.storeName) || 'فروشگاه نمونه'); }
  function badge(st) { return h('span', { class: 'badge ' + (BADGE[st] || 'badge-muted') }, meta.statuses[st] || st); }
  function err(e) { root.replaceChildren(S.ui.error(e, route)); }

  function newForm() {
    var cat = h('select', { class: 'select', id: 'tk-cat', name: 'category' }, Object.keys(meta.categories).map(function (k) { return h('option', { value: k }, meta.categories[k]); }));
    var form = h('form', { class: 'card stack', novalidate: '', style: 'margin-bottom:20px' },
      h('h2', { class: 'card-title' }, 'ثبت تیکت جدید'),
      h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: '' }),
      h('div', { class: 'field' }, h('label', { for: 'tk-subject' }, 'موضوع'), h('input', { class: 'input', id: 'tk-subject', name: 'subject', maxlength: '120' }), h('p', { class: 'field-error', 'data-error-for': 'subject' })),
      h('div', { class: 'field' }, h('label', { for: 'tk-cat' }, 'دسته'), cat),
      h('div', { class: 'field' }, h('label', { for: 'tk-msg' }, 'پیام'), h('textarea', { class: 'textarea', id: 'tk-msg', name: 'message', rows: '5', maxlength: '4000' }), h('p', { class: 'field-error', 'data-error-for': 'message' })),
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'ارسال تیکت'));
    form.addEventListener('submit', function (e) {
      e.preventDefault(); S.forms.clear(form);
      var btn = form.querySelector('button[type=submit]'); S.util.setLoading(btn, true);
      S.api.post('/api/tickets', { subject: form.elements.subject.value, category: form.elements.category.value, message: form.elements.message.value }).then(function (r) {
        S.ui.toast('تیکت ثبت شد.', { type: 'success' }); location.href = '/tickets.html?id=' + encodeURIComponent(r.ticket.id);
      }).catch(function (er) { S.util.setLoading(btn, false); if (er && er.details && er.details.body) er.details.message = er.details.body; if (!S.forms.show(form, er)) S.ui.toast(er.message, { type: 'error' }); });
    });
    return form;
  }

  function loadList() {
    var id = ++seq; setTitle('تیکت‌های من');
    S.ui.breadcrumb($('breadcrumb'), [{ label: 'خانه', href: '/' }, { label: 'تیکت‌های من' }]);
    root.setAttribute('aria-busy', 'true'); pager.replaceChildren();
    Promise.all([S.api.get('/api/tickets/meta'), S.api.get('/api/tickets', { page: S.util.params().get('page') || 1, limit: 10 })]).then(function (r) {
      if (id !== seq) return; meta = r[0]; var res = r[1];
      root.setAttribute('aria-busy', 'false');
      $('od-sub').textContent = res.total ? S.fmt.num(res.total) + ' تیکت' + (res.unread ? ' — ' + S.fmt.num(res.unread) + ' پاسخ جدید' : '') : '';
      var list = res.items.length ? h('div', { class: 'stack' }, res.items.map(function (t) {
        return h('a', { class: 'card', href: '/tickets.html?id=' + encodeURIComponent(t.id), style: 'display:flex;justify-content:space-between;gap:12px;align-items:center;text-decoration:none;color:inherit' },
          h('div', null, h('b', null, t.subject), h('p', { class: 'small muted' }, (meta.categories[t.category] || '') + ' — ' + S.fmt.date(t.updatedAt, true))),
          h('div', { class: 'row', style: 'gap:8px' }, t.unread ? h('span', { class: 'badge badge-danger' }, 'پاسخ جدید') : null, badge(t.status)));
      })) : h('div', { class: 'state' }, h('p', null, 'هنوز تیکتی ثبت نکرده‌اید.'));
      root.replaceChildren(newForm(), list);
    }).catch(err);
  }

  function loadDetail(tid) {
    var id = ++seq;
    root.setAttribute('aria-busy', 'true'); pager.replaceChildren();
    Promise.all([S.api.get('/api/tickets/meta'), S.api.get('/api/tickets/' + encodeURIComponent(tid))]).then(function (r) {
      if (id !== seq) return; meta = r[0]; var t = r[1].ticket;
      setTitle(t.subject); $('od-sub').textContent = (meta.categories[t.category] || '') + ' — ';
      $('od-sub').append(badge(t.status));
      S.ui.breadcrumb($('breadcrumb'), [{ label: 'خانه', href: '/' }, { label: 'تیکت‌های من', href: '/tickets.html' }, { label: 'تیکت' }]);
      root.setAttribute('aria-busy', 'false');
      var thread = h('div', { class: 'stack', role: 'log', 'aria-label': 'گفتگو' }, t.messages.map(function (m) {
        var mine = m.from === 'user';
        return h('div', { class: 'card', style: 'max-width:760px;' + (mine ? '' : 'background:var(--surface-2,#f1f5f9)') },
          h('p', { class: 'small muted' }, (mine ? 'شما' : 'پشتیبانی') + ' — ' + S.fmt.date(m.at, true)),
          h('p', { style: 'white-space:pre-wrap;overflow-wrap:anywhere' }, m.body)); // متن ساده، نه HTML
      }));
      var parts = [thread];
      if (t.status === 'closed') parts.push(h('p', { class: 'small muted', style: 'margin-top:16px' }, 'این تیکت بسته شده است. برای پیگیری، تیکت جدید ثبت کنید.'));
      else {
        var form = h('form', { class: 'stack', novalidate: '', style: 'margin-top:16px;max-width:760px' },
          h('div', { class: 'form-error', 'data-form-error': '', role: 'alert', tabindex: '-1', hidden: '' }),
          h('div', { class: 'field' }, h('label', { for: 'tk-reply' }, 'پاسخ شما'), h('textarea', { class: 'textarea', id: 'tk-reply', name: 'body', rows: '4', maxlength: '4000' }), h('p', { class: 'field-error', 'data-error-for': 'body' })),
          h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'ارسال پاسخ'), h('button', { class: 'btn btn-outline', type: 'button', id: 'tk-close' }, 'بستن تیکت')));
        form.addEventListener('submit', function (e) {
          e.preventDefault(); S.forms.clear(form); var btn = form.querySelector('button[type=submit]'); S.util.setLoading(btn, true);
          S.api.post('/api/tickets/' + encodeURIComponent(tid) + '/messages', { body: form.elements.body.value }).then(function () { loadDetail(tid); })
            .catch(function (er) { S.util.setLoading(btn, false); if (!S.forms.show(form, er)) S.ui.toast(er.message, { type: 'error' }); });
        });
        form.querySelector('#tk-close').addEventListener('click', function () {
          S.ui.confirm({ title: 'بستن تیکت', message: 'پس از بستن، امکان پاسخ دادن وجود ندارد.', confirmText: 'بستن' }).then(function (y) { if (y) S.api.post('/api/tickets/' + encodeURIComponent(tid) + '/close', {}).then(function () { loadDetail(tid); }).catch(err); });
        });
        parts.push(form);
      }
      root.replaceChildren.apply(root, parts);
    }).catch(err);
  }

  function route() { var tid = S.util.params().get('id'); if (tid) loadDetail(tid); else loadList(); }
  S.ready.then(function () { if (S.auth.requireLogin()) return; route(); });
})();
