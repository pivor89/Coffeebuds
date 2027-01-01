const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
let me = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// X-CB-Mode tells the server which login this is: the installed app keeps its own persistent cookie (cb.app); a website tab
// only ever uses cb.sid, so an app login can never silently sign in the browser.
const surface = () => (isStandalone() ? 'app' : 'web');
async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CoffeeBuds', 'X-CB-Mode': surface() }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = r.status; throw e; }
  return data;
}
// Upload raw image bytes (already resized/compressed on the device).
async function upload(path, blob, method = 'POST') {
  const r = await fetch('/api' + path, { method, headers: { 'Content-Type': blob.type || 'application/octet-stream', 'X-Requested-With': 'CoffeeBuds', 'X-CB-Mode': surface() }, body: blob });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Upload failed.');
  return data;
}
// Resize + re-encode on the device: handles phone camera photos (incl. HEIC on iOS, which the browser decodes) and keeps uploads small.
async function shrinkImage(file, max) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('Please choose a photo.');
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("Couldn't read that photo.")); im.src = URL.createObjectURL(file); }); }
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight, k = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  const enc = (type, q) => new Promise((res) => c.toBlob(res, type, q));
  let blob = await enc('image/webp', 0.85);
  if (!blob || blob.type !== 'image/webp') blob = await enc('image/jpeg', 0.85);
  if (!blob) throw new Error("Couldn't process that photo.");
  return blob;
}
// ---------- iOS app (Capacitor) native features ----------
// window.Capacitor is injected by the native shell (ios-app/); on the website none of this runs.
const nativePlugin = (name) => (isNativeApp() ? window.Capacitor?.Plugins?.[name] : null);
// Native camera / photo-library picker. Returns a Blob (JPEG) or null if the person cancelled.
async function nativePhoto(max) {
  const Camera = nativePlugin('Camera'); if (!Camera) return null;
  try {
    const p = await Camera.getPhoto({ resultType: 'base64', source: 'PROMPT', quality: 85, width: max, height: max, correctOrientation: true,
      saveToGallery: false, promptLabelHeader: 'Add a photo', promptLabelPhoto: 'Choose from library', promptLabelPicture: 'Take photo', promptLabelCancel: 'Cancel' });
    const bin = atob(p.base64String || ''); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/' + (p.format === 'png' ? 'png' : 'jpeg') });
  } catch (e) {
    if (/cancel/i.test(e?.message || '')) return null;
    if (/denied|permission/i.test(e?.message || '')) throw new Error('CoffeeBuds needs photo access. You can allow it in Settings → CoffeeBuds.');
    throw new Error("Couldn't open the camera.");
  }
}
// Push notifications: ask once after sign-in, send the APNs device token to the server, open the invite when a push is tapped.
const PUSH_KEY = 'cb_push_token';
let pushStarted = false;
async function setupPush() {
  const Push = nativePlugin('PushNotifications'); if (!Push || pushStarted || !me) return; pushStarted = true;
  try {
    await Push.removeAllListeners?.();
    Push.addListener('registration', ({ value }) => { try { localStorage.setItem(PUSH_KEY, value); } catch {} api('/push/register', { method: 'POST', body: { token: value, platform: 'ios' } }).catch(() => {}); });
    Push.addListener('registrationError', () => {});
    Push.addListener('pushNotificationActionPerformed', (a) => { const id = a?.notification?.data?.invite_id; location.hash = id ? '#/invite/' + id : '#/notifications'; });
    Push.addListener('pushNotificationReceived', () => api('/me').then((u) => { me = u; setBadge(u.unread); }).catch(() => {}));
    let perm = await Push.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await Push.requestPermissions();
    if (perm.receive === 'granted') await Push.register();
  } catch { /* push is optional */ }
}
// On sign-out, detach this device from the account so it stops getting that account's pushes.
async function teardownPush() {
  pushStarted = false; let token = null; try { token = localStorage.getItem(PUSH_KEY); localStorage.removeItem(PUSH_KEY); } catch {}
  if (token && me) await api('/push/unregister', { method: 'POST', body: { token } }).catch(() => {});
  await nativePlugin('PushNotifications')?.removeAllListeners?.().catch?.(() => {});
}
// Permanent "Install app" control (uses window.cbInstall from pwa.js). variant: 'button' (profile) or 'link' (landing).
function installControl(variant) {
  if (isNativeApp() || isStandalone()) return ''; // already the app
  const cls = variant === 'link' ? 'install-link' : 'btn ghost sm install-btn';
  return `<span class="install-slot" data-variant="${variant}"><button type="button" class="${cls}" data-install>📲 Install app</button></span>`;
}
function bindInstall(root = document) {
  const ci = window.cbInstall;
  root.querySelectorAll('.install-slot').forEach((slot) => {
    if (ci && ci.state() === 'installed') { slot.innerHTML = '<span class="install-done small">✓ App installed</span>'; return; }
    const b = slot.querySelector('[data-install]'); if (!b) return;
    b.onclick = async () => { if (!window.cbInstall) return toast('Installing is not supported in this browser.'); const r = await window.cbInstall.install(); if (r === 'accepted') toast('Installing CoffeeBuds ☕'); bindInstall(); };
  });
}
window.cbInstall?.onChange(() => bindInstall());
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2800); }
const avatar = (u, cls = '') => u.photo_url ? `<img class="avatar ${cls}" src="${esc(u.photo_url)}" alt="" referrerpolicy="no-referrer" data-initial="${esc((u.name || '?')[0].toUpperCase())}">`
  : `<span class="avatar ${cls}">${esc((u.name || '?')[0].toUpperCase())}</span>`;
// Broken avatar images fall back to the initial (no inline handlers, so the CSP can forbid them).
document.addEventListener('error', (e) => { const t = e.target; if (t.tagName === 'IMG' && t.classList.contains('avatar') && t.dataset.initial != null) {
  const sp = document.createElement('span'); sp.className = t.className; sp.textContent = t.dataset.initial; t.replaceWith(sp); } }, true);
const SAFETY = `<div class="card safety"><h3>☕ Safety tips</h3><ul class="small muted" style="margin:6px 0 0;padding-left:18px">
  <li>Meet only in public coffee shops — never at someone's home.</li><li>Tell a friend where you're going and when.</li>
  <li>Keep personal details (address, phone, finances) private until you trust someone.</li><li>Arrange your own transport and leave if you feel uncomfortable.</li>
  <li>Block or report anyone who makes you feel unsafe — reports are reviewed.</li></ul></div>`;
// Polished 1-15 mile range slider with a live value label. bindRange() keeps the label + filled track in sync.
const RADIUS_MAX = 15;
const miles = (n) => `${n} ${+n === 1 ? 'mile' : 'miles'}`;
const rangeField = (id, value, label) => `<div class="field range-field"><label for="${id}">${label.replace('__', `<output class="range-val" id="${id}Val" for="${id}">${esc(miles(value))}</output>`)}</label>
  <input type="range" class="range" id="${id}" min="1" max="${RADIUS_MAX}" step="1" value="${value}" aria-valuetext="${esc(miles(value))}">
  <div class="range-scale small muted" aria-hidden="true"><span>1 mi</span><span>${RADIUS_MAX} mi</span></div></div>`;
function bindRange(id, onChange) {
  const el = $('#' + id), out = $('#' + id + 'Val');
  const sync = () => { const v = +el.value; out.textContent = miles(v); el.setAttribute('aria-valuetext', miles(v)); el.style.setProperty('--pct', ((v - 1) / (RADIUS_MAX - 1)) * 100 + '%'); onChange?.(v); };
  el.addEventListener('input', sync); sync(); return () => +el.value;
}
const roleBadge = (r) => r === 'learn' ? '<span class="pill learn">📖 Learn</span>' : '<span class="pill teach">🎓 Teach</span>';
const fmtDate = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const empty = (icon, title, text, cta = '') => `<div class="card empty"><div class="icon">${icon}</div><h3>${title}</h3><p class="muted">${text}</p>${cta}</div>`;
const setBadge = (n) => { const b = $('#badge'); b.hidden = !n; b.textContent = n > 9 ? '9+' : n; };
async function refreshMe() { try { me = await api('/me'); setBadge(me.unread); markReturning(); } catch { me = null; } }
// First-time visitors land on sign-up; anyone who has signed in on this device before lands on log in.
const RETURNING_KEY = 'cb_returning';
function markReturning() { try { localStorage.setItem(RETURNING_KEY, '1'); } catch {} }
function defaultAuthRoute() { try { return localStorage.getItem(RETURNING_KEY) ? 'login' : 'signup'; } catch { return 'signup'; } }

