/* Simple page router (#home, #services, #vendor, #privacy, #admin) + shared document viewer */
(function () {
  const VIEWS = ['home', 'services', 'vendor', 'privacy', 'admin'];
  const header = document.querySelector('header');
  const viewer = document.getElementById('viewer');
  const viewerBody = document.getElementById('viewerBody');
  const closeBtn = document.getElementById('closeViewer');
  const DOC_EXT = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/webp': '.webp', 'image/jpeg': '.jpg' };
  let viewerUrl = null;

  function cleanupViewer() {
    if (viewerUrl) { URL.revokeObjectURL(viewerUrl); viewerUrl = null; }
    if (viewerBody) viewerBody.innerHTML = '';
  }
  function closeViewer() {
    if (viewer && viewer.open) viewer.close();
    else cleanupViewer();
  }
  function openViewer(blob, filename, altText) {
    if (!viewer || !viewerBody) return;
    cleanupViewer();
    viewerUrl = URL.createObjectURL(blob);
    if (blob.type === 'application/pdf') {
      const f = document.createElement('iframe');
      f.src = viewerUrl;
      f.title = altText || 'Document';
      viewerBody.appendChild(f);
    } else {
      const i = document.createElement('img');
      i.src = viewerUrl;
      i.alt = altText || 'Document';
      viewerBody.appendChild(i);
    }
    const a = document.createElement('a');
    a.className = 'sm dl';
    a.textContent = 'Download';
    a.href = viewerUrl;
    a.download = (filename || 'document') + (DOC_EXT[blob.type] || '.jpg');
    viewerBody.appendChild(a);
    viewer.showModal();
  }

  if (closeBtn) closeBtn.onclick = closeViewer;
  if (viewer) {
    viewer.addEventListener('close', cleanupViewer);
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e, dlg) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      viewer.addEventListener('pointerdown', e => { pressedOutside = outside(e, viewer); });
      viewer.addEventListener('pointerup', e => { if (pressedOutside && outside(e, viewer)) viewer.close(); });
    }
  }
  window.TGOViewer = { open: openViewer, close: closeViewer };

  function sizeHeader() {
    document.documentElement.style.setProperty('--hh', header.offsetHeight + 'px');
  }

  function show() {
    let v = (location.hash || '#home').slice(1).toLowerCase();
    if (v === 'book') { location.replace('#services'); return; }   // old link
    if (!VIEWS.includes(v)) v = 'home';

    document.body.dataset.view = v;
    VIEWS.forEach(n => {
      const sec = document.getElementById('view-' + n);
      if (sec) sec.hidden = (n !== v);
    });
    document.querySelectorAll('#mainNav a').forEach(a => a.classList.toggle('active', a.dataset.view === v));
    window.scrollTo(0, 0);
    sizeHeader();
    requestAnimationFrame(sizeHeader);
  }

  window.addEventListener('hashchange', show);
  window.addEventListener('resize', sizeHeader);
  window.addEventListener('tgo-chrome', sizeHeader);
  sizeHeader();
  show();
})();
