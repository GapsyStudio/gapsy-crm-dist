/* Gapsy CRM · review-bridge.js v0.30.0 — міст для «Ревʼю за посиланням».
 *
 * Кладеться на сайти, які ревʼюїмо (Site Settings → Custom Code → Footer):
 *   <script defer src="https://cdn.jsdelivr.net/gh/GapsyStudio/gapsy-crm-dist@v0.31.2/review-bridge.js"
 *           data-crm-origin="https://pet-project-gapsy.webflow.io"></script>
 *
 * Інертний за замовчуванням: нічого не робить, якщо сторінка не в iframe або без ?crm-review=1
 * (у межах однієї вкладки ревʼю прапорець переживає переходи між сторінками — sessionStorage).
 * Говорить лише з origin із data-crm-origin (кілька — через кому) і лише з батьківським вікном.
 *
 * Необов'язково: data-crm-scroll-root=".smooth-wrapper" — для сайтів, де скрол зроблено трансформом
 * обгортки (SmoothScroll.js тощо): шар пінів кладемо всередину неї, тож піни їдуть разом із контентом.
 *
 * Протокол postMessage ({ __crm: 1, type, ... }):
 *   сайт → CRM: ready {path, title, bridge}, geom {dh, vw}, newpin {x, y, py, dh, vw}, pinClick {id},
 *               key {code: 'KeyC'|'KeyV'|'KeyN'|'Escape'} (v0.26: гарячі клавіші, коли фокус усередині сайту; v0.30: + N)
 *   CRM → сайт: hello, mode {mode: 'comment'|'browse'}, pins {pins: [{id, n, x, y, py, done, aw?, ah?}]}, focus {id},
 *               newpinCenter (v0.30: поставити чернетку піна в центрі видимої частини сторінки — клавіша N),
 *               view {scale} (v0.30: масштаб iframe у CRM — піни компенсують його, щоб не були дрібні)
 *   v0.30: ділянка як у Figma — у режимі Comment потягни мишкою: newpin додає aw (частка ширини) і ah (px висоти);
 *   x/y/py — лівий верхній кут ділянки. Звичайний клік — точковий пін, як раніше.
 *   bridge у ready — версія протоколу (2 = вміє newpinCenter); старий міст її не шле.
 */
