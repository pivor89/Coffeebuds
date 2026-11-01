// ZIP-code home areas (no street address, no raw lat/lng in the UI) and café-map meetups.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
process.env.ZIP_REMOTE = '0';
const { normalizeZip, lookupZip } = require('../src/zip');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('normalizeZip accepts 5-digit (and ZIP+4) US ZIPs only', () => {
  assert.strictEqual(normalizeZip('97201'), '97201');
  assert.strictEqual(normalizeZip(' 33602 '), '33602');
  assert.strictEqual(normalizeZip('10001-1234'), '10001');
  assert.strictEqual(normalizeZip(2134), null); // numbers lose leading zeros -> rejected rather than guessed
  for (const bad of ['', '1234', '123456', 'abcde', '9720l', null, undefined, {}, ['97201']]) assert.strictEqual(normalizeZip(bad), null, String(bad));
});

test('lookupZip resolves bundled Census centroids nationwide, offline', async () => {
  for (const [z, la, lo] of [['10001', 40.75, -74.0], ['97201', 45.51, -122.69], ['33602', 27.95, -82.46], ['99501', 61.22, -149.86], ['96813', 21.32, -157.85], ['02134', 42.36, -71.13]]) {
    const r = await lookupZip(z); assert.ok(r, z);
    assert.ok(Math.abs(r.lat - la) < 0.05 && Math.abs(r.lng - lo) < 0.05, `${z} -> ${r.lat},${r.lng}`);
  }
  assert.strictEqual(await lookupZip('00000'), null);
});

test('UI: profile asks for a ZIP code (no address / latitude / longitude); meetup café is picked on a map', () => {
  const app = read('public/app.js');
  assert.doesNotMatch(app, /<label>(Latitude|Longitude|Home location)<\/label>/);
  assert.doesNotMatch(app, /enter coordinates manually|Use my device location|getCurrentPosition|id="mLat"|id="lat"/);
  assert.match(app, /id="zip"[^>]*inputmode="numeric"[^>]*autocomplete="postal-code"[^>]*maxlength="5"/);
  assert.match(app, /\/places\/search\?q=/);
  assert.match(app, /\/places\/reverse\?lat=/);
  assert.match(app, /draggable: true/);
  assert.match(app, /L\.circle\(ll, \{ radius: mi \* MI_M/);
  assert.match(app, /id="dmap"/);
});

test('API: ZIP profile, legacy lat/lng users, and matching by ZIP centroid within both radii', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbzip-')), port = 43000 + Math.floor(Math.random() * 2000);
  const env = { ...process.env, DB_PATH: path.join(dir, 'zip.sqlite'), PORT: String(port), HOST: '127.0.0.1', DISABLE_RATE_LIMIT: '1', NODE_ENV: 'test', OVERPASS_URL: 'http://127.0.0.1:9/', ZIP_REMOTE: '0' };
  delete env.DATABASE_URL;
  const srv = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => srv.kill());
  await new Promise((res, rej) => { let o = ''; srv.stdout.on('data', (d) => { o += d; if (o.includes('running on')) res(); }); srv.on('close', () => rej(new Error('server exited: ' + o))); });
  const client = () => { let cookie = ''; return async (p, method = 'GET', body) => {
    const r = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CoffeeBuds', cookie }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, data: await r.json().catch(() => null) }; }; };
  let n = 0;
  const member = async (name, role, profile) => {
    const c = client();
    assert.strictEqual((await c('/signup', 'POST', { email: `z${++n}@example.com`, password: 'secret123', name, accept_terms: true })).status, 201);
    if (profile) { const r = await c('/profile', 'PUT', { name, ...profile }); assert.strictEqual(r.status, 200, JSON.stringify(r.data)); }
    await c('/topics', 'PUT', { topics: [{ label: 'Pottery', role }] });
    return c;
  };

  const host = await member('Host', 'teach');
  let me = (await host('/me')).data;
  assert.strictEqual(me.has_location, false); assert.strictEqual(me.needs_zip, true);
  for (const z of ['1234', 'abcde', '123456', '9720l']) {
    const r = await host('/profile', 'PUT', { name: 'Host', zip: z }); assert.strictEqual(r.status, 400); assert.match(r.data.error, /5-digit US ZIP/);
  }
  const nf = await host('/profile', 'PUT', { name: 'Host', zip: '00000' }); assert.strictEqual(nf.status, 400); assert.match(nf.data.error, /couldn't find that ZIP/);
  me = (await host('/profile', 'PUT', { name: 'Host', zip: '33602-0001' })).data;
  assert.strictEqual(me.zip, '33602'); assert.strictEqual(me.has_location, true); assert.strictEqual(me.needs_zip, false);
  assert.ok(Math.abs(me.lat - 27.95) < 0.01 && Math.abs(me.lng + 82.46) < 0.01, 'stored as the ZIP centroid (rounded)');
  me = (await host('/profile', 'PUT', { name: 'Host B', max_distance_mi: 9 })).data;
  assert.strictEqual(me.zip, '33602', 'omitting zip keeps the current area'); assert.strictEqual(me.max_distance_mi, 9);

  // Café at 204 E South St, Tampa. ZIP centroids: 33602 ~0.8 mi, 33612 ~7.5 mi, 33647 ~16 mi away.
  const near = await member('Near', 'learn', { zip: '33602' });
  const mid = await member('Mid', 'learn', { zip: '33612' });
  const midPicky = await member('Mid picky', 'learn', { zip: '33612', max_distance_mi: 5 });
  const far = await member('Far', 'learn', { zip: '33647' });
  const legacy = await member('Legacy', 'learn', { lat: 27.96, lng: -82.46 }); // older app build: raw coordinates, no ZIP
  const lm = (await legacy('/me')).data; assert.strictEqual(lm.has_location, true); assert.strictEqual(lm.needs_zip, true); assert.strictEqual(lm.zip, null);

  const when = new Date(Date.now() + 2 * 864e5).toISOString();
  const shop = { name: 'Pinned Café', address: '204 E South St, Tampa, FL', lat: 27.9425, lng: -82.456 };
  const mk = (radius_mi) => host('/invites', 'POST', { role: 'teach', topic: 'Pottery', shop, starts_at: when, radius_mi });
  const got = async (c, id) => (await c('/invites/inbox')).data.some((i) => i.id === id);
  const who = async (id) => { const out = []; for (const [k, c] of Object.entries({ near, mid, midPicky, far, legacy })) if (await got(c, id)) out.push(k); return out; };

  let r = await mk(10); assert.strictEqual(r.status, 201, JSON.stringify(r.data));
  assert.deepStrictEqual(await who(r.data.id), ['near', 'mid', 'legacy'], 'midPicky only allows 5 mi; far is outside 10 mi');
  r = await mk(2); assert.deepStrictEqual(await who(r.data.id), ['near', 'legacy']);
  r = await mk(15); assert.deepStrictEqual(await who(r.data.id), ['near', 'mid', 'legacy']);
  const d = (await host('/invites/' + r.data.id)).data;
  assert.strictEqual(d.shop_name, 'Pinned Café'); assert.strictEqual(d.radius_mi, 15); assert.strictEqual(d.my_status, 'host');

  // Moving to a nearby ZIP updates matching.
  await far('/profile', 'PUT', { name: 'Far', zip: '33603' });
  r = await mk(5); assert.deepStrictEqual(await who(r.data.id), ['near', 'far', 'legacy']);

  // Café search validates input before calling Nominatim.
  assert.strictEqual((await host('/places/search?q=ab')).status, 400);
  assert.strictEqual((await host('/places/reverse?lat=999&lng=0')).status, 400);
});
