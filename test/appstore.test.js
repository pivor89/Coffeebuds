// App Store readiness: legal pages, terms at sign-up, in-app account deletion, blocking/profiles, push plumbing, client UI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');
const { spawn } = require('child_process');
const sharp = require('sharp');
const push = require('../src/push');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PORT = 43000 + Math.floor(Math.random() * 2000), base = `http://127.0.0.1:${PORT}`;
let srv;
test.before(async () => {
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', NODE_ENV: 'test', DISABLE_RATE_LIMIT: '1', OVERPASS_URL: 'http://127.0.0.1:9/',
    DB_PATH: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cbstore-')), 't.sqlite') };
  for (const k of ['DATABASE_URL', 'APNS_KEY', 'APNS_KEY_ID', 'APNS_TEAM_ID']) delete env[k];
  srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { srv.stdout.on('data', (d) => /running on/.test(d) && res()); srv.on('exit', rej); setTimeout(() => rej(new Error('server start timeout')), 20000); });
});
test.after(() => srv && srv.kill());

const client = () => { let cookie = ''; const c = async (p, method = 'GET', body, raw) => {
  const r = await fetch(`${base}/api${p}`, { method, headers: { 'Content-Type': raw ? 'image/jpeg' : 'application/json', 'X-Requested-With': 'CoffeeBuds', cookie }, body: raw || (body && JSON.stringify(body)) });
  const sc = r.headers.getSetCookie(); const s = sc.find((x) => x.startsWith('cb.sid='));
  if (s) cookie = s.split(';')[0]; c.setCookies = sc; return { status: r.status, data: await r.json().catch(() => null) }; }; return c; };
let n = 0;
const signup = async (name, extra = {}) => { const c = client(), email = `store${Date.now()}${n++}@example.org`;
  const r = await c('/signup', 'POST', { email, password: 'password123', name, accept_terms: true, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.data));
  c.email = email; c.id = r.data.id ?? (await c('/me')).data.id; return c; };

test('public /privacy, /terms and /support pages render with contact, deletion and zero-tolerance content', async () => {
  for (const [p, re] of [['/privacy', /^(?=[\s\S]*Privacy Policy)(?=[\s\S]*alex\.tuners@gmail\.com)(?=[\s\S]*Delete account)/], ['/terms', /zero tolerance[\s\S]*id="guidelines"|id="guidelines"[\s\S]*zero tolerance/i], ['/support', /Support[\s\S]*mailto:alex\.tuners@gmail\.com/]]) {
    const r = await fetch(base + p); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-type'), /text\/html/);
    const html = await r.text(); assert.match(html, re, p);
    assert.match(html, /href="\/privacy"[\s\S]*href="\/terms"[\s\S]*href="\/support"/, p + ' footer links');
    assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, p + ' has no inline scripts');
    assert.doesNotMatch(html.match(/<footer[\s\S]*<\/footer>/)[0], /Portland|Vancouver|Tampa|Seattle/, p + ' footer names no city');
  }
  assert.equal((await fetch(base + '/guidelines', { redirect: 'manual' })).headers.get('location'), '/terms#guidelines');
  const sm = await (await fetch(base + '/sitemap.xml')).text();
  for (const p of ['/privacy', '/terms', '/support']) assert.match(sm, new RegExp(`coffeebuds\\.org${p}<`));
});

test('sign-up requires agreeing to the Terms and records the version', async () => {
  const c = client(), body = { email: `noterms${Date.now()}@example.org`, password: 'password123', name: 'No Terms' };
  let r = await c('/signup', 'POST', body); assert.equal(r.status, 400); assert.match(r.data.error, /Terms of Use/);
  r = await c('/signup', 'POST', { ...body, accept_terms: 'yes' }); assert.equal(r.status, 400);
  r = await c('/signup', 'POST', { ...body, accept_terms: true }); assert.equal(r.status, 201);
});