(function () {
  'use strict';
  if (window.top === window) return;
  var KEY = 'crm-review';
  var flagged = /[?&]crm-review=1(&|$)/.test(location.search);
  try {
    if (flagged) sessionStorage.setItem(KEY, '1');
    else flagged = sessionStorage.getItem(KEY) === '1';
  } catch (e) { /* storage недоступний — лише параметр */ }
  if (!flagged) return;

  var script = document.currentScript || document.querySelector('script[src*="review-bridge"]');
  var ALLOWED = String((script && script.getAttribute('data-crm-origin')) || 'https://pet-project-gapsy.webflow.io')
    .split(',').map(function (s) { return s.trim().replace(/\/$/, ''); }).filter(Boolean);
  var rootSel = script && script.getAttribute('data-crm-scroll-root');
  var parentOrigin = null;
  var mode = 'browse';
  var pins = [];
  var layer = null;
  var draft = null;
  var style = null;
  var zoom = 1;   // v0.30: масштаб iframe у CRM (view {scale})
  var drag = null; // v0.30: {sx, sy, box} — тягнемо ділянку
  var suppressClick = false;

  function post(type, extra) {
    var msg = { __crm: 1, type: type };
    for (var k in extra || {}) msg[k] = extra[k];
    // до першого повідомлення від CRM origin невідомий — шлемо кожному дозволеному (чужий браузер відкине сам)
    (parentOrigin ? [parentOrigin] : ALLOWED).forEach(function (o) { try { parent.postMessage(msg, o); } catch (e) { /* */ } });
  }
  function root() { return (rootSel && document.querySelector(rootSel)) || document.body; }
  function docH() {
    var r = root();
    return r === document.body ? Math.max(document.body.scrollHeight, document.documentElement.scrollHeight) : r.scrollHeight;
  }
  function geom() { post('geom', { dh: docH(), vw: window.innerWidth }); }

  function ensureLayer() {
    if (layer && layer.isConnected) return layer;
    var r = root();
    if (r !== document.body && getComputedStyle(r).position === 'static') r.style.position = 'relative';
    layer = document.createElement('div');
    layer.id = 'crm-review-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:absolute;left:0;top:0;width:100%;margin:0;padding:0;border:0;'
      + 'z-index:2147483646;pointer-events:none;contain:layout style';
    r.appendChild(layer);
    return layer;
  }
  // v0.30: рамка ділянки (aw — частка ширини шару, ah — висота в px)
  function areaEl(p, isDraft) {
    var W = layer.getBoundingClientRect().width || window.innerWidth;
    var top = typeof p.py === 'number' ? p.py : p.y * docH();
    var a = document.createElement('div');
    var c = isDraft ? '#1f1f1f' : p.done ? '#9a9a9a' : '#fe6f61';
    a.setAttribute('data-crm-area', p.id || 'draft');
    a.style.cssText = 'position:absolute;box-sizing:border-box;pointer-events:none;border-radius:4px;'
      + 'border:' + Math.max(2, Math.round(2 / zoom)) + 'px solid ' + c + ';background:' + (p.done ? 'rgba(154,154,154,.06)' : 'rgba(254,111,97,.08)') + ';';
    a.style.left = (p.x * W) + 'px';
    a.style.top = top + 'px';
    a.style.width = (p.aw * W) + 'px';
    a.style.height = p.ah + 'px';
    return a;
  }
  function pinEl(p, isDraft) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-crm-pin', p.id || 'draft');
    b.textContent = isDraft ? '+' : String(p.n);
    var S = Math.round(Math.min(120, Math.max(36, 40 / (zoom || 1))));
    // крапля з «хвостиком» у лівому нижньому куті — він і є точка кліку
    b.style.cssText = 'position:absolute;box-sizing:border-box;transform:translate(0,-100%);transform-origin:0 100%;pointer-events:auto;'
      // v0.30: більший пін (40 px на екрані CRM) — розмір компенсує масштаб iframe
      + 'width:' + S + 'px;height:' + S + 'px;margin:0;padding:0;border-radius:50% 50% 50% 0;'
      + 'border:' + Math.max(2, Math.round(3 / zoom)) + 'px solid #fff;box-shadow:0 2px 10px rgba(0,0,0,.3);cursor:pointer;'
      + 'display:flex;align-items:center;justify-content:center;'
      + 'font:700 ' + Math.round(S * 0.42) + 'px/1 system-ui,-apple-system,sans-serif;color:#fff;letter-spacing:0;'
      + 'background:' + (isDraft ? '#1f1f1f' : p.done ? '#9a9a9a' : '#fe6f61') + ';'
      + 'transition:transform .15s ease';
    var W = layer.getBoundingClientRect().width || window.innerWidth;
    var top = typeof p.py === 'number' ? p.py : p.y * docH();
    b.style.left = (p.x * W) + 'px';
    b.style.top = top + 'px';
    if (!isDraft) b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); post('pinClick', { id: p.id }); });
    return b;
  }
  function draw() {
    if (mode !== 'comment' && !draft) { if (layer) layer.remove(); layer = null; return; }
    ensureLayer();
    layer.style.height = docH() + 'px';
    layer.textContent = '';
    var hasArea = function (p) { return typeof p.aw === 'number' && p.aw > 0 && typeof p.ah === 'number' && p.ah > 0; };
    if (mode === 'comment') pins.forEach(function (p) { if (hasArea(p)) layer.appendChild(areaEl(p, false)); });
    if (draft && hasArea(draft)) layer.appendChild(areaEl(draft, true));
    if (mode === 'comment') pins.forEach(function (p) { layer.appendChild(pinEl(p, false)); });
    if (draft) layer.appendChild(pinEl(draft, true));
    if (drag && drag.box) layer.appendChild(drag.box);
  }

  // Comment: гасимо натискання (інакше клік по кнопці/посиланню на сайті спрацює) і ставимо пін.
  // Скрол, колесо, hover і анімації сторінки не чіпаємо.
  function onLayer(e) { return e.target && e.target.closest && e.target.closest('#crm-review-layer'); }
  function block(e) { if (mode === 'comment' && !onLayer(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }
  // ставить чернетку піна в точці вікна (clientX/clientY) і повідомляє CRM — так само для кліку й для N (центр)
  function placeAt(cx, cy) {
    var l = ensureLayer();
    var r = l.getBoundingClientRect();
    if (!r.width) return;
    var py = cy - r.top;
    var dh = docH();
    var x = Math.min(1, Math.max(0, (cx - r.left) / r.width));
    var y = Math.min(1, Math.max(0, py / dh));
    draft = { x: x, y: y, py: Math.round(py) };
    draw();
    post('newpin', { x: x, y: y, py: Math.round(py), dh: Math.round(dh), vw: window.innerWidth });
  }
  function onClick(e) {
    if (mode !== 'comment' || onLayer(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (suppressClick) { suppressClick = false; return; } // щойно відпустили ділянку
    placeAt(e.clientX, e.clientY);
  }
  // v0.30: ділянка — тягнемо мишкою в режимі Comment (поріг 8 px, менше — звичайний клік)
  function rectOf(x1, y1, x2, y2) {
    var l = ensureLayer();
    var r = l.getBoundingClientRect();
    var W = r.width || 1;
    var dh = docH();
    var minX = Math.max(r.left, Math.min(x1, x2)), maxX = Math.min(r.right, Math.max(x1, x2));
    var minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    var py = Math.max(0, minY - r.top);
    return { x: Math.min(1, Math.max(0, (minX - r.left) / W)), y: Math.min(1, py / dh), py: Math.round(py),
      aw: Math.round(Math.min(1, Math.max(0, (maxX - minX) / W)) * 10000) / 10000, ah: Math.round(maxY - minY), dh: Math.round(dh) };
  }
  function onDown(e) {
    if (mode !== 'comment' || onLayer(e) || e.button !== 0) return;
    drag = { sx: e.clientX, sy: e.clientY, box: null };
  }
  function onMove(e) {
    if (!drag) return;
    if (!drag.box && Math.abs(e.clientX - drag.sx) < 8 && Math.abs(e.clientY - drag.sy) < 8) return;
    var a = rectOf(drag.sx, drag.sy, e.clientX, e.clientY);
    if (!drag.box) { drag.box = areaEl({ x: 0, py: 0, aw: 0, ah: 0 }, true); drag.box.style.borderStyle = 'dashed'; ensureLayer().appendChild(drag.box); }
    var W = layer.getBoundingClientRect().width || window.innerWidth;
    drag.box.style.left = (a.x * W) + 'px'; drag.box.style.top = a.py + 'px';
    drag.box.style.width = (a.aw * W) + 'px'; drag.box.style.height = a.ah + 'px';
  }
  function onUp(e) {
    if (!drag) return;
    var d = drag; drag = null;
    if (!d.box) return; // не тягнули — далі спрацює звичайний клік
    d.box.remove();
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 400);
    var a = rectOf(d.sx, d.sy, e.clientX, e.clientY);
    if (a.aw * (layer.getBoundingClientRect().width || 1) < 8 || a.ah < 8) return;
    draft = { x: a.x, y: a.y, py: a.py, aw: a.aw, ah: a.ah };
    draw();
    post('newpin', { x: a.x, y: a.y, py: a.py, dh: a.dh, vw: window.innerWidth, aw: a.aw, ah: a.ah });
  }
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);
  ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'auxclick', 'dblclick', 'submit'].forEach(function (t) {
    document.addEventListener(t, block, { capture: true, passive: false });
  });
  document.addEventListener('click', onClick, true);

  function setMode(m) {
    mode = m === 'comment' ? 'comment' : 'browse';
    if (mode === 'browse') { draft = null; drag = null; }
    if (!style) {
      style = document.createElement('style');
      style.textContent = 'html.crm-commenting, html.crm-commenting * { cursor: crosshair !important; }'
        + ' html.crm-commenting #crm-review-layer [data-crm-pin] { cursor: pointer !important; }';
      document.head.appendChild(style);
    }
    document.documentElement.classList.toggle('crm-commenting', mode === 'comment');
    draw();
  }
  function focusPin(id) {
    var p = null;
    for (var i = 0; i < pins.length; i++) if (pins[i].id === id) p = pins[i];
    if (!p) return;
    var top = typeof p.py === 'number' ? p.py : p.y * docH();
    var rTop = layer ? layer.getBoundingClientRect().top + window.scrollY : 0;
    window.scrollTo({ top: Math.max(0, rTop + top - window.innerHeight / 2), behavior: 'smooth' });
    var el = layer && layer.querySelector('[data-crm-pin="' + id + '"]');
    if (el) { el.style.transform = 'translate(0,-100%) scale(1.35)'; setTimeout(function () { el.style.transform = 'translate(0,-100%)'; }, 900); }
  }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || ALLOWED.indexOf(e.origin) === -1) return;
    var d = e.data || {};
    if (d.__crm !== 1) return;
    parentOrigin = e.origin;
    if (d.type === 'hello') { post('ready', { path: location.pathname, title: document.title, bridge: 2 }); geom(); }
    else if (d.type === 'mode') setMode(d.mode);
    else if (d.type === 'pins') { pins = Array.isArray(d.pins) ? d.pins.slice(0, 500) : []; draft = null; draw(); }
    else if (d.type === 'focus') focusPin(d.id);
    // v0.30: N — новий коментар у центрі видимої частини сторінки
    else if (d.type === 'view') { var z = Number(d.scale); if (z > 0.05 && z <= 4) { zoom = z; draw(); } }
    else if (d.type === 'newpinCenter') { if (mode !== 'comment') setMode('comment'); placeAt(window.innerWidth / 2, window.innerHeight / 2); }
  });

  // v0.26: C — коментувати, V — переглядати, Esc — скасувати пін / вийти (як у Figma); v0.30: N — новий коментар у центрі.
  // Не чіпаємо, коли людина друкує, і клавіші з Ctrl/Cmd/Alt (Cmd+C — копіювання).
  document.addEventListener('keydown', function (e) {
    if (!parentOrigin || e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var code = e.key === 'Escape' ? 'Escape' : (e.code === 'KeyC' || e.code === 'KeyV' || e.code === 'KeyN') ? e.code : null;
    if (code) post('key', { code: code });
  }, true);

  var last = 0;
  function onSize() { var h = docH(); if (Math.abs(h - last) > 2) { last = h; geom(); draw(); } }
  if ('ResizeObserver' in window) new ResizeObserver(onSize).observe(root());
  window.addEventListener('resize', onSize);
  window.addEventListener('load', onSize);
  post('ready', { path: location.pathname, title: document.title, bridge: 2 });
  geom();
})();
