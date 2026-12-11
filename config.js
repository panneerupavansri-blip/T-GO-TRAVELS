/* Site settings */
window.TGO_CONFIG = {
  // Shown in the Privacy Policy and footer. Fill these in before going live.
  business: { name: 'T-GO Travels', email: '', phone: '' },
  policyUpdated: '11 November 2026',

  // Leave '' for automatic. Set it only if your server is on a different address,
  // e.g. apiBase: 'https://api.yoursite.com'
  apiBaseOverride: '',

  apiBase: (function () {
    if (window.TGO_CONFIG_OVERRIDE) return window.TGO_CONFIG_OVERRIDE;
    var host = location.hostname || 'localhost';
    var local = /^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
    // opened as a file or with Live Server (another port) on this computer / network -> server is on port 3000
    if (location.protocol === 'file:' || (local && location.port !== '3000')) return 'http://' + host + ':3000';
    return '';          // opened from the server itself (localhost:3000) or from the live website
  })(),

  url: function (path) { return (this.apiBaseOverride || this.apiBase) + path; }
};
