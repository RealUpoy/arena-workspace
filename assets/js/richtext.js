(function () {
  'use strict';
  var S = window.Shop;
  // رندر درخت بلوک‌های مجاز (خروجی سرور) فقط با createElement/textContent — هیچ innerHTML ای در کار نیست.
  function inline(parent, nodes) {
    nodes.forEach(function (n) {
      var el;
      if (n.t === 'b') { el = document.createElement('strong'); el.textContent = n.v; }
      else if (n.t === 'i') { el = document.createElement('em'); el.textContent = n.v; }
      else if (n.t === 'a') {
        el = document.createElement('a'); el.textContent = n.v;
        if (/^(https?:|mailto:|tel:)/i.test(n.href) || (n.href.charAt(0) === '/' && n.href.charAt(1) !== '/')) el.setAttribute('href', n.href); // دفاع مضاعف: سرور هم اعتبارسنجی کرده است
        if (/^https?:/i.test(n.href)) { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer nofollow'); }
      } else el = document.createTextNode(n.v);
      parent.appendChild(el);
    });
  }
  function render(blocks) {
    var frag = document.createDocumentFragment();
    (blocks || []).forEach(function (b) {
      var el;
      if (b.type === 'h2' || b.type === 'h3' || b.type === 'p') { el = document.createElement(b.type); inline(el, b.inline || []); }
      else if (b.type === 'ul' || b.type === 'ol') { el = document.createElement(b.type); (b.items || []).forEach(function (it) { var li = document.createElement('li'); inline(li, it); el.appendChild(li); }); }
      else return;
      frag.appendChild(el);
    });
    return frag;
  }
  S.richtext = { render: render };
})();
