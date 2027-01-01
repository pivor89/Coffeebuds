
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const share = require('../src/share');

test('share tokens round-trip and reject invalid or tampered values', () => {
  const a = share.tokenFor(12), b = share.tokenFor(13);
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(a, share.tokenFor(12));
  assert.notEqual(a, b);
  assert.equal(share.idFromToken(a), 12);
  assert.equal(share.idFromToken(b), 13);
  const tampered = (a[0] === 'A' ? 'B' : 'A') + a.slice(1);
  for (const bad of [tampered, '12', '', null, undefined, {}, 'x'.repeat(22), a + '=']) assert.equal(share.idFromToken(bad), null);
  const old = process.env.SESSION_SECRET;
  try {
    process.env.SESSION_SECRET = 'another-test-secret';
    assert.equal(share.idFromToken(a), null);
  } finally {
    if (old === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = old;
  }
});

test('share rendering escapes content and only shows the host first name', () => {
  const token = share.tokenFor(1);
  const html = share.render({
    topic_label: '<script>alert(1)<\/script>', role: 'learn', starts_at: new Date(Date.now() + 864e5).toISOString(),
    max_attendees: 3, accepted_count: 1, shop_name: 'Café & Books', shop_address: '12 Main Street',
    creator_name: '  Morgan  PrivateSurname ', email: 'private@example.com', note: 'private note',
  }, token, 'https://coffeebuds.org');
  assert.match(html, /Morgan/);
  assert.match(html, /wants to learn/);
  assert.match(html, /2 spots left/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Café &amp; Books/);
  for (const secret of ['PrivateSurname', 'private@example.com', 'private note', '<script>alert']) assert.ok(!html.includes(secret));
  assert.equal(share.firstName('private@example.com'), 'A CoffeeBuds member');
});

test('shared invitations: public landing, privacy, joining, and closed meetups', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbshare-'));
  const port = 45000 + Math.floor(Math.random() * 2000);
  const base = 'http://127.0.0.1:' + port;
  const file = path.join(dir, 'test.sqlite');
  const env = { ...process.env, DB_PATH: file, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', DISABLE_RATE_LIMIT: '1', SITE_URL: 'https://coffeebuds.org' };
  delete env.DATABASE_URL;
  delete env.COFFEEBUDS_DATABASE_URL;

  // Seed a past meetup before starting the server.
  const seedCode = String.raw`
    const db=require('./src/db');(async()=>{await db.init();await require('./src/seed').seed();
    const id=await db.run("INSERT INTO invites(creator_id,shop_id,role,topic,topic_label,starts_at,max_attendees) VALUES (1,1,'learn','past','Past meetup','2020-01-01T00:00:00.000Z',3)");
    console.log(JSON.stringify({id}));process.exit(0);})().catch(e=>{console.error(e);process.exit(1)});`;

  const pastId = await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['-e', seedCode], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; p.stdout.on('data', d => out += d);
    p.on('close', code => { if (code) return reject(new Error('seed failed')); resolve(JSON.parse(out.trim().split('\n').pop()).id); });
  });

  const srv = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => srv.kill());
  await new Promise((resolve, reject) => {
    let out = '';
    srv.stdout.on('data', d => { out += d; if (out.includes('running on')) resolve(); });
    srv.on('close', () => reject(new Error('server closed')));
  });
  function client() {
    let cookie = '';
    const c = async (p, method = 'GET', body) => {
      const r = await fetch(base + '/api' + p, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CoffeeBuds', cookie }, body: body ? JSON.stringify(body) : undefined });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      return { status: r.status, data: await r.json().catch(() => null) };
    };
    c.cookie = () => cookie;
    return c;
  }
  async function signup(label, name) {
    const c = client();
    const r = await c('/signup', 'POST', { email: label + '@example.com', password: 'secret123', name, accept_terms: true });
    assert.equal(r.status, 201);
    c.user = (await c('/me')).data;
    return c;
  }
  const host = await signup('sharehost', 'Morgan PrivateSurname');
  const guest = await signup('shareguest', 'Taylor Visitor');
  const other = await signup('shareother', 'Casey Another');
  assert.equal((await host('/profile', 'PUT', { name: 'Morgan PrivateSurname', zip: '97205' })).status, 200);
  assert.equal((await guest('/profile', 'PUT', { name: 'Taylor Visitor', zip: '10001' })).status, 200);

  const create = async (extra = {}) => {
    const r = await host('/invites', 'POST', {
      role: 'teach', topic: 'Baking cookies', starts_at: new Date(Date.now() + 2 * 864e5).toISOString(),
      note: 'Members only private note', max_attendees: 1, radius_mi: 5,
      shop: { name: 'Corner Café', address: '12 Main Street', lat: 45.52, lng: -122.67 }, ...extra,
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const detail = await host('/invites/' + r.data.id);
    return { id: r.data.id, url: detail.data.share_url, token: new URL(detail.data.share_url).pathname.split('/').pop() };
  };
  const m = await create();
  assert.equal(m.url, 'https://coffeebuds.org/m/' + share.tokenFor(m.id));

  await t.test('invalid tokens return 404', async () => {
    const tampered = (m.token[0] === 'A' ? 'B' : 'A') + m.token.slice(1);
    for (const token of [String(m.id), 'invalid', tampered, share.tokenFor(999999)]) {
      assert.equal((await fetch(base + '/m/' + token)).status, 404);
    }
  });

  await t.test('signed-out visitors get server-rendered details and previews without private data', async () => {
    const r = await fetch(base + '/m/' + m.token, { headers: { cookie: host.cookie() } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.equal(r.headers.get('set-cookie'), null);
    const html = await r.text();
    for (const text of ['Baking cookies', 'Morgan', 'can share', 'Corner Café', '12 Main Street', '1 spot left', 'Sign up to join', 'Log in', 'Install app', 'og:title', 'og:description', 'og:image']) assert.ok(html.includes(text), text);
    for (const text of ['sharehost@example.com', 'PrivateSurname', 'Members only private note']) assert.ok(!html.includes(text), text);
    assert.doesNotMatch(html.slice(html.indexOf('<footer')), /Portland|Tampa/);
    const manifest = await (await fetch(base + '/m/' + m.token + '/manifest.webmanifest')).json();
    assert.equal(manifest.start_url, '/#/shared/' + m.token);
  });

  await t.test('valid token permits joining outside the radius, while capacity remains enforced', async () => {
    assert.equal((await guest('/invites/' + m.id)).status, 404);
    assert.equal((await guest('/meetups/' + m.id + '/join', 'POST')).status, 404);
    const second = await create({ topic: 'Spanish', role: 'learn' });
    assert.match(await (await fetch(base + '/m/' + second.token)).text(), /wants to learn/);
    assert.equal((await guest('/meetups/' + m.id + '/join', 'POST', { share: second.token })).status, 404);
    assert.equal((await guest('/shared/invalid')).status, 404);
    assert.equal((await guest('/shared/' + m.token)).status, 200);
    assert.equal((await host('/meetups/' + m.id + '/join', 'POST', { share: m.token })).status, 404);
    assert.equal((await guest('/meetups/' + m.id + '/join', 'POST', { share: m.token })).status, 200);
    assert.equal((await guest('/invites/' + m.id)).data.my_status, 'accepted');
    assert.equal((await other('/meetups/' + m.id + '/join', 'POST', { share: m.token })).status, 409);
    assert.match(await (await fetch(base + '/m/' + m.token)).text(), /This meetup is full/);

    // A new member without a ZIP code can also join.
    assert.equal((await other('/meetups/' + second.id + '/join', 'POST', { share: second.token })).status, 200);
  });

  await t.test('cancelled and past meetups no longer offer sharing; blocks still apply', async () => {
    assert.equal((await host('/invites/' + m.id + '/cancel', 'POST')).status, 200);
    const detail = await host('/invites/' + m.id);
    assert.equal(detail.data.share_url, undefined);
    for (const token of [m.token, share.tokenFor(pastId)]) {
      const r = await fetch(base + '/m/' + token);
      assert.equal(r.status, 410);
      assert.ok(!(await r.text()).includes('Sign up to join'));
    }
    const list = (await host('/meetups')).data;
    assert.equal(list.upcoming.find(i => i.id === m.id).share_url, undefined);
    const blocked = await create({ topic: 'Photography' });
    assert.equal((await host('/users/' + guest.user.id + '/block', 'POST')).status, 200);
    assert.equal((await guest('/shared/' + blocked.token)).status, 404);
    assert.equal((await guest('/meetups/' + blocked.id + '/join', 'POST', { share: blocked.token })).status, 404);
    assert.equal((await other('/meetups/' + m.id + '/join', 'POST', { share: m.token })).status, 409);
  });
});