// Sign-out-on-close: a plain browser tab gets a session cookie (no Max-Age), so closing the browser ends the login.
// Browsers that restore session cookies ("continue where you left off") are caught by a per-tab sessionStorage marker
// set at login: no marker + a non-remembered session at startup => log out. The installed app always stays signed in.
const ALIVE_KEY = 'cb_tab_alive';
// The iOS app is a Capacitor shell that loads this site; it counts as the installed app (own persistent cb.app login).
function isNativeApp() {
  try { return !!window.Capacitor?.isNativePlatform?.() || /CoffeeBudsApp\//.test(navigator.userAgent || ''); } catch { return false; }
}
function isStandalone() {
  try { return isNativeApp() || window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || window.matchMedia('(display-mode: minimal-ui)').matches || navigator.standalone === true; }
  catch { return false; }
}
function markTabAlive() { try { sessionStorage.setItem(ALIVE_KEY, '1'); } catch {} }
function tabAlive() { try { return sessionStorage.getItem(ALIVE_KEY) === '1'; } catch { return false; } }
function clearTabAlive() { try { sessionStorage.removeItem(ALIVE_KEY); } catch {} }
// Pure decision used at startup (and in tests): log out only a non-remembered session in a browser tab that never logged in.
function shouldForceLogout({ hasSession, remember, standalone, alive }) { return !!hasSession && !remember && !standalone && !alive; }
// Only a website login with "Keep me signed in" ticked survives closing the tab. Sessions made by the installed app
// (or older sessions with no record of how they were made) count as not remembered in a browser tab.
function webRemembered(u) { return !!u?.remember && u?.via === 'web'; }
// A new tab opened while another CoffeeBuds tab is still open (e.g. from a link) inherits that tab's live login.
const tabChannel = (() => { try { return new BroadcastChannel('cb_tabs'); } catch { return null; } })();
if (tabChannel) tabChannel.onmessage = (e) => { if (e.data === 'ping' && tabAlive()) tabChannel.postMessage('pong'); };
function anotherTabAlive(ms = 300) {
  if (!tabChannel) return Promise.resolve(false);
  return new Promise((res) => {
    const done = (v) => { tabChannel.removeEventListener('message', on); clearTimeout(t); res(v); };
    const on = (e) => { if (e.data === 'pong') done(true); };
    const t = setTimeout(() => done(false), ms);
    tabChannel.addEventListener('message', on); tabChannel.postMessage('ping');
  });
}
let startupChecked = false;
async function enforceSignOutOnClose() {
  startupChecked = true;
  if (isStandalone() || tabAlive()) return false;
  let u = null; try { u = await api('/me'); } catch { u = null; }
  if (tabAlive()) return false; // signed in by the form on this tab while we were checking
  me = u;
  if (!shouldForceLogout({ hasSession: !!me, remember: webRemembered(me), standalone: false, alive: false })) { if (me) markTabAlive(); return false; }
  if (await anotherTabAlive()) { markTabAlive(); return false; }
  await api('/logout', { method: 'POST' }).catch(() => {}); me = null; setBadge(0);
  return true;
}

// ---------- Router ----------
// Views a logged-out visitor may open. Logged-in members visiting any of them go to #/inbox.
const PUBLIC_ROUTES = ['login', 'signup', 'peek', 'forgot'];
const routes = { login: authView('login'), signup: authView('signup'), peek: peekView, forgot: forgotView, inbox, nearby, edit: editMeetup, wall, admin: adminView, new: newMeetup, meetups, profile, notifications, invite: (id) => inviteDetail(id), shared: (token) => inviteDetail(null, token), user: userView };
// Logged-out landing that can be drawn before any API call: an explicit #/signup or #/login, or a first-time device on the
// default route. Returns the view name to draw immediately, or null when we must check the session first.
function instantAuthView(name) {
  if (location.pathname === '/admin') return null;
  if (name === 'signup' || name === 'login') return name;
  if ((!location.hash || location.hash === '#/' || location.hash === '#/inbox') && defaultAuthRoute() === 'signup') return 'signup';
  return null;
}
// Draw one view (shared by the normal router and the instant first paint).
async function paint(name, arg) {
  $('#topbar').hidden = !me; $('#adminLink').hidden = !me?.is_admin; app.className = me ? 'container' : '';
  document.body.className = 'page-' + (routes[name] ? name : 'inbox');
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
  app.innerHTML = '<p class="muted">Brewing…</p>';
  try { await (routes[name] || inbox)(arg); app.firstElementChild?.classList.add('view-enter'); } catch (e) { app.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}
async function router() {
  // /admin is a real server path (only served to admins); every other view is a hash route on /.
  if (location.pathname === '/admin' && location.hash && location.hash !== '#/admin') return location.replace('/' + location.hash);
  const [, name = location.pathname === '/admin' ? 'admin' : 'inbox', arg] = location.hash.split('/');
  const authShare = (name === 'signup' || name === 'login') && arg && /^[A-Za-z0-9_-]{22}$/.test(arg) ? arg : null;
  if (authShare) { try { sessionStorage.setItem('cb_next', '#/shared/' + authShare); } catch {} }
  // An installed app normally starts at /, so recover an invitation opened earlier on this device.
  if (!startupChecked && isStandalone() && (!location.hash || location.hash === '#/' || location.hash === '/')) {
    const pending = pendingSharedInvite();
    if (pending) {
      clearPendingSharedInvite();
      history.replaceState(null, '', location.pathname + location.search + '#/shared/' + pending);
      return router();
    }
  }
  // First paint: show the sign-up / log-in view right away (no waiting on a sleeping server), then check the session
  // in the background and switch to the member view if this browser is already signed in.
  const instant = !startupChecked && !me ? instantAuthView(name) : null;
  if (instant) {
    startupChecked = true;
    if (location.hash !== '#/' + instant) history.replaceState(null, '', location.pathname + location.search + '#/' + instant);
    await paint(instant);
    (async () => {
      if (await enforceSignOutOnClose()) return; // a session that must not outlive the tab was signed out; stay on this view
      if (!me && (isStandalone() || tabAlive())) await refreshMe();
      if (me && PUBLIC_ROUTES.includes(location.hash.split('/')[1] || '')) { setBadge(me.unread); markReturning(); const dest = sharedAuthDestination(); location.hash = dest || '#/inbox'; }
    })().catch(() => {});
    return;
  }
  if (!startupChecked && await enforceSignOutOnClose()) {
    if (!PUBLIC_ROUTES.includes(name) && location.hash && location.hash !== '#/' && location.hash !== '#/inbox') { try { sessionStorage.setItem('cb_next', location.hash); } catch {} }
    if (name !== 'peek' && location.hash !== '#/login') return (location.hash = '#/login');
  }
  // #/peek is public, but we still check the session so members are sent to their normal home.
  if (!me && !['login', 'signup'].includes(name)) await refreshMe();
  if (!me && !PUBLIC_ROUTES.includes(name)) {
    // Remember a deep link (e.g. #/invite/42) so we can return there after auth.
    if (location.hash && location.hash !== '#/' && location.hash !== '#/inbox') { try { sessionStorage.setItem('cb_next', location.hash); } catch {} }
    return (location.hash = '#/' + defaultAuthRoute());
  }
  if (me && PUBLIC_ROUTES.includes(name)) {
    const dest = sharedAuthDestination();
    if (dest) return (location.hash = dest);
  }
  if (me && PUBLIC_ROUTES.includes(name)) return (location.hash = '#/inbox');
  await paint(name, arg);
  if (me) setupPush();
  if (me) api('/me').then((u) => { me = u; setBadge(u.unread); }).catch(() => {});
}
addEventListener('hashchange', router);
document.addEventListener('click', async (e) => {
  const lo = e.target.closest('[data-logout]'); if (!lo) return;
  e.preventDefault(); await teardownPush(); await api('/logout', { method: 'POST' }).catch(() => {}); clearTabAlive(); me = null; setBadge(0); location.hash = '#/login'; toast('Signed out. See you soon ☕');
});
setInterval(() => me && api('/me').then((u) => { me = u; setBadge(u.unread); }).catch(() => {}), 30000);

// Lightweight sign-up funnel counters (no cookies, no personal data): view, start, submit, invalid, error.
const tracked = new Set();
function track(event, once = true) {
  if (once && tracked.has(event)) return; tracked.add(event);
  fetch('/api/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CoffeeBuds', 'X-CB-Mode': surface() }, body: JSON.stringify({ event }) }).catch(() => {});
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Client-side checks: every problem at once, next to its field (the server re-checks everything).
function validateAuth({ isUp, name, email, password }) {
  const errs = {};
  if (isUp && !String(name || '').trim()) errs.name = 'Please enter your name.';
  if (!EMAIL_RE.test(String(email || '').trim())) errs.email = 'Please enter a valid email.';
  if (isUp) {
    if (String(password || '').length < 8) errs.password = 'Password must be at least 8 characters.';
    else if (new TextEncoder().encode(password).length > 72) errs.password = 'Password is too long (max 72 bytes).';
  } else if (!password) errs.password = 'Please enter your password.';
  return errs;
}

// ---------- Auth ----------
function authView(mode) {
  return () => {
    const isUp = mode === 'signup';
    const field = (id, label, attrs) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" ${attrs} aria-describedby="${id}Err"><div class="field-err" id="${id}Err" role="alert"></div></div>`;
    app.innerHTML = `<div class="auth${isUp ? ' is-signup' : ''}">
      <section class="hero"><a class="brand" href="#/signup" aria-label="CoffeeBuds home"><img src="/icons/mark-64.png" alt="" width="22" height="22"><span>CoffeeBuds</span></a>
        <div class="hero-copy"><p class="launch">Invite someone to learn over coffee at a coffee shop you like.</p>
        <h1>Swap skills with locals<br><em>over coffee.</em></h1>
        <p class="hero-sub">Meet people nearby at a public café to learn something new or teach what you know: AI tools, career advice, languages, design. Ask to learn, offer to teach, and we'll invite the right people within up to 15 miles.</p>
        <figure class="hero-photo"><img src="/images/paris/login.webp" alt="Three people talking over coffee at an outdoor café table" width="1400" height="934" fetchpriority="high" decoding="async"></figure>
        <ul class="feats"><li>Learn</li><li>Share</li><li>Always in a public café</li></ul></div>
        <p class="foot small">made with espresso ☕</p></section>
      <section class="panel"><div class="panel-inner"><form class="card" id="f" novalidate>
        <h2>${isUp ? 'Create your free account' : 'Welcome back'}</h2>
        <p class="muted small" style="margin-top:-4px">${isUp ? 'Takes 30 seconds. No credit card.' : 'Log in to see your invites.'}</p>
        <div id="err"></div>
        ${isUp ? field('name', 'Name', 'autocomplete="name" maxlength="80" required') : ''}
        ${field('email', 'Email', 'type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" maxlength="254" required')}
        ${field('password', 'Password', `type="password" autocomplete="${isUp ? 'new-password' : 'current-password'}" minlength="${isUp ? 8 : 1}" maxlength="128" required${isUp ? ' placeholder="At least 8 characters"' : ''}`)}
        ${isUp ? '' : `<p class="small forgot-link"><a href="#/forgot">Forgot password?</a></p>`}
        ${isStandalone() ? '' : `
        <label class="check keep-signed-in" for="remember"><input id="remember" type="checkbox"> <span>Keep me signed in</span></label>
        <p class="small muted keep-hint">Otherwise you're signed out when you close this tab.</p>`}
        ${isUp ? `<label class="check terms-check" for="terms"><input id="terms" type="checkbox" aria-describedby="termsErr"> <span>I'm 18 or older and agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Use</a> and <a href="/terms#guidelines" target="_blank" rel="noopener">Community Guidelines</a>, which have zero tolerance for objectionable content or abusive behavior. See our <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
        <div class="field-err" id="termsErr" role="alert"></div>` : ''}
        <button class="btn block" type="submit" id="authBtn">${isUp ? 'Sign up free' : 'Log in'}</button>
        <p class="small muted" style="text-align:center;margin-top:16px">${isUp ? 'Already a member? <a href="#/login" data-to-login>Log in</a>' : 'New here? <a href="#/signup">Create an account</a>'}</p>
        ${isUp ? '' : `<p class="small muted install-row" style="text-align:center;margin-top:6px">${installControl('link')}</p>`}
      </form>
      ${isUp ? `<div class="card founding"><h3>Be a founding member</h3>
        <p class="small muted">CoffeeBuds is just opening its first tables. Join now to shape the topics and meet the first members near you.</p>
        <ol class="mini-steps">
          <li><b>Ask to learn or offer to teach.</b> Pick a topic, a café and a time.</li>
          <li><b>We invite people nearby.</b> Members with the opposite role, within up to 15 miles.</li>
          <li><b>Meet over coffee.</b> Always in a public café. Swap what you know.</li></ol>
        <p class="small" style="margin:10px 0 0"><a href="#/peek" data-peek-link>Peek inside →</a></p></div>` : ''}
      </div></section></div>`;
    if (!isStandalone()) bindInstall(app);
    if (isUp) { track('signup_view'); $('#f').addEventListener('input', () => track('signup_start'), { once: true }); }
    let busy = false;
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return; // guard against double taps while the request is in flight
      const form = $('#f'), btn = $('#authBtn');
      const showErr = (msg) => { const box = $('#err'); if (box && document.contains(box)) box.innerHTML = msg ? `<div class="error">${esc(msg)}</div>` : ''; };
      // The installed app always stays signed in; in a browser tab it's the "Keep me signed in" box.
      const remember = isStandalone() || !!$('#remember')?.checked;
      const body = { email: $('#email').value, password: $('#password').value, name: $('#name')?.value, remember };
      const errs = validateAuth({ isUp, ...body });
      if (isUp) { body.accept_terms = !!$('#terms')?.checked; if (!body.accept_terms) errs.terms = 'Please agree to the Terms of Use and Community Guidelines.'; }
      for (const k of ['name', 'email', 'password', 'terms']) {
        const inp = $('#' + k, form), out = $('#' + k + 'Err', form); if (!inp) continue;
        inp.toggleAttribute('aria-invalid', !!errs[k]); if (out) out.textContent = errs[k] || '';
      }
      showErr('');
      if (Object.keys(errs).length) { if (isUp) track('signup_invalid', false); $('#' + Object.keys(errs)[0], form)?.focus(); return; }
      busy = true; btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      const label = btn.textContent; btn.textContent = isUp ? 'Creating your account…' : 'Logging in…';
      if (isUp) track('signup_submit', false);
      try {
        me = await api(isUp ? '/signup' : '/login', { method: 'POST', body }); markReturning(); markTabAlive();
        let next = null; try { next = sessionStorage.getItem('cb_next'); sessionStorage.removeItem('cb_next'); } catch {}
        // A pending deep link (e.g. an invite someone opened while logged out) wins after sign-up as well as log in.
        const deep = sharedAuthDestination() || (next && /^#\/[a-z]+(\/[\w-]+)?$/.test(next) ? next : null);
        location.hash = deep || (isUp ? '#/profile' : '#/inbox');
        if (isUp) toast(deep ? 'Welcome! Add your location and topics in Profile to get matched.' : 'Welcome! Add your location and topics to get matched.');
      } catch (err) {
        if (isUp) track('signup_error', false);
        showErr(err.message);
      } finally {
        busy = false; if (document.contains(btn)) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = label; }
      }
    };
  };
}

// ---------- Public sneak peek (#/peek) ----------
// Logged-out preview. Shows only what /api/public/peek returns (aggregated + anonymized, real data only).
// Ideas are clearly labeled as ideas, never dressed up as member activity.
const JOIN = (label = 'Join free to connect') => `<a class="btn caramel sm join-cta" href="#/signup">${label} →</a>`;
const partOfDay = (d) => { const h = d.getHours(); return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'; };
const peekWhen = (iso) => { const d = new Date(iso); return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · ${partOfDay(d)}`; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
async function peekView() {
  let d = null; try { d = await api('/public/peek'); } catch { d = null; }
  const ideas = d?.ideas?.length ? d.ideas : ['Spanish', 'Guitar', 'AI tools', 'Sourdough', 'Resume help', 'Photography'];
  const up = d?.upcoming || [], topics = (d?.topics || []).slice(0, 8), photos = d?.photos || [];
  const hasLive = up.length || topics.length || photos.length;
  const reqCard = (i) => `<article class="card peek-item">
      <div class="row" style="gap:8px">${roleBadge(i.role)}<span class="small muted">${i.spots_left ? plural(i.spots_left, 'spot', 'spots') + ' left' : ''}</span></div>
      <h3>${esc(i.topic)}</h3>
      <div class="small muted">${i.host ? `${esc(i.host)} ${i.role === 'learn' ? 'wants to learn this' : 'can share this'}` : (i.role === 'learn' ? 'A member wants to learn this' : 'A member can share this')}</div>
      <div class="meta"><span>☕ A local café</span><span>🗓 ${esc(peekWhen(i.starts_at))}</span><span>📍 Within ${esc(miles(i.within_mi))}</span></div>
      <div class="peek-cta">${JOIN()}</div></article>`;
  const topicCard = (t) => `<div class="peek-topic"><div><b>${esc(t.label)}</b><span class="small muted">${[t.learners ? `${t.learners} learning` : '', t.teachers ? `${t.teachers} teaching` : ''].filter(Boolean).join(' · ')}</span></div>
      <a class="small" href="#/signup">Join free to connect →</a></div>`;
  app.innerHTML = `<div class="peek">
    <header class="peek-bar"><a href="#/signup" class="brand"><img src="/icons/mark-64.png" alt="" width="22" height="22"><span>CoffeeBuds</span></a><nav class="row" style="gap:8px"><a class="small" href="#/login">Log in</a><a class="btn caramel sm" href="#/signup">Join free</a></nav></header>
    <section class="peek-hero"><p class="eyebrow">A peek inside</p><h1>Learn something new,<br><em>one cup at a time.</em></h1>
      <p>Neighbors meet at local cafés to swap skills. Here's a look around. No account needed to look.</p></section>
    ${up.length ? `<div class="section-title"><h2>Open coffee requests</h2><span class="small muted">real, from members</span></div><div class="stack">${up.map(reqCard).join('')}</div>` : ''}
    ${photos.length ? `<div class="section-title"><h2>From recent meetups</h2></div><div class="peek-photos">${photos.map((p) => `<figure class="card peek-photo"><img src="${esc(p.image_url)}" alt="Coffee meetup photo" loading="lazy" ${p.width ? `width="${p.width}" height="${p.height}"` : ''}>
      <figcaption>${p.topic ? `<span class="pill status-pending">${esc(p.topic)}</span>` : '<span class="small muted">Coffee meetup</span>'}${JOIN()}</figcaption></figure>`).join('')}</div>` : ''}
    ${topics.length ? `<div class="section-title"><h2>What members want to learn &amp; teach</h2></div><div class="card"><div class="peek-topics">${topics.map(topicCard).join('')}</div></div>` : ''}
    ${!up.length && !photos.length ? `<div class="card peek-early"><div class="icon">☕</div><h2>Early days. Grab the first table.</h2>
      <p class="muted">CoffeeBuds is brand new, so there are no open meetups to show yet. We'll never fill this page with made-up activity. Start one and be one of the first in your area.</p>
      ${JOIN('Be one of the first in your area')}</div>` : ''}
    <div class="section-title"><h2>How it works</h2></div>
    <ol class="peek-steps">
      <li class="card"><span class="num">1</span><div><b>Ask to learn or offer to teach</b><p class="small muted">Pick a topic, a café and a time. Spanish, spreadsheets, sourdough: anything goes.</p></div></li>
      <li class="card"><span class="num">2</span><div><b>We match people within up to 15 miles</b><p class="small muted">Neighbors with the opposite role on your topic get an invite. You choose the radius.</p></div></li>
      <li class="card"><span class="num">3</span><div><b>Meet over coffee</b><p class="small muted">Always in a public café. Swap what you know, make a friend.</p></div></li></ol>
    <div class="section-title"><h2>Popular things to learn over coffee</h2></div>
    <div class="card"><p class="small muted" style="margin-top:0">Ideas to get you started. These are prompts, not posts from members.</p>
      <div class="chips">${ideas.map((t) => `<a class="chip suggest idea" href="#/signup">${esc(t)}</a>`).join('')}</div></div>
    <section class="card peek-final"><h2>Be one of the first in your area</h2><p>Free, takes 30 seconds. Your exact address is never shown to anyone.</p>
      <a class="btn caramel block" href="#/signup">Join free to connect →</a><p class="small" style="text-align:center;margin:12px 0 0">Already a member? <a href="#/login">Log in</a></p></section>
    <p class="small muted peek-privacy">${hasLive ? 'Members are shown by first initial only, with rough distance. Never names, addresses or exact locations.' : 'When members post, you\'ll see first initials and rough distance only. Never names, addresses or exact locations.'}</p>
    <p class="foot small muted">made with espresso ☕</p></div>`;
  window.scrollTo(0, 0);
}

// ---------- Invite card ----------
function inviteCard(i, { actions = true, share = false } = {}) {
  const st = i.my_status;
  return `<article class="card invite" data-id="${i.id}">
    ${avatar({ name: i.creator_name, photo_url: i.creator_photo })}
    <div><div class="row" style="gap:8px">${roleBadge(i.role)}${st && st !== 'host' && st !== 'nearby' ? `<span class="pill status-${st}">${st}</span>` : ''}${i.cancelled_at ? '<span class="pill status-declined">Cancelled</span>' : ''}${i.topic_match ? '<span class="pill teach">Matches your topics</span>' : ''}${i.relation ? `<span class="pill status-pending">${i.relation === 'host' ? 'Hosting' : 'Attending'}</span>` : ''}</div>
      <h3 style="margin:8px 0 0"><a href="#/invite/${i.id}" style="color:inherit;text-decoration:none">${esc(i.topic_label)}</a></h3>
      <div class="small muted">${i.creator_id && i.creator_id !== me?.id ? `<a href="#/user/${i.creator_id}">${esc(i.creator_name)}</a>` : esc(i.creator_name)} ${i.role === 'learn' ? 'wants to learn this' : 'can share this'}</div>
      <div class="meta"><span>☕ ${i.shop_lat != null || i.shop_address ? `<a class="shop-link" href="${esc(mapsLink(i.shop_name, i.shop_address, i.shop_lat, i.shop_lng))}" target="_blank" rel="noopener">${esc(i.shop_name)}</a>` : esc(i.shop_name)}</span><span>🗓 ${fmtDate(i.starts_at)}</span>${i.distance_mi != null ? `<span>📍 ${i.distance_mi} mi from you</span>` : ''}${(st === 'host' || i.relation === 'host') && i.radius_mi ? `<span>🎯 Within ${i.radius_mi} mi</span>` : ''}<span title="Including the host">👥 ${Number(i.accepted_count) + 1} of ${Number(i.max_attendees) + 1} going (incl. host)</span></div>
      ${i.note ? `<div class="note">“${esc(i.note)}”</div>` : ''}
      ${i.going?.length ? `<div class="row small muted" style="margin-top:10px"><div class="avatars">${i.going.slice(0, 5).map((g) => avatar(g)).join('')}</div>${i.going.map((g) => esc(g.name.split(' ')[0])).join(', ')} going</div>` : ''}
      ${share && i.relation === 'host' && shareButton(i) ? `<div style="margin-top:12px">${shareButton(i)}</div>` : ''}
    </div>
    ${actions && st === 'nearby' && !i.cancelled_at && new Date(i.starts_at) > Date.now() ? `<div class="actions row" style="flex-direction:column;align-items:stretch">
      <button class="btn caramel sm" data-join="${i.id}">Join</button></div>` : ''}
    ${actions && st && st !== 'host' && st !== 'nearby' && !i.cancelled_at && new Date(i.starts_at) > Date.now() ? `<div class="actions row" style="flex-direction:column;align-items:stretch">
      <button class="btn caramel sm" data-rsvp="accepted" ${st === 'accepted' ? 'disabled' : ''}>${st === 'accepted' ? '✓ Going' : 'Accept'}</button>
      <button class="btn ghost sm" data-rsvp="declined" ${st === 'declined' ? 'disabled' : ''}>Decline</button></div>` : ''}
  </article>`;
}
function bindJoin(root, after, sharedToken = null) {
  root.querySelectorAll('[data-join]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { await api(`/meetups/${b.dataset.join}/join`, { method: 'POST', ...(sharedToken ? { body: { share: sharedToken } } : {}) }); if (sharedToken) clearPendingSharedInvite(); toast("You're in! ☕"); after(); }
    catch (e) { b.disabled = false; toast(e.message); }
  }));
}
function bindRsvp(root, after) {
  root.querySelectorAll('[data-rsvp]').forEach((b) => (b.onclick = async () => {
    const id = b.closest('[data-id]').dataset.id;
    try { await api(`/invites/${id}/rsvp`, { method: 'POST', body: { status: b.dataset.rsvp } }); toast(b.dataset.rsvp === 'accepted' ? "You're in! ☕" : 'Declined.'); after(); }
    catch (e) { toast(e.message); }
  }));
}

// ---------- Inbox ----------
async function inbox() {
  let filter = '';
  const render = async () => {
    const list = await api('/invites/inbox' + (filter ? '?role=' + filter : ''));
    app.innerHTML = `<div class="row between pagehead"><div><h1>Your invites</h1><p class="muted" style="margin-top:-6px">Coffee meetups that match your topics nearby.</p></div>
      <div class="row" style="gap:8px"><a class="btn ghost sm" href="#/nearby">Nearby meetups</a><div class="seg" id="seg">${[['', 'All'], ['learn', 'Learn'], ['teach', 'Share']].map(([v, l]) => `<button data-v="${v}" class="${filter === v ? 'on' : ''}">${l}</button>`).join('')}</div></div></div>
      <div class="stack" style="margin-top:20px">${list.length ? list.map((i) => inviteCard(i)).join('') :
        empty('🫖', 'No invites yet', !me.lat ? 'Add your ZIP code and topics so neighbors can find you.' : (!me.topics.length ? 'Add a few topics you want to learn or can share, and matching meetups nearby will show up here. You can also browse meetups near you.' : 'When someone nearby wants to learn what you can share (or can share what you want to learn), it shows up here. You can also browse meetups near you.'),
          `<div class="row" style="gap:8px;justify-content:center">${!me.lat ? '<a class="btn" href="#/profile">Complete your profile</a>' : !me.topics.length ? '<a class="btn" href="#/profile">Add your topics</a>' : '<a class="btn" href="#/new">Start a meetup</a>'}<a class="btn ghost" href="#/nearby">Browse nearby meetups</a></div>`)}</div>`;
    $('#seg').querySelectorAll('button').forEach((b) => (b.onclick = () => { filter = b.dataset.v; render(); }));
    bindRsvp(app, render);
  };
  await render();
}

// ---------- Share invite ----------
function pendingSharedInvite() {
  try {
    const p = JSON.parse(localStorage.getItem('cb_shared_invite') || 'null');
    if (p && /^[A-Za-z0-9_-]{22}$/.test(p.token) && Date.now() - p.at < 2 * 864e5) return p.token;
  } catch {}
  return null;
}
function clearPendingSharedInvite() { try { localStorage.removeItem('cb_shared_invite'); } catch {} }
function sharedAuthDestination() {
  const [, name, arg] = location.hash.split('/');
  let dest = null;
  if ((name === 'signup' || name === 'login') && arg && /^[A-Za-z0-9_-]{22}$/.test(arg)) dest = '#/shared/' + arg;
  else {
    try { const next = sessionStorage.getItem('cb_next'); if (next && /^#\/shared\/[A-Za-z0-9_-]{22}$/.test(next)) dest = next; } catch {}
  }
  if (dest) { try { sessionStorage.removeItem('cb_next'); } catch {} }
  return dest;
}
function shareButton(i) {
  if (!i.share_url || i.cancelled_at || !(new Date(i.starts_at) > Date.now())) return '';
  return `<button type="button" class="btn ghost sm" data-share-invite="${esc(i.share_url)}" data-share-topic="${esc(i.topic_label)}">Share invite</button>`;
}
async function copyShareUrl(url) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); toast('Link copied'); return; }
  } catch {}
  const previous = document.activeElement;
  const field = document.createElement('textarea');
  field.value = url; field.setAttribute('readonly', ''); field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(field); field.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch {}
  field.remove(); previous?.focus?.();
  if (copied) toast('Link copied');
  else prompt('Copy this invitation link:', url);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-share-invite]');
  if (!b) return;
  const url = b.dataset.shareInvite, topic = b.dataset.shareTopic || 'a coffee meetup';
  if (typeof navigator.share === 'function') {
    // Call directly from the click so mobile browsers retain the user gesture.
    try {
      Promise.resolve(navigator.share({ title: `CoffeeBuds: ${topic}`, text: `Join me for coffee on CoffeeBuds — ${topic}.`, url })).catch((err) => {
        if (err?.name !== 'AbortError') copyShareUrl(url);
      });
    } catch { copyShareUrl(url); }
  } else copyShareUrl(url);
});

