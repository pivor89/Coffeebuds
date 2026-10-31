// App Store screenshots (iPhone 6.9", 1290x2796) of the real UI, rendered by headless Chromium against a local
// throwaway server with demo data. Writes appstore/screenshots/raw/*.png and captioned appstore/screenshots/*.png.
// Run: node scripts/appstore-screenshots.js   (needs: npx playwright install chromium)
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'appstore', 'screenshots'); const RAW = path.join(OUT, 'raw');
const PORT = 47000 + Math.floor(Math.random() * 1000), BASE = `http://127.0.0.1:${PORT}`;
// What the iOS app sends: Safari's WebView UA plus the CoffeeBudsApp marker (so no install hints, app-style session).
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 CoffeeBudsApp/1.0';
const DEMO = 'demo@coffeebuds.app', PW = 'coffee123'; // local dev seed only (never exists in production)

// Demo neighbourhood and cafés (coordinates approximate).
const HOME = { lat: 45.523, lng: -122.676 };
const CAFES = {
  coava: { name: 'Coava Coffee Roasters', address: '1300 SE Grand Ave', lat: 45.5133, lng: -122.6608 },
  heart: { name: 'Heart Coffee', address: '537 SW 12th Ave', lat: 45.5208, lng: -122.6840 },
  barista: { name: 'Barista', address: '539 NW 13th Ave', lat: 45.5266, lng: -122.6845 },
  case: { name: 'Case Study Coffee', address: '802 SW 10th Ave', lat: 45.5193, lng: -122.6823 },
};
const PEOPLE = {
  'demo@coffeebuds.app': ['Alex Rivera', 'Pearl District', 0, 0],
  'maya@example.com': ['Maya Chen', 'Nob Hill', 0.006, -0.012],
  'jordan@example.com': ['Jordan Brooks', 'Buckman', -0.004, 0.018],
  'priya@example.com': ['Priya Patel', 'Goose Hollow', -0.006, -0.012],
  'sam@example.com': ['Sam Okafor', 'Old Town', 0.002, 0.004],
  'lena@example.com': ['Lena Novak', 'Kerns', 0.004, 0.02],
  'diego@example.com': ['Diego Morales', 'Slabtown', 0.01, -0.01],
};

const CAPTIONS = [
  ['01-welcome', 'Swap skills with locals over coffee', 'Learn something new, or teach what you know'],
  ['02-invites', 'Invites from people nearby', 'Matched on what you want to learn and can teach'],
  ['03-meetup', 'Meet at a public café', 'See who is going, where, and when'],
  ['04-photos', 'Share the moment', 'Photos from real coffee meetups'],
  ['05-profile', 'Know who you are meeting', 'Profiles, topics, and one-tap block and report'],
  ['06-meetups', 'Your week of coffee', 'Every meetup you host or join, in one place'],
];

