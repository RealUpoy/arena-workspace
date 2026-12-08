(function () {
  'use strict';
  var S = window.Shop;
  var h = S.h;
  var $ = function (id) { return document.getElementById(id); };
  var LIMIT = 12;
  var SORTS = { newest: 'جدیدترین', popular: 'پرفروش‌ترین', price_asc: 'ارزان‌ترین', price_desc: 'گران‌ترین', discount: 'بیشترین تخفیف' };
  var state = parseState();
  var seq = 0;
  var ready = false;
  var firstLoad = true;
  var sheetOpener = null;

  function parseState() {
    var q = new URLSearchParams(location.search);
    function num(k) {
      var v = S.fmt.digits(q.get(k) || '').trim();
      if (!/^\d{1,12}$/.test(v)) return '';
      return String(Number(v));
    }
    var flag = function (k) { return q.get(k) === '1' || q.get(k) === 'true'; };
    var page = parseInt(S.fmt.digits(q.get('page') || '1'), 10);
    return {
      search: (q.get('search') || '').trim().slice(0, 80),
      category: (q.get('category') || '').slice(0, 64),
      minPrice: num('minPrice'), maxPrice: num('maxPrice'),
      sort: SORTS[q.get('sort')] ? q.get('sort') : 'newest',
      discounted: flag('discounted'), featured: flag('featured'), inStock: flag('inStock'),
      page: Number.isInteger(page) && page > 0 ? page : 1
    };
  }
  function toQuery(st) {
    var u = new URLSearchParams();
    if (st.search) u.set('search', st.search);
    if (st.category) u.set('category', st.category);
    if (st.minPrice) u.set('minPrice', st.minPrice);
    if (st.maxPrice) u.set('maxPrice', st.maxPrice);
    if (st.sort !== 'newest') u.set('sort', st.sort);
    if (st.discounted) u.set('discounted', '1');
    if (st.featured) u.set('featured', '1');
    if (st.inStock) u.set('inStock', '1');
    if (st.page > 1) u.set('page', String(st.page));
    return u.toString();
  }
  function urlFor(st) { var q = toQuery(st); return '/products.html' + (q ? '?' + q : ''); }
  function copy(st, patch) { var o = {}; Object.keys(st).forEach(function (k) { o[k] = st[k]; }); Object.keys(patch || {}).forEach(function (k) { o[k] = patch[k]; }); return o; }

  function go(next, opts) {
    opts = opts || {};
    state = next;
    var url = urlFor(state);
    if (url !== location.pathname + location.search) history[opts.replace ? 'replaceState' : 'pushState'](null, '', url);
    syncForm();
    updateHeading();
    renderChips();
    load(opts.focus);
  }

  function findCategory(slug) {
    var cats = S.state.categories;
    for (var i = 0; i < cats.length; i++) if (cats[i].slug === slug || cats[i].id === slug) return cats[i];
    return null;
  }
  function buildCategoryFilters() {
    var host = $('filter-cats');
    var rows = [h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'category', value: '' }), h('span', null, 'همه دسته‌ها'))];
    S.state.categories.forEach(function (c) {
      rows.push(h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'category', value: c.slug }), h('span', null, c.name), h('span', { class: 'count' }, S.fmt.num(c.productCount))));
    });
    host.replaceChildren.apply(host, rows);
    syncForm();
  }

  function syncForm() {
    var f = $('filter-form');
    var cv = state.category;
    var known = findCategory(cv);
    Array.prototype.forEach.call(f.querySelectorAll('input[name="category"]'), function (r) { r.checked = (known ? known.slug : '') === r.value; });
    if (document.activeElement !== f.elements.minPrice) f.elements.minPrice.value = state.minPrice;
    if (document.activeElement !== f.elements.maxPrice) f.elements.maxPrice.value = state.maxPrice;
    f.elements.inStock.checked = state.inStock;
    f.elements.discounted.checked = state.discounted;
    f.elements.featured.checked = state.featured;
    $('sort').value = state.sort;
    var hs = $('hdr-search');
    if (hs && document.activeElement !== hs) hs.value = state.search;
  }

  function priceError(msg) {
    var el = $('price-err');
    el.textContent = msg || '';
    ['f-min', 'f-max'].forEach(function (id) { if (msg) $(id).setAttribute('aria-invalid', 'true'); else $(id).removeAttribute('aria-invalid'); });
  }

  function applyFromForm() {
    var f = $('filter-form');
    var min = S.fmt.digits(f.elements.minPrice.value).replace(/[,\s٬]/g, '');
    var max = S.fmt.digits(f.elements.maxPrice.value).replace(/[,\s٬]/g, '');
    if ((min && !/^\d{1,12}$/.test(min)) || (max && !/^\d{1,12}$/.test(max))) { priceError('قیمت را فقط با عدد وارد کنید.'); return; }
    if (min && max && Number(min) > Number(max)) { priceError('حداقل قیمت نباید از حداکثر بیشتر باشد.'); return; }
    priceError('');
    var checked = f.querySelector('input[name="category"]:checked');
    go(copy(state, {
      category: checked ? checked.value : '', minPrice: min ? String(Number(min)) : '', maxPrice: max ? String(Number(max)) : '',
      inStock: f.elements.inStock.checked, discounted: f.elements.discounted.checked, featured: f.elements.featured.checked, page: 1
    }));
  }

  function unknownCategory() { return ready && !!state.category && S.state.categories.length > 0 && !findCategory(state.category); }
  function updateHeading() {
    var cat = findCategory(state.category);
    var store = (S.state.settings && S.state.settings.storeName) || 'فروشگاه نمونه';
    var title = 'همه محصولات';
    if (state.search) title = 'نتایج جستجو برای «' + state.search + '»';
    else if (unknownCategory()) title = 'دسته‌بندی پیدا نشد';
    else if (cat) title = cat.name;
    else if (state.discounted) title = 'محصولات تخفیف‌دار';
    else if (state.featured) title = 'محصولات ویژه';
    $('page-title').textContent = title;
    document.title = title + ' — ' + store;
    var crumbs = [{ label: 'خانه', href: '/' }, { label: 'محصولات', href: '/products.html' }];
    if (cat) crumbs.push({ label: cat.name, href: S.url.category(cat.slug) });
    if (state.search) crumbs.push({ label: 'جستجو' });
    if (crumbs.length === 2) crumbs[1].href = null;
    S.ui.breadcrumb($('breadcrumb'), crumbs);
  }

  function activeFilters() {
    var list = [];
    var cat = findCategory(state.category);
    if (state.search) list.push({ label: 'جستجو: «' + state.search + '»', clear: { search: '' }, isSearch: true });
    if (state.category) list.push({ label: 'دسته: ' + (cat ? cat.name : state.category), clear: { category: '' } });
    if (state.minPrice || state.maxPrice) {
      var l = 'قیمت: ';
      if (state.minPrice && state.maxPrice) l += 'از ' + S.fmt.num(state.minPrice) + ' تا ' + S.fmt.num(state.maxPrice);
      else if (state.minPrice) l += 'از ' + S.fmt.num(state.minPrice);
      else l += 'تا ' + S.fmt.num(state.maxPrice);
      list.push({ label: l + ' تومان', clear: { minPrice: '', maxPrice: '' } });
    }
    if (state.inStock) list.push({ label: 'فقط موجود', clear: { inStock: false } });
    if (state.discounted) list.push({ label: 'فقط تخفیف‌دار', clear: { discounted: false } });
    if (state.featured) list.push({ label: 'فقط ویژه', clear: { featured: false } });
    return list;
  }
  function renderChips() {
    var list = activeFilters();
    var host = $('active-chips');
    var nodes = list.map(function (f) {
      return h('span', { class: 'chip' }, f.label,
        h('button', { type: 'button', 'aria-label': 'حذف فیلتر ' + f.label, onclick: function () { go(copy(state, Object.assign({ page: 1 }, f.clear)), { focus: true }); } }, S.icon('x')));
    });
    var filterCount = list.filter(function (f) { return !f.isSearch; }).length;
    if (filterCount > 1 || (list.length > 1)) {
      nodes.push(h('button', { class: 'clear-all', type: 'button', onclick: function () { go(copy(state, { search: '', category: '', minPrice: '', maxPrice: '', inStock: false, discounted: false, featured: false, page: 1 }), { focus: true }); } }, 'حذف همه'));
    }
    host.replaceChildren.apply(host, nodes);
    var badge = $('filters-count');
    badge.hidden = filterCount === 0;
    badge.textContent = S.fmt.num(filterCount);
  }

  function showSkeleton() {
    var grid = $('results');
    grid.setAttribute('aria-busy', 'true');
    grid.replaceChildren.apply(grid, S.ui.skeletonCards(6));
  }
  function load(focusHeading) {
    var id = ++seq;
    showSkeleton();
    $('pagination').replaceChildren();
    S.api.get('/api/products', {
      search: state.search, category: state.category, minPrice: state.minPrice, maxPrice: state.maxPrice, sort: state.sort,
      discounted: state.discounted, featured: state.featured, inStock: state.inStock, page: state.page, limit: LIMIT
    }).then(function (res) {
      if (id !== seq) return; // پاسخ قدیمی نادیده گرفته می‌شود
      if (res.page !== state.page) { state.page = res.page; history.replaceState(null, '', urlFor(state)); }
      render(res);
      if (focusHeading) { var t = $('page-title'); t.focus({ preventScroll: true }); t.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      firstLoad = false;
    }).catch(function (err) {
      if (id !== seq) return;
      var grid = $('results');
      grid.setAttribute('aria-busy', 'false');
      grid.replaceChildren(S.ui.error(err, function () { load(false); }));
      $('result-count').textContent = '';
    });
  }
  function render(res) {
    var grid = $('results');
    grid.setAttribute('aria-busy', 'false');
    $('result-count').textContent = res.total ? S.fmt.num(res.total) + ' محصول یافت شد' + (res.pages > 1 ? ' — صفحه ' + S.fmt.num(res.page) + ' از ' + S.fmt.num(res.pages) : '') : 'محصولی یافت نشد';
    if (!res.items.length) {
      var unknown = unknownCategory();
      var hasFilters = activeFilters().length > 0;
      var actions = [];
      if (hasFilters) actions.push(h('button', { class: 'btn btn-primary', type: 'button', onclick: function () { go(copy(state, { search: '', category: '', minPrice: '', maxPrice: '', inStock: false, discounted: false, featured: false, page: 1 }), { focus: true }); } }, 'حذف همه فیلترها'));
      actions.push(h('a', { class: 'btn btn-outline', href: '/' }, 'بازگشت به صفحه اصلی'));
      grid.replaceChildren(S.ui.state({
        icon: unknown ? 'alert-circle' : 'search',
        title: unknown ? 'این دسته‌بندی وجود ندارد' : 'محصولی با این شرایط پیدا نشد',
        text: unknown ? 'ممکن است آدرس را اشتباه وارد کرده باشید. از منوی دسته‌بندی‌ها استفاده کنید.' : 'فیلترها را کم کنید یا عبارت دیگری را جستجو کنید.',
        actions: actions
      }));
      $('pagination').replaceChildren();
      return;
    }
    grid.replaceChildren.apply(grid, res.items.map(S.ui.productCard));
    var pg = $('pagination');
    pg.replaceChildren.apply(pg, S.ui.pagination(res.page, res.pages,
      function (p) { return urlFor(copy(state, { page: p })); },
      function (p) { go(copy(state, { page: p }), { focus: true }); }));
  }

  function sheetOpen() { return $('filters').classList.contains('is-open'); }
  function openSheet() {
    sheetOpener = document.activeElement;
    $('filters').classList.add('is-open');
    $('filters-overlay').hidden = false;
    $('filters-toggle').setAttribute('aria-expanded', 'true');
    document.body.classList.add('nav-open');
    $('filters-close').focus();
  }
  function closeSheet() {
    if (!sheetOpen()) return;
    $('filters').classList.remove('is-open');
    $('filters-overlay').hidden = true;
    $('filters-toggle').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('nav-open');
    if (sheetOpener && document.contains(sheetOpener)) sheetOpener.focus();
  }

  function bind() {
    var f = $('filter-form');
    f.addEventListener('submit', function (e) { e.preventDefault(); applyFromForm(); });
    f.addEventListener('change', function (e) {
      if (e.target.name === 'minPrice' || e.target.name === 'maxPrice') return; // قیمت با Enter/دکمه یا خروج از فیلد اعمال می‌شود
      applyFromForm();
    });
    ['f-min', 'f-max'].forEach(function (id) {
      $(id).addEventListener('change', applyFromForm);
      $(id).addEventListener('input', function () { if ($(id).hasAttribute('aria-invalid')) priceError(''); });
    });
    $('sort').addEventListener('change', function () { go(copy(state, { sort: $('sort').value, page: 1 })); });
    $('filters-reset').addEventListener('click', function () { go(copy(state, { category: '', minPrice: '', maxPrice: '', inStock: false, discounted: false, featured: false, page: 1 })); priceError(''); });
    $('filters-toggle').addEventListener('click', openSheet);
    $('filters-close').addEventListener('click', closeSheet);
    $('filters-apply').addEventListener('click', closeSheet);
    $('filters-overlay').addEventListener('click', closeSheet);
    document.addEventListener('keydown', function (e) {
      if (!sheetOpen()) return;
      if (e.key === 'Escape') { closeSheet(); return; }
      if (e.key === 'Tab') {
        var els = Array.prototype.slice.call($('filters').querySelectorAll('a,button,input,select')).filter(function (x) { return !x.disabled && x.offsetParent !== null; });
        if (!els.length) return;
        var first = els[0], last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    window.addEventListener('resize', S.util.debounce(function () { if (window.innerWidth > 900) closeSheet(); }, 150));
    window.addEventListener('popstate', function () { state = parseState(); syncForm(); updateHeading(); renderChips(); load(false); });
  }

  bind();
  syncForm();
  updateHeading();
  renderChips();
  load(false);
  S.ready.then(function () {
    ready = true;
    buildCategoryFilters();
    updateHeading();
    renderChips();
    if (unknownCategory()) load(false);
  });
})();
