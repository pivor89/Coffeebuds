// Public meetup invitations. Tokens are derived from the meetup id; no database changes needed.
const crypto = require('crypto');

const secret = () => process.env.SESSION_SECRET || 'dev-secret-change-me';
const hmac = (s) => crypto.createHmac('sha256', secret()).update(s).digest();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A single encrypted block keeps sequential meetup ids out of the public URL; the HMAC authenticates it.
function crypt(mode, buf) {
  const key = hmac('coffeebuds-share-encryption-v1');
  const c = mode === 'encrypt' ? crypto.createCipheriv('aes-256-ecb', key, null) : crypto.createDecipheriv('aes-256-ecb', key, null);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(buf), c.final()]);
}
const mac = (id) => hmac('coffeebuds-share-v1:' + id).subarray(0, 12);

function tokenFor(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new Error('Invalid meetup id.');
  const block = Buffer.alloc(16);
  block.writeUInt32BE(n, 0);
  mac(n).copy(block, 4);
  return crypt('encrypt', block).toString('base64url');
}
function idFromToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length !== 16 || raw.toString('base64url') !== token) return null;
  const block = crypt('decrypt', raw);
  const id = block.readUInt32BE(0);
  if (id < 1 || id > 2147483647) return null;
  return crypto.timingSafeEqual(block.subarray(4), mac(id)) ? id : null;
}
function active(i) {
  return !!i && !i.cancelled_at && new Date(i.starts_at).getTime() > Date.now();
}
function withShare(i, site) {
  return active(i) ? { ...i, share_url: site.replace(/\/+$/, '') + '/m/' + tokenFor(i.id) } : i;
}
function firstName(name) {
  const n = String(name || '').trim().split(/\s+/)[0] || '';
  // Never publish an email address if someone used one as their name.
  if (!n || n.includes('@') || /https?:|www\.|\d{5,}/i.test(n)) return 'A CoffeeBuds member';
  return n;
}
const PUBLIC_QUERY = `SELECT i.topic_label, i.role, i.starts_at, i.cancelled_at, i.max_attendees,
  s.name AS shop_name, s.address AS shop_address, u.name AS creator_name,
  (SELECT COUNT(*) FROM invite_recipients r WHERE r.invite_id = i.id AND r.status = 'accepted') AS accepted_count
  FROM invites i JOIN shops s ON s.id = i.shop_id JOIN users u ON u.id = i.creator_id
  WHERE i.id = ? AND u.suspended_at IS NULL`;

function render(i, token, site, status = 200) {
  const base = site.replace(/\/+$/, '');
  const url = base + '/m/' + token;
  const available = !!i && active(i);
  let title = status === 404 ? 'Invitation not found' : 'Meetup unavailable';
  let description = status === 404 ? 'This invitation link is invalid or no longer available.' :
    i?.cancelled_at ? 'This meetup was cancelled by the host.' : 'This meetup has already happened.';
  let body = `<section class="card share-landing-card"><p class="eyebrow">CoffeeBuds invitation</p><h1>${esc(title)}</h1>
    <p class="muted">${esc(description)}</p><a class="btn caramel" href="/">Visit CoffeeBuds</a></section>`;

  if (available) {
    const host = firstName(i.creator_name);
    const role = i.role === 'learn' ? 'wants to learn' : 'can share';
    const left = Math.max(0, Number(i.max_attendees) - Number(i.accepted_count));
    const spots = left === 0 ? 'This meetup is full' : `${left} ${left === 1 ? 'spot' : 'spots'} left`;
    const date = new Date(i.starts_at);
    const when = date.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
    title = `Coffee meetup: ${i.topic_label}`;
    description = `${host} ${role} ${i.topic_label} at ${i.shop_name}. ${when}. ${spots}.`;
    body = `<section class="card share-landing-card">
      <p class="eyebrow">You're invited</p>
      <h1>${esc(i.topic_label)}</h1>
      <p class="share-host"><strong>${esc(host)}</strong> ${role} ${esc(i.topic_label)}</p>
      <dl class="share-details">
        <div><dt>When</dt><dd><time datetime="${esc(date.toISOString())}">${esc(when)}</time></dd></div>
        <div><dt>Coffee shop</dt><dd><strong>${esc(i.shop_name)}</strong>${i.shop_address ? `<span class="share-address">${esc(i.shop_address)}</span>` : ''}</dd></div>
        <div><dt>Availability</dt><dd>${esc(spots)}</dd></div>
      </dl>
      <p class="small muted" id="share-join-note">${left ? 'Sign up or log in to view the meetup and join the group.' : 'You can sign up or log in to view the meetup.'}</p>
      <div class="share-landing-actions" id="share-auth">
        <a class="btn caramel block" href="/#/signup/${esc(token)}">Sign up to join</a>
        <a class="btn ghost block" href="/#/login/${esc(token)}">Log in</a>
      </div>
      <div id="share-open" hidden><a class="btn caramel block" href="/#/shared/${esc(token)}">Open meetup</a></div>
    </section>
    <section class="share-install" id="share-install">
      <img src="/icons/icon-192.png" alt="" width="40" height="40">
      <div><h2>Get the CoffeeBuds app</h2>
        <p class="small muted">Add CoffeeBuds to your phone's home screen from your browser menu. On iPhone, tap Share, then Add to Home Screen.</p>
        <button type="button" class="btn ghost sm" id="share-install-btn">Install app</button></div>
    </section>`;
  }
  const meta = available ? `<link rel="canonical" href="${esc(url)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${esc(title)} · CoffeeBuds">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="CoffeeBuds">
<meta property="og:image" content="${esc(base)}/images/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Three people chatting over coffee at a café table">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)} · CoffeeBuds">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(base)}/images/og.jpg">
<link rel="manifest" href="/m/${esc(token)}/manifest.webmanifest">` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} · CoffeeBuds</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#F7F4EE">
${meta}
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
<script src="/share-landing.js" defer><\/script>
</head>
<body class="share-page">
<header class="share-top"><a class="brand" href="/"><img src="/icons/mark-64.png" alt="" width="22" height="22">CoffeeBuds</a></header>
<main class="share-main">${body}</main>
<footer class="sitefoot"><nav class="legal-links" aria-label="Legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/support">Support</a></nav><p class="foot small">made with espresso ☕</p></footer>
</body>
</html>`;
}

module.exports = { tokenFor, idFromToken, active, withShare, firstName, PUBLIC_QUERY, render };
