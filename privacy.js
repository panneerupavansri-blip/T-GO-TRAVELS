/* Fills the business name / contact details into the Privacy Policy and footer (values come from config.js) */
(function () {
  var cfg = window.TGO_CONFIG || {};
  var biz = cfg.business || {};
  var values = { name: biz.name, email: biz.email, phone: biz.phone, policyUpdated: cfg.policyUpdated };
  document.querySelectorAll('[data-cfg]').forEach(function (n) {
    var key = n.getAttribute('data-cfg');
    var v = values[key];
    if (v) { n.textContent = v; return; }
    if (key === 'email' || key === 'phone') {
      var line = n.closest('.cfg-line');
      if (line) line.hidden = true;
      else n.textContent = 'Available upon booking';
    }
  });
  var fallback = document.getElementById('cfgContactFallback');
  if (fallback) fallback.hidden = !!(biz.email || biz.phone);
})();
