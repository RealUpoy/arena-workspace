(function () {
  'use strict';
  var S = (window.Shop = window.Shop || {});

  function ApiError(status, code, message, details) {
    var e = new Error(message);
    e.name = 'ApiError'; e.status = status; e.code = code; e.details = details || null;
    return e;
  }

  var csrf = null;
  var refreshHook = null; 

  function qs(params) {
    if (!params) return '';
    var u = new URLSearchParams();
    Object.keys(params).forEach(function (k) {
      var v = params[k];
      if (v === undefined || v === null || v === '' || v === false) return;
      u.append(k, v === true ? '1' : String(v));
    });
    var s = u.toString();
    return s ? '?' + s : '';
  }

  function request(method, url, body, opts) {
    opts = opts || {};
    var headers = { 'Accept': 'application/json', 'X-Requested-With': 'fetch' };
    if (csrf) headers['X-CSRF-Token'] = csrf;
    var payload;
    if (opts.formData) payload = opts.formData; 
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }

    return fetch(url, { method: method, headers: headers, body: payload, credentials: 'same-origin', cache: 'no-store' })
      .catch(function () { throw ApiError(0, 'NETWORK', 'ارتباط با سرور برقرار نشد. مطمئن شوید سرور (npm start) روشن است و اینترنت/شبکه وصل است.'); })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (json) {
          if (res.ok && json && json.success === true) return json.data;
          var err = (json && json.error) || {};
          if (res.status === 403 && err.code === 'CSRF' && refreshHook && !opts.retried && !opts.formData) {
            return refreshHook().then(function () { return request(method, url, body, { retried: true }); });
          }
          throw ApiError(res.status, err.code || 'ERROR', err.message || 'خطای نامشخص از سرور.', err.details);
        });
      });
  }

  S.api = {
    ApiError: ApiError,
    qs: qs,
    setCsrf: function (t) { csrf = t || null; },
    onCsrfRefresh: function (fn) { refreshHook = fn; },
    get: function (url, params) { return request('GET', url + qs(params)); },
    post: function (url, body) { return request('POST', url, body === undefined ? {} : body); },
    patch: function (url, body) { return request('PATCH', url, body === undefined ? {} : body); },
    put: function (url, body) { return request('PUT', url, body === undefined ? {} : body); },
    del: function (url, params) { return request('DELETE', url + qs(params)); },
    upload: function (url, formData) { return request('POST', url, undefined, { formData: formData }); }
  };
})();