async function inviteDetail(id, sharedToken = null) {
  let i;
  try { i = await api(sharedToken ? '/shared/' + encodeURIComponent(sharedToken) : '/invites/' + id); }
  catch (e) { if (sharedToken && isStandalone()) clearPendingSharedInvite(); throw e; }
  const reload = () => inviteDetail(id, sharedToken);
  if (sharedToken) {
    if (!isStandalone() && !i.cancelled_at && new Date(i.starts_at) > Date.now() && !['host', 'accepted'].includes(i.my_status)) {
      try { localStorage.setItem('cb_shared_invite', JSON.stringify({ token: sharedToken, at: Date.now() })); } catch {}
    } else clearPendingSharedInvite();
  }
  const full = Number(i.accepted_count) >= Number(i.max_attendees);
  const isHost = i.my_status === 'host', upcoming = new Date(i.starts_at) > Date.now();
  app.innerHTML = `<a href="${isHost ? '#/meetups' : '#/inbox'}" class="small">← Back</a><div class="stack" style="margin-top:12px">
    ${i.cancelled_at ? '<div class="warn">This meetup was cancelled by the host.</div>' : ''}${inviteCard(i)}
    ${sharedToken && full && upcoming && !i.cancelled_at && !['host', 'accepted'].includes(i.my_status) ? '<div class="warn">This meetup is full. No spots are left.</div>' : ''}
    ${shareButton(i) ? `<div class="card share-invite-card"><div><h3>Invite friends</h3><p class="small muted">Send this meetup to friends, even if they don't have CoffeeBuds yet.</p></div>${shareButton(i)}</div>` : ''}
    ${isHost && upcoming && !i.cancelled_at ? `<div class="card"><h3>Manage meetup</h3><p class="small muted">Change the time, café, topic, details or group size, or cancel. People you invited or who joined are notified in the app.</p>
      <div class="row" style="gap:8px"><a class="btn sm" href="#/edit/${i.id}">Edit meetup</a><button type="button" class="btn ghost sm" id="cancelMeetup">Cancel meetup</button></div></div>` : ''}
    <div class="card"><h3>Where</h3><p class="muted">☕ <b><a class="shop-link" href="${esc(mapsLink(i.shop_name, i.shop_address, i.shop_lat, i.shop_lng))}" target="_blank" rel="noopener">${esc(i.shop_name)}</a></b>${i.shop_address ? ' · ' + esc(i.shop_address) : ''}</p><div class="map map-sm" id="dmap" role="img" aria-label="Map of ${esc(i.shop_name)}"></div>
    <p class="small" style="margin:10px 0 0"><a href="${esc(mapsLink(i.shop_name, i.shop_address, i.shop_lat, i.shop_lng))}" target="_blank" rel="noopener">Open in Maps ↗</a></p>
    ${i.my_status === 'host' ? `<p class="small muted" style="margin-top:12px">${Number(i.accepted_count) + 1} of ${Number(i.max_attendees) + 1} going, including you · Invited ${i.counts.total} within ${esc(miles(i.radius_mi ?? RADIUS_MAX))} · ${i.going.length} ${i.going.length === 1 ? 'guest' : 'guests'} joined · ${i.counts.declined || 0} declined · ${i.counts.pending || 0} pending</p>` : ''}</div>
    ${i.creator_id !== me.id ? `<div class="card"><h3>Hosted by <a href="#/user/${i.creator_id}">${esc(i.creator_name)}</a></h3><p class="small muted">Something off? Blocking hides you from each other; reports go to the CoffeeBuds team.</p>
      <div class="row" style="gap:8px"><button class="btn ghost sm" id="block">Block ${esc(i.creator_name.split(' ')[0])}</button><button class="btn ghost sm" id="report">Report</button></div></div>` : ''}
    ${SAFETY}</div>`;
  $('#block')?.addEventListener('click', async () => {
    if (!confirm(`Block ${i.creator_name}? You won't see each other's invites.`)) return;
    try { await api(`/users/${i.creator_id}/block`, { method: 'POST' }); toast('Blocked.'); location.hash = '#/inbox'; } catch (e) { toast(e.message); }
  });
  $('#report')?.addEventListener('click', async () => {
    const reason = prompt(`Report ${i.creator_name}: what happened? (required)`); if (reason == null) return;
    if (!reason.trim()) return toast('Please describe what happened.');
    try { await api(`/users/${i.creator_id}/report`, { method: 'POST', body: { reason: reason.slice(0, 1000), invite_id: i.id } }); toast('Thanks — your report was sent.'); } catch (e) { toast(e.message); }
  });
  bindRsvp(app, reload); bindJoin(app, reload, sharedToken);
  $('#cancelMeetup')?.addEventListener('click', async () => {
    if (!confirm('Cancel this meetup? Everyone you invited or who joined will be notified.')) return;
    try { await api(`/invites/${i.id}/cancel`, { method: 'POST' }); toast('Meetup cancelled.'); location.hash = '#/meetups'; } catch (e) { toast(e.message); }
  });
  if (window.L) {
    const m = L.map('dmap', { scrollWheelZoom: false, dragging: !L.Browser.mobile }).setView([i.shop_lat, i.shop_lng], 15); tiles(m);
    L.marker([i.shop_lat, i.shop_lng], { icon: cafeIcon(), keyboard: false }).addTo(m).bindTooltip(esc(i.shop_name));
    if (i.my_status === 'host' && i.radius_mi) { const c = radiusCircle([i.shop_lat, i.shop_lng], i.radius_mi).addTo(m); m.fitBounds(c.getBounds(), { padding: [12, 12] }); }
  } else $('#dmap').outerHTML = '<div class="warn">Map unavailable offline.</div>';
}
const tiles = (m) => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(m);
const MI_M = 1609.344;
const cafeIcon = () => L.divIcon({ className: 'cafe-pin', html: '<span><i>☕</i></span>', iconSize: [34, 34], iconAnchor: [17, 34], tooltipAnchor: [0, -30] });
const radiusCircle = (ll, mi) => L.circle(ll, { radius: mi * MI_M, color: '#9C7A46', weight: 1.5, dashArray: '4 5', fillColor: '#9C7A46', fillOpacity: .07, interactive: false });
const mapsLink = (name, address, lat, lng) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address ? `${name}, ${address}` : `${lat},${lng}`);

// ---------- Meetup date and time picker ----------
// Stores the same local YYYY-MM-DDTHH:mm value as the former native input.
function whenField(local) {
  return `<div class="field when-field" id="when-field"><label id="when-label" for="when-toggle">Date &amp; time</label>
    <input id="when" type="hidden" value="${esc(local)}">
    <button type="button" class="when-toggle" id="when-toggle" aria-expanded="false" aria-controls="when-picker" aria-labelledby="when-label when-value"><span id="when-value"></span>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></svg></button>
    <div class="when-picker" id="when-picker" role="group" aria-label="Choose meetup date and time" hidden></div></div>`;
}

function bindWhen() {
  const input = $('#when'), field = $('#when-field'), toggle = $('#when-toggle'), panel = $('#when-picker');
  const pad = (n) => String(n).padStart(2, '0');
  const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return key(d); };
  const addMonths = (s, n) => {
    const d = parse(s), day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + n);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0, 12).getDate()));
    return key(d);
  };
  const limits = () => ({ min: key(new Date()), max: key(new Date(Date.now() + 366 * 864e5)) });
  const clamp = (s) => { const { min, max } = limits(); return s < min ? min : s > max ? max : s; };
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  let day = '', hour = 9, minute = 0, original = '', view = '', focused = '';
  const savedMinute = Number((input.value || '').slice(14, 16)) || 0;
  const minutes = [...new Set([0, 15, 30, 45, savedMinute])].sort((a, b) => a - b);

  const value = () => day ? `${day}T${pad(hour)}:${pad(minute)}` : '';
  const format = (v) => {
    if (!v) return 'Choose a date and time';
    const h = Number(v.slice(11, 13));
    const date = parse(v).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    return `${date} · ${h % 12 || 12}:${v.slice(14, 16)} ${h < 12 ? 'AM' : 'PM'}`;
  };
  const problem = () => {
    const v = value();
    if (!v) return '';
    const d = new Date(v);
    if (key(d) !== day || d.getHours() !== hour || d.getMinutes() !== minute) return 'This time does not exist because the clocks change. Please choose another time.';
    if (d < new Date()) return 'This time has already passed. Please choose a later time.';
    if (d > new Date(Date.now() + 366 * 864e5)) return 'Please choose a time within the next year.';
    return '';
  };
  const summary = () => { $('#when-value').textContent = format(input.value); };
  summary();

  panel.innerHTML = `<div class="when-head">
      <button type="button" class="when-nav" id="when-prev" aria-label="Previous month"><span aria-hidden="true">‹</span></button>
      <div class="when-month" id="when-month" aria-live="polite" aria-atomic="true"></div>
      <button type="button" class="when-nav" id="when-next" aria-label="Next month"><span aria-hidden="true">›</span></button>
    </div>
    <table class="when-grid" role="grid" aria-labelledby="when-month">
      <thead><tr>${weekdays.map((w) => `<th scope="col" abbr="${w}"><span aria-hidden="true">${w[0]}</span><span class="sr-only">${w}</span></th>`).join('')}</tr></thead>
      <tbody id="when-days"></tbody>
    </table>
    <div class="when-time"><div class="when-time-title" id="when-time-title">Time</div>
      <div class="when-time-controls" role="group" aria-labelledby="when-time-title">
        <div><label for="when-hour">Hour</label><select id="when-hour">${Array.from({ length: 12 }, (_, n) => `<option value="${n + 1}">${n + 1}</option>`).join('')}</select></div>
        <div><label for="when-minute">Minute</label><select id="when-minute">${minutes.map((m) => `<option value="${m}">${pad(m)}</option>`).join('')}</select></div>
        <div><div class="when-period-label" id="when-period-label">AM / PM</div>
          <div class="when-period" role="group" aria-labelledby="when-period-label"><button type="button" data-period="AM" aria-pressed="false">AM</button><button type="button" data-period="PM" aria-pressed="false">PM</button></div></div>
      </div>
      <p class="when-status" id="when-status" role="status" aria-live="polite"></p>
    </div>
    <div class="when-actions"><button type="button" class="when-clear" id="when-clear">Clear</button>
      <div><button type="button" class="btn ghost sm" id="when-cancel">Cancel</button><button type="button" class="btn caramel sm" id="when-done">Done</button></div></div>`;

  const renderDays = (moveFocus = false) => {
    const { min, max } = limits();
    const first = parse(view); first.setDate(1);
    const y = first.getFullYear(), m = first.getMonth();
    const start = addDays(key(first), -first.getDay());
    const weeks = Math.ceil((first.getDay() + new Date(y, m + 1, 0, 12).getDate()) / 7);
    const title = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if ($('#when-month').textContent !== title) $('#when-month').textContent = title;
    const inView = (s) => s && s.slice(0, 7) === key(first).slice(0, 7);
    if (!inView(focused) || focused < min || focused > max) {
      focused = clamp(inView(day) ? day : inView(min) ? min : key(first));
    }
    $('#when-prev').setAttribute('aria-disabled', String(key(first).slice(0, 7) <= min.slice(0, 7)));
    $('#when-next').setAttribute('aria-disabled', String(key(first).slice(0, 7) >= max.slice(0, 7)));
    let html = '';
    for (let w = 0; w < weeks; w++) {
      html += '<tr>';
      for (let n = 0; n < 7; n++) {
        const s = addDays(start, w * 7 + n), d = parse(s);
        if (!inView(s)) { html += `<td class="when-outside" aria-hidden="true">${d.getDate()}</td>`; continue; }
        const off = s < min || s > max;
        const label = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + (s === min ? ', today' : '');
        html += `<td role="gridcell" aria-selected="${s === day}"><button type="button" class="when-day" data-day="${s}" aria-label="${label}" ${s === min ? 'aria-current="date"' : ''} tabindex="${s === focused && !off ? 0 : -1}" ${off ? 'disabled' : ''}>${d.getDate()}</button></td>`;
      }
      html += '</tr>';
    }
    $('#when-days').innerHTML = html;
    if (moveFocus) panel.querySelector(`[data-day="${focused}"]`)?.focus();
  };
  const renderTime = () => {
    $('#when-hour').value = String(hour % 12 || 12);
    $('#when-minute').value = String(minute);
    panel.querySelectorAll('[data-period]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.period === (hour < 12 ? 'AM' : 'PM'))));
    const err = problem();
    const status = $('#when-status');
    status.textContent = err || (day ? format(value()) : 'Choose a day for your meetup.');
    status.classList.toggle('when-invalid', !!err);
    $('#when-done').setAttribute('aria-disabled', String(!!err));
  };
  const commit = () => {
    const v = value();
    if (input.value !== v) {
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    summary(); renderTime();
  };
  const close = (cancel = false) => {
    if (cancel) { input.value = original; summary(); }
    panel.hidden = true;
    field.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.focus();
  };
  const open = () => {
    original = input.value;
    day = original.slice(0, 10);
    if (original) { hour = Number(original.slice(11, 13)); minute = Number(original.slice(14, 16)); }
    view = focused = clamp(day || key(new Date()));
    panel.hidden = false;
    field.classList.add('is-open');
    toggle.setAttribute('aria-expanded', 'true');
    renderDays(); renderTime();
    panel.querySelector(`[data-day="${focused}"]`)?.focus();
  };
  const changeMonth = (n) => {
    const target = addMonths(view.slice(0, 7) + '-01', n);
    const { min, max } = limits();
    if (target.slice(0, 7) < min.slice(0, 7) || target.slice(0, 7) > max.slice(0, 7)) return;
    view = target; focused = '';
    renderDays();
  };
  toggle.onclick = () => { if (panel.hidden) open(); else close(); };
  $('#when-prev').onclick = () => changeMonth(-1);
  $('#when-next').onclick = () => changeMonth(1);
  $('#when-days').onclick = (e) => {
    const b = e.target.closest('[data-day]');
    if (!b || b.disabled) return;
    const { min, max } = limits();
    if (b.dataset.day < min || b.dataset.day > max) { renderDays(); return; }
    day = focused = b.dataset.day;
    commit(); renderDays(true);
  };
  $('#when-days').onkeydown = (e) => {
    const b = e.target.closest('[data-day]');
    if (!b || e.altKey || e.ctrlKey || e.metaKey) return;
    const s = b.dataset.day, wd = parse(s).getDay();
    let target;
    switch (e.key) {
      case 'ArrowLeft': target = addDays(s, -1); break;
      case 'ArrowRight': target = addDays(s, 1); break;
      case 'ArrowUp': target = addDays(s, -7); break;
      case 'ArrowDown': target = addDays(s, 7); break;
      case 'Home': target = addDays(s, -wd); break;
      case 'End': target = addDays(s, 6 - wd); break;
      case 'PageUp': target = addMonths(s, e.shiftKey ? -12 : -1); break;
      case 'PageDown': target = addMonths(s, e.shiftKey ? 12 : 1); break;
      default: return;
    }
    e.preventDefault();
    focused = view = clamp(target);
    renderDays(true);
  };
  $('#when-hour').onchange = (e) => { hour = (Number(e.target.value) % 12) + (hour >= 12 ? 12 : 0); commit(); };
  $('#when-minute').onchange = (e) => { minute = Number(e.target.value); commit(); };
  panel.querySelectorAll('[data-period]').forEach((b) => {
    b.onclick = () => { hour = (hour % 12) + (b.dataset.period === 'PM' ? 12 : 0); commit(); };
  });
  $('#when-clear').onclick = () => { day = ''; commit(); renderDays(true); };
  $('#when-cancel').onclick = () => close(true);
  $('#when-done').onclick = () => { renderTime(); if (!problem()) close(); };
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      e.preventDefault(); e.stopPropagation(); close(true);
    }
  });

  // Horizontal swipes change the month on touch screens.
  let touch = null;
  const grid = $('.when-grid', panel);
  grid.addEventListener('touchstart', (e) => {
    touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  grid.addEventListener('touchend', (e) => {
    if (!touch) return;
    const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) changeMonth(dx < 0 ? 1 : -1);
  }, { passive: true });
}

// ---------- New meetup ----------
// The host picks the café on a Leaflet + OpenStreetMap map: search by name/address, tap a café, or tap/drag a pin.
// The dashed circle is the meetup's match radius around the café.
async function newMeetup() {
  if (me.lat == null) { app.innerHTML = empty('📍', 'Add your ZIP code first', "We use your ZIP code's general area to center the map and find people nearby.", '<a class="btn" href="#/profile">Go to profile</a>'); return; }
  let role = 'learn', shop = null, shops = [], pin, circle;
  const popular = await api('/topics/popular').catch(() => []);
  const def = new Date(Date.now() + 2 * 864e5); def.setHours(9, 0, 0, 0);
  const local = new Date(def - def.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  app.innerHTML = `<div class="pagehead"><h1>Start a coffee meetup</h1><p class="muted" style="margin:-6px 0 0">We'll invite everyone within <b id="radiusHead">15 miles</b> of the café with the opposite role on your topic.</p></div>
  <form id="f" class="stack" novalidate style="margin-top:20px"><div id="err"></div>
   ${me.needs_zip ? '<div class="warn">Add your ZIP code in <a href="#/profile">your profile</a> so invites from other hosts can find you too.</div>' : ''}
   <div class="card"><h3>1 · What kind of meetup?</h3>
     <div class="seg" id="roleSeg"><button type="button" data-v="learn" class="on">📖 I want to learn</button><button type="button" data-v="teach">🎓 I can share</button></div>
     <div class="field" style="margin-top:16px"><label for="topic">Topic</label><input id="topic" list="topicList" placeholder="e.g. AI, baking cookies, nursing careers" maxlength="60">
     <datalist id="topicList">${[...new Set([...me.topics.map((t) => t.label), ...popular.map((p) => p.label)])].map((t) => `<option value="${esc(t)}">`).join('')}</datalist></div>
     <div class="chips">${me.topics.map((t) => `<span class="chip suggest" data-topic="${esc(t.label)}" data-role="${t.role}">${esc(t.label)}</span>`).join('')}</div>
     <p class="small muted" id="hint" style="margin-top:10px"></p></div>
   <div class="card"><h3>2 · Choose the coffee shop</h3>
     <p class="small muted" style="margin:-2px 0 12px">Search a café by name or address, or tap a café on the map. No café listed? Tap the map to drop a pin. Once it's placed, drag the pin to move it.</p>
     <div class="cafe-search" role="search"><input id="cq" type="search" enterkeyhint="search" autocomplete="off" maxlength="120" placeholder="Café name or address" aria-label="Search cafés by name or address"><button class="btn sm" type="button" id="cgo">Search</button></div>
     <div class="map map-pick" id="map"></div>
     <div class="row map-tools"><button type="button" class="btn ghost sm" id="near">Cafés in this area</button><button type="button" class="btn ghost sm" id="home">Back to my area</button><span class="small muted" id="nearMsg" aria-live="polite"></span></div>
     <div class="shoplist" id="shoplist"><p class="small muted" style="padding:12px">Finding cafés…</p></div>
     <div class="chosen-cafe" id="chosen" hidden aria-live="polite"></div>
     <div class="radius-box">${rangeField('radius', RADIUS_MAX, 'Invite people within __')}
       <p class="small muted" id="radiusHint" style="margin:6px 0 0"></p></div></div>
   <div class="card"><h3>3 · When &amp; details</h3><div class="grid two">
     ${whenField(local)}
     <div class="field"><label for="max">Group size (including you)</label><select id="max">${[2, 3, 4, 5, 6].map((n) => `<option value="${n}" ${n === 4 ? 'selected' : ''}>${n} people</option>`).join('')}</select>
       <p class="small muted" style="margin:6px 0 0">CoffeeBuds groups stay small: 2 to 6 people, counting you.</p></div></div>
     <div class="field"><label for="note">Note (optional)</label><textarea id="note" rows="3" maxlength="500" placeholder="I'll grab a table by the window — beginners welcome!"></textarea></div>
     <button class="btn caramel" type="submit">Send invites</button></div>${SAFETY}</form>`;
  bindWhen();
  const radius = bindRange('radius', (v) => { $('#radiusHead').textContent = miles(v); circle?.setRadius(v * MI_M);
    $('#radiusHint').textContent = `Only people whose ZIP code area is within ${miles(v)} of the café (and who allow that distance) will be invited.`; });
  const hint = () => ($('#hint').textContent = role === 'learn' ? 'Invites go to nearby people who can share this topic.' : 'Invites go to nearby people who want to learn this topic.');
  hint();
  $('#roleSeg').querySelectorAll('button').forEach((b) => (b.onclick = () => { role = b.dataset.v; $('#roleSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); hint(); }));
  app.querySelectorAll('[data-topic]').forEach((c) => (c.onclick = () => { $('#topic').value = c.dataset.topic; $(`#roleSeg [data-v="${c.dataset.role}"]`).click(); }));
  const msg = (t) => { const el = $('#nearMsg'); if (el) el.textContent = t; };
  let map, layer;
  const drawChosen = () => {
    const el = $('#chosen'); if (!el) return; el.hidden = !shop; if (!shop) return;
    const custom = !shop.id && !shop.osm_id;
    el.innerHTML = `<div class="eyebrow">Your café</div>
      ${custom ? `<div class="field" style="margin:6px 0 4px"><label for="cname" class="sr-only">Café name</label><input id="cname" maxlength="120" placeholder="Name this café (e.g. Corner Café)" value="${esc(shop.name || '')}"></div>`
        : `<div class="chosen-name">☕ ${esc(shop.name)}</div>`}
      <div class="small muted" id="caddr">${shop.address ? esc(shop.address) : (shop.locating ? 'Finding the address…' : 'Pinned on the map')}</div>`;
    $('#cname')?.addEventListener('input', (e) => { shop.name = e.target.value; });
  };
  const setPin = (s, { fit = true } = {}) => {
    shop = s; drawChosen();
    app.querySelectorAll('.shopitem').forEach((el) => el.classList.toggle('sel', shops[+el.dataset.i] === s));
    if (!map) return;
    const ll = [s.lat, s.lng];
    if (!pin) {
      pin = L.marker(ll, { icon: cafeIcon(), draggable: true, autoPan: true, zIndexOffset: 1000, title: 'Drag to adjust the café location' }).addTo(map);
      pin.on('dragend', () => { const p = pin.getLatLng(); dropPin(p.lat, p.lng, shop?.name); });
    } else pin.setLatLng(ll);
    const first = !circle;
    if (first) circle = radiusCircle(ll, radius()).addTo(map); else circle.setLatLng(ll);
    if (fit || first) map.fitBounds(circle.getBounds(), { padding: [16, 16] });
  };
  // A pin that isn't a known café: name it from the nearest OpenStreetMap place, the host can rename it.
  const dropPin = async (lat, lng, keepName) => {
    const s = { name: keepName || '', address: null, lat: +lat.toFixed(6), lng: +lng.toFixed(6), locating: true };
    setPin(s, { fit: false });
    try { const r = await api(`/places/reverse?lat=${s.lat}&lng=${s.lng}`);
      if (shop !== s) return; s.address = r.address; if (!s.name && r.name) s.name = r.name; }
    catch (e) { if (shop === s) toast(e.message); }
    finally { s.locating = false; if (shop === s) drawChosen(); }
  };
  const list = (items, warning, refit = false) => {
    shops = items; const el = $('#shoplist'); if (!el) return;
    el.innerHTML = (warning ? `<div class="warn" style="margin:8px">${esc(warning)}</div>` : '') + (items.length ? items.map((s, i) =>
      `<button type="button" class="shopitem" data-i="${i}"><span><b>${esc(s.name || 'Unnamed place')}</b><span class="small muted d-block">${esc(s.address || '')}</span></span>${s.distance != null ? `<span class="small muted">${s.distance} mi</span>` : ''}</button>`).join('')
      : '<p class="small muted" style="padding:12px">No cafés found here. Try a search, or tap the map to drop a pin.</p>');
    el.querySelectorAll('.shopitem').forEach((b) => (b.onclick = () => setPin(shops[+b.dataset.i])));
    if (layer) { layer.clearLayers();
      items.forEach((s) => L.circleMarker([s.lat, s.lng], { radius: 8, weight: 2, color: '#FCFAF6', fillColor: '#9C7A46', fillOpacity: .95, className: 'cafe-marker' })
        .addTo(layer).on('click', (e) => { L.DomEvent.stopPropagation(e); setPin(s); }).bindTooltip(esc(s.name || 'Unnamed place')));
      if (items.length && (!shop || refit)) map.fitBounds(L.latLngBounds(items.slice(0, 15).map((s) => [s.lat, s.lng])), { padding: [24, 24], maxZoom: 15 }); }
  };
  if (window.L) {
    map = L.map('map', { scrollWheelZoom: false }).setView([me.lat, me.lng], 13); tiles(map);
    layer = L.layerGroup().addTo(map);
    // Tapping the map only drops a pin when nothing is chosen yet; after that the pin stays put (drag it, or pick another café) so panning/tapping around doesn't move it.
    map.on('click', (e) => { if (!shop) dropPin(e.latlng.lat, e.latlng.lng); });
  } else $('#map').outerHTML = '<div class="warn">Map unavailable offline — search for a café to pick it from the list.</div>';
  const nearby = async (lat = me.lat, lng = me.lng) => {
    msg('Finding cafés…');
    try { const r = await api(`/shops/nearby?lat=${lat}&lng=${lng}`); if (!document.body.contains($('#shoplist'))) return; msg(r.warning ? '' : `${r.shops.length} nearby`); list(r.shops, r.warning); }
    catch (e) { msg(''); list([], e.message); }
  };
  const search = async () => {
    const q = $('#cq').value.trim(); if (q.length < 3) return toast('Type a café name or address (3+ characters).');
    const c = map ? map.getCenter() : { lat: me.lat, lng: me.lng };
    msg('Searching…');
    try { const r = await api(`/places/search?q=${encodeURIComponent(q)}&lat=${c.lat.toFixed(4)}&lng=${c.lng.toFixed(4)}`); msg(`${r.length} found`); list(r, '', true);
      if (r.length === 1) setPin(r[0]); }
    catch (e) { msg(''); toast(e.message); }
  };
  $('#cgo').onclick = search;
  $('#cq').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } };
  $('#near').onclick = () => { if (!map) return nearby(); const c = map.getCenter(); nearby(c.lat.toFixed(5), c.lng.toFixed(5)); };
  $('#home').onclick = () => { map?.setView([me.lat, me.lng], 13); nearby(); };
  nearby();
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const errs = [];
    if (!$('#topic').value.trim()) errs.push('Pick or type a topic.');
    if (!shop) errs.push('Choose a coffee shop on the map.');
    else if (!String(shop.name || '').trim()) errs.push('Give your café a name.');
    if (!$('#when').value) errs.push('Choose a date and time.');
    if (errs.length) { $('#err').innerHTML = `<div class="error">${errs.join('<br>')}</div>`; scrollTo({ top: 0, behavior: 'smooth' }); return; }
    try {
      const r = await api('/invites', { method: 'POST', body: { role, topic: $('#topic').value, starts_at: new Date($('#when').value).toISOString(), note: $('#note').value, max_attendees: Math.max(1, Number($('#max').value) - 1), radius_mi: radius(),
        shop: shop.id ? { id: shop.id } : { name: shop.name.trim(), address: shop.address, lat: shop.lat, lng: shop.lng, osm_id: shop.osm_id || undefined } } });
      toast(r.recipients ? `Invite sent to ${r.recipients} ${r.recipients === 1 ? 'person' : 'people'} within ${miles(r.radius_mi)} ☕` : `Meetup created — no matches within ${miles(r.radius_mi)} yet.`);
      location.hash = '#/meetups';
    } catch (err) { $('#err').innerHTML = `<div class="error">${esc(err.message)}</div>`; scrollTo({ top: 0, behavior: 'smooth' }); }
  };
}


