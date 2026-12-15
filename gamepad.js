// Mando de consola (tipo Xbox) con la Gamepad API del navegador.
// Pensado para repasar alemán recostado, lejos del portátil, pero vale en toda la app:
//   · Cruceta o stick izquierdo: mueve el foco al botón más cercano en esa dirección.
//   · A: pulsa lo que tiene el foco.  B: atrás (cierra la hoja o ventana de encima).
//   · Menú (≡): abre Alemán.
// Cada pantalla puede quedarse con los botones antes que el foco: hoy solo el repaso
// de alemán (GermanStudy.padAction): un botón por calificación (A Bien, X Difícil,
// B Fácil, Y Otra vez; sin girar, cualquiera da la vuelta), View cierra, LB deshace.
// Escribir sigue siendo cosa del teclado: el mando no escribe.
(function (root) {
  'use strict';
  const doc = root.document;
  if (!doc || !root.navigator || typeof root.navigator.getGamepads !== 'function') return;

  // Mapa «standard» (mandos XInput / Xbox en Chrome y Edge).
  const BTN = { 0: 'a', 1: 'b', 2: 'x', 3: 'y', 4: 'lb', 5: 'rb', 6: 'lt', 7: 'rt', 8: 'back', 9: 'start', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
  const DIRS = ['up', 'down', 'left', 'right'];
  const REPEAT_FIRST = 380, REPEAT_NEXT = 140, STICK = 0.55;

  const held = Object.create(null); // botón → {since, last}
  let raf = 0, hinted = false, backup = 0, lastPoll = 0;

  const FOCUSABLE = 'button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]';
  const visible = el => {
    if (!el || el.disabled || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = root.getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
  };
  const shown = el => !!el && !el.hidden && visible(el);

  // La capa de encima: hoja de alemán > repaso > ventana de la app > pantalla.
  function layer() {
    const sheet = doc.getElementById('dkSheet');
    if (shown(sheet)) return sheet;
    const review = doc.getElementById('dkReview');
    if (shown(review)) return review;
    const modals = [...doc.querySelectorAll('.modal-overlay.visible')].filter(visible);
    if (modals.length) return modals[modals.length - 1];
    return doc.body;
  }
  function candidates(scope) {
    return [...scope.querySelectorAll(FOCUSABLE)].filter(el => visible(el) && !(scope === doc.body && inOtherLayer(el)));
  }
  function inOtherLayer(el) { return !!el.closest('#dkSheet, #dkReview, .modal-overlay:not(.visible)'); }

  // Primer foco: lo de arriba a la izquierda de la pantalla abierta (no la cabecera).
  function firstOf(scope, list) {
    const view = scope === doc.body ? doc.querySelector('.view.active') : null;
    const pool = view ? list.filter(el => view.contains(el)) : [];
    const from = pool.length ? pool : list;
    // Lo principal primero: Repasar/Alemán si están a la vista.
    const main = from.find(el => el.matches('.dk-start:not([disabled]), .dk-hoy-main'));
    if (main) return main;
    return from.slice().sort((x, y) => { const a = x.getBoundingClientRect(), b = y.getBoundingClientRect(); return (a.top - b.top) || (a.left - b.left); })
      .find(el => el.getBoundingClientRect().bottom > 0) || from[0];
  }
  function center(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function move(dir) {
    const scope = layer();
    const list = candidates(scope);
    if (!list.length) return;
    const cur = doc.activeElement;
    if (!cur || cur === doc.body || !scope.contains(cur) || !visible(cur)) { focus(firstOf(scope, list)); return; }
    const a = cur.getBoundingClientRect(), ca = center(a);
    let best = null, bestScore = Infinity;
    for (const el of list) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const b = el.getBoundingClientRect(), cb = center(b);
      const dx = cb.x - ca.x, dy = cb.y - ca.y;
      // Solo lo que empieza más allá del borde en esa dirección (como la navegación espacial de una tele).
      let main, side;
      if (dir === 'up') { if (b.bottom > a.top + 8) continue; main = a.top - b.bottom; side = Math.abs(dx); }
      else if (dir === 'down') { if (b.top < a.bottom - 8) continue; main = b.top - a.bottom; side = Math.abs(dx); }
      else if (dir === 'left') { if (b.right > a.left + 8) continue; main = a.left - b.right; side = Math.abs(dy); }
      else { if (b.left < a.right - 8) continue; main = b.left - a.right; side = Math.abs(dy); }
      main = Math.max(main, 0) + 1;
      const overlap = dir === 'up' || dir === 'down' ? (b.left < a.right && b.right > a.left) : (b.top < a.bottom && b.bottom > a.top);
      if (!overlap && side > main * 3 + 40) continue;
      if (overlap) side = 0;
      // Lo que está en la misma fila/columna pesa mucho más que lo que queda en diagonal.
      const score = main + side * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) focus(best);
    else if (dir === 'up' || dir === 'down') { // nada más en esa dirección: desplaza la página
      const sc = scrollParent(cur);
      sc.scrollBy({ top: (dir === 'down' ? 1 : -1) * Math.round(root.innerHeight * 0.4), behavior: 'smooth' });
    }
  }
  function scrollParent(el) {
    for (let p = el && el.parentElement; p; p = p.parentElement) {
      const st = root.getComputedStyle(p);
      if (/(auto|scroll)/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 4) return p;
    }
    return doc.scrollingElement || doc.documentElement;
  }
  function focus(el) {
    doc.documentElement.classList.add('pad-on');
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); } catch (e) {}
  }

  function back() {
    const sheet = doc.getElementById('dkSheet');
    if (shown(sheet)) { const x = sheet.querySelector('[data-dk="sheet-close"]'); if (x) x.click(); return; }
    const modals = [...doc.querySelectorAll('.modal-overlay.visible')].filter(visible);
    if (modals.length) {
      const m = modals[modals.length - 1];
      if (m.id && typeof root.closeModal === 'function') root.closeModal(m.id);
      return;
    }
    const a = doc.activeElement;
    if (a && a !== doc.body) a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  }

  function press(btn) {
    if (root.GermanStudy && typeof root.GermanStudy.padAction === 'function') {
      try { if (root.GermanStudy.padAction(btn)) return; } catch (e) {}
    }
    if (DIRS.includes(btn)) return move(btn);
    if (btn === 'a') {
      const el = doc.activeElement;
      const scope = layer();
      if (!el || el === doc.body || !scope.contains(el)) { const l = candidates(scope); if (l.length) focus(firstOf(scope, l)); return; }
      if (/INPUT|TEXTAREA|SELECT/.test(el.tagName) && !/checkbox|radio|button|submit/.test(el.type || '')) return; // escribir: teclado
      el.click();
      return;
    }
    if (btn === 'b') return back();
    if (btn === 'start' && root.GermanStudy && typeof root.GermanStudy.open === 'function') root.GermanStudy.open();
  }

  // Un fallo en una pantalla nunca debe parar el sondeo del mando.
  function safePress(b) { try { press(b); } catch (e) { try { console.error(e); } catch (x) {} } }

  function pressedSet(pad) {
    const out = new Set();
    pad.buttons.forEach((b, i) => { if (BTN[i] && (b.pressed || b.value > 0.5)) out.add(BTN[i]); });
    const x = pad.axes[0] || 0, y = pad.axes[1] || 0;
    if (Math.abs(x) > STICK || Math.abs(y) > STICK) {
      if (Math.abs(x) > Math.abs(y)) out.add(x > 0 ? 'right' : 'left');
      else out.add(y > 0 ? 'down' : 'up');
    }
    return out;
  }

  function poll() {
    raf = 0; lastPoll = performance.now();
    const pads = [...(root.navigator.getGamepads() || [])].filter(Boolean);
    if (!pads.length) {
      for (const k in held) delete held[k];
      doc.documentElement.classList.remove('pad-connected');
      root.clearInterval(backup); backup = 0;
      return;
    }
    const now = performance.now();
    buzzPad = pads[0];
    const down = new Set();
    pads.forEach(p => pressedSet(p).forEach(b => down.add(b)));
    const active = !doc.hidden && (typeof doc.hasFocus !== 'function' || doc.hasFocus());
    for (const b of Object.keys(held)) if (!down.has(b)) delete held[b];
    for (const b of down) {
      const h = held[b];
      if (!h) { held[b] = { since: now, last: now }; if (active) { safePress(b); if (!DIRS.includes(b)) buzz(); } continue; }
      // Mantener una dirección repite (para bajar por una lista larga).
      if (DIRS.includes(b) && now - h.since > REPEAT_FIRST && now - h.last > REPEAT_NEXT) { h.last = now; if (active) safePress(b); }
    }
    raf = root.requestAnimationFrame(poll);
  }
  // Un golpecito de vibración al pulsar, si el mando lo admite: se nota que ha entrado.
  let buzzPad = null;
  function buzz() {
    const act = buzzPad && buzzPad.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') return;
    try { act.playEffect('dual-rumble', { duration: 28, weakMagnitude: 0.35, strongMagnitude: 0 }).catch(() => {}); } catch (e) {}
  }
  function start() {
    if (!raf) raf = root.requestAnimationFrame(poll);
    doc.documentElement.classList.add('pad-connected');
    // Respaldo por si el navegador frena requestAnimationFrame: una pulsación corta no se pierde.
    if (!backup) backup = root.setInterval(() => { if (!raf) return; if (performance.now() - lastPoll > 60) { root.cancelAnimationFrame(raf); poll(); } }, 40);
  }

  function hint() {
    if (hinted) return;
    hinted = true;
    const text = 'Mando conectado · cruceta para moverte, A para elegir, B para volver, ≡ abre Alemán';
    if (typeof root.showToast === 'function') root.showToast(text);
  }

  root.addEventListener('gamepadconnected', () => { hint(); start(); });
  // Un mando ya conectado antes de abrir la app no avisa hasta tocar un botón: se mira al enfocar.
  root.addEventListener('focus', () => { if ([...(root.navigator.getGamepads() || [])].some(Boolean)) start(); });
  // Al volver al ratón o al dedo, fuera el recuadro del mando.
  ['pointerdown', 'mousemove'].forEach(t => doc.addEventListener(t, () => doc.documentElement.classList.remove('pad-on'), { passive: true, capture: true }));

  // Recuadro bien visible en lo que tiene el foco (solo mientras se usa el mando).
  const style = doc.createElement('style');
  // Con mando conectado, cada calificación del repaso lleva su botón (Y · X · A · B).
  style.textContent = 'html.pad-on :focus{outline:3px solid var(--accent,#5b82a6)!important;outline-offset:3px!important;}' +
    'html.pad-connected .dk-g{position:relative}' +
    'html.pad-connected .dk-g::after{position:absolute;top:4px;right:6px;font:700 10px/16px system-ui,sans-serif;width:16px;height:16px;border-radius:50%;color:#fff;text-align:center;opacity:.85}' +
    'html.pad-connected .dk-g1::after{content:"Y";background:#c9a227}html.pad-connected .dk-g2::after{content:"X";background:#2f6fd0}' +
    'html.pad-connected .dk-g3::after{content:"A";background:#3c9a4b}html.pad-connected .dk-g4::after{content:"B";background:#c8453b}';
  (doc.head || doc.documentElement).appendChild(style);

  root.AppGamepad = { press, _layer: layer };
})(window);
