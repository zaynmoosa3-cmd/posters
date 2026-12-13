/* Now Showing: a rotating movie-poster wall for any screen.
 *
 * Written for old TV browsers too: ES2015 + Promises, no async/await,
 * no optional chaining, no object spread.
 */
(function () {
  'use strict';

  var APP_VERSION = '1.0.0';
  var POLL_MS = 5 * 60 * 1000;
  var RETRY_MS = 15 * 1000;
  var WAKE_MS = 30 * 60 * 1000;
  var MENU_IDLE_MS = 45 * 1000;
  var QR_IDLE_MS = 2 * 60 * 1000;
  var RECENT_DAYS = 7;
  var FADE_MS = 1400;
  var STAGGER_MS = 220;
  var IMG_TIMEOUT_MS = 30 * 1000;
  var TMDB_IMG = 'https://image.tmdb.org/t/p/';
  var TMDB_SIZES = [92, 154, 185, 342, 500, 780];
  var WEB_MIME = /^image\/(jpeg|png|gif|webp|avif)$/;
  var SAVE_KEY = 'nowShowing.settings.v1';
  var SEEN_KEY = 'nowShowing.seen.v1';
  var RELOAD_KEY = 'nowShowing.reloadedFor';

  function $(id) { return document.getElementById(id); }
  var stage = $('stage');
  var postersEl = $('posters');
  var messageEl = $('message');
  var menuEl = $('menu');
  var qrEl = $('qr');
  var toastEl = $('toast');
  var debugEl = $('debug');
  var nightEl = $('night');
  var bd = [$('bd0'), $('bd1')];

  var params = new URLSearchParams(location.search);

  var state = {
    config: null,
    feed: null,
    drive: [],
    driveStatus: 'off',
    items: [],
    byId: new Map(),
    layout: null,
    slots: [],
    tiles: [],
    shownAt: [],
    slotTok: [],
    history: [],
    deck: [],
    deckPos: 0,
    timer: null,
    stageW: 0,
    stageH: 0,
    menuOpen: false,
    menuIndex: 0,
    qrOpen: false,
    night: false,
    wokeUntil: 0,
    lastKey: '—',
    lastError: '—',
    lastPoll: 0,
    nextPoll: 0,
    appVersion: null,
    bdTurn: 0,
    started: false,
    debug: params.has('debug'),
    seen: loadSeen()
  };

  // ------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dpr() { return window.devicePixelRatio || 1; }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function storeGet(key, fallback) {
    try {
      var v = window.localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  function storeSet(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }
  function loadSeen() {
    var arr = storeGet(SEEN_KEY, []);
    return new Set(Array.isArray(arr) ? arr : []);
  }
  function markSeen(id) {
    if (state.seen.has(id)) return;
    state.seen.add(id);
    var arr = Array.from(state.seen);
    if (arr.length > 3000) arr = arr.slice(arr.length - 3000);
    storeSet(SEEN_KEY, arr);
  }
  function parseHM(s, fallback) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    return m ? (parseInt(m[1], 10) % 24) * 60 + parseInt(m[2], 10) : fallback;
  }
  function fmtAgo(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 90) return s + 's';
    var m = Math.round(s / 60);
    if (m < 90) return m + ' min';
    var h = Math.round(m / 60);
    return h < 48 ? h + ' h' : Math.round(h / 24) + ' days';
  }
  function setError(msg) {
    state.lastError = msg + ' (' + new Date().toLocaleTimeString() + ')';
  }
  window.addEventListener('error', function (e) { setError(e.message || 'script error'); });
  window.addEventListener('unhandledrejection', function (e) {
    setError((e.reason && e.reason.message) || String(e.reason));
  });

  // ------------------------------------------------------------------
  // Settings: menu (saved on this screen) > link > config.json > defaults
  // ------------------------------------------------------------------

  var DEFAULTS = { layout: 'auto', rotate: 0, seconds: 60, backdrop: 'blur', sleep: true };
  var S = Object.assign({}, DEFAULTS);

  function normalize(s) {
    var out = Object.assign({}, DEFAULTS);
    var layout = String(s.layout || '').toLowerCase();
    if (layout === 'fit' || layout === 'auto') out.layout = 'auto';
    else if (layout === 'single' || layout === 'one') out.layout = 'single';
    else if (layout === 'wall' || layout === 'grid') out.layout = 'wall';
    var r = parseInt(s.rotate, 10);
    if (!isNaN(r)) out.rotate = ((Math.round(r / 90) * 90) % 360 + 360) % 360;
    var sec = parseFloat(s.seconds);
    if (!isNaN(sec)) out.seconds = clamp(Math.round(sec), 5, 86400);
    var b = String(s.backdrop || '').toLowerCase();
    out.backdrop = (b === 'black' || b === 'none') ? 'black' : 'blur';
    if (typeof s.sleep === 'boolean') out.sleep = s.sleep;
    return out;
  }
  function fromConfig() {
    var d = (state.config && state.config.display) || {};
    var s = {};
    if (d.layout != null) s.layout = d.layout;
    if (d.rotate != null) s.rotate = d.rotate;
    if (d.secondsPerPoster != null) s.seconds = d.secondsPerPoster;
    if (d.backdrop != null) s.backdrop = d.backdrop;
    if (typeof d.sleep === 'boolean') s.sleep = d.sleep;
    return s;
  }
  function fromLink() {
    var s = {};
    if (params.get('layout')) s.layout = params.get('layout');
    if (params.get('rotate')) s.rotate = params.get('rotate');
    if (params.get('seconds')) s.seconds = params.get('seconds');
    if (params.get('backdrop')) s.backdrop = params.get('backdrop');
    if (params.has('nosleep')) s.sleep = false;
    return s;
  }
  function saved() { return storeGet(SAVE_KEY, {}) || {}; }
  function resolveSettings() {
    S = normalize(Object.assign({}, DEFAULTS, fromConfig(), fromLink(), saved()));
    document.body.className = document.body.className
      .replace(/\b(black|blur)\b/g, '').trim();
    document.body.classList.add(S.backdrop);
  }
  function saveSetting(key, value) {
    var s = saved();
    s[key] = value;
    storeSet(SAVE_KEY, s);
  }
  function nightWindow() {
    var nm = (state.config && state.config.display && state.config.display.nightMode) || {};
    return {
      from: parseHM(nm.from, 23 * 60 + 30),
      to: parseHM(nm.to, 8 * 60),
      label: (nm.from || '23:30') + '–' + (nm.to || '08:00')
    };
  }
  function maxPosters() {
    var d = (state.config && state.config.display) || {};
    var n = parseInt(d.maxPosters, 10);
    return n > 0 ? n : 300;
  }

  // ------------------------------------------------------------------
  // Stage (rotation) and layout
  // ------------------------------------------------------------------

  function applyStage() {
    var W = window.innerWidth || document.documentElement.clientWidth;
    var H = window.innerHeight || document.documentElement.clientHeight;
    var turned = S.rotate % 180 !== 0;
    var sw = turned ? H : W;
    var sh = turned ? W : H;
    stage.style.width = sw + 'px';
    stage.style.height = sh + 'px';
    stage.style.left = Math.round((W - sw) / 2) + 'px';
    stage.style.top = Math.round((H - sh) / 2) + 'px';
    var t = S.rotate ? 'rotate(' + S.rotate + 'deg)' : '';
    stage.style.webkitTransform = t;
    stage.style.transform = t;
    var fs = clamp(Math.min(sw, sh) * 0.032, 15, 46);
    stage.style.setProperty('--fs', fs.toFixed(1) + 'px');
    state.stageW = sw;
    state.stageH = sh;
  }

  function grid(rows, cols, w, h, g, W, H, name) {
    var totalW = cols * w + (cols - 1) * g;
    var totalH = rows * h + (rows - 1) * g;
    var x0 = (W - totalW) / 2;
    var y0 = (H - totalH) / 2;
    var rects = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        rects.push({
          x: Math.round(x0 + c * (w + g)),
          y: Math.round(y0 + r * (h + g)),
          w: Math.round(w),
          h: Math.round(h)
        });
      }
    }
    return { name: name, rows: rows, cols: cols, rects: rects, label: rows + 'x' + cols };
  }

  function singleLayout(W, H, name) {
    var h = Math.min(0.9 * H, 0.9 * W * 1.5);
    return grid(1, 1, h * 2 / 3, h, 0, W, H, name);
  }

  // Fit to screen: as many posters side by side as the shape allows
  // (tall: 1, 4:3: 2, 16:9: 3, ultrawide: 4-5), each up to 82% of the height.
  function fitLayout(W, H, count) {
    var g = Math.round(Math.min(W, H) * 0.03);
    var wMin = 0.74 * H * 2 / 3;
    var n = clamp(Math.floor((W - g) / (wMin + g)), 1, 5);
    n = Math.min(n, Math.max(1, count));
    if (n < 2) return singleLayout(W, H, 'fit');
    var h = Math.min(0.82 * H, ((W - (n + 1) * g) / n) * 1.5);
    return grid(1, n, h * 2 / 3, h, g, W, H, 'fit');
  }

  // Poster wall: a grid of smaller posters, picked to cover the most screen.
  function wallLayout(W, H, count) {
    var g = Math.max(4, Math.round(Math.min(W, H) * 0.018));
    var maxRows = W >= H ? 3 : 4;
    var best = null;
    for (var rows = 2; rows <= maxRows; rows++) {
      var h = (H - (rows + 1) * g) / rows;
      var w = h * 2 / 3;
      var cols = Math.floor((W - g) / (w + g));
      if (cols < 1) continue;
      var cover = (rows * cols * w * h) / (W * H);
      if (!best || cover > best.cover + 0.01) best = { rows: rows, cols: cols, w: w, h: h, cover: cover };
    }
    if (!best || best.rows * best.cols > count) return null;
    return grid(best.rows, best.cols, best.w, best.h, g, W, H, 'wall');
  }

  function computeLayout() {
    var W = state.stageW, H = state.stageH, count = state.items.length;
    if (S.layout === 'single') return singleLayout(W, H, 'single');
    if (S.layout === 'wall') {
      var wl = wallLayout(W, H, count);
      if (wl) return wl;
    }
    return fitLayout(W, H, count);
  }

  function sameLayout(a, b) {
    if (!a || !b || a.rects.length !== b.rects.length || a.name !== b.name) return false;
    for (var i = 0; i < a.rects.length; i++) {
      var p = a.rects[i], q = b.rects[i];
      if (p.x !== q.x || p.y !== q.y || p.w !== q.w || p.h !== q.h) return false;
    }
    return true;
  }

  function layoutName(name) {
    return name === 'wall' ? 'Poster wall' : name === 'single' ? 'One poster' : 'Fit to screen';
  }

  function backdropIndex() {
    if (!state.layout || state.layout.name === 'wall') return -1;
    return Math.floor(state.layout.rects.length / 2);
  }

  function relayout(force) {
    if (!state.items.length) {
      postersEl.innerHTML = '';
      state.layout = null;
      state.slots = [];
      state.tiles = [];
      clearBackdrop();
      clearTimeout(state.timer);
      return;
    }
    var L = computeLayout();
    if (!force && sameLayout(L, state.layout)) return;
    var keep = state.tiles.filter(Boolean);
    state.layout = L;
    document.body.classList.toggle('wall', L.name === 'wall');
    postersEl.innerHTML = '';
    state.slots = L.rects.map(function (r) {
      var el = document.createElement('div');
      el.className = 'slot';
      el.style.left = r.x + 'px';
      el.style.top = r.y + 'px';
      el.style.width = r.w + 'px';
      el.style.height = r.h + 'px';
      postersEl.appendChild(el);
      return el;
    });
    var n = L.rects.length;
    state.tiles = [];
    state.shownAt = [];
    state.slotTok = [];
    for (var i = 0; i < n; i++) { state.tiles.push(null); state.shownAt.push(0); state.slotTok.push(0); }
    var chosen = [];
    var ex = new Set();
    for (var k = 0; k < n; k++) {
      var it = keep[k] && !ex.has(keep[k].id) && state.byId.has(keep[k].id) ? state.byId.get(keep[k].id) : pickNext(ex);
      chosen.push(it || null);
      if (it) ex.add(it.id);
    }
    fillAll(chosen);
    if (backdropIndex() < 0 || S.backdrop !== 'blur') clearBackdrop();
    scheduleTick();
  }

  // ------------------------------------------------------------------
  // Choosing what's next
  // ------------------------------------------------------------------

  function onScreen() {
    var s = new Set();
    state.tiles.forEach(function (t) { if (t) s.add(t.id); });
    return s;
  }

  function isRecent(item) {
    if (!item.added) return false;
    var t = Date.parse(item.added);
    return !isNaN(t) && Date.now() - t < RECENT_DAYS * 864e5;
  }

  // New uploads and newly rated films this screen hasn't shown yet go first.
  function priorityItems() {
    return state.items.filter(function (it) {
      return !it.broken && !state.seen.has(it.id) && isRecent(it);
    }).sort(function (a, b) {
      if ((a.kind === 'upload') !== (b.kind === 'upload')) return a.kind === 'upload' ? -1 : 1;
      return a.added < b.added ? 1 : a.added > b.added ? -1 : 0;
    });
  }

  function pickNext(ex) {
    var showing = onScreen();
    var pri = priorityItems();
    for (var i = 0; i < pri.length; i++) {
      if (!ex.has(pri[i].id) && !showing.has(pri[i].id)) return pri[i];
    }
    var total = state.items.length;
    for (var tries = 0; tries < total * 2 + 2; tries++) {
      if (state.deckPos >= state.deck.length) {
        state.deck = shuffle(state.items.map(function (it) { return it.id; }));
        state.deckPos = 0;
      }
      var it = state.byId.get(state.deck[state.deckPos++]);
      if (it && !it.broken && !ex.has(it.id) && !showing.has(it.id)) return it;
    }
    // Fewer posters than spaces: allow repeats of what's on screen.
    for (var k = 0; k < state.items.length; k++) {
      if (!state.items[k].broken && !ex.has(state.items[k].id)) return state.items[k];
    }
    return null;
  }

  // ------------------------------------------------------------------
  // Images
  // ------------------------------------------------------------------

  function driveKey() {
    return (state.config && state.config.drive && state.config.drive.apiKey) || '';
  }

  function imageUrls(item, rect) {
    var want = Math.ceil(rect.w * dpr());
    var urls = [];
    if (item.tmdb) {
      var size = 'original';
      for (var i = 0; i < TMDB_SIZES.length; i++) {
        if (TMDB_SIZES[i] >= want) { size = 'w' + TMDB_SIZES[i]; break; }
      }
      urls.push(TMDB_IMG + size + item.tmdb);
    }
    if (item.driveId) {
      var side = Math.min(2400, Math.ceil(Math.max(rect.w, rect.h) * dpr() / 100) * 100);
      urls.push('https://drive.google.com/thumbnail?id=' + encodeURIComponent(item.driveId) + '&sz=s' + side);
      if (WEB_MIME.test(item.mime || '')) {
        urls.push('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(item.driveId) +
          '?alt=media&key=' + encodeURIComponent(driveKey()));
      }
    }
    if (item.src) urls.push(item.src);
    if (item.fallback) urls.push(item.fallback);
    return urls;
  }

  function loadUrl(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('timeout'));
      }, IMG_TIMEOUT_MS);
      img.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!img.decode) { resolve(img); return; }
        // Some browsers hold decode() back in hidden tabs; don't wait forever.
        var settled = false;
        var finish = function () { if (!settled) { settled = true; resolve(img); } };
        img.decode().then(finish, finish);
        setTimeout(finish, 2500);
      };
      img.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('load error'));
      };
      img.decoding = 'async';
      img.src = url;
    });
  }

  function loadImage(item, rect) {
    var urls = imageUrls(item, rect);
    var i = 0;
    function next() {
      if (i >= urls.length) return Promise.reject(new Error('No image for ' + (item.title || item.id)));
      var url = urls[i++];
      return loadUrl(url).catch(next);
    }
    return next();
  }

  function drawCover(canvas, img, cw, ch) {
    canvas.width = cw;
    canvas.height = ch;
    var ctx = canvas.getContext('2d');
    var iw = img.naturalWidth, ih = img.naturalHeight;
    if (!iw || !ih) return;
    var ir = iw / ih, cr = cw / ch, sw, sh, sx, sy;
    if (ir > cr) { sh = ih; sw = ih * cr; sx = (iw - sw) / 2; sy = 0; }
    else { sw = iw; sh = iw / cr; sx = 0; sy = (ih - sh) / 2; }
    try { ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch); } catch (e) { /* ignore */ }
  }

  function setBackdrop(img) {
    if (S.backdrop !== 'blur' || backdropIndex() < 0 || !img) { clearBackdrop(); return; }
    var next = bd[state.bdTurn % 2];
    var prev = bd[(state.bdTurn + 1) % 2];
    state.bdTurn++;
    var cw = 32;
    var ch = Math.max(8, Math.round(cw * state.stageH / Math.max(1, state.stageW)));
    drawCover(next, img, cw, ch);
    next.classList.add('in');
    prev.classList.remove('in');
  }
  function clearBackdrop() {
    bd[0].classList.remove('in');
    bd[1].classList.remove('in');
  }
  function currentBackdropImage() {
    var i = backdropIndex();
    if (i < 0 || !state.slots[i]) return null;
    var imgs = state.slots[i].querySelectorAll('.art');
    return imgs.length ? imgs[imgs.length - 1] : null;
  }

  function place(i, item, img) {
    var slot = state.slots[i];
    if (!slot) return;
    var rect = state.layout.rects[i];
    var layer = document.createElement('div');
    layer.className = 'layer';
    var ia = img.naturalWidth / img.naturalHeight;
    var sa = rect.w / rect.h;
    if (!(ia > 0) || Math.abs(ia - sa) / sa > 0.06) {
      layer.className += ' photo';
      var fill = document.createElement('canvas');
      fill.className = 'fill';
      drawCover(fill, img, 24, Math.max(8, Math.round(24 * rect.h / rect.w)));
      layer.appendChild(fill);
    }
    img.className = 'art';
    img.alt = item.title || '';
    img.draggable = false;
    layer.appendChild(img);
    slot.appendChild(layer);
    void layer.offsetWidth; // start the fade from 0
    layer.classList.add('in');
    setTimeout(function () {
      var layers = slot.querySelectorAll('.layer');
      for (var k = 0; k < layers.length; k++) {
        if (layers[k] !== layer && layers[k].parentNode === slot && layers[k].classList.contains('in')) {
          // Only remove layers older than this one.
          if (layers[k].compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING) slot.removeChild(layers[k]);
        }
      }
    }, FADE_MS + 250);
    state.tiles[i] = item;
    state.shownAt[i] = Date.now();
    markSeen(item.id);
    if (i === backdropIndex()) setBackdrop(img);
  }

  function markBroken(it, err) {
    it.broken = true;
    it.brokenAt = Date.now();
    setError(err.message);
  }

  // Load a whole page, then reveal it slot by slot like a lobby changing over.
  function fillAll(items) {
    var toks = items.map(function (it, i) { return ++state.slotTok[i]; });
    var loads = items.map(function (it, i) {
      if (!it) return Promise.resolve(null);
      return loadImage(it, state.layout.rects[i]).then(function (img) { return img; }, function (err) {
        markBroken(it, err);
        return null;
      });
    });
    Promise.all(loads).then(function (imgs) {
      var order = 0;
      imgs.forEach(function (img, i) {
        if (toks[i] !== state.slotTok[i]) return;
        if (img) {
          var delay = (order++) * STAGGER_MS;
          setTimeout(function () {
            if (toks[i] === state.slotTok[i]) place(i, items[i], img);
          }, delay);
        } else if (items[i]) {
          replaceSlot(i, 1);
        }
      });
    });
  }

  function replaceSlot(i, attempt) {
    if (attempt > 5 || !state.slots[i]) return;
    var ex = onScreen();
    var it = pickNext(ex);
    if (!it) return;
    var tok = ++state.slotTok[i];
    loadImage(it, state.layout.rects[i]).then(function (img) {
      if (tok === state.slotTok[i]) place(i, it, img);
    }, function (err) {
      markBroken(it, err);
      if (tok === state.slotTok[i]) replaceSlot(i, attempt + 1);
    });
  }

  // ------------------------------------------------------------------
  // Moving through the posters
  // ------------------------------------------------------------------

  function snapshot() {
    if (!state.tiles.some(Boolean)) return;
    state.history.push(state.tiles.map(function (t) { return t ? t.id : null; }));
    if (state.history.length > 40) state.history.shift();
  }

  function nextPage() {
    if (!state.layout) return;
    snapshot();
    var ex = new Set();
    var chosen = state.slots.map(function () {
      var it = pickNext(ex);
      if (it) ex.add(it.id);
      return it;
    });
    fillAll(chosen);
  }

  function prevPage() {
    var prev = state.history.pop();
    if (!prev) { toast('This is the first one'); return; }
    var items = prev.map(function (id) { return id ? state.byId.get(id) || null : null; });
    if (items.length !== state.slots.length) {
      // Layout changed since; just reuse what fits.
      items = items.filter(Boolean).slice(0, state.slots.length);
      while (items.length < state.slots.length) {
        items.push(pickNext(new Set(items.filter(Boolean).map(function (x) { return x.id; }))));
      }
    }
    fillAll(items);
  }

  function wallStep() {
    // Swap the poster that has been up the longest.
    var oldest = 0;
    for (var i = 1; i < state.shownAt.length; i++) {
      if (state.shownAt[i] < state.shownAt[oldest]) oldest = i;
    }
    snapshot();
    replaceSlot(oldest, 0);
  }

  function scheduleTick() {
    clearTimeout(state.timer);
    if (state.night || !state.layout || !state.items.length) return;
    var ms = S.seconds * 1000;
    if (state.layout.name === 'wall') ms = Math.max(4000, ms / state.slots.length);
    state.timer = setTimeout(tick, ms);
  }

  function tick() {
    if (!state.menuOpen && !state.qrOpen && !state.night) {
      if (state.layout && state.layout.name === 'wall') wallStep();
      else nextPage();
    }
    scheduleTick();
  }

  function goNext() {
    if (!state.items.length) return;
    nextPage();
    scheduleTick();
  }

  function goBack() {
    if (!state.items.length) return;
    prevPage();
    scheduleTick();
  }

  // ------------------------------------------------------------------
  // Data: posters.json, config.json, Google Drive folder
  // ------------------------------------------------------------------

  function fetchJSON(url) {
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    return fetch(url + sep + 't=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' returned ' + r.status);
      return r.json();
    });
  }

  function stripExt(name) {
    return String(name || '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  }

  function loadDrive() {
    var d = (state.config && state.config.drive) || {};
    if (!d.folderId || !d.apiKey) {
      state.drive = [];
      state.driveStatus = 'off (no folderId/apiKey in config.json)';
      return Promise.resolve();
    }
    var q = "'" + String(d.folderId).replace(/'/g, "\\'") + "' in parents and trashed = false and mimeType contains 'image/'";
    var url = 'https://www.googleapis.com/drive/v3/files' +
      '?q=' + encodeURIComponent(q) +
      '&orderBy=' + encodeURIComponent('createdTime desc') +
      '&pageSize=200' +
      '&fields=' + encodeURIComponent('files(id,name,mimeType,createdTime)') +
      '&key=' + encodeURIComponent(d.apiKey);
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) throw new Error((j && j.error && j.error.message) || ('HTTP ' + r.status));
        return j;
      });
    }).then(function (j) {
      state.drive = (j.files || []).map(function (f) {
        return {
          id: 'drive:' + f.id,
          driveId: f.id,
          kind: 'upload',
          title: stripExt(f.name),
          mime: f.mimeType,
          added: f.createdTime
        };
      });
      state.driveStatus = 'ok, ' + state.drive.length + ' image' + (state.drive.length === 1 ? '' : 's');
    }).catch(function (e) {
      state.driveStatus = 'error: ' + e.message;
      setError('Drive: ' + e.message);
    });
  }

  function mergeItems() {
    var old = state.byId;
    var feedItems = (state.feed && state.feed.items) || [];
    var all = state.drive.concat(feedItems);
    var seenIds = new Set();
    var seeds = [];
    var rest = [];
    all.forEach(function (it) {
      if (!it || !it.id || seenIds.has(it.id)) return;
      seenIds.add(it.id);
      var copy = Object.assign({}, it);
      var prev = old.get(it.id);
      // A Drive upload usually 'breaks' only because Drive hasn't made its thumbnail yet,
      // so retry it at the next folder check; other images wait an hour.
      var retryMs = it.driveId ? 4 * 60e3 : 3600e3;
      if (prev && prev.broken && prev.brokenAt && Date.now() - prev.brokenAt < retryMs) copy.broken = true;
      (it.seed ? seeds : rest).push(copy);
    });
    rest.sort(function (a, b) {
      var x = a.added || '', y = b.added || '';
      return x < y ? 1 : x > y ? -1 : 0;
    });
    var cap = Math.max(0, maxPosters() - seeds.length);
    var items = rest.slice(0, cap).concat(seeds);
    var byId = new Map();
    items.forEach(function (it) { byId.set(it.id, it); });
    var before = new Set(state.items.map(function (it) { return it.id; }));
    var added = items.filter(function (it) { return !before.has(it.id); });
    state.items = items;
    state.byId = byId;
    // Keep the on-screen tiles pointing at the fresh objects.
    state.tiles = state.tiles.map(function (t) { return t ? byId.get(t.id) || t : t; });
    return added;
  }

  function loadAll() {
    return Promise.all([fetchJSON('config.json'), fetchJSON('posters.json')]).then(function (r) {
      state.config = r[0] || {};
      state.feed = r[1] || { items: [] };
      return loadDrive();
    }).then(function () {
      state.lastPoll = Date.now();
      return mergeItems();
    });
  }

  function maybeReloadForNewVersion() {
    var v = state.feed && state.feed.appVersion;
    if (!v) return false;
    if (!state.appVersion) { state.appVersion = v; return false; }
    if (v === state.appVersion) return false;
    var already = null;
    try { already = window.sessionStorage.getItem(RELOAD_KEY); } catch (e) { /* ignore */ }
    if (already === v) return false;
    try { window.sessionStorage.setItem(RELOAD_KEY, v); } catch (e) { /* ignore */ }
    location.reload();
    return true;
  }

  function poll() {
    clearTimeout(state.pollTimer);
    loadAll().then(function (added) {
      if (maybeReloadForNewVersion()) return;
      var settingsBefore = JSON.stringify(S);
      resolveSettings();
      if (JSON.stringify(S) !== settingsBefore) applyStage();
      if (!state.started) { start(); return; }
      renderMessage();
      relayout(false);
      var fresh = added.filter(function (it) { return !state.seen.has(it.id) && isRecent(it); });
      if (fresh.length && !state.night && !state.menuOpen && !state.qrOpen) {
        // New uploads go straight to the front.
        goNext();
        toast(fresh.length === 1 ? 'New poster: ' + (fresh[0].title || 'upload') : fresh.length + ' new posters');
      }
    }).catch(function (e) {
      setError(e.message);
      if (!state.started) renderMessage('offline');
    }).then(function () {
      var wait = state.started ? POLL_MS : RETRY_MS;
      state.nextPoll = Date.now() + wait;
      state.pollTimer = setTimeout(poll, wait);
    });
  }

  // ------------------------------------------------------------------
  // Messages, toast, QR
  // ------------------------------------------------------------------

  function qrSrc() {
    return state.feed && state.feed.qr ? state.feed.qr + '?v=' + encodeURIComponent(state.feed.generated || '') : null;
  }

  function renderMessage(mode) {
    if (state.items.length && mode !== 'offline') {
      messageEl.hidden = true;
      return;
    }
    var html = '<div class="marquee">Now Showing</div>';
    if (mode === 'offline' && !state.items.length) {
      html += '<p>Connecting…</p><p class="small">Trying again every 15 seconds.</p>';
    } else {
      html += '<p>No posters yet.</p>';
      var src = qrSrc();
      if (src) {
        html += '<div class="qrbox"><img alt="QR code for the shared folder" src="' + src + '"></div>' +
          '<p>Scan to add the first one.</p>';
      } else {
        html += '<p class="small">Add a Letterboxd username, seed films or uploads (see the README).</p>';
      }
      html += '<p class="small">Press OK or tap the middle for settings.</p>';
    }
    messageEl.innerHTML = html;
    messageEl.hidden = false;
  }

  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  var qrTimer = null;
  function openQR() {
    closeMenu();
    var src = qrSrc();
    var html = '<h2>Add a poster</h2>';
    if (src) {
      var target = (state.feed && state.feed.addPostersUrl) || '';
      var host = '';
      try { host = new URL(target).host; } catch (e) { host = ''; }
      var how = host === 'github.com'
        ? '<p>Scan, then upload an image to the uploads folder on GitHub.</p>' +
          '<p>It shows up here within about 10 minutes, at the front.</p>'
        : host === 'drive.google.com'
          ? '<p>Scan, then drop an image into the shared folder.</p>' +
            '<p>It shows up here within about 5 minutes, at the front.</p>'
          : '<p>Scan to add a poster.</p>';
      html += '<div class="qrbox"><img alt="QR code" src="' + src + '"></div>' + how +
        (host ? '<p class="small">' + host + '</p>' : '');
    } else {
      html += '<p>Uploads aren\'t set up yet.</p>' +
        '<p class="small">Add the shared Drive folder to config.json (README, section D).</p>';
    }
    html += '<p class="small">Press any button or tap to close.</p>';
    qrEl.innerHTML = html;
    qrEl.hidden = false;
    state.qrOpen = true;
    clearTimeout(qrTimer);
    qrTimer = setTimeout(closeQR, QR_IDLE_MS);
  }
  function closeQR() {
    qrEl.hidden = true;
    state.qrOpen = false;
    clearTimeout(qrTimer);
  }

  // ------------------------------------------------------------------
  // Settings menu
  // ------------------------------------------------------------------

  function menuRows() {
    var nw = nightWindow();
    var secs = [10, 20, 30, 60, 120, 300, 600, 1800, 3600];
    if (secs.indexOf(S.seconds) < 0) { secs.push(S.seconds); secs.sort(function (a, b) { return a - b; }); }
    return [
      { key: 'layout', label: 'Layout', options: [['auto', 'Fit to screen'], ['single', 'One poster'], ['wall', 'Poster wall']] },
      { key: 'rotate', label: 'Turn picture', options: [[0, 'Upright'], [90, '90°'], [180, '180°'], [270, '270°']] },
      { key: 'seconds', label: 'Each poster stays', options: secs.map(function (s) { return [s, fmtSeconds(s)]; }) },
      { key: 'backdrop', label: 'Background', options: [['blur', 'Blurred poster'], ['black', 'Black']] },
      { key: 'sleep', label: 'Night mode', options: [[true, 'On, ' + nw.label], [false, 'Off']] },
      { action: 'qr', label: 'Add posters', hint: 'QR code' },
      { action: 'next', label: 'Next poster' },
      { action: 'reset', label: 'Reset this screen' }
    ];
  }
  function fmtSeconds(s) {
    if (s < 60) return s + ' sec';
    if (s < 3600) return (s % 60 ? (s / 60).toFixed(1) : s / 60) + ' min';
    return (s % 3600 ? (s / 3600).toFixed(1) : s / 3600) + ' hour' + (s === 3600 ? '' : 's');
  }

  function renderMenu() {
    var rows = menuRows();
    var html = '<div class="panel"><div class="panel-title">This screen</div>';
    rows.forEach(function (row, i) {
      var focus = i === state.menuIndex ? ' focus' : '';
      if (row.key) {
        var cur = S[row.key];
        var label = '';
        row.options.forEach(function (o) { if (o[0] === cur) label = o[1]; });
        html += '<div class="row' + focus + '" data-i="' + i + '">' +
          '<span class="label">' + row.label + '</span>' +
          '<span class="value"><span class="arr" data-d="-1">‹</span>' + label +
          '<span class="arr" data-d="1">›</span></span></div>';
      } else {
        html += '<div class="row action' + focus + '" data-i="' + i + '">' +
          '<span class="label">' + row.label + '</span>' +
          '<span class="value">' + (row.hint ? row.hint : '') + '<span class="go">›</span></span></div>';
      }
    });
    var n = state.items.length;
    var gen = state.feed && state.feed.generated ? Date.parse(state.feed.generated) : NaN;
    html += '<div class="panel-foot">↑↓ choose · ←→ change · OK select · Back close<br>' +
      n + ' poster' + (n === 1 ? '' : 's') +
      (isNaN(gen) ? '' : ' · list updated ' + fmtAgo(Date.now() - gen) + ' ago') +
      ' · Layout ' + (state.layout ? state.layout.label : '—') + '</div></div>';
    menuEl.innerHTML = html;
  }

  var menuTimer = null;
  function touchMenu() {
    clearTimeout(menuTimer);
    menuTimer = setTimeout(closeMenu, MENU_IDLE_MS);
  }
  function openMenu() {
    closeQR();
    state.menuOpen = true;
    state.menuIndex = state.menuIndex || 0;
    renderMenu();
    menuEl.hidden = false;
    touchMenu();
  }
  function closeMenu() {
    state.menuOpen = false;
    menuEl.hidden = true;
    clearTimeout(menuTimer);
  }

  function changeSetting(row, dir) {
    var opts = row.options;
    var idx = 0;
    for (var i = 0; i < opts.length; i++) if (opts[i][0] === S[row.key]) idx = i;
    var next = opts[(idx + dir + opts.length) % opts.length][0];
    saveSetting(row.key, next);
    applySettingChange(row.key);
  }

  function applySettingChange(key) {
    resolveSettings();
    if (key === 'rotate') applyStage();
    if (key === 'layout' || key === 'rotate') relayout(true);
    if (key === 'seconds') scheduleTick();
    if (key === 'backdrop') {
      if (S.backdrop === 'blur') setBackdrop(currentBackdropImage()); else clearBackdrop();
    }
    if (key === 'sleep') checkNight();
    if (state.menuOpen) renderMenu();
  }

  function runAction(action) {
    if (action === 'qr') { openQR(); return; }
    if (action === 'next') { closeMenu(); goNext(); return; }
    if (action === 'reset') {
      storeSet(SAVE_KEY, {});
      resolveSettings();
      applyStage();
      relayout(true);
      checkNight();
      renderMenu();
      toast('Back to the defaults for this screen');
    }
  }

  function menuKey(a) {
    var rows = menuRows();
    var row = rows[state.menuIndex];
    touchMenu();
    if (a === 'up') state.menuIndex = (state.menuIndex - 1 + rows.length) % rows.length;
    else if (a === 'down') state.menuIndex = (state.menuIndex + 1) % rows.length;
    else if (a === 'left' || a === 'right') {
      if (row.key) changeSetting(row, a === 'left' ? -1 : 1);
      else if (a === 'right') runAction(row.action);
    } else if (a === 'ok') {
      if (row.key) changeSetting(row, 1);
      else runAction(row.action);
    } else if (a === 'back') {
      closeMenu();
      return;
    }
    if (state.menuOpen) renderMenu();
  }

  menuEl.addEventListener('click', function (e) {
    e.stopPropagation();
    noteActivity();
    var rowEl = e.target.closest ? e.target.closest('.row') : null;
    if (!rowEl) {
      if (!e.target.closest || !e.target.closest('.panel')) closeMenu();
      return;
    }
    var i = parseInt(rowEl.getAttribute('data-i'), 10);
    var row = menuRows()[i];
    state.menuIndex = i;
    touchMenu();
    if (row.key) {
      var arr = e.target.closest('.arr');
      changeSetting(row, arr ? parseInt(arr.getAttribute('data-d'), 10) : 1);
    } else {
      runAction(row.action);
    }
    if (state.menuOpen) renderMenu();
  });

  qrEl.addEventListener('click', function (e) {
    e.stopPropagation();
    closeQR();
  });

  // ------------------------------------------------------------------
  // Night mode and keeping the screen awake
  // ------------------------------------------------------------------

  function inNight(now) {
    var w = nightWindow();
    if (w.from === w.to) return false;
    var m = now.getHours() * 60 + now.getMinutes();
    return w.from < w.to ? (m >= w.from && m < w.to) : (m >= w.from || m < w.to);
  }

  function checkNight() {
    var should = S.sleep && inNight(new Date()) && Date.now() > state.wokeUntil;
    if (should === state.night) return;
    state.night = should;
    nightEl.hidden = !should;
    if (should) {
      clearTimeout(state.timer);
      closeMenu();
      closeQR();
      releaseWakeLock();
    } else {
      requestWakeLock();
      scheduleTick();
    }
  }

  function wake() {
    state.wokeUntil = Date.now() + WAKE_MS;
    checkNight();
    var until = new Date(state.wokeUntil);
    toast('Awake until ' + pad2(until.getHours()) + ':' + pad2(until.getMinutes()));
  }

  var wakeLock = null;
  function requestWakeLock() {
    if (state.night || wakeLock || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then(function (lock) {
      wakeLock = lock;
      lock.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () { /* needs a tap on some devices; retried on input */ });
  }
  function releaseWakeLock() {
    if (wakeLock) { try { wakeLock.release(); } catch (e) { /* ignore */ } wakeLock = null; }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      requestWakeLock();
      if (state.started && Date.now() - state.lastPoll > POLL_MS) poll();
    }
  });

  // ------------------------------------------------------------------
  // Input: remote, keyboard, touch, mouse
  // ------------------------------------------------------------------

  function keyAction(e) {
    var k = e.key || '';
    var c = e.keyCode || e.which || 0;
    if (k === 'ArrowRight' || k === 'Right' || c === 39 || k === 'MediaTrackNext' || k === 'MediaFastForward' ||
        c === 417 || k === 'PageDown' || c === 34 || k === 'ChannelDown') return 'right';
    if (k === 'ArrowLeft' || k === 'Left' || c === 37 || k === 'MediaTrackPrevious' || k === 'MediaRewind' ||
        c === 412 || k === 'PageUp' || c === 33 || k === 'ChannelUp') return 'left';
    if (k === 'ArrowUp' || k === 'Up' || c === 38) return 'up';
    if (k === 'ArrowDown' || k === 'Down' || c === 40) return 'down';
    if (k === 'Enter' || k === 'Select' || k === 'Accept' || k === ' ' || k === 'Spacebar' ||
        c === 13 || c === 23 || c === 32) return 'ok';
    if (k === 'Escape' || k === 'Esc' || k === 'Backspace' || k === 'GoBack' || k === 'BrowserBack' || k === 'Back' ||
        c === 27 || c === 8 || c === 10009 || c === 461) return 'back';
    if (k === 'd' || k === 'D') return 'debug';
    return null;
  }

  function effectivelyFullscreen() {
    if (document.fullscreenElement || document.webkitFullscreenElement) return true;
    if (window.matchMedia && (window.matchMedia('(display-mode: fullscreen)').matches ||
        window.matchMedia('(display-mode: standalone)').matches)) return true;
    if (window.navigator.standalone) return true;
    // Kiosk apps (Fully Kiosk etc.) already fill the whole screen.
    return window.innerWidth >= screen.width - 2 && window.innerHeight >= screen.height - 2;
  }

  // First OK or tap goes full screen where the browser allows it. If the
  // browser refuses once, stop trying so taps and OK keep working.
  var fsBlocked = false;
  var fsTriedAt = 0;
  function isFullscreenNow() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function tryFullscreen() {
    if (fsBlocked || effectivelyFullscreen() || Date.now() - fsTriedAt < 1500) return false;
    fsTriedAt = Date.now();
    var el = document.documentElement;
    var fn = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen;
    if (!fn) return false;
    try {
      var p = fn.call(el, { navigationUI: 'hide' });
      if (p && p.then) p.then(null, function () { fsBlocked = true; });
      setTimeout(function () { if (!isFullscreenNow()) fsBlocked = true; }, 900);
      return true;
    } catch (e) {
      fsBlocked = true;
      return false;
    }
  }

  var idleTimer = null;
  function noteActivity() {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { document.body.classList.add('idle'); }, 3000);
    requestWakeLock();
  }

  function describeKey(e) {
    return (e.key || 'Unidentified') + ' (' + (e.keyCode || e.which || 0) + ')';
  }

  document.addEventListener('keydown', function (e) {
    state.lastKey = describeKey(e);
    var a = keyAction(e);
    noteActivity();
    if (state.night) {
      e.preventDefault();
      wake();
      return;
    }
    if (!a) return;
    if (a === 'debug') { toggleDebug(); return; }
    if (state.qrOpen) {
      e.preventDefault();
      closeQR();
      return;
    }
    if (state.menuOpen) {
      e.preventDefault();
      menuKey(a);
      return;
    }
    if (a === 'right') { e.preventDefault(); goNext(); }
    else if (a === 'left') { e.preventDefault(); goBack(); }
    else if (a === 'ok') {
      e.preventDefault();
      if (!tryFullscreen()) openMenu();
    }
  });

  // Map a screen point into the (possibly rotated) stage.
  function toStage(x, y) {
    var W = window.innerWidth, H = window.innerHeight;
    var dx = x - W / 2, dy = y - H / 2;
    var lx, ly;
    switch (S.rotate) {
      case 90: lx = dy; ly = -dx; break;
      case 180: lx = -dx; ly = -dy; break;
      case 270: lx = -dy; ly = dx; break;
      default: lx = dx; ly = dy;
    }
    return { x: lx + state.stageW / 2, y: ly + state.stageH / 2 };
  }

  stage.addEventListener('click', function (e) {
    noteActivity();
    state.lastKey = 'tap ' + Math.round(e.clientX) + ',' + Math.round(e.clientY);
    if (state.night) { wake(); return; }
    if (state.qrOpen) { closeQR(); return; }
    if (state.menuOpen) { closeMenu(); return; }
    if (tryFullscreen()) return;
    var p = toStage(e.clientX, e.clientY);
    var fx = p.x / state.stageW;
    if (fx > 0.75) goNext();
    else if (fx < 0.25) goBack();
    else openMenu();
  });
  nightEl.addEventListener('click', function () { noteActivity(); wake(); });
  document.addEventListener('mousemove', noteActivity);
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  var resizeTimer = null;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      applyStage();
      relayout(false);
    }, 250);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  // ------------------------------------------------------------------
  // Debug overlay (?debug, or press D)
  // ------------------------------------------------------------------

  function toggleDebug() {
    state.debug = !state.debug;
    debugEl.hidden = !state.debug;
    renderDebug();
  }

  function renderDebug() {
    if (!state.debug) return;
    var W = window.innerWidth, H = window.innerHeight, d = dpr();
    var L = state.layout;
    var r0 = L && L.rects[0];
    var asked = r0 ? Math.ceil(r0.w * d) : 0;
    var feed = state.feed || {};
    var counts = { upload: 0, film: 0, drive: 0 };
    state.items.forEach(function (it) {
      if (it.driveId) counts.drive++;
      else if (it.kind === 'upload') counts.upload++;
      else counts.film++;
    });
    var nw = nightWindow();
    var showing = state.tiles.map(function (t) { return t ? (t.title || t.id) : '…'; }).join(' | ');
    if (showing.length > 120) showing = showing.slice(0, 117) + '...';
    var lines = [
      'Now Showing ' + APP_VERSION + (feed.build ? ' · build ' + feed.build : '') +
        (feed.generated ? ' · list ' + feed.generated : ''),
      'screen ' + W + '×' + H + ' css · dpr ' + d + ' · ' + Math.round(W * d) + '×' + Math.round(H * d) + ' px',
      'stage ' + state.stageW + '×' + state.stageH + ' · turned ' + S.rotate + '° · aspect ' +
        (state.stageW / Math.max(1, state.stageH)).toFixed(2),
      'layout ' + (L ? L.label + ' (' + layoutName(L.name) + ')' : '—') + ' · setting ' + S.layout +
        (r0 ? ' · poster ' + r0.w + '×' + r0.h + ' css' : ''),
      'image size asked ' + asked + 'px',
      'posters ' + state.items.length + ' (films ' + counts.film + ', uploads ' + counts.upload + ', drive ' + counts.drive + ')' +
        ' · letterboxd ' + (feed.letterboxd || '—') + ' · tmdb ' + (feed.tmdb ? 'on' : 'off'),
      'drive ' + state.driveStatus,
      'showing ' + showing,
      'each ' + fmtSeconds(S.seconds) + ' · background ' + S.backdrop + ' · night ' +
        (S.sleep ? nw.label + (state.night ? ' (asleep)' : state.wokeUntil > Date.now() ? ' (woken)' : '') : 'off'),
      'poll ' + (state.lastPoll ? fmtAgo(Date.now() - state.lastPoll) + ' ago' : '—') +
        ' · next in ' + (state.nextPoll ? fmtAgo(state.nextPoll - Date.now()) : '—') +
        ' · fullscreen ' + (effectivelyFullscreen() ? 'yes' : 'no') + ' · wake lock ' + (wakeLock ? 'yes' : 'no'),
      'last key ' + state.lastKey,
      'last error ' + state.lastError
    ];
    if (feed.warnings && feed.warnings.length) lines.push('build warnings: ' + feed.warnings.length + ' (see posters.json)');
    debugEl.textContent = lines.join('\n');
  }

  // ------------------------------------------------------------------
  // Start
  // ------------------------------------------------------------------

  function start() {
    state.started = true;
    renderMessage();
    relayout(true);
    checkNight();
    requestWakeLock();
  }

  resolveSettings();
  applyStage();
  debugEl.hidden = !state.debug;
  noteActivity();
  poll();
  setInterval(checkNight, 20 * 1000);
  setInterval(renderDebug, 1000);
})();
