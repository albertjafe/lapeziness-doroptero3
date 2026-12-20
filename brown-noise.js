/* Ruido marrón de fondo para estudiar (alemán, lectura…; no para el piano).
   Un interruptor y un volumen, nada más: no depende del repaso, del cronómetro
   ni de la sesión de alemán, y no cuenta ni guarda tiempo. Sigue sonando al
   cambiar de pantalla hasta que se apaga.

   Sonido: ruido marrón (paseo aleatorio con fuga = ruido blanco integrado,
   cae 6 dB por octava: grave, sin el siseo del blanco) generado una vez en un
   búfer estéreo de 24 s que se repite. Para que la vuelta no se oiga, los
   primeros segundos del búfer se funden con lo que vendría justo después del
   final (`seamlessLoop`). Canales independientes: en auriculares suena amplio.

   AudioContext propio (no el de los tonos del cronómetro): encenderlo o
   apagarlo no toca nada más. Al apagar se funde y se suspende el contexto
   (sin gasto de batería). En iPhone/iPad, mientras suena, pide la sesión de
   audio «playback» para que se oiga aunque el interruptor de silencio esté
   puesto; al apagar la devuelve como estaba.

   Volumen recordado por aparato (localStorage), no en la nube: cada aparato
   suena distinto. Encendido no se recuerda (los navegadores no dejan sonar
   sin un toque). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) root.BrownNoise = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const STORE_KEY = 'alberto_brown_noise_v1';
  const LOOP_S = 24;
  const FADE_S = 3;          // fundido de la vuelta del búfer
  const RAMP_S = 0.6;        // fundido al encender/apagar
  const DEFAULT_VOL = 35;    // 0–100
  // Mientras habla la voz alemana («Escuchar», 🔊) el ruido baja, como hace el
  // móvil con la música cuando habla el GPS, y luego vuelve con un fundido.
  const DUCK = 0.18;         // ≈ −15 dB: se sigue oyendo, pero no tapa la voz
  const DUCK_DOWN_S = 0.25;  // bajada rápida, antes de que empiece la voz
  const DUCK_UP_S = 1.2;     // vuelta suave
  const DUCK_UP_DELAY_MS = 350; // pausa tras la última palabra (frases seguidas)

  // ---------- Generación (pura) ----------
  // Paseo aleatorio con fuga: x += 0,02·blanco; x /= 1,02. La fuga lo mantiene
  // centrado (sin deriva de continua) y el ×3,5 lo deja cerca de ±1.
  function brownSamples(n, rand) {
    const r = rand || Math.random;
    const out = new Float32Array(n);
    let x = 0;
    for (let i = 0; i < n; i++) {
      x = (x + 0.02 * (r() * 2 - 1)) / 1.02;
      out[i] = x * 3.5;
    }
    return out;
  }

  // Devuelve `len` muestras que se pueden repetir sin salto: se generan
  // len + fade y el principio se funde (potencia constante) con la cola que
  // seguiría al final, así la muestra que sigue a la última es la siguiente
  // del mismo paseo.
  function seamlessLoop(len, fade, rand) {
    const g = brownSamples(len + fade, rand);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) out[i] = g[i];
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      out[i] = g[i] * Math.sin(t * Math.PI / 2) + g[len + i] * Math.cos(t * Math.PI / 2);
    }
    return out;
  }

  // Curva de volumen: el oído es logarítmico; v² da un deslizador que se
  // reparte bien. El máximo se queda en 0,5: el ruido marrón es denso.
  function gainFor(vol) {
    const v = Math.max(0, Math.min(100, Number(vol) || 0)) / 100;
    return 0.5 * v * v;
  }

  // ---------- Estado ----------
  const doc = root && root.document;
  let ctx = null, gainNode = null, source = null, buffer = null;
  let on = false;
  let vol = loadVol();
  let prevSessionType = null;
  let stopTimer = null;
  let ducked = false, unduckTimer = null;
  const target = () => gainFor(vol) * (ducked ? DUCK : 1);

  function loadVol() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(STORE_KEY);
      const v = raw ? JSON.parse(raw).vol : null;
      if (typeof v === 'number' && v >= 0 && v <= 100) return v;
    } catch (e) {}
    return DEFAULT_VOL;
  }
  function saveVol() {
    try { root.localStorage && root.localStorage.setItem(STORE_KEY, JSON.stringify({ vol })); } catch (e) {}
  }

  function ensureGraph() {
    if (!ctx || ctx.state === 'closed') {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      gainNode = ctx.createGain();
      gainNode.gain.value = 0;
      gainNode.connect(ctx.destination);
      buffer = null; source = null;
    }
    if (!buffer) {
      const len = Math.round(ctx.sampleRate * LOOP_S), fade = Math.round(ctx.sampleRate * FADE_S);
      buffer = ctx.createBuffer(2, len, ctx.sampleRate);
      buffer.getChannelData(0).set(seamlessLoop(len, fade));
      buffer.getChannelData(1).set(seamlessLoop(len, fade));
    }
    if (!source) {
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gainNode);
      // Empieza en un punto al azar: cada vez suena distinto.
      source.start(0, Math.random() * LOOP_S);
    }
    return true;
  }

  function setAudioSession(playing) {
    const s = root.navigator && root.navigator.audioSession;
    if (!s || typeof s.type !== 'string') return;
    try {
      if (playing) { if (prevSessionType === null) prevSessionType = s.type; s.type = 'playback'; }
      else if (prevSessionType !== null) { s.type = prevSessionType; prevSessionType = null; }
    } catch (e) {}
  }

  function ramp(to, secs) {
    if (!ctx || !gainNode) return;
    const now = ctx.currentTime, g = gainNode.gain;
    try {
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(to, now + (secs || RAMP_S));
    } catch (e) { g.value = to; }
  }

  // Bajar mientras habla la voz. Varias llamadas seguidas no acumulan nada.
  function duck() {
    clearTimeout(unduckTimer); unduckTimer = null;
    if (ducked) return;
    ducked = true;
    if (on) ramp(target(), DUCK_DOWN_S);
  }
  // Volver al volumen elegido, con un fundido, tras una pausa corta (si llega
  // otra frase enseguida, no sube y baja entre medias).
  function unduck(now) {
    if (!ducked) return;
    clearTimeout(unduckTimer);
    const up = () => { unduckTimer = null; ducked = false; if (on) ramp(target(), DUCK_UP_S); };
    if (now) up(); else unduckTimer = setTimeout(up, DUCK_UP_DELAY_MS);
  }

  function start() {
    clearTimeout(stopTimer); stopTimer = null;
    setAudioSession(true);
    if (!ensureGraph()) { setAudioSession(false); return false; }
    on = true;
    const go = () => ramp(target());
    if (ctx.state !== 'running') ctx.resume().then(go, go); else go();
    sync();
    return true;
  }

  function stop() {
    on = false;
    ramp(0);
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => {
      stopTimer = null;
      if (on || !ctx) return;
      try { ctx.suspend(); } catch (e) {}
      setAudioSession(false);
    }, RAMP_S * 1000 + 100);
    sync();
  }

  function toggle() { return on ? (stop(), false) : start(); }

  function setVolume(v) {
    vol = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    saveVol();
    if (on && ctx && gainNode) {
      const now = ctx.currentTime;
      try { gainNode.gain.cancelScheduledValues(now); gainNode.gain.setTargetAtTime(target(), now, 0.05); } catch (e) { gainNode.gain.value = target(); }
    }
    sync();
  }

  // ---------- Interfaz ----------
  // Marcado sin estado (Hoy compara el HTML para no repintar): el estado se
  // aplica justo después con `sync`.
  function html(extraClass) {
    if (doc && typeof queueMicrotask === 'function') queueMicrotask(sync);
    return '<div class="bn' + (extraClass ? ' ' + extraClass : '') + '" data-bn>' +
      '<button type="button" class="bn-toggle" data-bn-act="toggle" aria-pressed="false">' +
        '<span class="bn-switch" aria-hidden="true"><i></i></span>' +
        '<span class="bn-label">Ruido marrón</span>' +
      '</button>' +
      '<input type="range" class="bn-vol" min="0" max="100" step="1" value="' + DEFAULT_VOL + '" aria-label="Volumen del ruido marrón">' +
    '</div>';
  }

  function sync() {
    if (!doc) return;
    doc.querySelectorAll('[data-bn]').forEach(el => {
      el.classList.toggle('is-on', on);
      const b = el.querySelector('.bn-toggle');
      if (b) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.title = on ? 'Apagar el ruido marrón' : 'Encender el ruido marrón'; }
      const r = el.querySelector('.bn-vol');
      if (r && doc.activeElement !== r && Number(r.value) !== vol) r.value = String(vol);
      if (r) r.style.setProperty('--bn-p', vol + '%');
    });
  }

  if (doc) {
    doc.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-bn-act="toggle"]');
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      toggle();
    }, true);
    doc.addEventListener('input', e => {
      if (e.target && e.target.classList && e.target.classList.contains('bn-vol')) setVolume(e.target.value);
    });
    // iOS suspende el audio en segundo plano: al volver, si estaba encendido, sigue.
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState === 'visible' && on && ctx && ctx.state !== 'running') {
        ctx.resume().then(() => ramp(target()), () => {});
      }
    });
  }

  return {
    STORE_KEY, LOOP_S, DEFAULT_VOL, DUCK,
    brownSamples, seamlessLoop, gainFor,
    html, sync, start, stop, toggle, setVolume, duck, unduck,
    isOn: () => on, volume: () => vol, isDucked: () => ducked,
    level: () => (gainNode ? gainNode.gain.value : 0)
  };
});