test('account deletion: password confirmation, data removed, both cookies cleared, session dead', async () => {
  const a = await signup('Delete Me'), b = await signup('Host Friend');
  await a('/topics', 'PUT', { topics: [{ label: 'Chess', role: 'teach' }] });
  const jpg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#a0522d' } }).jpeg().toBuffer();
  const up = await a('/uploads', 'POST', null, jpg); assert.equal(up.status, 201);
  const post = await a('/posts', 'POST', { image_id: up.data.id, caption: 'bye' }); assert.equal(post.status, 201);
  await a('/push/register', 'POST', { token: 'ab'.repeat(32) });
  await a(`/users/${b.id}/report`, 'POST', { reason: 'test' });

  assert.equal((await a('/account', 'DELETE', {})).status, 400);
  assert.equal((await a('/account', 'DELETE', { password: 'wrong-password' })).status, 401);
  assert.equal((await a('/me')).status, 200, 'still signed in after a failed confirmation');
  const r = await a('/account', 'DELETE', { password: 'password123' });
  assert.equal(r.status, 200); assert.equal(r.data.deleted, true);
  for (const name of ['cb.sid', 'cb.app']) assert.ok(a.setCookies.some((c) => c.startsWith(name + '=;') && /Expires=Thu, 01 Jan 1970/.test(c)), name + ' cleared');
  assert.equal((await a('/me')).status, 401, 'session is gone');
  assert.equal((await client()('/login', 'POST', { email: a.email, password: 'password123' })).status, 401, 'cannot log in again');
  assert.equal((await b(`/users/${a.id}`)).status, 404, 'profile gone');
  assert.ok(!(await b('/posts')).data.items.some((p) => p.id === post.data.id), 'posts gone');
  assert.equal((await fetch(`${base}/img/${up.data.id}`)).status, 404, 'image gone');
  // The same email can sign up fresh afterwards.
  assert.equal((await client()('/signup', 'POST', { email: a.email, password: 'password123', name: 'Back', accept_terms: true })).status, 201);
});

test('member profiles, and blocking hides people both ways and drops RSVPs to their upcoming meetups', async () => {
  const host = await signup('Hana Host'), guest = await signup('Gil Guest');
  for (const c of [host, guest]) await c('/profile', 'PUT', { name: c === host ? 'Hana Host' : 'Gil Guest', lat: 27.9455, lng: -82.452 });
  await host('/topics', 'PUT', { topics: [{ label: 'Pottery', role: 'teach' }] });
  await guest('/topics', 'PUT', { topics: [{ label: 'Pottery', role: 'learn' }] });
  let p = await guest(`/users/${host.id}`); assert.equal(p.status, 200); assert.equal(p.data.name, 'Hana Host'); assert.equal(p.data.blocked, false);
  assert.deepEqual(p.data.topics, [{ label: 'Pottery', role: 'teach' }]); assert.ok(!('email' in p.data), 'no email on profiles');
  assert.equal((await guest('/users/999999')).status, 404);

  const inv = await host('/invites', 'POST', { role: 'teach', topic: 'Pottery', shop: { id: 2 }, starts_at: new Date(Date.now() + 2 * 864e5).toISOString() });
  assert.equal(inv.status, 201);
  assert.equal((await guest(`/invites/${inv.data.id}/rsvp`, 'POST', { status: 'accepted' })).status, 200);
  assert.ok((await host(`/invites/${inv.data.id}`)).data.going.some((g) => g.name === 'Gil Guest'));

  assert.equal((await guest(`/users/${host.id}/block`, 'POST')).status, 200);
  assert.equal((await guest(`/invites/${inv.data.id}`)).status, 404, 'blocked host\'s meetup hidden');
  assert.ok(!(await guest('/invites/inbox')).data.some((i) => i.id === inv.data.id));
  assert.ok(!(await host(`/invites/${inv.data.id}`)).data.going.some((g) => g.name === 'Gil Guest'), 'RSVP to upcoming meetup removed');
  assert.equal((await host(`/users/${guest.id}`)).status, 404, 'the blocked person cannot see the blocker');
  p = await guest(`/users/${host.id}`); assert.equal(p.data.blocked, true); assert.deepEqual(p.data.posts, []);
  // A new invite from the blocked host doesn't reach the blocker.
  const inv2 = await host('/invites', 'POST', { role: 'teach', topic: 'Pottery', shop: { id: 2 }, starts_at: new Date(Date.now() + 3 * 864e5).toISOString() });
  assert.ok(!(await guest('/invites/inbox')).data.some((i) => i.id === inv2.data.id), 'blocked users cannot invite the blocker');
  assert.equal((await guest(`/users/${host.id}/report`, 'POST', { reason: 'spam' })).status, 201, 'report from a profile');
  assert.equal((await guest(`/users/${host.id}/block`, 'DELETE')).status, 200);
  assert.equal((await guest(`/users/${host.id}`)).data.blocked, false);
});

