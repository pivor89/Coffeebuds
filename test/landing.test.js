const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('public/app.js');

// Pull the small pure helpers out of app.js and run them against a fake localStorage.
function loadDefaultAuthRoute(store) {
  const src = app.match(/const RETURNING_KEY[\s\S]*?function defaultAuthRoute\(\) \{[^\n]*\}/)[0];
  const ctx = { localStorage: store };
  vm.runInNewContext(src + '\nthis.defaultAuthRoute = defaultAuthRoute; this.markReturning = markReturning;', ctx);
  return ctx;
}
const fakeStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test('first-time logged-out visitor defaults to sign-up', () => {
  const ctx = loadDefaultAuthRoute(fakeStore());
  assert.equal(ctx.defaultAuthRoute(), 'signup');
});

test('returning visitor on this device defaults to log in', () => {
  const ctx = loadDefaultAuthRoute(fakeStore());
  ctx.markReturning();
  assert.equal(ctx.defaultAuthRoute(), 'login');
});

test('storage errors fall back to sign-up', () => {
  const ctx = loadDefaultAuthRoute({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
  assert.doesNotThrow(() => ctx.markReturning());
  assert.equal(ctx.defaultAuthRoute(), 'signup');
});

test('router redirects logged-out users to the default auth route; logout still goes to #/login', () => {
  assert.match(app, /location\.hash = '#\/' \+ defaultAuthRoute\(\)/);
  assert.match(app, /setBadge\(0\); location\.hash = '#\/login'/);
  assert.match(app, /Create your free account/);
  assert.match(app, /Already a member\? <a href="#\/login"/);
});

test('no city names in the footer; nationwide launch line, no city names', () => {
  const foots = [...app.matchAll(/<p class="foot[^>]*>([^<]*)<\/p>/g)].map((m) => m[1]);
  assert.ok(foots.length >= 1);
  for (const f of foots) assert.doesNotMatch(f, /Tampa|Vancouver|Portland/i);
  for (const f of ['public/manifest.webmanifest', 'public/offline.html', 'public/offline.js', 'public/pwa.js']) assert.doesNotMatch(read(f), /Tampa|Vancouver|Portland/i, f);
  assert.match(app, /<p class="launch">Invite someone to learn over coffee at a coffee shop you like\.<\/p>/);
  for (const f of ['public/app.js', 'public/index.html']) assert.doesNotMatch(read(f), /Portland|Vancouver|launching in/i, f);
  assert.doesNotMatch(app, /Vancouver,? WA/i);
  assert.match(app, /made with espresso ☕/);
});

test('landing: new headline, founding-member pitch, no duplicate peek button or install link on sign-up', () => {
  assert.match(app, /Swap skills with locals<br><em>over coffee\.<\/em>/);
  assert.match(app, /Be a founding member/);
  assert.doesNotMatch(app, /peek-btn/); assert.doesNotMatch(app, /hero-peek/);
  assert.match(app, /\$\{isUp \? '' : `<p class="small muted install-row"/);
  const html = read('public/index.html');
  for (const t of ['og:title', 'og:description', 'og:image', 'twitter:card']) assert.match(html, new RegExp(`"${t}"`));
});

test('client validation reports every field error at once', () => {
  const src = app.match(/const EMAIL_RE[\s\S]*?\n}\n/)[0];
  const ctx = { TextEncoder }; vm.runInNewContext(src + '\nthis.v = validateAuth;', ctx);
  assert.deepEqual(Object.keys(ctx.v({ isUp: true, name: ' ', email: 'x', password: 'short' })).sort(), ['email', 'name', 'password']);
  assert.equal(Object.keys(ctx.v({ isUp: true, name: 'A', email: 'a@b.co', password: 'password1' })).length, 0);
  assert.deepEqual(Object.keys(ctx.v({ isUp: false, email: 'a@b.co', password: '' })), ['password']);
});

test('sign-up: busy guard, safe error render, pending invite kept, instant first paint', () => {
  assert.match(app, /if \(busy\) return;/);
  assert.match(app, /btn\.disabled = true/);
  assert.match(app, /document\.contains\(box\)/);
  assert.match(app, /location\.hash = deep \|\| \(isUp \? '#\/profile' : '#\/inbox'\)/);
  assert.match(app, /function instantAuthView\(name\)/);
});

test('service worker version bumped', () => {
  assert.match(read('public/sw.js'), /const VERSION = 'v1\.5\.3'/);
});
