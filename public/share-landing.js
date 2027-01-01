// Shared invitation page: local time, install help, and entry for existing members. No extra server requests.
(function () {
  var time = document.querySelector('time[datetime]');
  if (time) {
    var d = new Date(time.getAttribute('datetime'));
    if (!isNaN(d)) time.textContent = d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  }
  var match = location.pathname.match(/^\/m\/([A-Za-z0-9_-]{22})\/?$/);
  if (!match || !document.getElementById('share-auth')) return;
  var native = false;
  try { native = !!(window.Capacitor && window.Capacitor.isNativePlatform()) || /CoffeeBudsApp\//.test(navigator.userAgent); } catch (e) {}
  var standalone = native || window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || window.matchMedia('(display-mode: minimal-ui)').matches || navigator.standalone === true;
  if (!standalone) {
    try { localStorage.setItem('cb_shared_invite', JSON.stringify({ token: match[1], at: Date.now() })); } catch (e) {}
  }
  if (standalone) {
    // The app itself checks its own sign-in and takes a signed-out member through login.
    location.replace('/#/shared/' + match[1]);
    return;
  }
  try {
    if (localStorage.getItem('cb_returning')) {
      // A returning visitor may already be signed in. This route checks the session in the app.
      var links = document.createElement('p');
      links.className = 'small';
      links.style.cssText = 'margin:14px 0 0;text-align:center';
      var a = document.createElement('a');
      a.href = '/#/shared/' + match[1];
      a.textContent = 'Already signed in? Open this meetup';
      links.appendChild(a);
      document.getElementById('share-auth').appendChild(links);
    }
  } catch (e) {}

  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; });
  var install = document.getElementById('share-install');
  var button = document.getElementById('share-install-btn');
  button.addEventListener('click', function () {
    if (deferred) {
      var p = deferred; deferred = null;
      p.prompt();
      Promise.resolve(p.userChoice).catch(function () {});
    } else {
      var text = install.querySelector('p');
      text.textContent = 'On Android, open your browser menu and choose Install app or Add to Home screen. On iPhone, tap Share, then Add to Home Screen.';
      button.hidden = true;
    }
  });
  window.addEventListener('appinstalled', function () { install.hidden = true; });
  if ('serviceWorker' in navigator) window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {});
  });
})();
