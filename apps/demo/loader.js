/* The loader shared by the three apps (each is its own page). A classic script in <head>, so it's on screen
   from the first paint: a spinner until the page says it's ready (pageLoader.done()), and a thin bar at the
   top as soon as the page starts to be left for another. */
(function () {
  if (window.top !== window) return;   // inside a frame (the Adobe panel, an embedding host): nothing to show
  var dark = false;
  try { dark = localStorage.getItem('canvasmith.mode') === 'dark'; } catch (e) { /* storage blocked */ }
  var css = '#page-loader{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:' + (dark ? '#141416' : '#f5f2ec') + '}'
    + '#page-loader i{width:34px;height:34px;border-radius:50%;border:3px solid rgba(128,128,128,.25);border-top-color:#6d4bd8;animation:pl-spin .7s linear infinite}'
    + '#page-leaving{position:fixed;left:0;top:0;height:3px;width:100%;z-index:2147483647;background:#6d4bd8;transform-origin:left;animation:pl-grow 6s cubic-bezier(.1,.8,.2,1) forwards;pointer-events:none}'
    + '@keyframes pl-spin{to{transform:rotate(1turn)}}@keyframes pl-grow{from{transform:scaleX(.05)}to{transform:scaleX(.95)}}';
  var root = document.documentElement;
  var style = root.appendChild(document.createElement('style'));
  style.textContent = css;
  var cover = document.createElement('div');
  cover.id = 'page-loader';
  cover.setAttribute('role', 'status');
  cover.setAttribute('aria-label', 'Loading');
  cover.innerHTML = '<i></i>';
  root.appendChild(cover);

  var bar = null, timer = 0;
  var clear = function () { clearTimeout(timer); if (bar) { bar.remove(); bar = null; } };
  window.pageLoader = { done: function () { cover.remove(); } };
  addEventListener('beforeunload', function () {
    clear();
    bar = root.appendChild(document.createElement('div'));
    bar.id = 'page-leaving';
    timer = setTimeout(clear, 8000);   // the person chose to stay
  });
  addEventListener('pageshow', function (e) { if (e.persisted) clear(); });   // back button
  setTimeout(window.pageLoader.done, 10000);   // never leave a page covered
  /* Once this page has loaded and is idle, quietly fetch the other two apps' files into the browser's cache,
     so switching to them doesn't wait for the download. It follows each page's stylesheets, scripts and
     static imports, so there's no list of files to keep up to date. Once per tab; skipped on data saver. */
  var APPS = ['/', '/index.html', '/edit'];
  var DATA = ['/fonts/fonts.json', '/emoji/emoji.json'];
  var IMPORT = /(?:^|[;\n}])\s*(?:import|export)\s*(?:[\w*{}\s,$]*?\bfrom\s*)?['"]([^'"\n]+\.m?js)['"]/g;
  var TAG = /<(?:script[^>]*?\ssrc|link[^>]*?rel="stylesheet"[^>]*?\shref)="([^"]+)"/g;
  function prefetch() {
    var c = navigator.connection;
    if (c && (c.saveData || /2g/.test(c.effectiveType || ''))) return;
    try { if (sessionStorage.getItem('canvasmith.prefetched')) return; sessionStorage.setItem('canvasmith.prefetched', '1'); } catch (e) { /* storage blocked */ }
    var here = location.pathname, seen = {}, queue = [], busy = 0;
    var add = function (ref, base) {
      var u = new URL(ref, base);
      if (u.origin !== location.origin || seen[u.href]) return;
      seen[u.href] = true; queue.push(u.href);
    };
    var follow = function (re, text, base) { var m; re.lastIndex = 0; while ((m = re.exec(text))) add(m[1], base); };
    var next = function () {
      while (busy < 3 && queue.length) (function (url) {
        busy++;
        fetch(url, { priority: 'low' }).then(function (r) {
          if (!r.ok) return;
          var type = r.headers.get('content-type') || '';
          return r.text().then(function (text) {
            if (/html/.test(type)) { follow(TAG, text, r.url); follow(IMPORT, text, r.url); }
            else if (/javascript/.test(type)) follow(IMPORT, text, url);
          });
        }).catch(function () { /* only a head start */ }).then(function () { busy--; next(); });
      })(queue.shift());
    };
    APPS.filter(function (p) { return p !== here; }).concat(DATA).forEach(function (p) { add(p, location.origin); });
    next();
  }
  addEventListener('load', function () {
    setTimeout(function () { (window.requestIdleCallback || setTimeout)(prefetch); }, 1500);
  });
})();
