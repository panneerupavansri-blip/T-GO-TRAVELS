/* Logo intro animation: center -> zoom -> top-left */
(function () {
  const logo   = document.getElementById('logo');
  const splash = document.getElementById('splash');
  const slot   = document.getElementById('logoSlot');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hash   = (location.hash || '#home').toLowerCase();
  let finished = false;
  let safetyTimer = null;

  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(safetyTimer);
    document.body.classList.add('ready');
    if (splash) splash.classList.add('done');
    if (slot && logo) slot.src = logo.getAttribute('src') || logo.src || 'logo.png';
    setTimeout(() => {
      if (logo) logo.remove();
      if (splash) splash.remove();
    }, 700);
  }

  function run() {
    if (finished) return;
    if (!logo || !splash || !slot || !logo.naturalWidth || (hash && hash !== '#home')) {
      finish();
      return;
    }
    const target = slot.getBoundingClientRect();
    const baseW  = logo.offsetWidth;
    if (!baseW || !target.width) { finish(); return; }

    const finalScale = target.width / baseW;
    const finalX = target.left + target.width  / 2 - window.innerWidth  / 2;
    const finalY = target.top  + target.height / 2 - window.innerHeight / 2;
    const T = (x, y, s) => `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${s})`;

    if (reduce) {
      logo.style.opacity = 1;
      logo.style.transform = T(finalX, finalY, finalScale);
      finish(); return;
    }
    const anim = logo.animate([
      { transform: T(0,0,0.4),  opacity: 0, offset: 0 },
      { transform: T(0,0,1.0),  opacity: 1, offset: 0.30 },
      { transform: T(0,0,1.12), opacity: 1, offset: 0.55 },
      { transform: T(finalX, finalY, finalScale), opacity: 1, offset: 1 }
    ], { duration: 3200, easing: 'cubic-bezier(.65,0,.25,1)', fill: 'forwards' });
    anim.onfinish = finish;
  }

  safetyTimer = setTimeout(finish, 4500);
  if (!logo || (hash && hash !== '#home')) { finish(); return; }
  if (logo.complete) run();
  else {
    logo.onload = run;
    logo.onerror = finish;
  }
})();