// ---------- Nearby meetups ----------
async function nearby() {
  const render = async () => {
    const d = await api('/meetups/nearby');
    const list = d.meetups || [];
    const match = list.filter((i) => i.topic_match), rest = list.filter((i) => !i.topic_match);
    const card = (i) => inviteCard({ ...i, my_status: i.my_status || 'nearby' });
    app.innerHTML = `<div class="row between pagehead"><div><h1 style="margin:0">Nearby meetups</h1><p class="muted" style="margin:6px 0 0">Upcoming coffee meetups within ${esc(miles(d.radius_mi))} of your ZIP code area. Meetups that match your topics are listed first.</p></div>
      <a class="btn caramel sm" href="#/new">+ New meetup</a></div>
      ${d.needs_location ? empty('📍', 'Add your ZIP code first', 'We use your ZIP code area and travel radius to find meetups near you.', '<a class="btn" href="#/profile">Go to profile</a>') : `
      <div class="section-title"><h2>Matches your topics</h2><span class="small muted">${match.length}</span></div>
      <div class="stack">${match.length ? match.map(card).join('') : '<p class="muted small">No open meetups match your topics right now. Add more topics in <a href="#/profile">your profile</a>, or start your own meetup.</p>'}</div>
      <div class="section-title"><h2>Other meetups nearby</h2><span class="small muted">${rest.length}</span></div>
      <div class="stack">${rest.length ? rest.map(card).join('') : '<p class="muted small">No other open meetups nearby right now.</p>'}</div>`}`;
    bindJoin(app, render); bindRsvp(app, render);
  };
  await render();
}