function client() {
  let cookie = '';
  return async (p, method = 'GET', body, type) => {
    const r = await fetch(`${BASE}/api${p}`, { method, headers: { 'Content-Type': type || 'application/json', 'X-Requested-With': 'CoffeeBuds', cookie }, body: type ? body : body && JSON.stringify(body) });
    const sc = r.headers.getSetCookie().find((c) => c.startsWith('cb.sid=')); if (sc) cookie = sc.split(';')[0];
    const data = await r.json().catch(() => null); if (r.status >= 400) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(data)}`); return data;
  };
}

async function seed() {
  const as = {};
  for (const [email, [name, label, dlat, dlng]] of Object.entries(PEOPLE)) {
    const c = client(); await c('/login', 'POST', { email, password: PW });
    await c('/profile', 'PUT', { name, location_label: label, lat: HOME.lat + dlat, lng: HOME.lng + dlng });
    as[email.split('@')[0]] = c;
  }
  await as.maya('/topics', 'PUT', { topics: [{ label: 'AI', role: 'teach' }, { label: 'Data science careers', role: 'teach' }, { label: 'Baking cookies', role: 'learn' }] });
  const day = (d, h, m = 0) => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(h, m, 0, 0); return t.toISOString(); };
  const inv = async (c, role, topic, shop, when, note, max = 4) => (await c('/invites', 'POST', { role, topic, shop, starts_at: when, note, max_attendees: max, radius_mi: 10 })).id;
  const ai = await inv(as.maya, 'teach', 'AI', CAFES.heart, day(2, 9, 30), "Bring a laptop. I'll walk through how I use AI tools at work, then open Q&A.");
  await inv(as.jordan, 'teach', 'Cake decorating', CAFES.coava, day(3, 15), 'Piping basics over a flat white. All levels welcome.');
  await inv(as.sam, 'learn', 'Spanish', CAFES.barista, day(4, 8), 'Looking for a patient conversation partner, beginner to intermediate.');
  await inv(as.priya, 'learn', 'Product management', CAFES.case, day(5, 12, 30), 'Moving from nursing into product. Would love an hour of advice.');
  await as.lena(`/invites/${ai}/rsvp`, 'POST', { status: 'accepted' });
  await as.jordan(`/invites/${ai}/rsvp`, 'POST', { status: 'accepted' });
  // Demo's own week: host one, accept one.
  const mine = await inv(as.demo, 'teach', 'Spanish', CAFES.case, day(6, 10), 'Conversation practice, Latin American Spanish.');
  await as.sam(`/invites/${mine}/rsvp`, 'POST', { status: 'accepted' }).catch(() => {});
  await as.demo(`/invites/${ai}/rsvp`, 'POST', { status: 'accepted' });
  // Photos (café scenes from the site's own image set).
  const post = async (c, file, caption, shop) => {
    const up = await c('/uploads', 'POST', fs.readFileSync(path.join(ROOT, 'public', 'images', 'paris', file)), 'image/webp');
    await c('/posts', 'POST', { image_id: up.id, caption, shop_id: shop });
  };
  const shopId = async (c, id) => (await c(`/invites/${id}`)).shop_id;
  const heart = await shopId(as.maya, ai);
  await post(as.lena, 'meetups.webp', 'Finally understand prompt chaining. Thanks Maya!', heart);
  await post(as.maya, 'inbox.webp', 'Great crowd for AI basics this morning ☕', heart);
  await post(as.sam, 'new.webp', 'Spanish practice, round two. ¡Gracias!', null);
  await post(as.maya, 'notifications.webp', 'Career chat turned into a two-hour conversation', null);
  await as.demo('/notifications/read', 'POST').catch(() => {});
  return { ai, mayaId: (await as.maya('/me')).id };
}

async function settle(p, ms = 900) { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(ms); }

(async () => {
  fs.mkdirSync(RAW, { recursive: true });
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', NODE_ENV: 'test', DISABLE_RATE_LIMIT: '1',
    DB_PATH: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cbshots-')), 's.sqlite') };
  delete env.DATABASE_URL;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { srv.stdout.on('data', (d) => /running on/.test(d) && res()); srv.on('exit', rej); });
  const browser = await chromium.launch();
  try {
    const { ai, mayaId } = await seed();
    const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA,
      geolocation: { latitude: HOME.lat, longitude: HOME.lng }, permissions: ['geolocation'] });
    const p = await ctx.newPage();
    const shot = async (name, at) => { await p.evaluate((sel) => { const el = sel && document.querySelector(sel); window.scrollTo(0, el ? el.getBoundingClientRect().top + window.scrollY - 70 : 0); }, at); await settle(p, 400); await p.screenshot({ path: path.join(RAW, name + '.png') }); console.log('shot', name); };
    await p.goto(BASE + '/#/signup'); await p.waitForSelector('#f #name'); await settle(p, 1500); await shot('01-welcome');
    await p.goto(BASE + '/#/login'); await p.waitForSelector('#email');
    await p.fill('#email', DEMO); await p.fill('#password', PW); await p.click('button[type=submit]');
    await p.waitForSelector('.invite'); await settle(p, 1500); await shot('02-invites');
    await p.goto(`${BASE}/#/invite/${ai}`); await p.waitForSelector('.leaflet-tile-loaded', { timeout: 15000 }).catch(() => {}); await settle(p, 2500); await shot('03-meetup');
    await p.goto(BASE + '/#/wall'); await p.waitForSelector('.post img'); await settle(p, 2000); await shot('04-photos', '.post');
    await p.goto(`${BASE}/#/user/${mayaId}`); await p.waitForSelector('.member'); await settle(p, 1500); await shot('05-profile');
    await p.goto(BASE + '/#/meetups'); await p.waitForSelector('.section-title'); await settle(p, 1500); await shot('06-meetups');

    // Captioned versions: a cream band with the headline (Cormorant Garamond) above the framed screenshot.
    const cap = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3 });
    const c = await cap.newPage();
    for (const [name, title, sub] of CAPTIONS) {
      const img = 'data:image/png;base64,' + fs.readFileSync(path.join(RAW, name + '.png')).toString('base64');
      await c.setContent(`<!doctype html><html><head><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600&family=Inter:wght@500&display=swap" rel="stylesheet">
        <style>html,body{margin:0;width:430px;height:932px;overflow:hidden;background:linear-gradient(180deg,#F7F4EE 0%,#EFE9DF 100%)}
        .band{height:176px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 28px;box-sizing:border-box}
        .mono{width:30px;height:30px;border-radius:7px;margin-bottom:10px}
        h1{font:600 33px/1.08 'Cormorant Garamond',serif;color:#1C1915;margin:0;letter-spacing:-.2px}
        p{font:500 13.5px/1.4 Inter,sans-serif;color:#7C5F34;margin:8px 0 0;letter-spacing:.02em}
        .phone{position:absolute;left:39px;top:188px;width:352px;height:763px;border-radius:38px;overflow:hidden;box-shadow:0 0 0 7px #1C1915,0 26px 50px rgba(28,25,21,.28)}
        .phone img{width:100%;display:block}</style></head>
        <body><div class="band"><img class="mono" src="data:image/png;base64,${fs.readFileSync(path.join(ROOT, 'public', 'icons', 'icon-192.png')).toString('base64')}"><h1>${title}</h1><p>${sub}</p></div>
        <div class="phone"><img src="${img}"></div></body></html>`, { waitUntil: 'networkidle' });
      await c.evaluate(() => document.fonts.ready); await c.waitForTimeout(300);
      await c.screenshot({ path: path.join(OUT, name + '.png') });
    }
    console.log('captioned screenshots written to', path.relative(ROOT, OUT));
  } finally { await browser.close(); srv.kill(); }
})().catch((e) => { console.error(e); process.exit(1); });
