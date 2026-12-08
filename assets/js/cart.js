(function () {
  'use strict';
  var S = (window.Shop = window.Shop || {});
  var KEY = 'shop_cart_v1';
  var MAX_QTY = 99;
  var listeners = [];
  var items = load();

  function clean(arr) {
    if (!Array.isArray(arr)) return [];
    var seen = {};
    var out = [];
    arr.forEach(function (x) {
      if (!x || typeof x.productId !== 'string' || !Number.isInteger(x.quantity) || x.quantity < 1 || seen[x.productId]) return;
      seen[x.productId] = true;
      out.push({ productId: x.productId, quantity: Math.min(MAX_QTY, x.quantity) });
    });
    return out.slice(0, 50);
  }
  function load() {
    try { return clean(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (e) { return []; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) { /* حالت خصوصی: فقط در حافظه */ }
    emit();
  }
  function emit() { listeners.slice().forEach(function (fn) { try { fn(items.slice()); } catch (e) { /* ignore */ } }); }
  function find(id) { for (var i = 0; i < items.length; i++) if (items[i].productId === id) return items[i]; return null; }

  var cart = {
    items: function () { return items.map(function (i) { return { productId: i.productId, quantity: i.quantity }; }); },
    count: function () { return items.reduce(function (s, i) { return s + i.quantity; }, 0); },
    qtyOf: function (id) { var it = find(id); return it ? it.quantity : 0; },
    subscribe: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },

    add: function (id, qty, stock) {
      qty = Math.max(1, Math.floor(Number(qty) || 1));
      var cap = Math.min(MAX_QTY, Number.isFinite(stock) ? Math.max(0, stock) : MAX_QTY);
      var it = find(id);
      var before = it ? it.quantity : 0;
      var target = Math.min(cap, before + qty);
      if (target <= before) return { added: 0, quantity: before, clamped: true };
      if (it) it.quantity = target; else if (items.length < 50) items.push({ productId: id, quantity: target }); else return { added: 0, quantity: 0, clamped: true };
      save();
      return { added: target - before, quantity: target, clamped: target < before + qty };
    },
    setQty: function (id, qty, stock) {
      qty = Math.floor(Number(qty));
      if (!Number.isFinite(qty) || qty <= 0) return cart.remove(id);
      var cap = Math.min(MAX_QTY, Number.isFinite(stock) ? Math.max(0, stock) : MAX_QTY);
      var it = find(id);
      if (!it) return 0;
      it.quantity = Math.min(cap, qty);
      if (it.quantity < 1) return cart.remove(id);
      save();
      return it.quantity;
    },
    remove: function (id) { items = items.filter(function (i) { return i.productId !== id; }); save(); return 0; },
    clear: function () { items = []; save(); },

    validate: function (shippingMethod) {
      if (!items.length) return Promise.resolve({ ok: false, lines: [], issues: [], subtotal: 0, discount: 0, shipping: 0, total: 0, freeShipping: false, shippingMethod: null });
      return S.api.post('/api/cart/validate', { items: cart.items(), shippingMethod: shippingMethod });
    },
    issueText: function (i) {
      var fmt = S.fmt && S.fmt.num ? S.fmt.num : String;
      var n = i.name ? '«' + i.name + '»' : 'یکی از کالاها';
      if (i.code === 'unavailable') return n + ' دیگر در دسترس نیست و از سبد حذف شد.';
      if (i.code === 'out_of_stock') return n + ' ناموجود شده و از سبد حذف شد.';
      if (i.code === 'insufficient_stock') return 'موجودی ' + n + ' فقط ' + fmt(i.available) + ' عدد است؛ تعداد در سبد به همان مقدار کاهش یافت.';
      if (i.code === 'bad_shipping') return 'روش ارسال انتخاب‌شده معتبر نیست.';
      return 'سبد خرید با موجودی فعلی همخوانی نداشت و اصلاح شد.';
    },
    reconcile: function (result) {
      var changed = false;
      var byId = {};
      (result.lines || []).forEach(function (l) { byId[l.productId] = l; });
      var gone = {};
      (result.issues || []).forEach(function (i) { if (i.productId && (i.code === 'unavailable' || i.code === 'out_of_stock')) gone[i.productId] = true; });
      var next = [];
      items.forEach(function (i) {
        if (gone[i.productId] || !byId[i.productId]) { changed = true; return; }
        if (byId[i.productId].quantity !== i.quantity) { i.quantity = byId[i.productId].quantity; changed = true; }
        next.push(i);
      });
      items = next;
      if (changed) save();
      return changed;
    }
  };

  window.addEventListener('storage', function (e) { if (e.key === KEY) { items = load(); emit(); } });
  S.cart = cart;
})();