// ---------- Forgot password ----------
function forgotView() {
  $('#topbar').hidden = true;
  app.innerHTML = `<div class="container" style="max-width:560px;padding-top:40px"><div class="card">
    <p class="eyebrow">Account help</p><h1 style="font-size:34px">Forgot your password?</h1>
    <p class="muted">CoffeeBuds doesn't send password-reset emails yet. To get back into your account, email us from the email address on your account and we'll help you reset your password.</p>
    <div class="field"><label for="fpEmail">Your account email (optional)</label><input id="fpEmail" type="email" autocomplete="email" maxlength="254" placeholder="you@example.com"></div>
    <div class="row" style="gap:8px"><a class="btn caramel" id="fpMail" href="mailto:alex.tuners@gmail.com?subject=${encodeURIComponent('CoffeeBuds password help')}">Email support</a>
      <button type="button" class="btn ghost" id="fpCopy">Copy support email</button></div>
    <p class="small muted" style="margin-top:14px">Support email: <b>alex.tuners@gmail.com</b>. For your safety, send it from the address you signed up with.</p>
    <p class="small" style="margin-top:18px"><a href="#/login">← Back to log in</a> · <a href="/support">Support &amp; FAQ</a></p>
  </div></div>`;
  const link = () => { const e = $('#fpEmail').value.trim(); return `mailto:alex.tuners@gmail.com?subject=${encodeURIComponent('CoffeeBuds password help')}${e ? '&body=' + encodeURIComponent(`Hi, I forgot my CoffeeBuds password. My account email is ${e}.`) : ''}`; };
  $('#fpEmail').addEventListener('input', () => { $('#fpMail').href = link(); });
  $('#fpCopy').onclick = async () => { try { await navigator.clipboard.writeText('alex.tuners@gmail.com'); toast('Support email copied'); } catch { toast('Support email: alex.tuners@gmail.com'); } };
}

