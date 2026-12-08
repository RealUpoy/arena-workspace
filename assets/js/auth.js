(function () {
  'use strict';
  var S = (window.Shop = window.Shop || {});
  var state = { user: null, loaded: false, otpChannels: { sms: true, email: true } };
  var listeners = [];

  function emit() { listeners.slice().forEach(function (fn) { try { fn(state.user); } catch (e) { /* ignore */ } }); }
  function apply(data) {
    state.user = data.user || null;
    if (data && data.otpChannels && typeof data.otpChannels === 'object') {
      state.otpChannels = {
        sms: data.otpChannels.sms !== false,
        email: data.otpChannels.email !== false
      };
    }
    state.loaded = true;
    S.api.setCsrf(data.csrfToken || null);
    emit();
    return state.user;
  }

  function safeNext(raw, fallback) {
    fallback = fallback || '/';
    if (typeof raw !== 'string') return fallback;
    if (raw === '/') return '/';
    return /^\/[a-z0-9-]+\.html(\?[^\s#]*)?$/i.test(raw) ? raw : fallback;
  }

  var auth = {
    get user() { return state.user; },
    get loaded() { return state.loaded; },
    get otpChannels() { return state.otpChannels; },
    isStaff: function () { return !!state.user && (state.user.role === 'owner' || state.user.role === 'admin'); },
    isOwner: function () { return !!state.user && state.user.role === 'owner'; },
    safeNext: safeNext,
    subscribe: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },
    refresh: function () { return S.api.get('/api/auth/me').then(apply); },
    login: function (identifier, password) { return S.api.post('/api/auth/login', { identifier: identifier, password: password }).then(apply); },
    requestOtp: function (identifier) { return S.api.post('/api/auth/otp/request', { identifier: identifier }); },
    verifyOtp: function (identifier, code) { return S.api.post('/api/auth/otp/verify', { identifier: identifier, code: code }).then(function (d) { apply(d); return d; }); },
    logoutAll: function () { return S.api.post('/api/auth/logout-all', {}).then(function () { return apply({ user: null, csrfToken: null }); }); },
    logout: function () {
      return S.api.post('/api/auth/logout', {}).then(function () { return apply({ user: null, csrfToken: null }); });
    },
    requireLogin: function () {
      if (state.user) return false;
      var here = location.pathname + location.search;
      location.replace('/login.html?next=' + encodeURIComponent(safeNext(here, '/')));
      return true;
    },
    requireRole: function (roles) {
      if (auth.requireLogin()) return true;
      if (roles.indexOf(state.user.role) === -1) { location.replace('/'); return true; }
      return false;
    }
  };
  S.api.onCsrfRefresh(function () { return auth.refresh(); });
  S.auth = auth;
})();
