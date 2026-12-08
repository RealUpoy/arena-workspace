(function () {
  var t = 'light';
  try {
    var saved = localStorage.getItem('shop_theme');
    if (saved === 'dark' || saved === 'light') t = saved;
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) t = 'dark';
  } catch (e) { /* localStorage در دسترس نیست */ }
  document.documentElement.setAttribute('data-theme', t);
})();