// ---------- Host: edit meetup ----------
async function editMeetup(id) {
  const i = await api('/invites/' + id);
  if (i.my_status !== 'host') { app.innerHTML = '<div class="error">Only the host can edit this meetup.</div>'; return; }
  if (i.cancelled_at || new Date(i.starts_at) < Date.now()) { app.innerHTML = `<div class="error">This meetup can no longer be edited.</div><p><a href="#/invite/${i.id}">← Back to meetup</a></p>`; return; }
  let shop = { id: i.shop_id, name: i.shop_name, address: i.shop_address, lat: i.shop_lat, lng: i.shop_lng };
  const d = new Date(i.starts_at), local = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const size = Number(i.max_attendees) + 1, maxSize = Math.max(6, size), joined = Number(i.accepted_count) + 1;
  const sizes = []; for (let n = Math.max(2, joined); n <= maxSize; n++) sizes.push(n);
  app.innerHTML = `<a href="#/invite/${i.id}" class="small">← Back to meetup</a>
  <div class="pagehead" style="margin-top:12px"><h1>Edit meetup</h1><p class="muted" style="margin:-6px 0 0">People you invited or who joined get a notification when something changes.</p></div>
  <form id="ef" class="card stack" novalidate><div id="err"></div>
    <div class="field"><label for="topic">Topic</label><input id="topic" maxlength="60" value="${esc(i.topic_label)}"></div>
    <div class="grid two">${whenField(local)}
      <div class="field"><label for="max">Group size (including you)</label><select id="max">${sizes.map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} people</option>`).join('')}</select>
      <p class="small muted" style="margin:6px 0 0">${joined} going so far, counting you.</p></div></div>
    <div class="field"><label for="note">Note (optional)</label><textarea id="note" rows="3" maxlength="500">${esc(i.note || '')}</textarea></div>
    <div class="field"><label>Coffee shop</label>
      <div class="chosen-cafe" id="chosen"><div class="chosen-name">☕ ${esc(shop.name)}</div><div class="small muted">${esc(shop.address || '')}</div></div>
      <div class="cafe-search" role="search" style="margin-top:8px"><input id="cq" type="search" maxlength="120" placeholder="Search a different café" aria-label="Search a different café"><button class="btn sm" type="button" id="cgo">Search</button></div>
      <div class="shoplist" id="shoplist" hidden></div></div>
    <div class="row" style="gap:8px"><button class="btn caramel" type="submit">Save changes</button><a class="btn ghost" href="#/invite/${i.id}">Cancel</a></div>
  </form>`;
  bindWhen();
  const drawShop = () => { $('#chosen').innerHTML = `<div class="chosen-name">☕ ${esc(shop.name)}</div><div class="small muted">${esc(shop.address || '')}</div>`; };
  $('#cgo').onclick = async () => {
    const q = $('#cq').value.trim(); if (q.length < 3) return toast('Type a café name or address (3+ characters).');
    const el = $('#shoplist'); el.hidden = false; el.innerHTML = '<p class="small muted" style="padding:12px">Searching…</p>';
    try {
      const r = await api(`/places/search?q=${encodeURIComponent(q)}&lat=${Number(shop.lat).toFixed(4)}&lng=${Number(shop.lng).toFixed(4)}`);
      el.innerHTML = r.length ? r.map((s, n) => `<button type="button" class="shopitem" data-i="${n}"><span><b>${esc(s.name || 'Unnamed place')}</b><span class="small muted d-block">${esc(s.address || '')}</span></span></button>`).join('') : '<p class="small muted" style="padding:12px">No places found. Try a different search.</p>';
      el.querySelectorAll('.shopitem').forEach((b) => (b.onclick = () => { shop = r[+b.dataset.i]; drawShop(); el.hidden = true; }));
    } catch (e) { el.innerHTML = `<div class="warn" style="margin:8px">${esc(e.message)}</div>`; }
  };
  $('#cq').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#cgo').click(); } };
  $('#ef').onsubmit = async (e) => {
    e.preventDefault();
    const errs = [];
    if (!$('#topic').value.trim()) errs.push('Pick or type a topic.');
    if (!$('#when').value) errs.push('Choose a date and time.');
    if (errs.length) { $('#err').innerHTML = `<div class="error">${errs.join('<br>')}</div>`; return; }
    const body = { topic: $('#topic').value, starts_at: new Date($('#when').value).toISOString(), note: $('#note').value, max_attendees: Math.max(1, Number($('#max').value) - 1) };
    if (shop.id !== i.shop_id || shop.name !== i.shop_name) body.shop = shop.id ? { id: shop.id } : { name: shop.name, address: shop.address, lat: shop.lat, lng: shop.lng, osm_id: shop.osm_id || undefined };
    try { const r = await api('/invites/' + i.id, { method: 'PUT', body }); toast(r.changed?.length ? 'Meetup updated — everyone invited was notified' : 'No changes to save'); location.hash = '#/invite/' + i.id; }
    catch (err) { $('#err').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

// ---------- My meetups ----------
async function meetups() {
  const { upcoming, past } = await api('/meetups');
  app.innerHTML = `<div class="row between pagehead"><h1 style="margin:0">My meetups</h1><a class="btn caramel sm" href="#/new">+ New meetup</a></div>
    <div class="section-title"><h2>Upcoming</h2><span class="small muted">${upcoming.length}</span></div>
    <div class="stack">${upcoming.length ? upcoming.map((i) => inviteCard(i, { actions: false, share: true })).join('') : empty('☕', 'Nothing on the calendar', 'Host a meetup or accept an invite to see it here.', '<a class="btn" href="#/new">Host a meetup</a>')}</div>
    <div class="section-title"><h2>Past</h2><span class="small muted">${past.length}</span></div>
    <div class="stack">${past.length ? past.map((i) => inviteCard(i, { actions: false })).join('') : '<p class="muted small">Your past meetups will appear here.</p>'}</div>`;
}

// ---------- Profile ----------
async function profile() {
  let topics = me.topics.map((t) => ({ label: t.label, role: t.role }));
  app.innerHTML = `<div class="pagehead"><h1>Your profile</h1><p style="margin:4px 0 0">Tell neighbors what you want to learn and what you can share.</p></div>
  <div class="grid two" style="margin-top:16px;align-items:start">
   <form class="card" id="pf" novalidate><div id="perr"></div>
     <div class="row" style="margin-bottom:16px"><label class="avatar-upload" title="Change photo">${avatar(me, 'lg')}<span class="cam" aria-hidden="true">📷</span>
       <input type="file" id="photoFile" accept="image/*" hidden aria-label="Upload profile photo"></label>
       <div><h3 style="margin:0">${esc(me.name)}</h3><div class="small muted">${esc(me.email)}</div>
       <div class="small" style="margin-top:4px"><a href="#" id="photoPick">${me.photo_url ? 'Change photo' : 'Add a photo'}</a>${me.photo_url ? ' · <a href="#" id="photoDel">Remove</a>' : ''} <span id="photoMsg" class="muted"></span></div></div></div>
     <div class="field"><label>Name</label><input id="name" maxlength="80" value="${esc(me.name)}"></div>
     ${me.needs_zip ? `<div class="warn" style="margin-bottom:16px">${me.has_location ? 'We now match by ZIP code. Add your ZIP code to keep getting invites nearby.' : 'Add your ZIP code so we can invite you to meetups nearby.'}</div>` : ''}
     <div class="field"><label for="zip">ZIP code</label><input id="zip" class="zip-input" inputmode="numeric" autocomplete="postal-code" maxlength="5" pattern="[0-9]{5}" placeholder="e.g. 10001" value="${esc(me.zip || '')}" aria-describedby="zipHelp zipErr">
       <div class="field-err" id="zipErr" role="alert"></div>
       <p class="small muted" id="zipHelp" style="margin:6px 0 0">${me.zip && me.location_label ? `<span class="zip-area">📍 ${esc(me.location_label)}</span> · ` : ''}We only use your ZIP code's general area to match meetups nearby. Your ZIP is never shown to other members.</p></div>
     <div class="radius-box" style="margin-bottom:16px">${rangeField('maxDist', me.max_distance_mi ?? RADIUS_MAX, 'Only invite me to meetups within __')}
       <p class="small muted" style="margin:6px 0 0">Measured from the coffee shop to the center of your ZIP code. Hosts choose their own radius too — you're only invited when you're inside both.</p></div>
     <div class="row between"><button class="btn" type="submit">Save profile</button><button type="button" class="btn ghost sm" data-logout>Sign out</button></div>
     ${isNativeApp() ? '' : `<div class="install-card"><div><b>CoffeeBuds on your phone</b><div class="small muted">Add it to your home screen for one-tap coffee plans.</div></div>${installControl('button')}</div>`}</form>
   <div class="card"><h3>Your topics</h3><p class="small muted">Free text is fine — we match similar topics too, like “AI” and “AI tools”.</p>
     <form id="tf" class="row" style="flex-wrap:nowrap;margin:12px 0"><input id="tnew" placeholder="e.g. Sourdough baking" maxlength="60">
       <select id="trole" style="width:auto"><option value="learn">Want to learn</option><option value="teach">Can share</option></select><button class="btn sm">Add</button></form>
     <div id="tlist"></div><p class="small muted" style="margin:14px 0 0">Topics save automatically when you add or remove one. <span id="tsaveMsg" aria-live="polite"></span></p></div>
   <div class="card"><h3>Blocked people</h3><div id="blist" class="small muted">Loading…</div>
     <p class="small muted" style="margin-top:10px">We never ask for your address. Only your ZIP code's general area is used for matching, and other members only see rounded distances.</p></div>
   <div class="card account-card" id="account"><h3>Account</h3>
     <p class="small muted">Signed in as ${esc(me.email)}. <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/support">Support</a></p>
     <div class="row between" style="margin-top:12px;align-items:center"><span class="small muted">Deleting your account removes all of your data right away.</span>
       <button type="button" class="btn danger sm" id="delAcct">Delete account</button></div></div></div>
  <dialog class="dlg" id="delDlg" aria-labelledby="delTitle"><form id="delForm" novalidate>
    <h2 id="delTitle">Delete your account?</h2>
    <p class="small">This permanently deletes your profile and photo, your topics, the meetups you host (and their RSVPs), your posts and photos, notifications, blocks and reports, and signs you out everywhere. <b>This can't be undone.</b></p>
    <div class="field"><label for="delPw">Enter your password to confirm</label><input id="delPw" type="password" autocomplete="current-password" maxlength="128" required></div>
    <div id="delErr" class="field-err" role="alert"></div>
    <div class="row between" style="margin-top:16px"><button type="button" class="btn ghost sm" id="delCancel">Cancel</button><button type="submit" class="btn danger sm" id="delGo">Delete my account permanently</button></div>
  </form></dialog>`;
  bindInstall(app);
  const maxDist = bindRange('maxDist');
  const setPhoto = async (f) => { if (!f) return; $('#photoMsg').textContent = 'Uploading…';
    try { me = await upload('/profile/photo', await shrinkImage(f, 512)); toast('Photo updated'); profile(); } catch (e) { $('#photoMsg').textContent = ''; toast(e.message); } };
  // In the iOS app, use the native camera / photo library sheet; on the web, the file picker.
  const pickPhoto = async (e) => { e.preventDefault(); if (!nativePlugin('Camera')) return $('#photoFile').click();
    try { await setPhoto(await nativePhoto(1024)); } catch (err) { toast(err.message); } };
  $('#photoPick').onclick = pickPhoto;
  if (nativePlugin('Camera')) app.querySelector('.avatar-upload').addEventListener('click', pickPhoto);
  $('#photoFile').onchange = () => setPhoto($('#photoFile').files[0]);
  const dlg = $('#delDlg');
  $('#delAcct').onclick = () => { $('#delErr').textContent = ''; $('#delPw').value = ''; dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', ''); $('#delPw').focus(); };
  $('#delCancel').onclick = () => (dlg.close ? dlg.close() : dlg.removeAttribute('open'));
  $('#delForm').onsubmit = async (e) => {
    e.preventDefault(); const pw = $('#delPw').value;
    if (!pw) { $('#delErr').textContent = 'Enter your password to confirm.'; return $('#delPw').focus(); }
    const go = $('#delGo'); go.disabled = true; go.textContent = 'Deleting…';
    try {
      await api('/account', { method: 'DELETE', body: { password: pw } });
      try { localStorage.removeItem(PUSH_KEY); } catch {}
      pushStarted = false; await nativePlugin('PushNotifications')?.removeAllListeners?.().catch?.(() => {});
      dlg.close?.(); clearTabAlive(); me = null; setBadge(0); location.hash = '#/signup'; toast('Your account and data were deleted.');
    } catch (err) { $('#delErr').textContent = err.message; go.disabled = false; go.textContent = 'Delete my account permanently'; }
  };
  $('#photoDel')?.addEventListener('click', async (e) => { e.preventDefault(); try { me = await api('/profile/photo', { method: 'DELETE' }); toast('Photo removed'); profile(); } catch (err) { toast(err.message); } });
  const drawBlocks = async () => { const l = await api('/blocks').catch(() => []); const el = $('#blist'); if (!el) return;
    el.innerHTML = l.length ? l.map((b) => `<div class="row between" style="margin:6px 0"><span>${esc(b.name)}</span><button class="btn ghost sm" data-unblock="${b.id}">Unblock</button></div>`).join('') : 'Nobody. You can block someone from their profile, a meetup they host, or one of their photos.';
    el.querySelectorAll('[data-unblock]').forEach((x) => (x.onclick = async () => { await api(`/users/${x.dataset.unblock}/block`, { method: 'DELETE' }).catch((e) => toast(e.message)); drawBlocks(); })); };
  drawBlocks();
  let savingTopics = Promise.resolve();
  const saveTopics = () => {
    const snapshot = topics.map((t) => ({ label: t.label, role: t.role }));
    const msg = $('#tsaveMsg'); if (msg) msg.textContent = 'Saving…';
    savingTopics = savingTopics.then(async () => {
      try {
        const u = await api('/topics', { method: 'PUT', body: { topics: snapshot } });
        me = u; if ($('#tsaveMsg')) $('#tsaveMsg').textContent = 'Saved';
        if (u.delivered) toast(`${u.delivered} nearby meetup${u.delivered === 1 ? '' : 's'} matching your topics ${u.delivered === 1 ? 'is' : 'are'} in your invites`);
      } catch (e) { if ($('#tsaveMsg')) $('#tsaveMsg').textContent = ''; toast(e.message); }
    });
    return savingTopics;
  };
  const drawTopics = () => {
    const sec = (r, title) => { const l = topics.filter((t) => t.role === r);
      return `<p class="small" style="font-weight:600;margin:12px 0 6px">${title}</p><div class="chips">${l.length ? l.map((t) => `<span class="chip ${r}">${esc(t.label)}<button type="button" data-del="${topics.indexOf(t)}" aria-label="Remove">×</button></span>`).join('') : '<span class="small muted">None yet</span>'}</div>`; };
    $('#tlist').innerHTML = sec('learn', '📖 Want to learn') + sec('teach', '🎓 Can share / have experience');
    app.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { topics.splice(+b.dataset.del, 1); drawTopics(); saveTopics(); }));
  };
  drawTopics();
  $('#tf').onsubmit = (e) => { e.preventDefault(); const label = $('#tnew').value.trim(); if (!label) return;
    const norm = label.toLowerCase().replace(/\s+/g, ' ');
    if (topics.some((t) => t.label.toLowerCase().replace(/\s+/g, ' ') === norm && t.role === $('#trole').value)) return toast('Already added.');
    topics.push({ label, role: $('#trole').value }); $('#tnew').value = ''; drawTopics(); saveTopics(); $('#tnew').focus(); };
  // A topic typed but not added yet is saved when leaving the field or the page, so it can't get lost.
  const commitTyped = () => { const el = $('#tnew'); if (el && el.value.trim() && $('#tf')) { $('#tf').requestSubmit ? $('#tf').requestSubmit() : $('#tf').dispatchEvent(new Event('submit', { cancelable: true })); } };
  $('#tnew').addEventListener('blur', (e) => { if ($('#tf')?.contains(e.relatedTarget)) return; setTimeout(commitTyped, 150); });
  window.addEventListener('hashchange', commitTyped, { once: true });
  $('#zip').addEventListener('input', (e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 5); if (v !== e.target.value) e.target.value = v; $('#zipErr').textContent = ''; });
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const zip = $('#zip').value.trim();
    if (zip && !/^\d{5}$/.test(zip)) { $('#zipErr').textContent = 'Enter a 5-digit US ZIP code.'; return $('#zip').focus(); }
    if (!zip && !me.has_location) { $('#zipErr').textContent = 'Enter your ZIP code so we can match you with meetups nearby.'; return $('#zip').focus(); }
    try { me = await api('/profile', { method: 'PUT', body: { name: $('#name').value, ...(zip && zip !== me.zip ? { zip } : {}), max_distance_mi: maxDist() } }); toast(me.delivered ? `Profile saved · ${me.delivered} nearby meetup${me.delivered === 1 ? '' : 's'} added to your invites` : 'Profile saved'); profile(); }
    catch (err) { $('#perr').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

// ---------- Photo wall ----------
const ago = (ts) => { const d = (Date.now() - new Date(ts.replace(' ', 'T') + 'Z')) / 1000;
  return d < 60 ? 'just now' : d < 3600 ? Math.floor(d / 60) + 'm ago' : d < 86400 ? Math.floor(d / 3600) + 'h ago' : d < 604800 ? Math.floor(d / 86400) + 'd ago' : fmtDate(ts.replace(' ', 'T') + 'Z'); };
const postCard = (p) => `<figure class="post" data-post="${p.id}">
  <img src="${esc(p.image_url)}" alt="${esc(p.caption || 'Coffee meetup photo')}" loading="lazy" ${p.width ? `width="${p.width}" height="${p.height}"` : ''}>
  <figcaption>${p.caption ? `<p class="cap">${esc(p.caption)}</p>` : ''}
    ${p.shop_name || p.invite_topic ? `<div class="tags">${p.invite_topic ? `<span class="pill status-pending">${esc(p.invite_topic)}</span>` : ''}${p.shop_name ? `<span class="small muted">☕ ${esc(p.shop_name)}</span>` : ''}</div>` : ''}
    <div class="by">${p.mine ? avatar({ name: p.user_name, photo_url: p.user_photo }) : `<a href="#/user/${p.user_id}" class="by-link" aria-label="${esc(p.user_name)}'s profile">${avatar({ name: p.user_name, photo_url: p.user_photo })}</a>`}<span class="small"><b>${p.mine ? esc(p.user_name) : `<a href="#/user/${p.user_id}" class="by-name">${esc(p.user_name)}</a>`}</b> · <span class="muted">${ago(p.created_at)}</span></span>
      ${p.mine ? `<button class="linkbtn" data-delpost="${p.id}">Delete</button>` : `<span class="post-actions"><button class="linkbtn" data-reportpost="${p.id}">Report</button><button class="linkbtn" data-blockuser="${p.user_id}" data-name="${esc(p.user_name)}">Block</button></span>`}</div></figcaption></figure>`;
async function wall() {
  let next = null, loading = false, blob = null, preview = null;
  const [first, mine] = await Promise.all([api('/posts?limit=12'), api('/meetups').catch(() => ({ upcoming: [], past: [] }))]);
  const meets = [...mine.past, ...mine.upcoming];
  next = first.next_before;
  app.innerHTML = `<div class="pagehead"><h1>Meetups</h1><p style="margin:4px 0 0">Little moments from coffee meetups around town.</p></div>
  <form class="card composer" id="pf" novalidate><div id="perr"></div>
    <div class="composer-grid"><label class="drop" id="drop"><input type="file" id="pfile" accept="image/*" hidden><span class="drop-empty"><span class="big">📷</span><b>Add a photo</b><span class="small muted">Camera or library</span></span></label>
    <div class="stack" style="gap:10px"><div class="field" style="margin:0"><label for="cap">Caption <span class="muted small" id="capn">0/280</span></label><textarea id="cap" rows="3" maxlength="280" placeholder="Flat whites and a great chat about sourdough…"></textarea></div>
      <div class="field" style="margin:0"><label for="plink">Link a meetup (optional)</label><select id="plink"><option value="">— None —</option>${meets.map((m) => `<option value="${m.id}">${esc(m.topic_label)} · ${esc(m.shop_name)} · ${new Date(m.starts_at).toLocaleDateString()}</option>`).join('')}</select></div>
      <button class="btn caramel" id="pbtn" type="submit" disabled>Share photo</button></div></div></form>
  <div class="wall" id="wall">${first.items.map(postCard).join('')}</div>
  <div id="wallEnd">${first.items.length ? '' : empty('📸', 'No photos yet', 'Snap a picture at your next coffee meetup and be the first to share it.')}</div>`;
  const pick = async (file) => { const f = file instanceof Blob ? file : $('#pfile').files[0]; if (!f) return;
    try { $('#drop').classList.add('busy'); blob = await shrinkImage(f, 1600); if (preview) URL.revokeObjectURL(preview); preview = URL.createObjectURL(blob);
      $('#drop').innerHTML = `<img src="${preview}" alt="Preview"><span class="change">Change</span>`; $('#drop').append($('#pfile') || Object.assign(document.createElement('input'), { type: 'file', id: 'pfile', accept: 'image/*', hidden: true }));
      $('#pfile').onchange = pick; $('#pbtn').disabled = false; } catch (e) { toast(e.message); } finally { $('#drop').classList.remove('busy'); } };
  $('#pfile').onchange = pick;
  // iOS app: the native camera / photo-library sheet instead of the web file picker.
  if (nativePlugin('Camera')) $('#drop').addEventListener('click', async (e) => { e.preventDefault();
    try { const b = await nativePhoto(2048); if (b) await pick(b); } catch (err) { toast(err.message); } });
  $('#cap').oninput = () => ($('#capn').textContent = $('#cap').value.length + '/280');
  $('#pf').onsubmit = async (e) => {
    e.preventDefault(); if (!blob) return toast('Add a photo first.');
    $('#pbtn').disabled = true; $('#pbtn').textContent = 'Sharing…';
    try { const up = await upload('/uploads', blob);
      const post = await api('/posts', { method: 'POST', body: { image_id: up.id, caption: $('#cap').value, invite_id: $('#plink').value || null } });
      toast('Shared ☕'); $('#wallEnd').innerHTML = ''; $('#wall').insertAdjacentHTML('afterbegin', postCard(post)); bindPosts();
      blob = null; $('#cap').value = ''; $('#capn').textContent = '0/280'; $('#plink').value = '';
      $('#drop').innerHTML = '<input type="file" id="pfile" accept="image/*" hidden><span class="drop-empty"><span class="big">📷</span><b>Add a photo</b><span class="small muted">Camera or library</span></span>'; $('#pfile').onchange = pick;
    } catch (err) { $('#perr').innerHTML = `<div class="error">${esc(err.message)}</div>`; $('#pbtn').disabled = false; }
    finally { $('#pbtn').textContent = 'Share photo'; }
  };
  function bindPosts() {
    app.querySelectorAll('[data-delpost]').forEach((b) => (b.onclick = async () => { if (!confirm('Delete this photo?')) return;
      try { await api('/posts/' + b.dataset.delpost, { method: 'DELETE' }); b.closest('.post').remove(); toast('Deleted.'); } catch (e) { toast(e.message); } }));
    app.querySelectorAll('[data-reportpost]').forEach((b) => (b.onclick = async () => { const reason = prompt("What's wrong with this photo?"); if (reason == null) return;
      if (!reason.trim()) return toast('Please describe the problem.');
      try { await api(`/posts/${b.dataset.reportpost}/report`, { method: 'POST', body: { reason: reason.slice(0, 1000) } }); toast('Thanks — reported.'); } catch (e) { toast(e.message); } }));
    app.querySelectorAll('[data-blockuser]').forEach((b) => (b.onclick = async () => {
      if (!confirm(`Block ${b.dataset.name}? You won't see each other's photos or meetups, and they can't invite you.`)) return;
      try { await api(`/users/${b.dataset.blockuser}/block`, { method: 'POST' }); app.querySelectorAll(`[data-blockuser="${b.dataset.blockuser}"]`).forEach((x) => x.closest('.post')?.remove()); toast('Blocked.'); } catch (e) { toast(e.message); } }));
  }
  bindPosts();
  const more = async () => { if (loading || !next || !document.body.contains($('#wall'))) return; loading = true;
    try { const r = await api(`/posts?limit=12&before=${next}`); next = r.next_before; $('#wall').insertAdjacentHTML('beforeend', r.items.map(postCard).join('')); bindPosts(); } catch (e) { toast(e.message); } finally { loading = false; } };
  const sentinel = document.createElement('div'); sentinel.style.height = '1px'; $('#wallEnd').after(sentinel);
  new IntersectionObserver((es, ob) => { if (!document.body.contains(sentinel)) return ob.disconnect(); if (es[0].isIntersecting) more(); }, { rootMargin: '600px' }).observe(sentinel);
}

