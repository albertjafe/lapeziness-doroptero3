/* Alemán (29-11-2026): tarjetas tipo Anki en db.deutschCards y el taxímetro de
 * la hucha en db.germanStudy (sesiones → libro de premios compartido).
 *
 * Para que no haya lag: el repaso trabaja en memoria y pinta al instante; el
 * documento (varios MB) se guarda en un momento tranquilo, al salir del repaso,
 * al ocultar la app y antes de sincronizar. Cada toque ya no guarda ni repinta
 * media app como antes (~1 s por toque en un iPhone). */
(function(root) {
  'use strict';
  const R = root.GermanRewards, P = root.PianoRewards, T = root.GermanSession, K = root.DeutschCore, I = root.GermanImport, W = root.DeutschWalk;
  const doc = root.document;
  const MIN_S = R.CONFIG.minimumSeconds, MIN_LABEL = (MIN_S / 60) + ' min';
  const GRADE_LABELS = ['Otra vez', 'Difícil', 'Bien', 'Fácil'];
  const study = () => T.ensure(db);
  const uid = () => root.crypto.randomUUID();
  const shortId = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const multiline = x => esc(x).replace(/\n/g, '<br>');
  const euro = (n, digits = 2) => Number(n).toLocaleString('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + ' €';
  const clock = n => { n = Math.floor(n || 0); return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const $ = id => doc.getElementById(id);

  // ---------- Tarjetas ----------
  const migratedMaterials = new Set();
  function store() {
    db.deutschCards ||= { version: 1, decks: [], cards: [], reviews: [], settings: {} };
    const s = db.deutschCards;
    for (const key of ['decks', 'cards', 'reviews']) if (!Array.isArray(s[key])) s[key] = [];
    if (!s.settings || typeof s.settings !== 'object' || Array.isArray(s.settings)) s.settings = {};
    migrateMaterials(s);
    return s;
  }
  // Las clases importadas antes (germanStudy.materials) pasan a ser mazos, con
  // los mismos ids: en todos los aparatos sale igual y no se duplica.
  function migrateMaterials(s) {
    const st = db.germanStudy;
    if (!st || !Array.isArray(st.materials)) return;
    for (const m of st.materials) {
      if (!m || !m.id || migratedMaterials.has(m.id)) continue;
      migratedMaterials.add(m.id);
      if (s.decks.some(d => d.id === m.id || d.legacyId === m.id)) continue;
      const at = Date.parse(m.importedAt) || Date.now();
      s.decks.push({ id: m.id, name: (m.metadata && m.metadata.title) || 'Clase', createdAt: at, legacyId: m.id });
      const ids = new Set(s.cards.map(c => c.id));
      for (const c of m.cards || []) {
        if (!c || !c.id || ids.has(c.id)) continue;
        const extra = [c.explanation, ...(Array.isArray(c.examples) ? c.examples : [])].filter(Boolean).join('\n');
        const card = { id: c.id, deckId: m.id, front: K.htmlToText(c.front), back: K.htmlToText(c.back), createdAt: at };
        if (extra) card.extra = K.htmlToText(extra);
        if (c.hint) card.hint = K.htmlToText(c.hint);
        s.cards.push(card);
      }
      const done = new Set(s.reviews.map(r => r.id));
      for (const r of st.reviews || []) {
        if (!r || !r.cardId || done.has(r.id) || !(m.cards || []).some(c => c.id === r.cardId)) continue;
        const g = K.GRADES.indexOf(r.grade) + 1;
        if (g > 0) s.reviews.push({ id: r.id, c: r.cardId, t: Date.parse(r.at) || at, g });
      }
    }
  }

  let model = null, modelDirty = false;
  function getModel(force) {
    const s = store(), now = Date.now();
    const day = K.dayKey(now);
    const sig = [s.cards.length, s.reviews.length, s.decks.length, s.settings.updatedAt || '', day].join('|');
    if (!force && !modelDirty && model && model.store === s && model.sig === sig) return model;
    const cfg = K.config(s.settings, now);
    const decks = new Map(s.decks.filter(d => d && d.id && !d.deletedAt).map(d => [d.id, d]));
    const all = s.cards.filter(c => c && c.id && !c.deletedAt && decks.has(c.deckId));
    // «Ya la sé» (known = fecha) sale de la cola igual que una suspendida.
    const active = all.filter(c => !c.suspended && !c.known);
    const built = K.buildStates(all, s.reviews, cfg);
    // Hoja de ruta de las nuevas: mezcla mazos, nivel, dificultad y tipo (DeutschCore.newRoute).
    const fresh = active.filter(c => (built.states.get(c.id) || {}).phase === 'new');
    const recent = all.filter(c => { const st = built.states.get(c.id); return st && st.phase !== 'new' && st.first; })
      .sort((a, b) => built.states.get(a.id).first - built.states.get(b.id).first).slice(-5).map(K.cardType);
    const route = new Map(K.newRoute(fresh, decks, { recent }).map((c, i) => [c.id, i]));
    model = { store: s, sig, cfg, day, decks, all, active, route, states: built.states, history: built.history };
    modelDirty = false;
    return model;
  }
  function invalidate() { modelDirty = true; }

  // Mazos con jerarquía de Anki («Deutsch::A1»): también los padres sin tarjetas.
  function deckRows(m) {
    const paths = new Map();
    for (const d of m.decks.values()) {
      const parts = String(d.name).split('::').map(x => x.trim()).filter(Boolean);
      for (let i = 1; i <= parts.length; i++) {
        const path = parts.slice(0, i).join('::');
        if (!paths.has(path)) paths.set(path, { path, depth: i - 1, label: parts[i - 1], deckIds: new Set(), deck: null });
      }
      paths.get(parts.join('::') || d.name)?.deckIds.add(d.id);
      if (parts.length) paths.get(parts.join('::')).deck = paths.get(parts.join('::')).deck || d;
    }
    const rows = [...paths.values()].sort((a, b) => a.path.localeCompare(b.path, 'de'));
    for (const row of rows) for (const other of rows) if (other.path.startsWith(row.path + '::')) other.deckIds.forEach(id => row.deckIds.add(id));
    return rows;
  }
  function deckSet(deckKey, m) {
    if (!deckKey) return null;
    const row = deckRows(m).find(r => r.path === deckKey || (r.deck && r.deck.id === deckKey));
    return row ? row.deckIds : new Set([deckKey]);
  }
  function countsFor(m, deckIds, extra = {}) {
    const today = K.todayCounts(m.history, Date.now(), m.cfg);
    const cards = deckIds ? m.active.filter(c => deckIds.has(c.deckId)) : m.active;
    return Object.assign(K.next(cards, m.states, Object.assign({ now: Date.now(), cfg: m.cfg, newDone: today.newDone, reviewDone: today.reviewDone, route: m.route }, extra)), { today, cards });
  }
  const dueTotal = c => c.new + c.learn + c.review;

  // ---------- Guardado tranquilo ----------
  let dirty = false, flushTimer = null;
  let ls = null; // hoja «Escuchar y traducir» abierta (ver más abajo)
  let os = null; // hoja «Ordenar la frase» abierta
  let wk = null; // hoja «Escuchar paseando» abierta
  const walking = () => !!(wk && wk.player && !wk.player.state().paused);
  let listenTypedAt = 0, reviewTypedAt = 0, padAt = 0;
  // Mientras escribes en «Escuchar y traducir», ni el guardado del documento
  // entero (~6 MB) ni la sincronización con la nube compiten con la tecla
  // siguiente (como hace el Diario): esperan a 15 s sin escribir.
  // Lo mismo al escribir en la caja del repaso (#dkType: frases y modo
  // «escribir la respuesta»): la sincronización cada 30 s guardaba antes el
  // alemán pendiente (el documento entero) y descargaba y fusionaba la nube
  // en medio de la frase, y eso eran los tirones al teclear.
  function typingDelay() {
    const a = doc.activeElement;
    if (doc.hidden || !a) return 0;
    if (ls && (a.id === 'dkListenHeard' || a.id === 'dkListenAnswer')) return Math.max(0, 15000 - (Date.now() - listenTypedAt));
    if (a.id === 'dkType' && reviewOpen()) return Math.max(0, 15000 - (Date.now() - reviewTypedAt));
    // Repasando con el mando: guardar o sincronizar el documento entero bloquea ~0,5 s y una
    // pulsación corta en ese rato se pierde (el navegador solo da el estado del mando, no un
    // historial). Se espera a 15 s sin tocar el mando; al cerrar el repaso se guarda.
    if ((reviewOpen() || os || cs) && padAt) return Math.max(0, 15000 - (Date.now() - padAt));
    return 0;
  }
  function touch() {
    dirty = true;
    try { if (typeof _localEditGeneration === 'number') _localEditGeneration++; } catch (e) {}
    // Guardar el documento entero cuesta ~0,5 s en un iPhone: con el repaso
    // abierto se guarda cada 5 min; siempre al cerrarlo y al cambiar de app.
    // «Escuchar y traducir» cuenta como repaso: antes se guardaba cada 30 s y,
    // con un documento de ~6 MB, cada guardado congelaba ~0,5 s lo que escribías.
    if (!flushTimer) flushTimer = setTimeout(idleFlush, reviewOpen() || ls || os || cs || wk ? 300000 : 30000);
  }
  function idleFlush() {
    flushTimer = null;
    if (!dirty) return;
    // No en medio de un toque: espera a que la tarjeta esté pintada y leyéndose.
    // Escuchando, las pausas para oír la frase son largas: espera 20 s quieto.
    const calm = ls ? 20000 : 1500;
    const wait = Math.max(calm - (Date.now() - lastInteraction), typingDelay());
    if (wait > 0) { flushTimer = setTimeout(idleFlush, Math.max(wait, 200)); return; }
    flush();
  }
  function flush() {
    clearTimeout(flushTimer); flushTimer = null;
    if (!dirty) return true;
    dirty = false;
    // Solo el alemán (como GermanSession.finish): nadie lee este campo y el
    // libro combinado con el piano recorría todo el historial en cada guardado.
    try { study().ledger = R.ledger(study().sessions, study().goals); } catch (e) {}
    let ok = false;
    try { ok = saveData() !== false; } catch (e) { ok = false; }
    if (!ok) { dirty = true; message('No se ha podido guardar en este aparato. Libera espacio y vuelve a intentarlo.'); return false; }
    try { if (typeof root.cronoUpdatePianoReward === 'function') root.cronoUpdatePianoReward(); } catch (e) {}
    return true;
  }

  // ---------- Taxímetro (hucha) ----------
  let deviceId, activeId = null, lastTick = Date.now(), lastInteraction = Date.now();
  let releaseLock = null, ownsLock = false, qualifiedBefore = false;
  const lockToken = uid();
  try { deviceId = localStorage.getItem('german_device_v1'); if (!deviceId) { deviceId = uid(); localStorage.setItem('german_device_v1', deviceId); } } catch (e) { deviceId = uid(); }
  const current = () => study().sessions.find(s => s.id === activeId && !s.endedAt);
  const entries = (goals = study().goals) => {
    const german = R.ledger(study().sessions, goals);
    return P ? P.combinedLedger(german, P.ledger(P.studyState(db).sessions, goals), goals) : german;
  };
  function activeGoal() {
    return study().goals.filter(g => !g.archivedAt && !g.deletedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
  }
  async function lock() {
    if (ownsLock) return true;
    if (root.navigator.locks) return new Promise((resolve, reject) => {
      root.navigator.locks.request('german-study-session-v1', { ifAvailable: true }, async acquired => {
        if (!acquired) { resolve(false); return; }
        ownsLock = true; resolve(true);
        await new Promise(done => { releaseLock = done; });
        ownsLock = false;
      }).catch(reject);
    });
    const lease = JSON.parse(localStorage.getItem('german_lease_v1') || 'null');
    if (lease && lease.until > Date.now() && lease.token !== lockToken) return false;
    localStorage.setItem('german_lease_v1', JSON.stringify({ token: lockToken, until: Date.now() + 15000 }));
    ownsLock = JSON.parse(localStorage.getItem('german_lease_v1')).token === lockToken;
    return ownsLock;
  }
  function unlock() {
    if (releaseLock) releaseLock();
    releaseLock = null; ownsLock = false;
    if (!root.navigator.locks) try { const lease = JSON.parse(localStorage.getItem('german_lease_v1') || 'null'); if (lease && lease.token === lockToken) localStorage.removeItem('german_lease_v1'); } catch (e) {}
  }
  const todaySeconds = () => R.summarizeDays(study().sessions)[R.dayKey()] || 0;
  // El tiempo cuenta con el repaso abierto y a la vista; el estudio libre, también en segundo plano.
  const counting = () => !doc.hidden && (reviewOpen() || doc.body.dataset.view === 'deutsch');
  function advance(now = Date.now()) {
    const s = current();
    if (!s || !ownsLock || s.status !== 'running') { lastTick = now; return; }
    if (!root.navigator.locks) {
      const lease = JSON.parse(localStorage.getItem('german_lease_v1') || 'null');
      if (!lease || lease.token !== lockToken) { s.status = 'paused'; ownsLock = false; paint(); return; }
      localStorage.setItem('german_lease_v1', JSON.stringify({ token: lockToken, until: now + 15000 }));
    }
    const running = T.tick(s, { now, lastTick, lastInteraction, visible: s.mode === 'free' || (s.mode === 'walk' ? walking() : counting()), allowBackground: s.mode === 'free' || (s.mode === 'walk' && walking()) });
    lastTick = now;
    const qualified = todaySeconds() >= MIN_S;
    touch();
    if (qualified && !qualifiedBefore) {
      flush();
      const habit = R.implantationStatus(study().sessions, R.dayKey());
      toast('¡' + MIN_LABEL + ' de alemán! Día conseguido' + (habit.establishedToday ? ' · hábito implantado' : '') + '.');
    }
    qualifiedBefore = qualified;
    if (!running) paint();
  }
  // mode: 'cards' (repaso) o 'free' (estudio libre). Devuelve false si otra pestaña cuenta el tiempo.
  async function ensureSession(mode) {
    if (!(await lock())) return false;
    let s = current() || study().sessions.filter(x => x.deviceId === deviceId && !x.endedAt).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    if (s && (s.mode || 'cards') !== mode) { advance(); T.finish(study(), s.id); s = null; }
    if (!s) {
      const goal = activeGoal();
      s = T.create({ id: uid(), deviceId, goalId: goal ? goal.id : null, queue: [] });
      s.mode = mode; s.activity = mode === 'free' ? 'free-study' : mode === 'listen' ? 'listen' : mode === 'order' ? 'order' : mode === 'cases' ? 'cases' : mode === 'walk' ? 'walk' : 'cards';
      study().sessions.push(s);
    }
    activeId = s.id;
    s.status = 'running'; lastTick = lastInteraction = Date.now();
    qualifiedBefore = todaySeconds() >= MIN_S;
    touch();
    return true;
  }
  function pause() {
    const s = current();
    if (s && ownsLock && s.status === 'running') { advance(); s.status = 'paused'; touch(); }
  }
  function resumeIfPaused() {
    const s = current();
    if (s && ownsLock && s.status === 'paused' && s.mode !== 'free') { s.status = 'running'; lastTick = Date.now(); touch(); }
  }
  function finishSession() {
    const s = current();
    if (s && ownsLock) { advance(); T.finish(study(), s.id); touch(); }
    activeId = null; unlock();
    flush();
  }
  // Tras recargar, la sesión en pausa aún no es de esta pestaña: se toma antes de cerrarla.
  async function finishFromView() {
    const s = current();
    if (s && !ownsLock && !(await lock())) { message('Termina la sesión desde la otra pestaña.'); return; }
    finishSession();
  }

  // ---------- Avisos ----------
  function message(text) {
    const el = $('germanError');
    if (el) { el.textContent = text || ''; el.hidden = !text; }
    if (text && reviewOpen()) toast(text);
  }
  let toastTimer = null;
  function toast(text) {
    let el = $('dkToast');
    if (!el) { el = doc.createElement('div'); el.id = 'dkToast'; el.className = 'dk-toast'; el.setAttribute('role', 'status'); doc.body.appendChild(el); }
    el.textContent = text; el.classList.add('is-on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('is-on'), 2600);
  }

  // ---------- Voz (alemán del propio aparato) ----------
  let voice = null;
  function pickVoice() {
    const synth = root.speechSynthesis;
    if (!synth) return null;
    const list = synth.getVoices() || [];
    voice = list.find(v => /^de[-_]DE/i.test(v.lang) && /premium|enhanced|anna|helena|petra|markus/i.test(v.name)) || list.find(v => /^de[-_]DE/i.test(v.lang)) || list.find(v => /^de/i.test(v.lang)) || null;
    return voice;
  }
  // Dic 2026: a veces la frase empezaba a oírse cuando la voz ya había dicho
  // varias palabras. Dos causas, las dos con arreglo:
  //  1) Auriculares Bluetooth (y algunas salidas HDMI/USB) se duermen sin
  //     sonido y tardan unos cientos de ms en volver: la voz del sistema
  //     arranca contra una salida dormida y su principio se pierde. Antes de
  //     hablar se despierta la salida con el contexto de audio de la app y una
  //     señal inaudible (-80 dB) que dura mientras habla, para que no se
  //     vuelva a dormir en las pausas.
  //  2) En Chrome, speak() justo después de cancel() puede recortar el
  //     principio de la frase nueva: si había algo sonando, se espera un poco.
  const SPEAK_WAKE_MS = 350;    // salida recién despertada
  const SPEAK_CANCEL_MS = 120;  // tras cortar una frase en curso
  let keepAlive = null;
  let speakTimer = null;
  function stopKeepAlive() {
    if (!keepAlive) return;
    const k = keepAlive; keepAlive = null;
    clearTimeout(k.timer);
    try { k.osc.stop(); } catch (e) {}
    try { k.osc.disconnect(); k.gain.disconnect(); } catch (e) {}
  }
  // Devuelve cuántos ms conviene esperar antes de hablar.
  function wakeOutput() {
    let ac = null;
    try { ac = typeof root.getAC === 'function' ? root.getAC() : null; } catch (e) { ac = null; }
    if (!ac || ac.state === 'closed') return 0;
    const wasRunning = ac.state === 'running';
    if (!wasRunning) { try { ac.resume().catch(() => {}); } catch (e) {} }
    stopKeepAlive();
    try {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.frequency.value = 220;
      gain.gain.value = 0.0001; // inaudible, pero no es silencio digital
      osc.connect(gain); gain.connect(ac.destination);
      osc.start();
      // Se apaga al terminar la frase; como mucho 30 s por si no llega «end».
      keepAlive = { osc, gain, timer: setTimeout(stopKeepAlive, 30000) };
    } catch (e) { keepAlive = null; }
    // Contexto recién creado o despertado: la salida aún no está lista.
    return wasRunning && ac.currentTime > 0.5 ? 0 : SPEAK_WAKE_MS;
  }
  function speak(text, rate = 0.95) {
    const synth = root.speechSynthesis;
    if (!synth || !text) return;
    try {
      const busy = synth.speaking || synth.pending;
      synth.cancel();
      clearTimeout(speakTimer);
      const u = new root.SpeechSynthesisUtterance(String(text).replace(/\[…\]|\[[^\]]*\]/g, '…'));
      u.lang = 'de-DE'; u.rate = rate;
      const v = voice || pickVoice();
      if (v) u.voice = v;
      // Solo la frase que encendió la señal la apaga (la cortada también
      // avisa con «end» y no debe apagar la de la frase nueva).
      u.onend = u.onerror = () => { if (keepAlive && keepAlive.u === u) stopKeepAlive(); };
      duckForSpeech();
      const wait = Math.max(wakeOutput(), busy ? SPEAK_CANCEL_MS : 0);
      if (keepAlive) keepAlive.u = u;
      const go = () => { speakTimer = null; try { synth.speak(u); } catch (e) { stopKeepAlive(); } };
      if (wait > 0) speakTimer = setTimeout(go, wait); else go();
    } catch (e) {}
  }
  if (root.speechSynthesis) try { root.speechSynthesis.addEventListener('voiceschanged', pickVoice); } catch (e) {}

  // Ruido marrón: baja mientras habla la voz y vuelve después. No se fía solo
  // de «end» (una frase cortada con cancel() no siempre avisa): mira cada
  // 200 ms si la voz sigue hablando o va a hablar.
  let duckWatch = null, duckAt = 0;
  function duckForSpeech() {
    const bn = root.BrownNoise;
    if (!bn || typeof bn.duck !== 'function') return;
    bn.duck();
    duckAt = Date.now();
    if (duckWatch) return;
    duckWatch = setInterval(() => {
      const synth = root.speechSynthesis;
      const talking = speakTimer || (synth && (synth.speaking || synth.pending));
      if (talking && Date.now() - duckAt < 120000) return;
      clearInterval(duckWatch); duckWatch = null;
      bn.unduck();
    }, 200);
  }

  // ---------- Repaso ----------
  let rv = null;
  const reviewOpen = () => !!(rv && rv.open);
  function sizeClass(text) {
    const n = String(text || '').length;
    return n <= 18 ? 'is-xl' : n <= 60 ? 'is-l' : n <= 180 ? 'is-m' : 'is-s';
  }
  const speakerIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  function partsHtml(parts) {
    return parts.map(p => p.cloze ? '<span class="dk-cloze' + (p.hidden ? ' is-gap' : '') + '">' + multiline(p.text) + '</span>' : multiline(p.text)).join('');
  }
  function cardTexts(card, revealed) {
    if (card.kind === 'cloze') {
      return {
        q: partsHtml(K.clozeParts(card.front, card.ord, revealed)),
        qText: K.plainCloze(card.front, card.ord, revealed),
        a: card.back ? multiline(card.back) : '', aText: card.back || '',
      };
    }
    return { q: multiline(card.front), qText: card.front, a: multiline(card.back), aText: card.back };
  }

  function ensureReviewDom() {
    let el = $('dkReview');
    if (el) return el;
    el = doc.createElement('div');
    el.id = 'dkReview'; el.className = 'dk-review'; el.hidden = true;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Repaso de alemán');
    el.setAttribute('data-no-view-swipe', '');
    el.innerHTML =
      '<header class="dk-rv-top">' +
        '<button type="button" class="dk-rv-icon" data-dk="close" aria-label="Cerrar el repaso">✕</button>' +
        '<div class="dk-rv-title"><b id="dkRvDeck"></b><span class="dk-counts" id="dkRvCounts" aria-label="Pendientes"></span></div>' +
        '<button type="button" class="dk-rv-icon dk-rv-typemode" data-dk="toggle-type" id="dkRvType" aria-pressed="false" aria-label="Escribir la respuesta en todas las tarjetas" title="Escribir la respuesta (W)">Aa</button>' +
        '<button type="button" class="dk-rv-icon" data-dk="undo" id="dkRvUndo" aria-label="Deshacer la última respuesta" title="Deshacer (Z)" disabled>↶</button>' +
        '<button type="button" class="dk-rv-icon" data-dk="edit-current" aria-label="Editar esta tarjeta" title="Editar (E)">✎</button>' +
      '</header>' +
      '<div class="dk-rv-progress" aria-hidden="true"><i id="dkRvBar"></i></div>' +
      '<main class="dk-rv-stage" id="dkRvStage"></main>' +
      '<footer class="dk-rv-foot" id="dkRvFoot"></footer>';
    doc.body.appendChild(el);
    el.addEventListener('click', onReviewClick);
    return el;
  }

  async function openReview(deckKey) {
    const m = getModel();
    if (!m.all.length) { root.showView?.('deutsch'); openImport(); return; }
    const ids = deckSet(deckKey, m);
    const row = deckKey ? deckRows(m).find(r => r.path === deckKey || (r.deck && r.deck.id === deckKey)) : null;
    rv = { open: true, deckIds: ids, title: row ? row.label : 'Alemán', shownNew: 0, shownReview: 0, done: 0, again: 0, undo: [], card: null, revealed: false, shownAt: 0, timing: true, last: null };
    const el = ensureReviewDom();
    el.hidden = false;
    doc.documentElement.classList.add('dk-review-open');
    $('dkRvDeck').textContent = rv.title;
    showNext();
    rv.timing = await ensureSession('cards');
    if (!rv.timing) toast('El tiempo de esta sesión se cuenta en la otra pestaña.');
  }

  function closeReview() {
    if (!rv) return;
    rv.open = false;
    const el = $('dkReview');
    if (el) el.hidden = true;
    doc.documentElement.classList.remove('dk-review-open');
    try { clearTimeout(speakTimer); speakTimer = null; stopKeepAlive(); root.speechSynthesis && root.speechSynthesis.cancel(); } catch (e) {}
    const s = current();
    if (s && s.mode !== 'free') finishSession(); else flush();
    rv = null;
    paint();
    refreshEntryPoints();
  }

  function showNext() {
    const m = getModel();
    const r = countsFor(m, rv.deckIds, { shownNew: rv.shownNew, shownReview: rv.shownReview, skip: rv.last });
    rv.counts = r.counts; rv.nextLearnAt = r.nextLearnAt;
    rv.card = r.card; rv.revealed = false; rv.shownAt = Date.now(); rv.typed = ''; rv.firstKeyAt = 0; rv.pick = 0;
    paintReview();
    if (rv.card && store().settings.autoSpeak === 'front') speak(cardTexts(rv.card, false).qText);
  }

  function countsHtml(c, card, m) {
    const st = card && m.states.get(card.id);
    const which = !st ? '' : st.phase === 'new' ? 'n' : st.phase === 'review' ? 'r' : 'l';
    return '<span class="n' + (which === 'n' ? ' is-cur' : '') + '" title="Nuevas">' + c.new + '</span>' +
      '<span class="l' + (which === 'l' ? ' is-cur' : '') + '" title="Aprendiendo">' + c.learn + '</span>' +
      '<span class="r' + (which === 'r' ? ' is-cur' : '') + '" title="Repasos">' + c.review + '</span>';
  }

  function paintReview() {
    if (!rv) return;
    const m = getModel();
    const stage = $('dkRvStage'), foot = $('dkRvFoot');
    $('dkRvCounts').innerHTML = countsHtml(rv.counts, rv.card, m);
    $('dkRvUndo').disabled = !rv.undo.length;
    const tm = $('dkRvType');
    if (tm) { tm.setAttribute('aria-pressed', typeAllOn() ? 'true' : 'false'); tm.classList.toggle('is-on', typeAllOn()); }
    const left = dueTotal(rv.counts);
    $('dkRvBar').style.width = (rv.done + left ? Math.round(rv.done / (rv.done + left) * 100) : 100) + '%';
    if (!rv.card) { paintDone(m, stage, foot); return; }
    const card = rv.card, t = cardTexts(card, rv.revealed);
    const deck = m.decks.get(card.deckId);
    const hint = !rv.revealed && card.hint ? '<details class="dk-hint"><summary>Pista</summary><p>' + multiline(card.hint) + '</p></details>' : '';
    const back = rv.revealed && card.kind !== 'cloze'
      ? '<hr class="dk-sep"><div class="dk-a ' + sizeClass(card.back) + '" id="dkAnswer">' + t.a +
        ' <button type="button" class="dk-speak" data-dk="speak-a" aria-label="Escuchar el reverso">' + speakerIcon + '</button></div>'
      : (rv.revealed && card.kind === 'cloze' && t.a ? '<hr class="dk-sep"><div class="dk-a is-m" id="dkAnswer">' + t.a + '</div>' : '');
    const x = K.cardExtras(card);
    const example = rv.revealed && x.example ? '<p class="dk-ex" lang="de">' + multiline(x.example) +
      ' <button type="button" class="dk-speak" data-dk="speak-ex" aria-label="Escuchar el ejemplo">' + speakerIcon + '</button></p>' : '';
    const extra = rv.revealed && !x.example && card.extra ? '<div class="dk-extra">' + multiline(card.extra) + '</div>' : '';
    const more = rv.revealed && x.sheet ? '<button type="button" class="dk-more-ex" data-dk="more-examples">' + (x.examples.length ? 'Más ejemplos' : 'Nota') + ' ›</button>' : '';
    const sentence = K.isTypeCard(card);
    const typeCard = sentence || (typeAllOn() && card.kind !== 'cloze');
    const typeBox = typeCard && !rv.revealed && !sentence
      ? '<div class="dk-type-wrap is-word"><input id="dkType" class="dk-type is-word" type="text" lang="de" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" placeholder="En alemán…" aria-label="Tu respuesta en alemán (opcional)" value="' + esc(rv.typed || '') + '">' +
        '<small class="dk-type-help">Intro para comprobar · en blanco, solo mirar</small></div>'
      : typeCard && !rv.revealed
      ? '<div class="dk-type-wrap"><textarea id="dkType" class="dk-type" lang="de" rows="2" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" placeholder="Escribe la frase en alemán…" aria-label="Tu respuesta en alemán">' + esc(rv.typed || '') + '</textarea>' +
        '<small class="dk-type-help">Intro para comprobar · Mayús+Intro, otra línea</small></div>'
      : '';
    const res = typeCard && rv.revealed && rv.typed ? K.checkCard(rv.typed, card) : null;
    const checked = res ? checkHtml(res) : '';
    rv.suggest = res ? K.suggestGrade(res.level, rv.firstKeyAt ? rv.firstKeyAt - rv.shownAt : 0) : 0;
    const st0 = m.states.get(card.id);
    const knowIt = rv.revealed && (!st0 || st0.phase === 'new') ? '<button type="button" class="dk-know" data-dk="known-current">Ya la sé · no volver a enseñarla</button>' : '';
    stage.innerHTML =
      '<article class="dk-flash' + (rv.revealed ? ' is-revealed' : '') + (card.kind === 'cloze' ? ' is-cloze' : '') + '"' + (rv.revealed ? '' : ' data-dk="reveal" role="button" tabindex="0" aria-label="Mostrar la respuesta"') + '>' +
        '<button type="button" class="dk-del" data-dk="delete-current" aria-label="Eliminar esta tarjeta" title="Eliminar esta tarjeta">×</button>' +
        (deck && rv.deckIds && rv.deckIds.size === 1 ? '' : '<span class="dk-flash-deck">' + esc(deck ? deck.name.split('::').pop() : '') + '</span>') +
        '<div class="dk-q ' + sizeClass(t.qText) + '">' + t.q +
          ' <button type="button" class="dk-speak" data-dk="speak-q" aria-label="Escuchar">' + speakerIcon + '</button></div>' +
        hint + typeBox + checked + back + example + extra + more + knowIt +
      '</article>';
    if (!rv.revealed) {
      foot.innerHTML = sentence
        ? '<button type="button" class="dk-show" data-dk="reveal">Comprobar <kbd>Intro</kbd></button>'
        : typeCard
        ? '<button type="button" class="dk-show" data-dk="reveal">Comprobar o mostrar <kbd>Intro</kbd></button>'
        : '<button type="button" class="dk-show" data-dk="reveal">Mostrar respuesta <kbd>Espacio</kbd></button>';
      if (typeCard) focusTypeBox();
    } else {
      const p = K.preview(m.states.get(card.id), Date.now(), m.cfg);
      const pick = pickedGrade();
      foot.innerHTML = '<div class="dk-grades" role="group" aria-label="¿Qué tal la recordabas? (← → para elegir, Espacio o Intro para confirmar)">' + K.GRADES.map((g, i) =>
        '<button type="button" class="dk-g dk-g' + (i + 1) + (rv.suggest === i + 1 ? ' is-suggested' : '') + (pick === i + 1 ? ' is-picked' : '') + '" data-dk="grade" data-g="' + (i + 1) + '"' + (pick === i + 1 ? ' aria-current="true" title="Espacio o Intro la confirma"' : '') + '><span class="dk-g-ivl">' + K.formatInterval(p[g]) + '</span><b>' + GRADE_LABELS[i] + '</b><kbd>' + (i + 1) + '</kbd>' +
        (rv.suggest === i + 1 ? '<small class="dk-g-sug">sugerida</small>' : '') + '</button>').join('') + '</div>';
    }
  }

  // Calificación elegida: la sugerida (o Bien) hasta que se mueve con ← →.
  function pickedGrade() { return rv.pick || rv.suggest || 3; }
  function movePick(step) {
    rv.pick = Math.max(1, Math.min(4, pickedGrade() + step));
    const foot = $('dkRvFoot') || doc;
    foot.querySelectorAll('.dk-g').forEach(b => {
      const on = Number(b.dataset.g) === rv.pick;
      b.classList.toggle('is-picked', on);
      if (on) { b.setAttribute('aria-current', 'true'); b.title = 'Espacio o Intro la confirma'; }
      else { b.removeAttribute('aria-current'); b.removeAttribute('title'); }
    });
  }

  const CHECK_LABEL = { ok: 'Bien', close: 'Casi', off: 'Compara' };
  function checkHtml(res) {
    if (!res || res.level === 'empty') return '';
    const words = res.answer.map(x => '<span class="dk-w is-' + x.st + (x.comma ? ' no-comma' : '') + '"' + (x.ref && x.st !== 'ok' ? ' title="' + esc(x.ref) + '"' : '') + '>' + esc(x.w) + '</span>').join(' ');
    const valid = res.level !== 'ok' ? '<button type="button" class="dk-accept" data-dk="accept-typed">Mi respuesta también vale</button>' : '';
    return '<section class="dk-verify is-' + res.level + '" aria-live="polite"><b class="dk-verify-verdict">' + CHECK_LABEL[res.level] + '</b>' +
      '<p class="dk-verify-words" lang="de">' + words + '</p>' +
      (res.notes.length ? '<ul class="dk-verify-notes">' + res.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>' : '') +
      (res.alt ? '<p class="dk-muted dk-small">Coincide con una respuesta que diste por buena.</p>' : '') +
      (res.v2 && !res.alt ? '<p class="dk-muted dk-small dk-v2">Otro orden también correcto: lo de delante puede cambiar mientras el verbo siga en segundo lugar.</p>' : '') + valid + '</section>';
  }
  function focusTypeBox() {
    const box = $('dkType');
    if (!box) return;
    const fine = root.matchMedia ? root.matchMedia('(pointer: fine)').matches : true;
    if (fine) { try { box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length); } catch (e) {} }
    box.addEventListener('input', () => { reviewTypedAt = Date.now(); if (rv) { rv.typed = box.value; if (!rv.firstKeyAt && box.value.trim()) rv.firstKeyAt = Date.now(); } });
    box.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopPropagation(); reveal(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); box.blur(); }
    });
  }
  // Modo «escribir la respuesta»: caja discreta en todas las tarjetas.
  // Opcional (settings.typeAll 1/0, apagado por defecto); el modo normal sigue.
  function typeAllOn() { const v = store().settings.typeAll; return v === 1 || v === true; }
  function setTypeAll(on) {
    const s = store();
    s.settings.typeAll = on ? 1 : 0;
    s.settings.updatedAt = new Date().toISOString();
    invalidate(); touch(); flush();
  }
  function toggleTypeAll() {
    setTypeAll(!typeAllOn());
    if (rv && rv.card && !rv.revealed) { const box = $('dkType'); if (box) rv.typed = box.value; paintReview(); }
    toast(typeAllOn() ? 'Escribir la respuesta: activado' : 'Escribir la respuesta: desactivado');
  }

  // «Mi respuesta también vale»: se guarda en la tarjeta (accept, una por línea).
  function acceptTyped() {
    if (!rv || !rv.card || !rv.typed) return;
    const card = store().cards.find(c => c.id === rv.card.id);
    if (!card) return;
    const line = rv.typed.replace(/\s+/g, ' ').trim();
    const list = String(card.accept || '').split('\n').map(x => x.trim()).filter(Boolean);
    if (!list.includes(line)) list.push(line);
    card.accept = list.join('\n'); card.updatedAt = Date.now();
    invalidate(); touch(); flush();
    rv.card = card;
    paintReview();
    toast('Guardada como respuesta válida de esta tarjeta');
  }

  // «Estudiar un poco más»: sube por hoy el límite de nuevas (settings.extraNew).
  // Se ofrece al terminar el repaso y, siempre que queden nuevas, en Alemán y en Hoy.
  const MORE_NEW = 10;
  function addExtraNew(n) {
    const s = store(), day = K.dayKey(Date.now());
    const prev = s.settings.extraNew && s.settings.extraNew.day === day ? Number(s.settings.extraNew.n) || 0 : 0;
    s.settings.extraNew = { day, n: prev + n };
    s.settings.updatedAt = new Date().toISOString();
    invalidate(); touch(); flush();
  }
  function newLeft(m) { return m.active.filter(c => (m.states.get(c.id) || {}).phase === 'new').length; }
  function studyMore() { addExtraNew(MORE_NEW); return openReview(null); }

  function paintDone(m, stage, foot) {
    const today = K.todayCounts(m.history, Date.now(), m.cfg);
    const pct = rv.done ? Math.round((rv.done - rv.again) / rv.done * 100) : 0;
    const waitMin = rv.nextLearnAt ? Math.max(1, Math.round((rv.nextLearnAt - Date.now()) / 60000)) : 0;
    const scope = rv.deckIds ? m.active.filter(c => rv.deckIds.has(c.deckId)) : m.active;
    const moreNew = scope.filter(c => (m.states.get(c.id) || {}).phase === 'new').length;
    stage.innerHTML = '<section class="dk-done">' +
      '<div class="dk-done-mark" aria-hidden="true">✓</div>' +
      '<h2>' + (rv.done ? '¡Hecho por ahora!' : 'Nada pendiente') + '</h2>' +
      '<p>' + (rv.done ? plural(rv.done, 'tarjeta', 'tarjetas') + ' en esta sesión · ' + pct + ' % a la primera' : 'Has repasado todo lo que tocaba.') + '</p>' +
      '<p class="dk-muted">Hoy: ' + plural(today.total, 'respuesta', 'respuestas') + ' · ' + Math.round(todaySeconds() / 60) + ' min de alemán</p>' +
      (waitMin ? '<p class="dk-wait">Te quedan tarjetas en aprendizaje: vuelve en ' + plural(waitMin, 'minuto', 'minutos') + '.</p>' : '') +
      '</section>';
    foot.innerHTML = '<div class="dk-done-actions">' +
      (moreNew ? '<button type="button" data-dk="more-new">Aprender ' + Math.min(MORE_NEW, moreNew) + ' nuevas más</button>' : '') +
      '<button type="button" class="dk-primary" data-dk="close">Terminar</button></div>';
  }

  function reveal() {
    if (!rv || !rv.card || rv.revealed) return;
    const box = $('dkType');
    if (box) { rv.typed = box.value.trim(); box.blur(); }
    rv.revealed = true; rv.pick = 0;
    paintReview();
    if (store().settings.autoSpeak === 'back') speak(cardTexts(rv.card, true).aText || cardTexts(rv.card, true).qText);
  }

  // Apunta una respuesta (repaso y «Escuchar paseando») y pone al día el modelo.
  function record(card, g, think) {
    const m = getModel(), s = store(), now = Date.now();
    const before = m.states.get(card.id);
    const review = { id: shortId('r'), c: card.id, t: now, g };
    if (think > 0) review.d = Math.min(120000, think);
    s.reviews.push(review);
    const after = K.answer(before, g, now, m.cfg);
    m.states.set(card.id, after);
    m.history.push({ id: review.id, c: card.id, t: now, g, d: review.d || 0, from: before.phase, ivl: after.ivl });
    m.sig = [s.cards.length, s.reviews.length, s.decks.length, s.settings.updatedAt || '', m.day].join('|');
    return { review, before };
  }

  function grade(g) {
    if (!rv || !rv.card || !rv.revealed) return;
    const card = rv.card;
    const { review, before } = record(card, g, Date.now() - rv.shownAt);
    rv.undo.push({ review, before, wasNew: before.phase === 'new', wasReview: before.phase === 'review', again: g === 1 });
    if (rv.undo.length > 50) rv.undo.shift();
    if (before.phase === 'new') rv.shownNew++; else if (before.phase === 'review') rv.shownReview++;
    rv.done++; if (g === 1) rv.again++;
    rv.last = card.id;
    resumeIfPaused();
    showNext();
    touch();
  }

  function undo() {
    if (!rv || !rv.undo.length) return;
    const m = getModel(), s = store();
    const step = rv.undo.pop();
    s.reviews.push({ id: shortId('u'), u: step.review.id, t: Date.now() });
    m.states.set(step.review.c, step.before);
    const i = m.history.findIndex(h => h.id === step.review.id);
    if (i >= 0) m.history.splice(i, 1);
    m.sig = [s.cards.length, s.reviews.length, s.decks.length, s.settings.updatedAt || '', m.day].join('|');
    if (step.wasNew) rv.shownNew--; else if (step.wasReview) rv.shownReview--;
    rv.done--; if (step.again) rv.again--;
    const card = m.all.find(c => c.id === step.review.c);
    const r = countsFor(m, rv.deckIds, { shownNew: rv.shownNew, shownReview: rv.shownReview });
    rv.counts = r.counts; rv.nextLearnAt = r.nextLearnAt;
    rv.card = card || r.card; rv.revealed = false; rv.shownAt = Date.now(); rv.last = null; rv.typed = ''; rv.firstKeyAt = 0; rv.pick = 0;
    paintReview();
    touch();
  }

  function onReviewClick(e) {
    const b = e.target.closest('[data-dk]');
    if (!b) return;
    lastInteraction = Date.now();
    const act = b.dataset.dk;
    if (act === 'close') return closeReview();
    if (act === 'reveal') { if (e.target.closest('.dk-speak, .dk-hint, .dk-more-ex, .dk-know, .dk-del, .dk-type-wrap')) return; return reveal(); }
    if (act === 'accept-typed') { e.stopPropagation(); return acceptTyped(); }
    if (act === 'toggle-type') return toggleTypeAll();
    if (act === 'delete-current') { e.stopPropagation(); if (rv.card) { deleteCard(rv.card.id); showNext(); } return; }
    if (act === 'known-current') { e.stopPropagation(); if (rv.card) { setKnown(rv.card.id, true); showNext(); } return; }
    if (act === 'grade') return grade(Number(b.dataset.g));
    if (act === 'undo') return undo();
    if (act === 'speak-q') { e.stopPropagation(); return speak(cardTexts(rv.card, rv.revealed).qText); }
    if (act === 'speak-a') { e.stopPropagation(); return speak(cardTexts(rv.card, true).aText); }
    if (act === 'speak-ex') { e.stopPropagation(); return speak(K.cardExtras(rv.card).example); }
    if (act === 'more-examples') { e.stopPropagation(); if (rv.card) openExamplesSheet(rv.card); return; }
    if (act === 'edit-current') { if (rv.card) openCardSheet(rv.card.id); return; }
    if (act === 'more-new') { addExtraNew(MORE_NEW); showNext(); }
  }

  function onKey(e) {
    if (!reviewOpen() || sheetOpen()) return;
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.metaKey || e.altKey) return;
    const k = e.key;
    lastInteraction = Date.now();
    if ((k === 'z' || k === 'Z') && (e.ctrlKey || !e.shiftKey)) { e.preventDefault(); undo(); return; }
    if (e.ctrlKey) return;
    if (k === 'Escape') { e.preventDefault(); closeReview(); return; }
    if (!rv.card) { if (k === 'Enter' || k === ' ') { e.preventDefault(); closeReview(); } return; }
    if (k === ' ' || k === 'Enter') { e.preventDefault(); if (!rv.revealed) reveal(); else grade(pickedGrade()); return; }
    if (rv.revealed && (k === 'ArrowLeft' || k === 'ArrowRight')) { e.preventDefault(); movePick(k === 'ArrowLeft' ? -1 : 1); return; }
    if ((k === 'w' || k === 'W') && !rv.revealed) { e.preventDefault(); toggleTypeAll(); return; }
    if (rv.revealed && /^[1-4]$/.test(k)) { e.preventDefault(); grade(Number(k)); return; }
    if (k === 'e' || k === 'E') { e.preventDefault(); openCardSheet(rv.card.id); return; }
    if ((k === 'm' || k === 'M') && rv.revealed && K.cardExtras(rv.card).sheet) { e.preventDefault(); openExamplesSheet(rv.card); return; }
    if (k === 'r' || k === 'R') { e.preventDefault(); speak(cardTexts(rv.card, rv.revealed).qText); }
  }

  // Mando (gamepad.js). En el repaso, un botón por calificación (como la cruz del mando):
  // A = Bien (o la recuadrada si se movió con ← →), X = Difícil, B = Fácil, Y = Otra vez.
  // Sin girar, cualquiera de los cuatro da la vuelta. View (⧉) cierra, LB deshace,
  // RB vuelve a decir la tarjeta, RT «Más ejemplos». Devuelve true si se ocupó del
  // botón; si no, el mando mueve el foco por la pantalla como siempre.
  const PAD_GRADE = { y: 1, x: 2, a: 0, b: 4 };
  function padAction(btn) {
    if (sheetOpen()) {
      if (ls && ls.item && (btn === 'rb' || btn === 'x')) { onListenClick('listen-play'); return true; }
      if (os && os.item) return orderPad(btn);
      if (cs && cs.item) return casePad(btn);
      return false;
    }
    if (!reviewOpen()) return false;
    lastInteraction = padAt = Date.now();
    if (btn === 'back') { closeReview(); return true; }
    if (btn === 'lb') { undo(); return true; }
    if (!rv.card) {
      if (btn === 'b') { closeReview(); return true; }
      if (btn === 'a') {
        const f = doc.activeElement, rvEl = $('dkReview');
        if (f && f !== doc.body && rvEl && rvEl.contains(f)) return false; // el mando pulsa lo que tiene el foco
        const b = doc.querySelector('#dkReview [data-dk="close"]'); if (b) b.click(); else closeReview(); return true;
      }
      return false;
    }
    if (btn in PAD_GRADE) {
      if (!rv.revealed) reveal();
      else grade(PAD_GRADE[btn] || pickedGrade());
      return true;
    }
    if (btn === 'left' || btn === 'right') { if (rv.revealed) movePick(btn === 'left' ? -1 : 1); return true; }
    if (btn === 'up' || btn === 'down') { if (btn === 'down' && !rv.revealed) reveal(); return true; }
    if (btn === 'rb') { speak(cardTexts(rv.card, rv.revealed).qText); return true; }
    if (btn === 'rt') { if (rv.revealed && K.cardExtras(rv.card).sheet) openExamplesSheet(rv.card); return true; }
    return true;
  }

  // ---------- Hojas (añadir, importar, buscar, estadísticas, ajustes) ----------
  const sheetOpen = () => { const el = $('dkSheet'); return !!(el && !el.hidden); };
  function openSheet(title, html, cls = '') {
    let el = $('dkSheet');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'dkSheet'; el.className = 'dk-sheet-overlay'; el.hidden = true;
      el.setAttribute('data-no-view-swipe', '');
      el.innerHTML = '<section class="dk-sheet" role="dialog" aria-modal="true" aria-labelledby="dkSheetTitle"><header class="dk-sheet-head"><h2 id="dkSheetTitle"></h2><button type="button" class="dk-rv-icon" data-dk="sheet-close" aria-label="Cerrar">✕</button></header><div class="dk-sheet-body" id="dkSheetBody"></div></section>';
      doc.body.appendChild(el);
      el.addEventListener('click', onSheetClick);
      el.addEventListener('submit', onSheetSubmit);
      el.addEventListener('input', onSheetInput);
      el.addEventListener('change', onSheetChange);
      el.addEventListener('focusin', e => { if (ls && (e.target.id === 'dkListenHeard' || e.target.id === 'dkListenAnswer')) ls.lastBox = e.target.id; });
      el.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); return; }
        if (os && onOrderKey(e)) return;
        if (cs && onCaseKey(e)) return;
        // Volver a escuchar sin soltar la caja: Ctrl+Espacio (con Mayús, más despacio); fuera de las cajas, R.
        if (ls && ls.item && !e.isComposing && ((e.ctrlKey && (e.code === 'Space' || e.key === ' ')) || ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)))) {
          e.preventDefault(); onListenClick(e.shiftKey ? 'listen-slow' : 'listen-play'); return;
        }
        // Intro corrige (Mayús+Intro, salto de línea); con el teclado en pantalla, «Hecho» hace lo mismo.
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.id === 'dkListenAnswer') { e.preventDefault(); checkListen(); }
        // Intro en el dictado pasa a la traducción (las dos se corrigen juntas).
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.id === 'dkListenHeard') { e.preventDefault(); const es = $('dkListenAnswer'); if (es) es.focus(); }
      });
      el.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); el.classList.add('is-drop'); } });
      el.addEventListener('dragleave', () => el.classList.remove('is-drop'));
      el.addEventListener('drop', e => { el.classList.remove('is-drop'); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) { e.preventDefault(); if (!$('dkImportFile')) openImport(); readImportFile(f); } });
    }
    el.querySelector('.dk-sheet').className = 'dk-sheet ' + cls;
    $('dkSheetTitle').textContent = title;
    $('dkSheetBody').innerHTML = html;
    el.hidden = false;
    doc.documentElement.classList.add('dk-sheet-open');
    const first = el.querySelector('[autofocus]');
    // Solo si aún no se está escribiendo dentro de la hoja: con prisa, el foco
    // diferido saltaba al primer campo y lo tecleado caía en otro sitio.
    if (first && !matchMedia('(pointer: coarse)').matches) setTimeout(() => { if (!el.contains(doc.activeElement)) first.focus(); }, 30);
    return el;
  }
  function closeSheet() {
    const el = $('dkSheet');
    if (el) el.hidden = true;
    doc.documentElement.classList.remove('dk-sheet-open');
    pendingImport = null;
    if (ls) endListen();
    if (os) endOrder();
    if (cs) endCases();
    if (wk) endWalk();
    if (reviewOpen()) paintReview(); else paint();
  }

  // «Más ejemplos ›»: la nota (si aporta algo) y los ejemplos en contextos
  // distintos, con traducción y 🔊. En la tarjeta solo queda un ejemplo.
  function openExamplesSheet(card) {
    const x = K.cardExtras(card);
    const q = card.kind === 'cloze' ? K.plainCloze(card.front, card.ord, true) : card.front;
    const speakBtn = text => '<button type="button" class="dk-speak" data-dk="speak-text" data-text="' + esc(text) + '" aria-label="Escuchar">' + speakerIcon + '</button>';
    openSheet(x.examples.length ? 'Más ejemplos' : 'Nota',
      '<p class="dk-exs-card"><span>' + multiline(q) + '</span>' + (card.back ? ' <b>' + multiline(card.back) + '</b>' : '') + '</p>' +
      (x.note ? '<div class="dk-exs-note">' + multiline(x.note) + '</div>' : '') +
      (x.examples.length ? '<ul class="dk-exs">' + x.examples.map(e =>
        '<li>' + speakBtn(e.de) + '<div><p lang="de">' + esc(e.de) + '</p>' + (e.es ? '<small>' + esc(e.es) + '</small>' : '') + '</div></li>').join('') + '</ul>' : '') +
      (x.example && x.extra ? '<div class="dk-exs-extra">' + multiline(x.extra) + '</div>' : ''),
      'dk-sheet-examples');
  }

  // ---------- Escuchar paseando (deutsch-walk.js) ----------
  // Oyes el español, piensas, suena el alemán. Todo se puede hacer con los
  // botones de los cascos y la pantalla bloqueada. Sin recuentos.
  const WALK_THINK = [['3', 'Corta'], ['5', 'Normal'], ['8', 'Larga'], ['wait', 'Hasta que pulse']];
  const walkThink = () => { const v = String(store().settings.walkThink || '5'); return W.THINK[v] ? v : '5'; };
  async function openWalk() {
    const own = wk = { items: null, error: '', player: null, done: false };
    openSheet('Escuchar paseando', '', 'dk-sheet-walk');
    paintWalk();
    const m = getModel();
    try {
      const items = await W.load(W.pick(m.active, m.states, { route: m.route }), store().settings.audioKey);
      if (wk !== own) return;
      own.items = items;
      if (!items.length) own.error = 'Aún no hay voces grabadas para tus tarjetas.';
    } catch (e) {
      if (wk !== own) return;
      own.error = e && e.message === 'sin clave' ? 'Este aparato aún no ha recibido la clave de las voces. Sincroniza y vuelve a abrirlo.' : 'No se han podido cargar las voces. Mira la conexión y vuelve a intentarlo.';
    }
    paintWalk();
  }
  function startWalk() {
    if (!wk || !wk.items || !wk.items.length || wk.player) return;
    const own = wk;
    own.done = false;
    own.player = W.player(own.items, walkThink(), {
      mark(card, good) {
        if (W.shouldRecord(getModel().states.get(card.id), good)) { record(card, good ? 3 : 1); touch(); }
      },
      change() { if (wk === own) paintWalk(); },
      playing(on) { if (wk !== own) return; if (on) resumeIfPaused(); else { pause(); if (doc.hidden) flush(); } paintWalk(); },
      done() { if (wk !== own) return; own.player.destroy(); own.player = null; own.done = true; own.items = null; closeWalkSession(); paintWalk(); },
    });
    own.player.start();
    paintWalk();
    ensureSession('walk').then(ok => {
      if (wk !== own || !own.player) { if (ok) closeWalkSession(); return; }
      if (!ok) toast('El tiempo de esta sesión se cuenta en la otra pestaña.');
      else if (!walking()) pause();
    });
  }
  function closeWalkSession() {
    const s = current();
    if (s && s.mode === 'walk') finishSession(); else flush();
  }
  function endWalk() {
    const own = wk;
    if (own.player) { pause(); own.player.destroy(); }
    wk = null;
    closeWalkSession();
  }
  function onWalkClick(act, b) {
    if (!wk) return;
    if (act === 'walk-think') { store().settings.walkThink = b.dataset.v; touch(); return paintWalk(); }
    if (act === 'walk-start') return startWalk();
    if (act === 'walk-retry') return openWalk();
    if (!wk.player) return;
    if (act === 'walk-next') return wk.player.next();
    if (act === 'walk-prev') return wk.player.prev();
    if (act === 'walk-toggle') return wk.player.toggle();
  }
  function paintWalk() {
    const body = $('dkSheetBody');
    if (!wk || !body || doc.hidden) return;
    const help = '<ul class="dk-walk-help"><li><b>Siguiente</b> (dos toques en los AirPods): oír ya la respuesta. Después de oírla: <b>me la sabía</b>.</li>' +
      '<li><b>Anterior</b> (tres toques): <b>no me la sabía</b>. Vuelve a salir al poco rato.</li>' +
      '<li><b>Pausa</b> (un toque): para y sigue.</li></ul>';
    if (wk.player) {
      const st = wk.player.state();
      body.innerHTML = '<div class="dk-walk-card"><p class="dk-q ' + sizeClass(st.card.front) + '">' + multiline(st.card.front) + '</p>' +
          (st.revealed ? '<p class="dk-a ' + sizeClass(st.card.back) + '" lang="de">' + multiline(st.card.back) + '</p>' + (st.card.example ? '<p class="dk-ex" lang="de">' + esc(st.card.example) + '</p>' : '') : '') + '</div>' +
        '<div class="dk-walk-pad"><button type="button" data-dk="walk-prev">No me la sabía</button>' +
          '<button type="button" class="dk-primary" data-dk="walk-next">' + (st.revealed ? 'Me la sabía' : 'Oír la respuesta') + '</button>' +
          '<button type="button" class="dk-walk-pause" data-dk="walk-toggle">' + (st.paused ? 'Seguir' : 'Pausa') + '</button></div>' +
        '<details class="dk-walk-more"><summary>Con los cascos</summary>' + help + '</details>';
      return;
    }
    if (wk.done) {
      body.innerHTML = '<p class="dk-walk-intro">Tanda terminada.</p><div class="dk-sheet-actions"><button type="button" data-dk="sheet-close">Cerrar</button><span class="dk-grow"></span><button type="button" class="dk-primary" data-dk="walk-retry">Otra tanda</button></div>';
      return;
    }
    const v = walkThink();
    body.innerHTML = '<p class="dk-walk-intro">Oyes la tarjeta en español, piensas y suena en alemán con un ejemplo. Va sola: puedes bloquear el móvil y guardarlo. Si no pulsas nada, no se apunta nada.</p>' + help +
      '<div class="dk-walk-think" role="group" aria-label="Pausa para pensar"><span>Pausa para pensar</span><div>' + WALK_THINK.map(([k, l]) => '<button type="button" data-dk="walk-think" data-v="' + k + '" aria-pressed="' + (k === v) + '">' + l + '</button>').join('') + '</div></div>' +
      (wk.error ? '<p class="dk-error" role="alert">' + esc(wk.error) + '</p><button type="button" data-dk="walk-retry">Reintentar</button>' :
        '<button type="button" class="dk-primary dk-walk-start" data-dk="walk-start"' + (wk.items ? '' : ' disabled') + '>' + (wk.items ? 'Empezar' : 'Preparando las voces…') + '</button>');
  }

  // ---------- Escuchar y traducir ----------
  // Suena una frase de «Más ejemplos» (las que tienen traducción), escribes en
  // alemán lo que oyes (dictado, se comprueba como las frases de v556: sin
  // contar la puntuación, con mayúsculas, Umlaut y artículos) y en español qué
  // significa. Las dos cajas se corrigen juntas, para que la traducción salga
  // del oído y no de leer la frase corregida. La app la compara con la traducción guardada y te
  // orienta («Bien», «Casi», «Compara»), sin notas ni recuentos: tú decides si
  // la tenías o si quieres que vuelva a salir más tarde en esta misma tanda.
  const LISTEN_AGAIN_GAP = 4;
  function listenItems(scope) {
    const m = getModel();
    const seen = c => c.known || (m.states.get(c.id) && m.states.get(c.id).phase !== 'new');
    const all = K.listenPool(m.all);
    const mine = K.listenPool(m.all.filter(seen));
    return { all, mine, items: scope === 'all' || mine.length < 5 ? all : mine };
  }
  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  async function openListen() {
    const scope = store().settings.listenScope === 'all' ? 'all' : 'mine';
    const pool = listenItems(scope);
    if (!pool.all.length) {
      openSheet('Escuchar y traducir', '<p class="dk-muted">Aún no hay frases con traducción. Salen de «Más ejemplos» de tus tarjetas (líneas «alemán | español»).</p>', 'dk-sheet-listen');
      return;
    }
    ls = { scope, queue: shuffle(pool.items), item: null, result: null, dict: null, showDe: false, answer: '', heard: '' };
    openSheet('Escuchar y traducir', '', 'dk-sheet-listen');
    nextListen();
    if (!(await ensureSession('listen'))) toast('El tiempo de esta sesión se cuenta en la otra pestaña.');
  }
  function endListen() {
    ls = null;
    try { clearTimeout(speakTimer); speakTimer = null; stopKeepAlive(); root.speechSynthesis && root.speechSynthesis.cancel(); } catch (e) {}
    const s = current();
    if (s && s.mode === 'listen') finishSession(); else flush();
  }
  function nextListen() {
    if (!ls) return;
    if (!ls.queue.length) ls.queue = shuffle(listenItems(ls.scope).items);
    ls.item = ls.queue.shift();
    ls.result = null; ls.dict = null; ls.showDe = false; ls.answer = ''; ls.heard = '';
    paintListen();
    speak(ls.item.de);
    const input = $('dkListenHeard');
    if (input && !matchMedia('(pointer: coarse)').matches) input.focus();
  }
  function checkListen() {
    if (!ls || !ls.item) return;
    resumeIfPaused();
    keepListenDraft();
    ls.answer = ls.answer.trim(); ls.heard = ls.heard.trim();
    ls.result = K.checkTranslation(ls.answer, ls.item.es, K.listenAlts(store().cards.find(c => c.id === ls.item.cardId), ls.item.de));
    ls.dict = K.checkDictation(ls.heard, ls.item.de);
    paintListen();
    const next = doc.querySelector('#dkSheetBody [data-dk="listen-next"].dk-primary, #dkSheetBody [data-dk="listen-again"].dk-primary');
    if (next) next.focus();
  }
  // Tras volver a escucharla, el cursor sigue en la caja donde escribías.
  function refocusListen() {
    if (ls.result || matchMedia('(pointer: coarse)').matches) return;
    const box = $(ls.lastBox || 'dkListenHeard');
    if (box) box.focus();
  }
  function keepListenDraft() {
    const es = $('dkListenAnswer'), de = $('dkListenHeard');
    if (es) ls.answer = es.value;
    if (de) ls.heard = de.value;
  }
  const LISTEN_VERDICT = {
    ok: ['is-ok', 'Bien', 'Coincide con la traducción guardada.'],
    close: ['is-close', 'Casi', 'Se parece. Compara las palabras marcadas: puede que la tuya también valga.'],
    off: ['is-off', 'Compara', 'Se parece poco a la traducción guardada. Puede ser otra forma de decirlo: decide tú.'],
    empty: ['is-off', 'Sin respuesta', 'Aquí tienes lo que decía.'],
  };
  function paintListen() {
    const body = $('dkSheetBody');
    if (!ls || !ls.item || !body) return;
    const it = ls.item, r = ls.result;
    const card = store().cards.find(c => c.id === it.cardId);
    const q = card ? (card.kind === 'cloze' ? K.plainCloze(card.front, card.ord, true) : card.front) : '';
    const words = list => list.map(t => '<span class="' + (t.ok ? 'is-hit' : 'is-miss') + '">' + esc(t.w) + '</span>').join(' ');
    const play = '<div class="dk-listen-play">' +
      '<button type="button" class="dk-listen-big" data-dk="listen-play" aria-label="Escuchar la frase" aria-keyshortcuts="Control+Space" title="Ctrl+Espacio">' + speakerIcon + '<span>Escuchar</span><kbd class="dk-listen-key">Ctrl+Espacio</kbd></button>' +
      '<button type="button" data-dk="listen-slow" aria-keyshortcuts="Control+Shift+Space" title="Ctrl+Mayús+Espacio">Más despacio<kbd class="dk-listen-key">+ Mayús</kbd></button>' +
      (r ? '' : '<button type="button" data-dk="listen-show-de" aria-pressed="' + (ls.showDe ? 'true' : 'false') + '">' + (ls.showDe ? 'Ocultar el texto' : 'Ver en alemán') + '</button>') + '</div>';
    const de = ls.showDe || r ? '<p class="dk-listen-de" lang="de">' + esc(it.de) + '</p>' : '';
    if (!r) {
      body.innerHTML = play + de +
        '<form id="dkListenForm" class="dk-listen-form" autocomplete="off">' +
          '<label for="dkListenHeard">¿Qué has oído?</label>' +
          '<textarea id="dkListenHeard" class="dk-input dk-listen-heard" rows="2" lang="de" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" placeholder="Escribe en alemán lo que oyes" enterkeyhint="next">' + esc(ls.heard) + '</textarea>' +
          '<label for="dkListenAnswer">¿Qué significa?</label>' +
          '<textarea id="dkListenAnswer" class="dk-input" rows="2" lang="es" spellcheck="false" autocapitalize="sentences" placeholder="Escribe la frase en español" enterkeyhint="done">' + esc(ls.answer) + '</textarea>' +
          '<div class="dk-sheet-actions"><button type="button" data-dk="listen-skip">No lo sé</button><span class="dk-grow"></span><button type="submit" class="dk-primary">Corregir <kbd>Intro</kbd></button></div>' +
        '</form>';
      return;
    }
    const v = LISTEN_VERDICT[r.level];
    const d = ls.dict;
    const dictOff = !!d && d.level === 'off';
    const again = r.level === 'off' || r.level === 'empty' || dictOff;
    const dictHtml = d && d.level !== 'empty'
      ? '<section class="dk-verify dk-listen-dict is-' + d.level + '" role="status"><b class="dk-verify-verdict">Lo que oíste · ' + CHECK_LABEL[d.level] + '</b>' +
          '<p class="dk-verify-words" lang="de">' + d.answer.map(x => '<span class="dk-w is-' + x.st + '"' + (x.ref && x.st !== 'ok' ? ' title="' + esc(x.ref) + '"' : '') + '>' + esc(x.w) + '</span>').join(' ') + '</p>' +
          (d.notes.length ? '<ul class="dk-verify-notes">' + d.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>' : '') + '</section>'
      : '';
    body.innerHTML = play + de + dictHtml +
      '<div class="dk-listen-verdict ' + v[0] + '" role="status"><b>' + (dictHtml ? 'Lo que significa · ' : '') + v[1] + '</b><span>' + v[2] + '</span></div>' +
      (r.answer.length ? '<p class="dk-listen-line"><small>Tú</small><span>' + words(r.answer) + '</span></p>' : '') +
      '<p class="dk-listen-line"><small>' + (r.alt ? 'Tu traducción guardada' : 'Traducción') + '</small><span>' + words(r.reference) + '</span></p>' +
      (r.level !== 'ok' && r.answer.length && card ? '<p class="dk-listen-accept"><button type="button" class="dk-accept" data-dk="listen-accept">Mi traducción también vale</button></p>' : '') +
      (card ? '<p class="dk-listen-card"><span>' + esc(q) + '</span> · <b lang="de">' + esc(card.back) + '</b></p>' : '') +
      '<div class="dk-sheet-actions"><button type="button" data-dk="listen-again"' + (again ? ' class="dk-primary"' : '') + '>Otra vez más tarde</button><span class="dk-grow"></span>' +
        '<button type="button" data-dk="listen-next"' + (again ? '' : ' class="dk-primary"') + '>' + (again ? 'La tenía · siguiente' : 'Siguiente') + '</button></div>' +
      '<label class="dk-listen-scope"><input type="checkbox" id="dkListenAll"' + (ls.scope === 'all' ? ' checked' : '') + '> Incluir frases de tarjetas que aún no he visto</label>';
  }
  function onListenClick(act) {
    if (!ls || !ls.item) return false;
    resumeIfPaused();
    if (act === 'listen-play' || act === 'listen-slow') { speak(ls.item.de, act === 'listen-slow' ? 0.7 : undefined); refocusListen(); return true; }
    if (act === 'listen-show-de') { keepListenDraft(); ls.showDe = !ls.showDe; paintListen(); return true; }
    if (act === 'listen-skip') { ['dkListenAnswer', 'dkListenHeard'].forEach(id => { const el = $(id); if (el) el.value = ''; }); checkListen(); return true; }
    if (act === 'listen-next') { nextListen(); return true; }
    if (act === 'listen-accept') { acceptListen(); return true; }
    if (act === 'listen-again') { ls.queue.splice(Math.min(LISTEN_AGAIN_GAP, ls.queue.length), 0, ls.item); nextListen(); return true; }
    return false;
  }
  // «Mi traducción también vale»: se guarda en la tarjeta (acceptEs, «alemán | español»)
  // y la próxima vez esa frase la da por buena.
  function acceptListen() {
    const card = store().cards.find(c => c.id === ls.item.cardId);
    if (!card || !ls.answer) return;
    card.acceptEs = K.addListenAlt(card, ls.item.de, ls.answer);
    card.updatedAt = Date.now();
    invalidate(); touch(); flush();
    ls.result = K.checkTranslation(ls.answer, ls.item.es, K.listenAlts(card, ls.item.de));
    paintListen();
    const next = doc.querySelector('#dkSheetBody [data-dk="listen-next"]');
    if (next) next.focus();
    toast('Guardada: esta traducción también vale');
  }
  function setListenScope(all) {
    if (!ls) return;
    const s = store();
    s.settings.listenScope = all ? 'all' : 'mine';
    s.settings.updatedAt = new Date().toISOString();
    invalidate(); touch();
    ls.scope = s.settings.listenScope;
    ls.queue = shuffle(listenItems(ls.scope).items.filter(x => x.id !== ls.item.id));
  }

  // ---------- Ordenar la frase ----------
  // Las palabras de una de tus frases (las de «Escuchar y traducir») salen
  // desordenadas, con la frase en español arriba, y se ponen en orden. Practica
  // dónde va cada cosa en alemán: verbo en segunda posición, inversión tras
  // trotzdem o dagegen, prefijo separable al final, verbo al final de la
  // subordinada. Ratón (tocar coloca; tocar una colocada la devuelve), teclado
  // (escribir las primeras letras la coloca, ⌫ quita la última, Intro comprueba)
  // y mando (cruceta + A colocan; LB quita la última, X pista, Y vacía o «otra vez
  // más tarde», RB escuchar, View cierra). Sin notas ni recuentos.
  const ORDER_AGAIN_GAP = 4;
  function orderItems(scope) {
    const m = getModel();
    const seen = c => c.known || (m.states.get(c.id) && m.states.get(c.id).phase !== 'new');
    const all = K.orderPool(m.all);
    const mine = K.orderPool(m.all.filter(seen));
    return { all, mine, items: scope === 'all' || mine.length < 5 ? all : mine };
  }
  async function openOrder() {
    const scope = store().settings.orderScope === 'all' ? 'all' : 'mine';
    const pool = orderItems(scope);
    if (!pool.all.length) {
      openSheet('Ordenar la frase', '<p class="dk-muted">Aún no hay frases. Salen de «Más ejemplos» de tus tarjetas (líneas «alemán | español»).</p>', 'dk-sheet-order');
      return;
    }
    os = { scope, sets: K.orderLowerSet(pool.all), queue: shuffle(pool.items), item: null };
    openSheet('Ordenar la frase', '', 'dk-sheet-order');
    nextOrder();
    if (!(await ensureSession('order'))) toast('El tiempo de esta sesión se cuenta en la otra pestaña.');
  }
  function endOrder() {
    os = null;
    try { clearTimeout(speakTimer); speakTimer = null; stopKeepAlive(); root.speechSynthesis && root.speechSynthesis.cancel(); } catch (e) {}
    const s = current();
    if (s && s.mode === 'order') finishSession(); else flush();
  }
  function nextOrder() {
    if (!os) return;
    if (!os.queue.length) os.queue = shuffle(orderItems(os.scope).items);
    os.item = os.queue.shift();
    const { words, end } = K.orderItem(os.item.de, os.sets);
    os.ref = words; os.end = end;
    // Cada ficha con su número (las palabras repetidas son intercambiables).
    let tiles = words.map((w, i) => ({ i, w }));
    for (let n = 0; n < 6; n++) { tiles = shuffle(tiles); if (tiles.some((t, k) => t.w.toLowerCase() !== words[k].toLowerCase())) break; }
    os.tiles = tiles; os.placed = []; os.result = null; os.typed = ''; os.hinted = false;
    paintOrder({ focus: 'pool' });
  }
  const orderWordsNow = () => os.placed.map(i => os.tiles.find(t => t.i === i).w);
  function paintOrder({ focus = null, index = 0 } = {}) {
    const body = $('dkSheetBody');
    if (!os || !os.item || !body) return;
    const it = os.item, r = os.result;
    const card = store().cards.find(c => c.id === it.cardId);
    const prompt = '<p class="dk-ord-es" lang="es">' + esc(it.es) + '</p>';
    if (!r) {
      const free = os.tiles.filter(t => !os.placed.includes(t.i));
      const typed = os.typed ? os.typed.toLowerCase() : '';
      const line = os.placed.map((i, k) => '<button type="button" class="dk-ord-chip is-placed" data-dk="order-unplace" data-k="' + k + '" lang="de" aria-label="Quitar ' + esc(os.tiles.find(t => t.i === i).w) + '">' + esc(os.tiles.find(t => t.i === i).w) + '</button>').join('');
      body.innerHTML = prompt +
        '<div class="dk-ord-line' + (os.placed.length ? '' : ' is-empty') + '" aria-label="Tu frase">' + (line || '<span class="dk-ord-ph">Toca las palabras en orden</span>') + (os.end && os.placed.length ? '<span class="dk-ord-end" aria-hidden="true">' + esc(os.end) + '</span>' : '') + '</div>' +
        '<div class="dk-ord-pool" aria-label="Palabras">' + free.map(t => '<button type="button" class="dk-ord-chip' + (typed && t.w.toLowerCase().startsWith(typed) ? ' is-match' : '') + '" data-dk="order-place" data-i="' + t.i + '" lang="de">' + esc(t.w) + '</button>').join('') + '</div>' +
        '<div class="dk-sheet-actions"><button type="button" data-dk="order-hint">Pista<kbd class="dk-pad-key">X</kbd></button>' +
          (os.placed.length ? '<button type="button" data-dk="order-clear">Empezar de nuevo<kbd class="dk-pad-key">Y</kbd></button>' : '') + '<span class="dk-grow"></span>' +
          '<button type="button" class="dk-primary" data-dk="order-check"' + (free.length ? ' disabled' : '') + '>Comprobar <kbd>Intro</kbd></button></div>' +
        '<p class="dk-ord-keys">Escribe el principio de una palabra para colocarla · ⌫ quita la última · LB en el mando</p>';
      const pool = [...body.querySelectorAll('.dk-ord-pool .dk-ord-chip')];
      const want = focus === 'pool' ? (pool[Math.min(index, pool.length - 1)] || body.querySelector('[data-dk="order-check"]:not([disabled])')) : null;
      if (want && (padRecently() || !matchMedia('(pointer: coarse)').matches)) want.focus();
      return;
    }
    const v = { ok: ['is-ok', 'Bien', r.alt ? 'Es el orden que guardaste como válido.' : r.v2 ? 'Otro orden también correcto: el verbo sigue en segundo lugar.' : 'Así es.'],
      close: ['is-close', 'Casi', 'Una palabra en otro sitio: mira la marcada.'],
      off: ['is-off', 'Compara', 'Mira dónde va cada palabra en la frase de abajo.'] }[r.level];
    body.innerHTML = prompt +
      '<div class="dk-listen-verdict ' + v[0] + '" role="status"><b>' + v[1] + '</b><span>' + v[2] + '</span></div>' +
      (r.level === 'ok' ? '' : '<p class="dk-listen-line"><small>Tú</small><span class="dk-verify-words" lang="de">' + r.answer.map(x => '<span class="dk-w is-' + (x.st === 'ok' ? 'ok' : 'order') + '">' + esc(x.w) + '</span>').join(' ') + '</span></p>') +
      '<p class="dk-listen-line"><small>La frase</small><span class="dk-ord-de" lang="de"><button type="button" class="dk-speak" data-dk="order-speak" aria-label="Escuchar">' + speakerIcon + '</button>' + esc(it.de) + '</span></p>' +
      (r.level !== 'ok' && card ? '<p class="dk-listen-accept"><button type="button" class="dk-accept" data-dk="order-accept">Mi orden también vale</button></p>' : '') +
      (card ? '<p class="dk-listen-card"><span>' + esc(card.kind === 'cloze' ? K.plainCloze(card.front, card.ord, true) : card.front) + '</span> · <b lang="de">' + esc(card.back) + '</b></p>' : '') +
      '<div class="dk-sheet-actions"><button type="button" data-dk="order-again"' + (r.level === 'off' ? ' class="dk-primary"' : '') + '>Otra vez más tarde<kbd class="dk-pad-key">Y</kbd></button><span class="dk-grow"></span>' +
        '<button type="button" data-dk="order-next"' + (r.level === 'off' ? '' : ' class="dk-primary"') + '>Siguiente <kbd>Intro</kbd></button></div>' +
      '<label class="dk-listen-scope"><input type="checkbox" id="dkOrderAll"' + (os.scope === 'all' ? ' checked' : '') + '> Incluir frases de tarjetas que aún no he visto</label>';
    const next = body.querySelector('.dk-sheet-actions .dk-primary');
    if (next) next.focus();
  }
  const padRecently = () => padAt && Date.now() - padAt < 60000;
  function placeOrder(i) {
    if (!os || os.result || os.placed.includes(i)) return;
    const free = os.tiles.filter(t => !os.placed.includes(t.i));
    const index = free.findIndex(t => t.i === i);
    os.placed.push(i); os.typed = '';
    paintOrder({ focus: 'pool', index });
  }
  function unplaceOrder(k) {
    if (!os || os.result || k < 0 || k >= os.placed.length) return;
    os.placed.splice(k, 1); os.typed = '';
    paintOrder({ focus: 'pool' });
  }
  function hintOrder() {
    if (!os || os.result) return;
    const h = K.orderHint(orderWordsNow(), os.ref);
    if (!h.next) return;
    os.placed = os.placed.slice(0, h.keep);
    const t = os.tiles.find(x => !os.placed.includes(x.i) && x.w.toLowerCase() === h.next.toLowerCase());
    if (t) os.placed.push(t.i);
    os.hinted = true; os.typed = '';
    paintOrder({ focus: 'pool' });
  }
  function checkOrderNow() {
    if (!os || os.result || os.placed.length < os.tiles.length) return;
    resumeIfPaused();
    const card = store().cards.find(c => c.id === os.item.cardId);
    os.result = K.checkOrder(orderWordsNow(), os.ref, K.orderAlts(card, os.item.de));
    paintOrder();
    speak(os.item.de);
  }
  function acceptOrder() {
    const card = store().cards.find(c => c.id === os.item.cardId);
    if (!card || !os.result) return;
    card.acceptOrder = K.addOrderAlt(card, os.item.de, orderWordsNow());
    card.updatedAt = Date.now();
    invalidate(); touch(); flush();
    os.result = K.checkOrder(orderWordsNow(), os.ref, K.orderAlts(card, os.item.de));
    paintOrder();
    toast('Guardado: este orden también vale');
  }
  function onOrderClick(act, b) {
    if (!os || !os.item) return false;
    resumeIfPaused();
    if (act === 'order-place') { placeOrder(Number(b.dataset.i)); return true; }
    if (act === 'order-unplace') { unplaceOrder(Number(b.dataset.k)); return true; }
    if (act === 'order-hint') { hintOrder(); return true; }
    if (act === 'order-clear') { os.placed = []; os.typed = ''; paintOrder({ focus: 'pool' }); return true; }
    if (act === 'order-check') { checkOrderNow(); return true; }
    if (act === 'order-speak') { speak(os.item.de); return true; }
    if (act === 'order-accept') { acceptOrder(); return true; }
    if (act === 'order-next') { nextOrder(); return true; }
    if (act === 'order-again') { os.queue.splice(Math.min(ORDER_AGAIN_GAP, os.queue.length), 0, os.item); nextOrder(); return true; }
    return false;
  }
  // Teclado: las primeras letras colocan la palabra (si varias empiezan igual,
  // se marcan y una letra más decide; Espacio coloca la primera marcada).
  let orderTypedTimer = null;
  function onOrderKey(e) {
    if (!os || !os.item || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return false;
    const k = e.key;
    if (os.result) {
      if (k === 'r' || k === 'R') { e.preventDefault(); speak(os.item.de); return true; }
      return false;
    }
    if (k === 'Backspace') { e.preventDefault(); if (os.typed) { os.typed = ''; paintOrder({ focus: 'pool' }); } else unplaceOrder(os.placed.length - 1); return true; }
    if (k === 'Enter' && os.placed.length === os.tiles.length) { e.preventDefault(); checkOrderNow(); return true; }
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      const chips = [...doc.querySelectorAll('#dkSheetBody .dk-ord-chip')];
      const at = chips.indexOf(doc.activeElement);
      const to = chips[at < 0 ? 0 : Math.max(0, Math.min(chips.length - 1, at + (k === 'ArrowLeft' ? -1 : 1)))];
      e.preventDefault(); if (to) to.focus(); return true;
    }
    const free = os.tiles.filter(t => !os.placed.includes(t.i));
    if (k === ' ' && os.typed) {
      const t = free.find(x => x.w.toLowerCase() === os.typed) || free.find(x => x.w.toLowerCase().startsWith(os.typed));
      e.preventDefault(); if (t) placeOrder(t.i); return true;
    }
    if (k.length !== 1 || !/[\p{L}\p{N}]/u.test(k)) return false;
    e.preventDefault();
    const fold = s => s.toLowerCase();
    let typed = os.typed + fold(k);
    let match = free.filter(t => fold(t.w).startsWith(typed));
    if (!match.length) { typed = fold(k); match = free.filter(t => fold(t.w).startsWith(typed)); }
    clearTimeout(orderTypedTimer);
    if (!match.length) { os.typed = ''; paintOrder({ focus: 'pool' }); return true; }
    const words = new Set(match.map(t => fold(t.w)));
    if (words.size === 1) { placeOrder(match[0].i); return true; }
    os.typed = typed;
    paintOrder({ focus: 'pool', index: free.indexOf(match[0]) });
    orderTypedTimer = setTimeout(() => { if (os && os.typed === typed && !os.result) { os.typed = ''; paintOrder({ focus: 'pool' }); } }, 2500);
    return true;
  }
  function orderPad(btn) {
    padAt = Date.now();
    if (btn === 'back') { closeSheet(); return true; }
    if (btn === 'rb') { if (os.result) speak(os.item.de); return true; }
    if (os.result) {
      if (btn === 'y') { onOrderClick('order-again'); return true; }
      return false;
    }
    if (btn === 'lb') { unplaceOrder(os.placed.length - 1); return true; }
    if (btn === 'x') { hintOrder(); return true; }
    if (btn === 'y') { onOrderClick('order-clear'); return true; }
    return false;
  }
  function setOrderScope(all) {
    if (!os) return;
    const s = store();
    s.settings.orderScope = all ? 'all' : 'mine';
    s.settings.updatedAt = new Date().toISOString();
    invalidate(); touch();
    os.scope = s.settings.orderScope;
    os.queue = shuffle(orderItems(os.scope).items.filter(x => x.id !== os.item.id));
  }

  // ---------- El artículo y el caso ----------
  // En tus frases se tapan los artículos (der/den/dem, ein/einen/einem, mein/kein…)
  // y la terminación del adjetivo que va detrás; eliges la forma y se explica por
  // qué (DeutschCore.caseItem). Cada hueco se corrige al momento, con su porqué.
  // Ratón (tocar), teclado (1–6, ← → e Intro) y mando (cruceta + A; Y «Otra vez
  // más tarde», RB escuchar, View cierra). Sin notas ni recuentos.
  let cs = null;
  const CASE_AGAIN_GAP = 4;
  function caseItems(scope) {
    const m = getModel();
    const seen = c => c.known || (m.states.get(c.id) && m.states.get(c.id).phase !== 'new');
    const lex = K.caseLexicon(m.all, K.listenPool(m.all));
    const all = K.casePool(m.all, lex);
    const seenIds = new Set(m.all.filter(seen).map(c => c.id));
    const mine = all.filter(x => seenIds.has(x.cardId));
    return { lex, all, mine, items: scope === 'all' || mine.length < 5 ? all : mine };
  }
  async function openCases() {
    const scope = store().settings.caseScope === 'all' ? 'all' : 'mine';
    const pool = caseItems(scope);
    if (!pool.all.length) {
      openSheet('El artículo y el caso', '<p class="dk-muted">Aún no hay frases con artículos. Salen de «Más ejemplos» de tus tarjetas (líneas «alemán | español»).</p>', 'dk-sheet-case');
      return;
    }
    cs = { scope, lex: pool.lex, queue: shuffle(pool.items), item: null };
    openSheet('El artículo y el caso', '', 'dk-sheet-case');
    nextCase();
    if (!(await ensureSession('cases'))) toast('El tiempo de esta sesión se cuenta en la otra pestaña.');
  }
  function endCases() {
    cs = null;
    try { clearTimeout(speakTimer); speakTimer = null; stopKeepAlive(); root.speechSynthesis && root.speechSynthesis.cancel(); } catch (e) {}
    const s = current();
    if (s && s.mode === 'cases') finishSession(); else flush();
  }
  function nextCase() {
    if (!cs) return;
    for (let n = 0; n < 3; n++) {
      if (!cs.queue.length) cs.queue = shuffle(caseItems(cs.scope).items);
      cs.item = cs.queue.shift();
      cs.parsed = cs.item && K.caseItem(cs.item.de, cs.lex);
      if (cs.parsed) break;
    }
    cs.picks = []; cs.spoken = false;
    paintCase({ focus: true });
  }
  const caseDone = () => cs && cs.parsed && cs.picks.length >= cs.parsed.gaps.length;
  function caseSentenceHtml() {
    const { parts, words, gaps } = cs.parsed;
    const at = cs.picks.length;
    const byWord = new Map(gaps.map((g, k) => [g.wi, k]));
    return parts.map(p => {
      if (typeof p === 'string') return esc(p);
      const k = byWord.get(p.w);
      if (k === undefined) return esc(words[p.w]);
      const g = gaps[k], stem = g.kind === 'adj' ? esc(g.stem) : '';
      if (k < at) {
        const ok = K.caseSame(cs.picks[k], g.answer);
        const shown = g.kind === 'adj' ? stem + '<span class="dk-case-end">' + esc(g.answer) + '</span>' : esc(g.answer);
        return '<span class="dk-case-gap ' + (ok ? 'is-ok' : 'is-wrong') + '">' + (ok ? '' : '<s>' + (g.kind === 'adj' ? stem : '') + esc(cs.picks[k]) + '</s> ') + shown + '</span>';
      }
      if (g.kind === 'adj') return '<span class="dk-case-adj">' + stem + '<span class="dk-case-gap is-end ' + (k === at ? 'is-active' : 'is-todo') + '" aria-label="terminación por elegir">__</span></span>';
      return '<span class="dk-case-gap ' + (k === at ? 'is-active' : 'is-todo') + '" aria-label="' + (k === at ? 'hueco por elegir' : 'hueco') + '">___</span>';
    }).join('');
  }
  function paintCase({ focus = false } = {}) {
    const body = $('dkSheetBody');
    if (!cs || !cs.item || !cs.parsed || !body) return;
    const { gaps } = cs.parsed, at = cs.picks.length, done = caseDone();
    const why = gaps.slice(0, at).map((g, k) => {
      const ok = K.caseSame(cs.picks[k], g.answer);
      const label = g.kind === 'adj' ? g.stem + g.answer + ' ' + g.noun : g.answer + ' ' + (g.noun || '');
      return '<li class="' + (ok ? 'is-ok' : 'is-wrong') + '"><b lang="de">' + esc(label) + '</b>' + (ok ? '' : ' <small>(no ' + esc(g.kind === 'adj' ? '-' + cs.picks[k] : cs.picks[k]) + ')</small>') + '<span>' + esc(g.reason) + '</span></li>';
    }).reverse().join('');
    let html = '<p class="dk-ord-es" lang="es">' + esc(cs.item.es) + '</p>' +
      '<p class="dk-case-de" lang="de">' + (done ? '<button type="button" class="dk-speak" data-dk="case-speak" aria-label="Escuchar">' + speakerIcon + '</button>' : '') + caseSentenceHtml() + '</p>';
    if (!done) {
      const g = gaps[at];
      html += '<div class="dk-case-opts" role="group" aria-label="Elige">' + g.options.map((o, i) =>
        '<button type="button" class="dk-ord-chip dk-case-opt" data-dk="case-pick" data-v="' + esc(o) + '" lang="de">' + (g.kind === 'adj' ? '<span class="dk-case-stem">' + esc(g.stem) + '</span>-' : '') + esc(o) + '<kbd>' + (i + 1) + '</kbd></button>').join('') + '</div>' +
        '<p class="dk-ord-keys">' + (g.kind === 'adj' ? 'La terminación del adjetivo' : '¿Qué artículo va?') + ' · teclas 1–' + g.options.length + '</p>';
    } else {
      html += '<div class="dk-sheet-actions"><button type="button" data-dk="case-again">Otra vez más tarde<kbd class="dk-pad-key">Y</kbd></button><span class="dk-grow"></span>' +
        '<button type="button" class="dk-primary" data-dk="case-next">Siguiente <kbd>Intro</kbd></button></div>';
    }
    html += (why ? '<ul class="dk-case-why">' + why + '</ul>' : '');
    if (done) html += '<label class="dk-listen-scope"><input type="checkbox" id="dkCaseAll"' + (cs.scope === 'all' ? ' checked' : '') + '> Incluir frases de tarjetas que aún no he visto</label>';
    body.innerHTML = html;
    if (done && !cs.spoken) { cs.spoken = true; speak(cs.item.de); }
    if (focus || done) {
      const want = done ? body.querySelector('[data-dk="case-next"]') : body.querySelector('.dk-case-opt');
      if (want && (done || padRecently() || !matchMedia('(pointer: coarse)').matches)) want.focus();
    }
  }
  function pickCase(v) {
    if (!cs || !cs.parsed || caseDone()) return;
    resumeIfPaused();
    cs.picks.push(String(v));
    paintCase({ focus: true });
  }
  function onCaseClick(act, b) {
    if (!cs || !cs.item) return false;
    resumeIfPaused();
    if (act === 'case-pick') { pickCase(b.dataset.v); return true; }
    if (act === 'case-speak') { speak(cs.item.de); return true; }
    if (act === 'case-next') { nextCase(); return true; }
    if (act === 'case-again') { cs.queue.splice(Math.min(CASE_AGAIN_GAP, cs.queue.length), 0, cs.item); nextCase(); return true; }
    return false;
  }
  function onCaseKey(e) {
    if (!cs || !cs.item || !cs.parsed || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return false;
    const k = e.key;
    if (caseDone()) {
      if (k === 'r' || k === 'R') { e.preventDefault(); speak(cs.item.de); return true; }
      return false;
    }
    const opts = cs.parsed.gaps[cs.picks.length].options;
    if (/^[1-9]$/.test(k) && Number(k) <= opts.length) { e.preventDefault(); pickCase(opts[Number(k) - 1]); return true; }
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      const chips = [...doc.querySelectorAll('#dkSheetBody .dk-case-opt')];
      const i = chips.indexOf(doc.activeElement);
      const to = chips[i < 0 ? 0 : Math.max(0, Math.min(chips.length - 1, i + (k === 'ArrowLeft' ? -1 : 1)))];
      e.preventDefault(); if (to) to.focus(); return true;
    }
    return false;
  }
  function casePad(btn) {
    padAt = Date.now();
    if (btn === 'back') { closeSheet(); return true; }
    if (btn === 'rb') { if (caseDone()) speak(cs.item.de); return true; }
    if (btn === 'y') { if (caseDone()) onCaseClick('case-again'); return true; }
    return false;
  }
  function setCaseScope(all) {
    if (!cs) return;
    const s = store();
    s.settings.caseScope = all ? 'all' : 'mine';
    s.settings.updatedAt = new Date().toISOString();
    invalidate(); touch();
    cs.scope = s.settings.caseScope;
    cs.queue = shuffle(caseItems(cs.scope).items.filter(x => x.id !== cs.item.id));
  }

  function deckOptions(selected) {
    const m = getModel();
    const decks = [...m.decks.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    return decks.map(d => '<option value="' + esc(d.id) + '"' + (d.id === selected ? ' selected' : '') + '>' + esc(d.name.replace(/::/g, ' › ')) + '</option>').join('') +
      '<option value="__new">＋ Mazo nuevo…</option>';
  }
  let lastDeckForAdd = '';
  function openCardSheet(cardId) {
    const s = store();
    const card = cardId ? s.cards.find(c => c.id === cardId) : null;
    const m = getModel();
    let deckId = card ? card.deckId : (lastDeckForAdd && m.decks.has(lastDeckForAdd) ? lastDeckForAdd : ([...m.decks.keys()][0] || ''));
    const noDecks = !m.decks.size;
    openSheet(card ? 'Editar tarjeta' : 'Nueva tarjeta',
      '<form id="dkCardForm" class="dk-form"' + (card ? ' data-id="' + esc(card.id) + '"' : '') + '>' +
        '<label>Mazo<select name="deck"' + (noDecks ? ' hidden' : '') + '>' + deckOptions(deckId) + '</select></label>' +
        '<input name="newDeck" class="dk-input" placeholder="Nombre del mazo nuevo" maxlength="120"' + (noDecks ? ' value="Alemán"' : ' hidden') + '>' +
        '<label>' + (card && card.kind === 'cloze' ? 'Texto con huecos {{c1::…}}' : 'Anverso') + '<textarea name="front" rows="2" required autofocus>' + esc(card ? card.front : '') + '</textarea></label>' +
        '<label>' + (card && card.kind === 'cloze' ? 'Extra (opcional)' : 'Reverso') + '<textarea name="back" rows="2"' + (card && card.kind === 'cloze' ? '' : ' required') + '>' + esc(card ? card.back : '') + '</textarea></label>' +
        '<details class="dk-more"' + (card && (card.extra || card.hint || card.example || card.more || card.note) ? ' open' : '') + '><summary>Ejemplos, nota y pista</summary>' +
          '<label>Ejemplo (sale en la tarjeta al dar la vuelta)<input name="example" class="dk-input" lang="de" value="' + esc(card ? card.example || '' : '') + '"></label>' +
          '<label>Traducción del ejemplo (para «Escuchar y traducir»)<input name="exampleEs" class="dk-input" lang="es" value="' + esc(card ? card.exampleEs || '' : '') + '"></label>' +
          '<label>Más ejemplos (uno por línea: alemán | español)<textarea name="more" rows="4" lang="de" placeholder="Ich gewöhne mich daran. | Me estoy acostumbrando.">' + esc(card ? card.more || '' : '') + '</textarea></label>' +
          '<label>Nota (caso, separable, registro…)<textarea name="note" rows="2">' + esc(card ? card.note || '' : '') + '</textarea></label>' +
          '<label>Otras notas<textarea name="extra" rows="2">' + esc(card ? card.extra || '' : '') + '</textarea></label>' +
          '<label>Pista<input name="hint" class="dk-input" value="' + esc(card ? card.hint || '' : '') + '"></label></details>' +
        '<label class="dk-check"><input type="checkbox" name="typeIn"' + (K.isTypeCard(card || {}) ? ' checked' : '') + '> Escribir la respuesta (frase)</label>' +
        '<label>Otras respuestas válidas (una por línea)<textarea name="accept" rows="2" lang="de" placeholder="Ich habe heute keine Lust auszugehen.">' + esc(card ? card.accept || '' : '') + '</textarea></label>' +
        '<label>Otras traducciones que valen al escuchar (una por línea: alemán | español)<textarea name="acceptEs" rows="2" lang="es" placeholder="Sie hat fünfzig Euro abgehoben. | Ha sacado 50 euros.">' + esc(card ? card.acceptEs || '' : '') + '</textarea></label>' +
        (card ? '' : '<label class="dk-check"><input type="checkbox" name="reverse"> Crear también la tarjeta al revés</label>') +
        '<div class="dk-sheet-actions">' +
          (card ? '<button type="button" data-dk="card-suspend" data-id="' + esc(card.id) + '">' + (card.suspended ? 'Reactivar' : 'Suspender') + '</button>' +
            '<button type="button" class="dk-danger" data-dk="card-delete" data-id="' + esc(card.id) + '">Borrar</button>' : '') +
          '<span class="dk-grow"></span>' +
          '<button type="submit" class="dk-primary">' + (card ? 'Guardar' : 'Añadir') + '</button>' +
        '</div>' +
        (card ? '' : '<p class="dk-muted dk-small">Se queda abierta para añadir la siguiente.</p>') +
      '</form>');
  }

  function saveCardForm(form) {
    const s = store(), data = new FormData(form), now = Date.now();
    const front = String(data.get('front') || '').trim(), back = String(data.get('back') || '').trim();
    const id = form.dataset.id, existing = id ? s.cards.find(c => c.id === id) : null;
    if (!front || (!back && !(existing && existing.kind === 'cloze'))) { message('Escribe el anverso y el reverso.'); return; }
    let deckId = String(data.get('deck') || '');
    const newDeck = String(data.get('newDeck') || '').trim();
    if (deckId === '__new' || !deckId || !form.elements.deck || form.elements.deck.hidden) {
      if (!newDeck) { message('Ponle nombre al mazo nuevo.'); return; }
      deckId = K.deckIdFor(newDeck);
      const known = s.decks.find(d => d.id === deckId);
      if (!known) s.decks.push({ id: deckId, name: newDeck, createdAt: now });
      else if (known.deletedAt) { delete known.deletedAt; known.updatedAt = now; }
    }
    const extra = String(data.get('extra') || '').trim(), hint = String(data.get('hint') || '').trim();
    const optional = { example: String(data.get('example') || '').trim(), exampleEs: String(data.get('exampleEs') || '').trim(), more: String(data.get('more') || '').trim(), note: String(data.get('note') || '').trim(), accept: String(data.get('accept') || '').trim(), acceptEs: String(data.get('acceptEs') || '').trim() };
    const wantType = !!data.get('typeIn');
    if (existing) {
      Object.assign(existing, { front, back, deckId, updatedAt: now });
      if (extra) existing.extra = extra; else delete existing.extra;
      if (hint) existing.hint = hint; else delete existing.hint;
      // Vaciar es '' (no borrar la clave): la fusión nunca borra un campo por ausencia.
      for (const k of Object.keys(optional)) if (optional[k] || existing[k]) existing[k] = optional[k];
      // Solo se guarda si cambia lo automático (o ya estaba fijado): 1 = sí, 0 = no.
      const auto = K.isTypeCard(Object.assign({}, existing, { typeIn: undefined }));
      if (existing.typeIn !== undefined || wantType !== auto) existing.typeIn = wantType ? 1 : 0;
      invalidate(); touch(); flush();
      if (reviewOpen() && rv.card && rv.card.id === existing.id) rv.card = existing;
      closeSheet();
      toast('Tarjeta guardada');
      return;
    }
    const make = (f, b) => { const c = { id: shortId('k'), deckId, front: f, back: b, createdAt: now }; if (extra) c.extra = extra; if (hint) c.hint = hint; for (const k of Object.keys(optional)) if (optional[k]) c[k] = optional[k]; if (wantType && !K.isTypeCard(Object.assign({}, c, { back: b }))) c.typeIn = 1; const nums = K.clozeNumbers(f); return nums.length ? nums.map(ord => Object.assign({}, c, { id: shortId('k'), kind: 'cloze', ord })) : [c]; };
    const added = make(front, back);
    if (data.get('reverse') && !K.clozeNumbers(front).length) added.push(...make(back, front));
    s.cards.push(...added);
    lastDeckForAdd = deckId;
    invalidate(); touch();
    toast(added.length === 1 ? 'Tarjeta añadida' : plural(added.length, 'tarjeta añadida', 'tarjetas añadidas'));
    openCardSheet(null);
    paint();
  }

  // Importar
  let pendingImport = null;
  function openImport() {
    openSheet('Importar tarjetas',
      '<label class="dk-drop" id="dkDrop"><input type="file" id="dkImportFile" aria-label="Elegir archivo de tarjetas">' +
        '<b>Elegir archivo</b><small>Mazo de Anki (.apkg), texto o CSV (Anki, Quizlet, Excel) o clase en JSON. En el ordenador también puedes soltarlo aquí.</small></label>' +
      '<div class="dk-or"><span>o pega tus tarjetas</span></div>' +
      '<textarea id="dkPaste" class="dk-paste" rows="5" placeholder="der Hund - el perro&#10;die Katze - el gato&#10;laufen; correr"></textarea>' +
      '<div class="dk-row"><input id="dkPasteDeck" class="dk-input" placeholder="Mazo (p. ej. Vocabulario B1)" maxlength="120">' +
        '<button type="button" data-dk="paste-preview">Revisar</button></div>' +
      '<label class="dk-check"><input type="checkbox" id="dkReverse"> Crear también las tarjetas al revés</label>' +
      '<div id="dkImportPreview" class="dk-import-preview" aria-live="polite"></div>' +
      '<details class="dk-more"><summary>Convertir los apuntes de una clase con la IA</summary>' +
        '<p class="dk-muted dk-small">Copia este texto, pégalo en Claude junto con el PDF o la foto de la clase y luego importa el archivo que te devuelva.</p>' +
        '<button type="button" data-dk="copy-prompt">Copiar instrucciones para la IA</button></details>', 'dk-sheet-import');
  }
  async function readImportFile(file) {
    const out = $('dkImportPreview');
    if (!file) return;
    if (file.size > 250 * 1024 * 1024) { message('El archivo es demasiado grande (más de 250 MB).'); return; }
    if (out) out.innerHTML = '<p class="dk-muted">Leyendo ' + esc(file.name) + '…</p>';
    try {
      let parsed;
      if (/\.(apkg|colpkg)$/i.test(file.name)) {
        if (out) out.innerHTML = '<p class="dk-muted">Abriendo el mazo de Anki…</p>';
        parsed = await root.DeutschAnki.parseFile(await file.arrayBuffer());
      } else {
        if (file.size > 20 * 1024 * 1024) throw new Error('Un archivo de texto tan grande no parece de tarjetas.');
        parsed = K.parseText(await file.text(), { filename: file.name });
      }
      showImportPreview(parsed, file.name);
    } catch (e) {
      if (out) out.innerHTML = '<p class="dk-error">' + esc(e.message || String(e)) + '</p>';
    }
  }
  function showImportPreview(parsed, label) {
    const out = $('dkImportPreview');
    if (!out) return;
    const s = store();
    const probe = { decks: s.decks.map(d => Object.assign({}, d)), cards: s.cards.map(c => ({ id: c.id })) };
    const reverse = !!($('dkReverse') && $('dkReverse').checked);
    const result = K.insert(probe, parsed, Date.now(), { reverse });
    pendingImport = { parsed, reverse };
    const total = parsed.decks.reduce((n, d) => n + d.cards.length, 0);
    const sample = parsed.decks[0].cards.slice(0, 3).map(c => '<li><b>' + esc(c.kind === 'cloze' ? K.plainCloze(c.front, c.ord, false) : c.front) + '</b><span>' + esc(c.kind === 'cloze' ? K.plainCloze(c.front, c.ord, true) : c.back) + '</span></li>').join('');
    const withProgress = parsed.decks.reduce((n, d) => n + d.cards.filter(c => c.seed).length, 0);
    // Un archivo puede traer el mismo mazo en varios trozos (orden intercalado).
    const names = [...new Set(parsed.decks.map(d => d.name))];
    out.innerHTML = '<div class="dk-preview-card">' +
      '<p><b>' + plural(result.added, 'tarjeta nueva', 'tarjetas nuevas') + '</b> en ' + plural(names.length, 'mazo', 'mazos') +
        (result.duplicates ? ' · ' + plural(result.duplicates, 'ya estaba', 'ya estaban') : '') + '</p>' +
      '<p class="dk-muted dk-small">' + esc(names.map(n => n.replace(/::/g, ' › ')).slice(0, 6).join(' · ')) + (names.length > 6 ? ' …' : '') + '</p>' +
      (withProgress ? '<p class="dk-muted dk-small">Se conserva tu progreso de Anki en ' + plural(withProgress, 'tarjeta', 'tarjetas') + '.</p>' : '') +
      (parsed.media ? '<p class="dk-muted dk-small">Las imágenes y audios (' + parsed.media + ') no se importan: con 🔊 lo lee la voz alemana del aparato.</p>' : '') +
      (parsed.skipped ? '<p class="dk-muted dk-small">' + plural(parsed.skipped, 'fila sin anverso o reverso se ha saltado', 'filas sin anverso o reverso se han saltado') + '.</p>' : '') +
      (total > 5000 ? '<p class="dk-muted dk-small">Es un mazo grande: guardar tardará un poco más.</p>' : '') +
      '<ul class="dk-sample">' + sample + '</ul>' +
      '<div class="dk-sheet-actions"><button type="button" data-dk="import-cancel">Cancelar</button><span class="dk-grow"></span>' +
      '<button type="button" class="dk-primary" data-dk="import-confirm"' + (result.added ? '' : ' disabled') + '>' + (result.added ? 'Importar ' + plural(result.added, 'tarjeta', 'tarjetas') : 'Nada nuevo que importar') + '</button></div></div>';
  }
  function confirmImport() {
    if (!pendingImport) return;
    const s = store();
    const result = K.insert(s, pendingImport.parsed, Date.now(), { reverse: pendingImport.reverse });
    pendingImport = null;
    invalidate(); touch();
    if (!flush()) return;
    closeSheet();
    toast(result.added ? 'Importadas ' + plural(result.added, 'tarjeta', 'tarjetas') : 'No había tarjetas nuevas');
    message('');
    paint(); refreshEntryPoints();
  }

  // «Ya la sé»: known = fecha; quitarlo pone 0 (la fusión nunca borra un campo por ausencia).
  function setKnown(id, on) {
    const card = store().cards.find(c => c.id === id);
    if (!card) return;
    card.known = on ? Date.now() : 0;
    card.updatedAt = Date.now();
    invalidate(); touch();
    if (on) toastUndo('Tachada: no volverá a salir', () => setKnown(id, false));
  }
  // Eliminar desde el repaso: deletedAt = fecha; «Deshacer» lo pone a 0 (nunca se quita el registro)
  // y vuelve a enseñar esa misma tarjeta.
  function deleteCard(id) {
    const card = store().cards.find(c => c.id === id);
    if (!card) return;
    card.deletedAt = Date.now(); card.updatedAt = Date.now();
    invalidate(); touch(); flush();
    toastUndo('Tarjeta eliminada', () => {
      card.deletedAt = 0; card.updatedAt = Date.now();
      invalidate(); touch(); flush();
      if (reviewOpen() && !sheetOpen() && rv) {
        rv.card = getModel().all.find(c => c.id === id) || null;
        rv.revealed = false; rv.shownAt = Date.now(); rv.pick = 0;
        paintReview();
        return 'keep';
      }
    });
  }
  function toastUndo(text, undo) {
    toast(text);
    const el = $('dkToast');
    if (!el) return;
    const b = doc.createElement('button');
    b.type = 'button'; b.className = 'dk-toast-undo'; b.textContent = 'Deshacer';
    b.addEventListener('click', () => { const kept = undo() === 'keep'; el.classList.remove('is-on'); if (!kept && reviewOpen() && !sheetOpen()) showNext(); paintBrowse(browseQuery); }, { once: true });
    el.appendChild(document.createTextNode(' ')); el.appendChild(b);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('is-on'), 6000);
  }

  // Buscar (y lista de un mazo para tachar las que ya sabes)
  let browseQuery = '', browseDeck = '';
  function openBrowse(query = '', deckId = '') {
    browseDeck = deckId; browseQuery = query;
    const d = deckId && getModel().decks.get(deckId);
    openSheet(d ? d.name.replace(/::/g, ' › ') : 'Buscar tarjetas', '<input type="search" id="dkSearch" class="dk-input" placeholder="' + (d ? 'Buscar en este mazo' : 'Palabra, traducción o mazo') + '" value="' + esc(query) + '"' + (d ? '' : ' autofocus') + '>' +
      (d ? '<p class="dk-muted dk-small">Toca ✓ en las que ya sabes muy bien: quedan tachadas y no saldrán en el repaso.</p>' : '') +
      '<div id="dkBrowseList" class="dk-browse"></div>', 'dk-sheet-tall');
    paintBrowse(query);
  }
  function cardStatus(st, card) {
    if (card.known) return 'Ya la sé';
    if (card.suspended) return 'Suspendida';
    if (!st || st.phase === 'new') return 'Nueva';
    if (st.phase !== 'review') return 'Aprendiendo';
    const days = Math.round((st.due - Date.now()) / K.DAY);
    return days <= 0 ? 'Para hoy' : 'En ' + plural(days, 'día', 'días');
  }
  function paintBrowse(query) {
    const list = $('dkBrowseList');
    if (!list) return;
    browseQuery = query || '';
    const m = getModel();
    const q = String(query || '').trim().toLocaleLowerCase('de');
    const hits = [];
    const deck0 = browseDeck && m.decks.get(browseDeck);
    const inDeck = c => { const d = m.decks.get(c.deckId); return d && (d.id === deck0.id || d.name.startsWith(deck0.name + '::')); };
    const cap = deck0 ? 2000 : 200;
    for (const c of m.all) {
      if (deck0 && !inDeck(c)) continue;
      if (q) {
        const deck = m.decks.get(c.deckId);
        const hay = [c.front, c.back, c.extra, c.example, c.more, c.note, deck ? deck.name : ''].filter(Boolean).join('\n').toLocaleLowerCase('de');
        if (!hay.includes(q)) continue;
      }
      hits.push(c);
      if (hits.length >= cap) break;
    }
    list.innerHTML = '<p class="dk-muted dk-small">' + (hits.length >= cap ? 'Las ' + cap + ' primeras' : plural(hits.length, 'tarjeta', 'tarjetas')) + (q || deck0 ? '' : ' · escribe para buscar') + '</p>' +
      hits.map(c => {
        const deck = m.decks.get(c.deckId);
        return '<div class="dk-hit-row' + (c.known ? ' is-known' : '') + '"><button type="button" class="dk-hit" data-dk="edit-card" data-id="' + esc(c.id) + '"><b>' + esc(c.kind === 'cloze' ? K.plainCloze(c.front, c.ord, false) : c.front) + '</b><span>' + esc(c.kind === 'cloze' ? K.plainCloze(c.front, c.ord, true) : c.back) + '</span><small>' + esc(deck ? deck.name.split('::').pop() : '') + ' · ' + cardStatus(m.states.get(c.id), c) + '</small></button>' +
          '<button type="button" class="dk-known-toggle" data-dk="toggle-known" data-id="' + esc(c.id) + '" aria-pressed="' + (c.known ? 'true' : 'false') + '" aria-label="' + (c.known ? 'Volver a estudiarla' : 'Ya la sé') + '">✓</button></div>';
      }).join('');
  }

  // Estadísticas
  function openStats() {
    const m = getModel(), now = Date.now(), cfg = m.cfg;
    const today = K.todayCounts(m.history, now, cfg);
    const start = K.dayStart(now, cfg);
    const perDay = new Map();
    let reviewAnswers = 0, reviewPass = 0;
    for (const h of m.history) {
      if (h.t < start - 29 * K.DAY) continue;
      const key = K.dayKey(h.t, cfg);
      perDay.set(key, (perDay.get(key) || 0) + 1);
      if (h.from === 'review') { reviewAnswers++; if (h.g > 1) reviewPass++; }
    }
    const days30 = Array.from({ length: 30 }, (_, i) => { const t = K.addDays(start, i - 29, cfg); const key = K.dayKey(t + K.HOUR, cfg); return { key, n: perDay.get(key) || 0 }; });
    const max30 = Math.max(1, ...days30.map(d => d.n));
    const forecast = Array.from({ length: 7 }, () => 0);
    let fresh = 0, learning = 0, young = 0, mature = 0, suspended = 0;
    for (const c of m.all) {
      const st = m.states.get(c.id);
      if (c.known) continue;
      if (c.suspended) { suspended++; continue; }
      if (!st || st.phase === 'new') { fresh++; continue; }
      if (st.phase !== 'review') { learning++; continue; }
      if (st.ivl >= 21) mature++; else young++;
      const d = Math.max(0, Math.floor((K.dayStart(st.due, cfg) - start) / K.DAY));
      if (d < 7) forecast[d]++;
    }
    const maxF = Math.max(1, ...forecast);
    const weekday = i => i === 0 ? 'Hoy' : i === 1 ? 'Mañ.' : new Date(K.addDays(start, i, cfg)).toLocaleDateString('es-ES', { weekday: 'short' }).replace('.', '');
    const pct = (a, b) => b ? Math.round(a / b * 100) + ' %' : '—';
    openSheet('Estadísticas',
      '<div class="dk-stat-grid">' +
        '<div><span>Hoy</span><b>' + today.total + '</b><small>respuestas</small></div>' +
        '<div><span>Acierto hoy</span><b>' + pct(today.total - today.again, today.total) + '</b><small>a la primera</small></div>' +
        '<div><span>Tiempo hoy</span><b>' + Math.round(todaySeconds() / 60) + ' min</b><small>con el taxímetro</small></div>' +
        '<div><span>Retención</span><b>' + pct(reviewPass, reviewAnswers) + '</b><small>repasos, 30 días</small></div>' +
      '</div>' +
      '<h3 class="dk-h3">Próximos 7 días</h3><div class="dk-bars">' + forecast.map((n, i) => '<div class="dk-bar"><i style="height:' + Math.round(n / maxF * 100) + '%"></i><b>' + n + '</b><span>' + weekday(i) + '</span></div>').join('') + '</div>' +
      '<h3 class="dk-h3">Últimos 30 días</h3><div class="dk-heat">' + days30.map(d => '<i title="' + d.key + ': ' + d.n + '" style="--v:' + (d.n ? 0.25 + 0.75 * d.n / max30 : 0) + '"></i>').join('') + '</div>' +
      '<h3 class="dk-h3">Tus tarjetas</h3><div class="dk-split">' +
        [['Nuevas', fresh, 'n'], ['Aprend.', learning, 'l'], ['Jóvenes', young, 'r'], ['Maduras', mature, 'm'], ['Suspendidas', suspended, 's']].map(([l, n, k]) => '<div class="dk-split-' + k + '"><b>' + n + '</b><span>' + l + '</span></div>').join('') +
      '</div><p class="dk-muted dk-small">Maduras: se repasan cada 21 días o más.</p>');
  }

  // Ajustes
  function openSettings() {
    const s = store().settings, cfg = getModel().cfg;
    const base = K.config(Object.assign({}, s, { extraNew: null }));
    openSheet('Ajustes de alemán',
      '<form id="dkSettingsForm" class="dk-form">' +
        '<label>Tarjetas nuevas al día<input class="dk-input" type="number" name="newPerDay" min="0" max="9999" value="' + base.newPerDay + '"></label>' +
        '<label>Repasos máximos al día<input class="dk-input" type="number" name="reviewsPerDay" min="0" max="9999" value="' + base.reviewsPerDay + '"></label>' +
        '<label>Leer en voz alta al mostrar<select name="autoSpeak">' +
          [['', 'No'], ['front', 'El anverso'], ['back', 'El reverso']].map(([v, l]) => '<option value="' + v + '"' + ((s.autoSpeak || '') === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
        '<label class="dk-check"><input type="checkbox" name="typeAll"' + (typeAllOn() ? ' checked' : '') + '> Escribir la respuesta en todas las tarjetas (opcional; corrige el género der/die/das)</label>' +
        (cfg.newPerDay !== base.newPerDay ? '<p class="dk-muted dk-small">Hoy: ' + cfg.newPerDay + ' nuevas (has pedido más).</p>' : '') +
        '<div class="dk-sheet-actions"><button type="button" data-dk="export-all">Exportar todo (.txt para Anki)</button><span class="dk-grow"></span><button type="submit" class="dk-primary">Guardar</button></div>' +
      '</form>' +
      '<p class="dk-muted dk-small">Atajos en el ordenador: Espacio da la vuelta y marca «Bien» (o la sugerida si escribiste), 1–4 valoran, W activa o quita escribir la respuesta, Z deshace, E edita, R lee en voz alta, Esc cierra.</p>');
  }

  // Menú de un mazo
  function openDeckMenu(deckId) {
    const m = getModel(), d = m.decks.get(deckId);
    if (!d) return;
    const n = m.all.filter(c => c.deckId === deckId).length;
    openSheet(d.name.replace(/::/g, ' › '),
      '<form id="dkDeckForm" class="dk-form" data-id="' + esc(d.id) + '"><label>Nombre<input class="dk-input" name="name" value="' + esc(d.name) + '" maxlength="120" required></label>' +
        '<p class="dk-muted dk-small">Usa «::» para meterlo dentro de otro mazo (por ejemplo «Alemán::Verbos»).</p>' +
        '<div class="dk-sheet-actions"><button type="button" data-dk="deck-list" data-id="' + esc(d.id) + '">Lista · tachar las que sé</button><button type="button" data-dk="deck-add" data-id="' + esc(d.id) + '">＋ Tarjeta</button><button type="button" data-dk="deck-export" data-id="' + esc(d.id) + '">Exportar</button>' +
        '<button type="button" class="dk-danger" data-dk="deck-delete" data-id="' + esc(d.id) + '">Borrar mazo</button><span class="dk-grow"></span><button type="submit" class="dk-primary">Guardar</button></div>' +
        '<p class="dk-muted dk-small">' + plural(n, 'tarjeta', 'tarjetas') + '.</p></form>');
  }

  function download(name, text, type = 'text/plain;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = doc.createElement('a');
    a.href = url; a.download = name; doc.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function onSheetClick(e) {
    const b = e.target.closest('[data-dk]');
    if (e.target.id === 'dkSheet') { if (!(wk && wk.player)) closeSheet(); return; } // paseando, un roce en el fondo no la cierra
    if (!b) return;
    const act = b.dataset.dk, id = b.dataset.id;
    if (act === 'speak-text') return speak(b.dataset.text);
    if (act.startsWith('walk-')) return onWalkClick(act, b);
    if (act.startsWith('listen-') && onListenClick(act)) return;
    if (act.startsWith('order-') && onOrderClick(act, b)) return;
    if (act.startsWith('case-') && onCaseClick(act, b)) return;
    if (act === 'sheet-close' || act === 'import-cancel') { if (act === 'import-cancel') { pendingImport = null; const out = $('dkImportPreview'); if (out) out.innerHTML = ''; return; } return closeSheet(); }
    if (act === 'paste-preview') {
      const text = ($('dkPaste') || {}).value || '';
      const out = $('dkImportPreview');
      try { showImportPreview(K.parseText(text, { deckName: (($('dkPasteDeck') || {}).value || '').trim() || 'Mis tarjetas' }), 'pegado'); }
      catch (err) { if (out) out.innerHTML = '<p class="dk-error">' + esc(err.message) + '</p>'; }
      return;
    }
    if (act === 'import-confirm') return confirmImport();
    if (act === 'copy-prompt') {
      const text = I && I.AI_PROMPT ? I.AI_PROMPT : '';
      (root.navigator.clipboard ? root.navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast('Copiado. Pégalo en Claude junto con tu clase.'), () => { download('instrucciones-ia.txt', text); });
      return;
    }
    if (act === 'edit-card') return openCardSheet(id);
    if (act === 'card-suspend' || act === 'card-delete') {
      const card = store().cards.find(c => c.id === id);
      if (!card) return;
      if (act === 'card-delete' && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Sí, borrar'; return; }
      if (act === 'card-suspend') { if (card.suspended) delete card.suspended; else card.suspended = true; }
      else card.deletedAt = Date.now();
      card.updatedAt = Date.now();
      invalidate(); touch(); flush();
      if (reviewOpen() && rv.card && rv.card.id === id) { closeSheet(); showNext(); }
      else closeSheet();
      toast(act === 'card-delete' ? 'Tarjeta borrada' : card.suspended ? 'Tarjeta suspendida' : 'Tarjeta reactivada');
      return;
    }
    if (act === 'export-all') { download('aleman-tarjetas.txt', K.exportText(store())); return; }
    if (act === 'deck-export') { const d = store().decks.find(x => x.id === id); download((d ? d.name.replace(/[^\wäöüÄÖÜß -]+/g, '_') : 'mazo') + '.txt', K.exportText(store(), [id])); return; }
    if (act === 'deck-add') { lastDeckForAdd = id; return openCardSheet(null); }
    if (act === 'deck-list') return openBrowse('', id);
    if (act === 'toggle-known') {
      const card = store().cards.find(c => c.id === id);
      if (!card) return;
      setKnown(id, !card.known);
      flush();
      paintBrowse(browseQuery);
      return;
    }
    if (act === 'deck-delete') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Sí, borrar el mazo y sus tarjetas'; return; }
      const d = store().decks.find(x => x.id === id);
      if (d) { d.deletedAt = Date.now(); d.updatedAt = Date.now(); }
      invalidate(); touch(); flush(); closeSheet(); toast('Mazo borrado'); return;
    }
  }
  function onSheetSubmit(e) {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'dkCardForm') return saveCardForm(f);
    if (f.id === 'dkListenForm') return checkListen();
    if (f.id === 'dkSettingsForm') {
      const s = store(), data = new FormData(f);
      for (const k of ['newPerDay', 'reviewsPerDay']) { const n = Math.round(Number(data.get(k))); if (Number.isFinite(n) && n >= 0) s.settings[k] = Math.min(9999, n); }
      const speakMode = String(data.get('autoSpeak') || '');
      if (speakMode) s.settings.autoSpeak = speakMode; else delete s.settings.autoSpeak;
      s.settings.typeAll = data.get('typeAll') ? 1 : 0;
      s.settings.updatedAt = new Date().toISOString();
      invalidate(); touch(); flush(); closeSheet(); toast('Ajustes guardados'); return;
    }
    if (f.id === 'dkDeckForm') {
      const d = store().decks.find(x => x.id === f.dataset.id), name = String(new FormData(f).get('name') || '').trim();
      if (d && name) { d.name = name; d.updatedAt = Date.now(); invalidate(); touch(); flush(); }
      closeSheet(); return;
    }
  }
  function onSheetInput(e) {
    if (e.target.id === 'dkSearch') paintBrowse(e.target.value);
    if (e.target.id === 'dkListenHeard' || e.target.id === 'dkListenAnswer') listenTypedAt = Date.now();
    lastInteraction = Date.now();
  }
  function onSheetChange(e) {
    if (e.target.id === 'dkImportFile' && e.target.files[0]) readImportFile(e.target.files[0]);
    if (e.target.name === 'deck' && e.target.form && e.target.form.id === 'dkCardForm') {
      const input = e.target.form.elements.newDeck;
      input.hidden = e.target.value !== '__new';
      if (!input.hidden) input.focus();
    }
    if (e.target.id === 'dkReverse' && pendingImport) showImportPreview(pendingImport.parsed);
    if (e.target.id === 'dkListenAll') setListenScope(e.target.checked);
    if (e.target.id === 'dkOrderAll') setOrderScope(e.target.checked);
    if (e.target.id === 'dkCaseAll') setCaseScope(e.target.checked);
  }

  // ---------- Pantalla de Alemán ----------
  function hucha() {
    let goal = null, progress = null;
    try { goal = P && P.activeGoal ? P.activeGoal(db) : null; progress = goal && P.goalProgressForDb ? P.goalProgressForDb(db, goal.id) : null; } catch (e) { goal = null; }
    return '<button type="button" class="dk-side-card" data-dk="premios"><span class="dk-eyebrow">Hucha compartida</span><b>' + esc(goal ? goal.name : 'Sin objetivo de compra') + '</b>' +
      '<small>' + (goal && progress ? euro(progress.amount) + ' de ' + euro(goal.amount) + ' · alemán y piano llenan la misma hucha' : 'Crea un objetivo en Premios') + '</small></button>';
  }
  function freePanel(s) {
    const running = s.status === 'running' && ownsLock;
    return '<section class="dk-free"><span class="dk-eyebrow">Estudio libre</span><h2>' + (running ? 'Contando tiempo' : 'En pausa') + '</h2>' +
      '<strong class="dk-free-clock" id="dkFreeClock">' + clock(s.segments.reduce((n, x) => n + x.seconds, 0)) + '</strong>' +
      '<p class="dk-muted">Fichas, escuchar, hablar… el tiempo también llena la hucha.</p>' +
      '<div class="dk-row"><button type="button" data-dk="' + (running ? 'free-pause' : 'free-resume') + '">' + (running ? 'Pausar' : 'Continuar') + '</button>' +
      '<button type="button" class="dk-primary" data-dk="free-finish">Terminar</button></div></section>';
  }
  function paint() {
    const view = $('view-deutsch');
    if (!view) return;
    const content = $('germanContent');
    if (!content) return;
    const m = getModel();
    const all = countsFor(m, null);
    const due = dueTotal(all.counts);
    const more = due ? 0 : newLeft(m);
    const secs = todaySeconds(), mins = Math.floor(secs / 60);
    let streak = 0;
    try { streak = R.streakStats(study().sessions, R.dayKey()).current; } catch (e) {}
    const s = current();
    const rows = deckRows(m);
    const hero = s && s.mode === 'free' ? freePanel(s) :
      '<section class="dk-hero">' +
        '<div class="dk-hero-copy"><span class="dk-eyebrow">' + (m.all.length ? 'Para hoy' : 'Empieza aquí') + '</span>' +
          '<h2>' + (m.all.length ? (due ? plural(due, 'tarjeta', 'tarjetas') : 'Estás al día') : 'Tus tarjetas de alemán') + '</h2>' +
          '<p class="dk-counts dk-counts-big">' + (m.all.length ? countsHtml(all.counts, null, m) : '') + '</p>' +
          (m.all.length ? '' : '<p class="dk-muted">Importa tus mazos de Anki o crea tarjetas. El repaso espaciado decide qué toca cada día.</p>') + '</div>' +
        (m.all.length
          ? (due ? '<button type="button" class="dk-primary dk-start" data-dk="review">Repasar</button>'
            : more ? '<button type="button" class="dk-primary dk-start" data-dk="study-more">Estudiar un poco más · ' + plural(Math.min(MORE_NEW, more), 'nueva', 'nuevas') + '</button>'
            : '<button type="button" class="dk-primary dk-start" data-dk="review" disabled>Al día ✓</button>')
          : '<button type="button" class="dk-primary dk-start" data-dk="import">Importar tarjetas</button>') +
        '<div class="dk-today"><div class="dk-meter" role="img" aria-label="' + mins + ' de 15 minutos hoy"><i style="width:' + Math.min(100, Math.round(secs / MIN_S * 100)) + '%"></i></div>' +
          '<span>Hoy ' + mins + ' min de ' + (MIN_S / 60) + (secs >= MIN_S ? ' ✓' : '') + ' · ' + plural(all.today.total, 'respuesta', 'respuestas') + (streak ? ' · racha de ' + plural(streak, 'día', 'días') : '') + '</span></div>' +
      '</section>';
    const decks = rows.length ? '<section class="dk-decks" aria-label="Mazos"><h2 class="dk-h2">Mazos</h2>' + rows.map(r => {
      const c = countsFor(m, r.deckIds).counts;
      return '<div class="dk-deck" style="--depth:' + r.depth + '">' +
        '<button type="button" class="dk-deck-main" data-dk="review" data-id="' + esc(r.path) + '"><span class="dk-deck-name">' + esc(r.label) + '</span>' +
        '<span class="dk-counts">' + countsHtml(c, null, m) + '</span></button>' +
        (r.deck ? '<button type="button" class="dk-deck-more" data-dk="deck-menu" data-id="' + esc(r.deck.id) + '" aria-label="Opciones de ' + esc(r.label) + '">⋯</button>' : '<span class="dk-deck-more" aria-hidden="true"></span>') + '</div>';
    }).join('') + '</section>' : '';
    content.innerHTML = hero +
      '<nav class="dk-tools" aria-label="Herramientas">' +
        '<button type="button" data-dk="add"><span aria-hidden="true">＋</span>Tarjeta</button>' +
        '<button type="button" data-dk="import"><span aria-hidden="true">⇣</span>Importar</button>' +
        '<button type="button" data-dk="browse"><span aria-hidden="true">⌕</span>Buscar</button>' +
        '<button type="button" data-dk="stats"><span aria-hidden="true">▦</span>Progreso</button>' +
        '<button type="button" data-dk="settings"><span aria-hidden="true">⚙</span>Ajustes</button>' +
      '</nav>' + (m.all.length && W ? '<button type="button" class="dk-side-card dk-walk-entry" data-dk="walk"><b>Escuchar paseando</b><small>Tus tarjetas de oído, con los cascos y el móvil guardado.</small></button>' : '') + noiseHtml('bn-deutsch') + decks +
      '<div class="dk-side">' + (m.all.length ? '<button type="button" class="dk-side-card dk-listen-entry" data-dk="listen"><span class="dk-eyebrow">Escuchar y traducir</span><b>¿Qué significa?</b><small>Oyes una frase de tus ejemplos, la escribes en alemán y dices qué significa.</small></button>' +
        '<button type="button" class="dk-side-card dk-order-entry" data-dk="order"><span class="dk-eyebrow">Ordenar la frase</span><b>¿Dónde va el verbo?</b><small>Las palabras de una de tus frases, desordenadas: ponlas en orden.</small></button>' +
        '<button type="button" class="dk-side-card dk-case-entry" data-dk="cases"><span class="dk-eyebrow">El artículo y el caso</span><b>¿der, den o dem?</b><small>En tus frases faltan los artículos: elige y mira por qué.</small></button>' : '') + (s && s.mode === 'free' ? '' :
        '<button type="button" class="dk-side-card" data-dk="free"><span class="dk-eyebrow">Estudio libre</span><b>Fuera de las tarjetas</b><small>Fichas, escuchar o hablar: el tiempo también cuenta.</small></button>') +
        hucha() + '</div>';
  }

  function onViewClick(e) {
    const b = e.target.closest('[data-dk]');
    if (!b) return;
    lastInteraction = Date.now();
    const act = b.dataset.dk, id = b.dataset.id;
    if (act === 'home') return root.showView('session');
    if (act === 'review') return openReview(id || null);
    if (act === 'study-more') return studyMore();
    if (act === 'import') return openImport();
    if (act === 'add') return openCardSheet(null);
    if (act === 'browse') return openBrowse('');
    if (act === 'stats') return openStats();
    if (act === 'listen') return openListen();
    if (act === 'walk') return openWalk();
    if (act === 'order') return openOrder();
    if (act === 'cases') return openCases();
    if (act === 'settings') return openSettings();
    if (act === 'deck-menu') return openDeckMenu(id);
    if (act === 'premios') { if (typeof root.openPremios === 'function') root.openPremios(); return; }
    if (act === 'free') return ensureSession('free').then(ok => { if (!ok) message('Hay una sesión de alemán abierta en otra pestaña.'); paint(); });
    if (act === 'free-pause') { pause(); flush(); paint(); return; }
    if (act === 'free-resume') return ensureSession('free').then(() => paint());
    if (act === 'free-finish') return finishFromView().then(() => paint());
    if (act === 'retry') { dirty = true; if (flush()) message(''); }
  }

  // Ruido marrón de fondo (brown-noise.js): independiente del repaso y de la sesión.
  function noiseHtml(cls) {
    try { return root.BrownNoise ? root.BrownNoise.html(cls) : ''; } catch (e) { return ''; }
  }

  // ---------- Acceso desde Hoy ----------
  function summary() {
    const m = getModel();
    if (!m.all.length) return { cards: 0, due: 0, more: 0, counts: { new: 0, learn: 0, review: 0 } };
    const c = countsFor(m, null).counts, due = dueTotal(c);
    return { cards: m.all.length, due, more: due ? 0 : Math.min(MORE_NEW, newLeft(m)), counts: c };
  }
  // Ficha de Alemán en Hoy: la acción principal a un toque (Repasar, o «Estudiar un poco más»
  // cuando ya no toca nada y quedan nuevas) y, debajo, los otros caminos (en iPad y escritorio).
  function hoyCardHtml() {
    let sm;
    try { sm = summary(); } catch (e) { return ''; }
    const mins = Math.floor(todaySeconds() / 60);
    const free = (current() || {}).mode === 'free';
    const title = !sm.cards ? 'Importa tus tarjetas' : sm.due ? plural(sm.due, 'tarjeta', 'tarjetas') : 'Al día ✓';
    const detail = !sm.cards ? 'Mazos de Anki, CSV o tus clases' :
      [sm.due ? 'para hoy' : '', sm.counts.new ? plural(sm.counts.new, 'nueva', 'nuevas') : '', sm.counts.review ? plural(sm.counts.review, 'repaso', 'repasos') : '',
        !sm.due && sm.more ? 'quedan nuevas si te apetece' : '', mins ? 'hoy ' + mins + ' min' : ''].filter(Boolean).join(' · ') || 'Hoy no queda nada';
    const act = sm.due ? 'review()' : sm.more ? 'studyMore()' : 'open()';
    const go = sm.due ? 'Repasar' : sm.more ? 'Estudiar más' : 'Abrir';
    return '<section class="mv2-card dk-hoy' + (sm.due ? ' has-due' : sm.more ? ' has-more' : '') + '">' +
      '<button type="button" class="dk-hoy-main" onclick="GermanStudy.' + act + '" aria-label="Alemán: ' + esc(title) + ' · ' + go + '">' +
        '<span class="dk-hoy-ico" aria-hidden="true">Ä</span>' +
        '<span class="dk-hoy-copy"><small>Alemán</small><b>' + esc(title) + '</b><span>' + esc(detail) + '</span></span>' +
        '<span class="dk-hoy-go">' + go + '</span>' +
      '</button>' +
      (sm.cards ? '<div class="dk-hoy-more">' +
        '<button type="button" onclick="GermanStudy.walk()">Escuchar paseando</button>' +
                '<button type="button" onclick="GermanStudy.listen()">Escuchar y traducir</button>' +
        '<button type="button" onclick="GermanStudy.order()">Ordenar frases</button>' +
        '<button type="button" onclick="GermanStudy.cases()">der, den o dem</button>' +
        '<button type="button" onclick="GermanStudy.free()">' + (free ? 'Estudio libre en marcha' : 'Estudio libre') + '</button>' +
        '<button type="button" onclick="GermanStudy.open()">Mazos ›</button>' +
      '</div>' : '') +
      noiseHtml('bn-hoy') +
      '</section>';
  }
  function refreshEntryPoints() {
    let sm;
    try { sm = summary(); } catch (e) { return; }
    doc.querySelectorAll('[data-dk-due]').forEach(el => { el.textContent = !sm.cards ? 'Tarjetas tipo Anki' : sm.due ? plural(sm.due, 'tarjeta', 'tarjetas') + ' para hoy' : 'Al día ✓'; });
    if (root.MobileV2 && typeof root.MobileV2.renderHoy === 'function' && doc.body.dataset.view === 'session') try { root.MobileV2.renderHoy(); } catch (e) {}
  }

  // ---------- Arranque ----------
  function init() {
    const view = $('view-deutsch');
    if (!view) return;
    const pending = study().sessions.filter(s => s.deviceId === deviceId && !s.endedAt).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    activeId = pending[0] ? pending[0].id : null;
    // Una sesión de repaso que quedó abierta (cierre brusco) se cierra con lo ya contado.
    const left = current();
    if (left && left.mode !== 'free') { left.status = 'paused'; }
    // La cabecera de la app ya dice «Alemán» (móvil, iPad y escritorio).
    view.innerHTML = '<div id="germanError" class="dk-error-bar" role="status" hidden></div>' +
      '<div id="germanContent" class="dk-content"></div>';
    view.addEventListener('click', onViewClick);
    view.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
    view.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) { e.preventDefault(); openImport(); readImportFile(f); } });
    doc.addEventListener('keydown', onKey);
    ['pointerdown', 'keydown'].forEach(type => doc.addEventListener(type, () => { if (reviewOpen() || doc.body.dataset.view === 'deutsch') lastInteraction = Date.now(); }, { passive: true, capture: true }));
    root.addEventListener('app:viewchange', e => {
      const name = e.detail && e.detail.name;
      if (name === 'deutsch') paint();
      else if (!reviewOpen() && !wk) { const s = current(); if (s && s.mode !== 'free') pause(); }
      if (name === 'session') refreshEntryPoints();
    });
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) { advance(); const s = current(); if (s && s.mode !== 'free' && !(s.mode === 'walk' && walking())) pause(); flush(); }
      else { lastTick = Date.now(); if (wk) paintWalk(); }
    });
    root.addEventListener('pagehide', () => { try { advance(); const s = current(); if (s && s.mode !== 'free') pause(); flush(); } catch (e) {} unlock(); });
    root.addEventListener('storage', e => { if (e.key === 'alberto_piano_v2' && !ownsLock) { invalidate(); if (doc.body.dataset.view === 'deutsch' && !reviewOpen()) paint(); } });
    // Antes de sincronizar con la nube, lo pendiente se guarda (app.js llama a flushSaveDataSoon).
    const originalFlush = root.flushSaveDataSoon;
    if (typeof originalFlush === 'function') root.flushSaveDataSoon = function() { if (dirty && !typingDelay()) flush(); return originalFlush.apply(this, arguments); };
    setInterval(() => {
      try {
        advance();
        const s = current();
        if (s && s.mode === 'free' && doc.body.dataset.view === 'deutsch') { const el = $('dkFreeClock'); if (el) el.textContent = clock(s.segments.reduce((n, x) => n + x.seconds, 0)); }
      } catch (e) { message(e.message); }
    }, 1000);
    paint();
    refreshEntryPoints();
    setInterval(refreshEntryPoints, 60000);
  }
  function openGoalManager() { if (typeof root.openPremios === 'function') root.openPremios(); }

  root.GermanStudy = {
    hasActiveSession: () => Boolean(current()),
    open: () => root.showView('deutsch'),
    review: deckKey => openReview(deckKey || null),
    listen: () => { root.showView('deutsch'); return openListen(); },
    walk: () => { root.showView('deutsch'); return openWalk(); },
    order: () => { root.showView('deutsch'); return openOrder(); },
    cases: () => { root.showView('deutsch'); return openCases(); },
    typingDelay,
    studyMore: () => studyMore(),
    free: () => { root.showView('deutsch'); return ensureSession('free').then(ok => { if (!ok) message('Hay una sesión de alemán abierta en otra pestaña.'); paint(); }); },
    openImport: () => { root.showView('deutsch'); openImport(); },
    openGoalManager,
    refreshMoney: () => { if (!reviewOpen() && !sheetOpen()) paint(); },
    summary, hoyCardHtml, padAction,
    _debug: { getModel, flush, isDirty: () => dirty, store, speak },
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(window);
