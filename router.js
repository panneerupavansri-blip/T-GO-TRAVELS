/* Simple page router (#home, #services, #privacy, #admin) */
(function () {
  const VIEWS = ['home', 'services', 'privacy', 'admin'];
  const header = document.querySelector('header');

  function sizeHeader() {
    document.documentElement.style.setProperty('--hh', header.offsetHeight + 'px');
  }

  function show() {
    let v = (location.hash || '#home').slice(1);
    if (v === 'book') { location.replace('#services'); return; }   // old link
    if (!VIEWS.includes(v)) v = 'home';


    document.body.dataset.view = v;
    VIEWS.forEach(n => { document.getElementById('view-' + n).hidden = (n !== v); });
    document.querySelectorAll('#mainNav a').forEach(a => a.classList.toggle('active', a.dataset.view === v));
    window.scrollTo(0, 0);
    sizeHeader();
  }

  window.addEventListener('hashchange', show);
  window.addEventListener('resize', sizeHeader);
  sizeHeader();
  show();
})();