// ---------- Member profile (#/user/:id): photos, topics, block / report ----------
async function userView(id) {
  const u = await api('/users/' + id);
  if (u.is_me) return (location.hash = '#/profile');
  const back = '<a href="#" class="small" data-back>← Back</a>';
  const tl = (r) => u.topics.filter((t) => t.role === r);
  app.innerHTML = u.blocked ? `${back}<div class="stack" style="margin-top:12px">${empty('🚫', `You blocked ${esc(u.name)}`, "You don't see each other's meetups or photos, and they can't invite you.", `<button class="btn ghost sm" id="unblock">Unblock</button>`)}</div>`
    : `${back}<div class="stack" style="margin-top:12px"><div class="card member">
      <div class="row" style="gap:16px">${avatar(u, 'lg')}<div><h1 style="margin:0">${esc(u.name)}</h1>${u.member_since ? `<div class="small muted">Member since ${esc(new Date(u.member_since + '-01T12:00:00Z').toLocaleDateString([], { month: 'long', year: 'numeric' }))}</div>` : ''}</div></div>
      ${u.topics.length ? `<p class="small" style="font-weight:600;margin:16px 0 6px">📖 Wants to learn</p><div class="chips">${tl('learn').map((t) => `<span class="chip learn">${esc(t.label)}</span>`).join('') || '<span class="small muted">None yet</span>'}</div>
      <p class="small" style="font-weight:600;margin:12px 0 6px">🎓 Can share</p><div class="chips">${tl('teach').map((t) => `<span class="chip teach">${esc(t.label)}</span>`).join('') || '<span class="small muted">None yet</span>'}</div>` : ''}</div>
    ${u.posts.length ? `<div class="section-title"><h2>Photos</h2><span class="small muted">${u.posts.length}</span></div><div class="member-photos">${u.posts.map((p) => `<figure><img src="${esc(p.image_url)}" alt="${esc(p.caption || 'Coffee meetup photo')}" loading="lazy"><button class="linkbtn" data-reportpost="${p.id}">Report photo</button></figure>`).join('')}</div>` : ''}
    <div class="card"><h3>Safety</h3><p class="small muted">Blocking hides you from each other and stops them from inviting you. Reports go to the CoffeeBuds team and are reviewed within 24 hours.</p>
      <div class="row" style="gap:8px"><button class="btn ghost sm" id="block">Block ${esc(u.name.split(' ')[0])}</button><button class="btn ghost sm" id="report">Report ${esc(u.name.split(' ')[0])}</button></div></div></div>`;
  app.querySelector('[data-back]').onclick = (e) => { e.preventDefault(); history.length > 1 ? history.back() : (location.hash = '#/inbox'); };
  $('#unblock')?.addEventListener('click', async () => { try { await api(`/users/${u.id}/block`, { method: 'DELETE' }); toast('Unblocked.'); userView(id); } catch (e) { toast(e.message); } });
  $('#block')?.addEventListener('click', async () => {
    if (!confirm(`Block ${u.name}? You won't see each other's photos or meetups, and they can't invite you.`)) return;
    try { await api(`/users/${u.id}/block`, { method: 'POST' }); toast('Blocked.'); userView(id); } catch (e) { toast(e.message); }
  });
  $('#report')?.addEventListener('click', async () => {
    const reason = prompt(`Report ${u.name}: what happened? (required)`); if (reason == null) return;
    if (!reason.trim()) return toast('Please describe what happened.');
    try { await api(`/users/${u.id}/report`, { method: 'POST', body: { reason: reason.slice(0, 1000) } }); toast('Thanks — your report was sent.'); } catch (e) { toast(e.message); }
  });
  app.querySelectorAll('[data-reportpost]').forEach((b) => (b.onclick = async () => { const reason = prompt("What's wrong with this photo?"); if (reason == null) return;
    if (!reason.trim()) return toast('Please describe the problem.');
    try { await api(`/posts/${b.dataset.reportpost}/report`, { method: 'POST', body: { reason: reason.slice(0, 1000) } }); toast('Thanks — reported.'); } catch (e) { toast(e.message); } }));
}

