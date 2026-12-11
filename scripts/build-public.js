const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public');

const ASSETS = [
  'index.html',
  'style.css',
  'config.js',
  'intro.js',
  'places.js',
  'privacy.js',
  'booking.js',
  'vendor.js',
  'admin.js',
  'router.js',
  'logo.png',
  'favicon.png',
  'apple-touch-icon.png'
];

function resolveSiteUrl() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '';
  if (host) return 'https://' + host.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return 'http://localhost:3000';
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const siteUrl = resolveSiteUrl();

for (const file of ASSETS) {
  const src = path.join(ROOT, file);
  const dst = path.join(OUT, file);
  if (file === 'index.html') {
    const html = fs.readFileSync(src, 'utf8').split('{{SITE_URL}}').join(siteUrl);
    fs.writeFileSync(dst, html);
  } else {
    fs.copyFileSync(src, dst);
  }
}

fs.writeFileSync(
  path.join(OUT, 'robots.txt'),
  'User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ' + siteUrl + '/sitemap.xml\n'
);
fs.writeFileSync(
  path.join(OUT, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>' + siteUrl + '/</loc></url>\n</urlset>\n'
);

console.log('Built public/ for ' + siteUrl);