test('push token register/unregister validates tokens and requires sign-in', async () => {
  const anon = client(), u = await signup('Pia Push');
  assert.equal((await anon('/push/register', 'POST', { token: 'ab'.repeat(32) })).status, 401);
  assert.equal((await u('/push/register', 'POST', { token: 'not-a-token' })).status, 400);
  const r = await u('/push/register', 'POST', { token: 'cd'.repeat(32), platform: 'ios' });
  assert.equal(r.status, 201); assert.equal(r.data.enabled, false, 'APNs not configured in tests');
  assert.equal((await u('/push/register', 'POST', { token: 'cd'.repeat(32) })).status, 201, 'idempotent');
  assert.equal((await u('/push/unregister', 'POST', { token: 'cd'.repeat(32) })).status, 200);
});

test('APNs provider token is a valid ES256 JWT and payloads carry the invite id', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const cfg = { keyId: 'ABC123DEFG', teamId: 'TEAM123456', key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const jwt = push.providerToken(1_700_000_000_000, cfg); const [h, p, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'ES256', kid: 'ABC123DEFG' });
  assert.deepEqual(JSON.parse(Buffer.from(p, 'base64url')), { iss: 'TEAM123456', iat: 1_700_000_000 });
  assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + p), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  const pl = push.payload({ title: 'CoffeeBuds', body: 'Sam is in', inviteId: 7 });
  assert.equal(pl.aps.alert.body, 'Sam is in'); assert.equal(pl.invite_id, 7);
  assert.ok(push.validToken('a1'.repeat(32))); assert.ok(!push.validToken('zz'.repeat(32))); assert.ok(!push.validToken(42));
  assert.equal(push.enabled(), false);
});

test('client: terms checkbox, delete-account dialog, member profiles, block on posts, native bridges, legal footer', () => {
  const app = read('public/app.js'), html = read('public/index.html'), pwa = read('public/pwa.js');
  assert.match(app, /id="terms" type="checkbox"/); assert.match(app, /href="\/terms#guidelines"/); assert.match(app, /body\.accept_terms = !!\$\('#terms'\)\?\.checked/);
  assert.match(app, /id="delAcct"/); assert.match(app, /<dialog class="dlg" id="delDlg"/); assert.match(app, /api\('\/account', \{ method: 'DELETE', body: \{ password: pw \} \}\)/);
  assert.match(app, /user: userView/); assert.match(app, /data-blockuser=/); assert.match(app, /href="#\/user\/\$\{p\.user_id\}"/);
  assert.match(app, /Camera\.getPhoto\(/); assert.match(app, /api\('\/push\/register'/); assert.match(app, /await teardownPush\(\)/);
  assert.match(pwa, /function isStandalone\(\) \{ return isNative \|\|/, 'no install hints inside the iOS app');
  const foot = html.match(/<footer class="sitefoot"[\s\S]*?<\/footer>/)[0];
  for (const p of ['/privacy', '/terms', '/support']) assert.match(foot, new RegExp(`href="${p}"`));
  assert.doesNotMatch(foot, /Portland|Vancouver|Tampa/);
});

test('client isNativeApp: Capacitor bridge or app user-agent marker', () => {
  const vm = require('vm'); const src = read('public/app.js').match(/function isNativeApp\(\) \{[\s\S]*?\n\}/)[0];
  const run = (window, ua) => vm.runInNewContext(src + '; isNativeApp()', { window, navigator: { userAgent: ua } });
  assert.equal(run({}, 'Mozilla/5.0 (iPhone) Safari'), false);
  assert.equal(run({}, 'Mozilla/5.0 (iPhone) CoffeeBudsApp/1.0'), true);
  assert.equal(run({ Capacitor: { isNativePlatform: () => true } }, ''), true);
});