// ---------- Admin (moderation) ----------
async function adminView() {
  if (!me.is_admin) { app.innerHTML = empty('🔒', 'Not available', 'This page is for CoffeeBuds moderators.'); return; }
  const d = await api('/admin/overview');
  const tile = (n, l) => `<div class="card stat"><div class="n">${n}</div><div class="small muted">${l}</div></div>`;
  const userBtns = (id, name, suspended) => id == null || id === me.id ? '' : `${suspended ? `<button class="btn ghost sm" data-act="unsuspend" data-id="${id}" data-name="${esc(name)}">Unsuspend</button>`
    : `<button class="btn ghost sm" data-act="suspend" data-id="${id}" data-name="${esc(name)}">Suspend user</button>`}<button class="btn ghost sm danger" data-act="deluser" data-id="${id}" data-name="${esc(name)}">Delete user</button>`;
  const when = (ts) => ts ? fmtDate(ts.replace(' ', 'T') + 'Z') : '';
  app.innerHTML = `<div class="pagehead"><h1>Moderation</h1><p style="margin:4px 0 0">Keep CoffeeBuds kind and safe.</p></div>
  <div class="stats-grid">${tile(d.counts.open_reports, 'Open reports')}${tile(d.counts.posts, 'Photos')}${tile(d.counts.hidden_posts, 'Hidden')}${tile(d.counts.users, 'Members')}${tile(d.counts.suspended, 'Suspended')}${tile(d.counts.invites, 'Invites')}</div>
  <div class="section-title"><h2>Open reports</h2><span class="small muted">${d.reports.length}</span></div>
  <div class="stack">${d.reports.length ? d.reports.map((r) => `<article class="card report" data-report="${r.id}">
    ${r.post_image ? `<a href="${esc(r.post_image)}" target="_blank" rel="noopener" class="thumb"><img src="${esc(r.post_image)}" alt="Reported photo" loading="lazy"></a>` : '<div class="thumb none">👤</div>'}
    <div><div class="row" style="gap:8px"><span class="pill ${r.post_id ? 'status-pending' : 'learn'}">${r.post_id ? 'Photo' : 'User'}</span>${r.post_hidden_at ? '<span class="pill status-declined">hidden</span>' : ''}${r.target_suspended ? '<span class="pill status-declined">suspended</span>' : ''}<span class="small muted">${when(r.created_at)}</span></div>
      <p class="reason">“${esc(r.reason)}”</p>
      <div class="small muted">Reported <b>${esc(r.target_name || 'deleted user')}</b> (#${r.reported_id}) · by ${esc(r.reporter_name || 'deleted user')} (#${r.reporter_id})${r.invite_topic ? ' · meetup: ' + esc(r.invite_topic) : ''}</div>
      ${r.post_caption ? `<div class="note">${esc(r.post_caption)}</div>` : ''}
      <div class="row admin-actions"><button class="btn sm" data-act="dismiss" data-id="${r.id}">Dismiss</button>
        ${r.post_id ? `${r.post_hidden_at ? `<button class="btn ghost sm" data-act="unhide" data-id="${r.post_id}">Unhide photo</button>` : `<button class="btn ghost sm" data-act="hide" data-id="${r.post_id}">Hide photo</button>`}<button class="btn ghost sm danger" data-act="delpost" data-id="${r.post_id}">Delete photo</button>` : ''}
        ${r.target_name ? userBtns(r.reported_id, r.target_name, r.target_suspended) : ''}</div></div></article>`).join('') : empty('🕊️', 'No open reports', 'All quiet. Nice.')}</div>
  <div class="section-title"><h2>Recent photos</h2><span class="small muted">last ${d.posts.length}</span></div>
  ${d.posts.length ? `<div class="wall admin-wall">${d.posts.map((p) => `<figure class="post ${p.hidden_at ? 'is-hidden' : ''}"><img src="${esc(p.image_url)}" alt="" loading="lazy">
    <figcaption>${p.caption ? `<p class="cap">${esc(p.caption)}</p>` : ''}<div class="small"><b>${esc(p.user_name)}</b> (#${p.user_id}) · <span class="muted">${when(p.created_at)}</span>${p.hidden_at ? ' · <span class="pill status-declined">hidden</span>' : ''}${p.user_suspended ? ' · <span class="pill status-declined">suspended</span>' : ''}</div>
    <div class="row admin-actions">${p.hidden_at ? `<button class="btn ghost sm" data-act="unhide" data-id="${p.id}">Unhide</button>` : `<button class="btn ghost sm" data-act="hide" data-id="${p.id}">Hide</button>`}<button class="btn ghost sm danger" data-act="delpost" data-id="${p.id}">Delete</button>
    ${p.user_suspended || p.user_id === me.id ? '' : `<button class="btn ghost sm" data-act="suspend" data-id="${p.user_id}" data-name="${esc(p.user_name)}">Suspend</button>`}</div></figcaption></figure>`).join('')}</div>` : '<p class="muted small">No photos yet.</p>'}
  <div class="grid two" style="margin-top:24px;align-items:start">
    <div class="card"><h3>Suspended members</h3>${d.suspended.length ? d.suspended.map((u) => `<div class="row between" style="margin:6px 0"><span>${esc(u.name)} <span class="small muted">#${u.id} · ${when(u.suspended_at)}</span></span><span class="row" style="gap:6px">${userBtns(u.id, u.name, true)}</span></div>`).join('') : '<p class="small muted">Nobody is suspended.</p>'}</div>
    <div class="card"><h3>Recent actions</h3>${d.actions.length ? `<ul class="small actions-log">${d.actions.map((a) => `<li><b>${esc(a.action.replace(/_/g, ' '))}</b> ${esc(a.target_type)} #${a.target_id} <span class="muted">· ${esc(a.actor)} · ${when(a.created_at)}</span>${a.reason ? `<div class="muted">${esc(a.reason)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="small muted">No actions yet.</p>'}</div></div>`;
  const ACTS = {
    dismiss: { url: (id) => `/admin/reports/${id}/dismiss`, msg: 'Report dismissed' },
    hide: { url: (id) => `/admin/posts/${id}/hide`, msg: 'Photo hidden' },
    unhide: { url: (id) => `/admin/posts/${id}/unhide`, msg: 'Photo visible again' },
    delpost: { url: (id) => `/admin/posts/${id}`, method: 'DELETE', confirm: () => 'Permanently delete this photo? This cannot be undone.', msg: 'Photo deleted' },
    suspend: { url: (id) => `/admin/users/${id}/suspend`, confirm: (n) => `Suspend ${n}? They will be signed out, can't log in or post, and their photos and invites are hidden.`, msg: 'User suspended', reason: true },
    unsuspend: { url: (id) => `/admin/users/${id}/unsuspend`, msg: 'User unsuspended' },
    deluser: { url: (id) => `/admin/users/${id}`, method: 'DELETE', confirm: (n) => `Permanently delete ${n} and ALL their data (photos, invites, RSVPs)? This cannot be undone.`, msg: 'User deleted', reason: true },
  };
  app.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async () => {
    const a = ACTS[b.dataset.act]; if (a.confirm && !confirm(a.confirm(b.dataset.name || 'this user'))) return;
    const reason = a.reason ? prompt('Reason (optional, saved to the audit log):') ?? '' : '';
    try { await api(a.url(b.dataset.id), { method: a.method || 'POST', body: { reason } }); toast(a.msg); adminView(); } catch (e) { toast(e.message); }
  }));
}

// ---------- Notifications ----------
async function notifications() {
  const list = await api('/notifications');
  app.innerHTML = `<div class="row between pagehead"><h1>Notifications</h1>${list.some((n) => !n.is_read) ? '<button class="btn ghost sm" id="mark">Mark all read</button>' : ''}</div>
    ${list.length ? `<div class="card" style="padding:8px 18px">${list.map((n) => `<a href="#/invite/${n.invite_id}" class="notif ${n.is_read ? '' : 'unread'}" style="color:inherit;text-decoration:none">
      <span class="dot"></span><span>${n.type === 'invite' ? '✉️' : '✅'}</span><div><div>${esc(n.message)}</div><div class="small muted" style="font-weight:400">${fmtDate(n.created_at.replace(' ', 'T') + 'Z')}</div></div></a>`).join('')}</div>`
    : empty('🔔', "You're all caught up", 'New invites and RSVPs will show up here.')}`;
  $('#mark')?.addEventListener('click', async () => { await api('/notifications/read', { method: 'POST' }); setBadge(0); notifications(); });
}

router();
