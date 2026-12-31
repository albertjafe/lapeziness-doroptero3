/* Alemán · «Escuchar paseando» (v587): tarjetas de oído, con el móvil guardado.
 *
 * Por qué así: en el iPhone la voz del navegador (speechSynthesis) se corta al
 * bloquear la pantalla, y los botones de los cascos solo llegan (Media Session)
 * mientras suena un <audio> de verdad. Por eso las voces están grabadas
 * (scripts/german-audio/generate.py → audio/aleman/*.bin, cifradas) y la tanda
 * entera es UNA sola pista: los MP3 son CBR sin reserva de bits y se encadenan
 * byte a byte con tramas de silencio. Las pausas para pensar están dentro de la
 * pista, así que sigue sonando aunque iOS frene el JavaScript; los botones solo
 * mueven currentTime. 6000 bytes = 1 s exacto. */
(function(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeutschWalk = api;
})(typeof window !== 'undefined' ? window : globalThis, function(root) {
  'use strict';
  const FRAME = 144, BPS = 6000;            // 48 kb/s, 24 kHz, mono: 24 ms por trama
  const LIMIT = 120;                        // ~30 min
  const DIR = 'audio/aleman/', CACHE = 'aleman-audio-v1';
  const REPLAY_GAP = 4;                     // una fallada vuelve tras 4 tarjetas
  const WAIT = 20;                          // «hasta que pulse»: el silencio da vueltas
  const SILENCE = '//NkxAAAAANIAAAAAExBTUUzLjEwMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const TONE_OK = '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';
  const TONE_NO = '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';
  const THINK = { 3: 3, 5: 5, 8: 8, wait: WAIT };

  const unb64 = s => Uint8Array.from(root.atob(s), c => c.charCodeAt(0));
  const secs = bytes => bytes / BPS;

  // ---------- Qué tarjetas salen ----------
  // Primero lo que toca hoy (aprendiendo y repasos); después, para llenar el
  // paseo, otras ya vistas al azar. Las nuevas se presentan en la pantalla:
  // solo entran si apenas hay tarjetas vistas.
  function pick(cards, states, { now = Date.now(), route = null, random = Math.random } = {}) {
    const learn = [], due = [], rest = [], fresh = [];
    for (const c of cards) {
      const s = states.get(c.id);
      if (!s || c.kind === 'cloze') continue;
      if (s.phase === 'new') fresh.push(c);
      else if (s.phase !== 'review') learn.push(c);
      else (s.due <= now ? due : rest).push(c);
    }
    const byDue = (a, b) => states.get(a.id).due - states.get(b.id).due;
    learn.sort(byDue); due.sort(byDue);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    const out = [...learn, ...due, ...rest];
    if (out.length < 10) {
      const at = c => route && route.has(c.id) ? route.get(c.id) : Infinity;
      out.push(...fresh.sort((a, b) => at(a) - at(b)).slice(0, 10));
    }
    return out;
  }
  // «Me la sabía» adelantando un repaso que aún no toca no se apunta (alargaría
  // el intervalo sin haber esperado); un fallo sí: es información real.
  function shouldRecord(state, good, now = Date.now()) {
    return !good || !state || state.phase !== 'review' || state.due <= now;
  }

  // ---------- La pista ----------
  function track(items, think, bits) {
    const parts = [], marks = [];
    let bytes = 0;
    const add = u8 => { parts.push(u8); bytes += u8.length; };
    const hush = s => { const n = Math.max(1, Math.round(s * BPS / FRAME)), u = new Uint8Array(n * FRAME); for (let i = 0; i < n; i++) u.set(bits.silence, i * FRAME); add(u); };
    const base = THINK[think] || THINK[5];
    for (const it of items) {
      const m = { start: secs(bytes) };
      hush(0.35); add(it.es);
      m.think = secs(bytes);
      hush(think === 'wait' ? WAIT : base + secs(it.de.length));  // una frase larga da más tiempo
      m.reveal = secs(bytes);
      hush(0.25); add(it.de); hush(1); add(it.de);
      if (it.ex.length) { hush(0.9); add(it.ex); }
      m.quiet = secs(bytes);
      hush(1.8);
      m.end = secs(bytes);
      marks.push(m);
    }
    hush(3);
    const tone = u8 => { const at = secs(bytes); add(u8); const end = secs(bytes); hush(2); return { at, end }; };
    return { parts, marks, ok: tone(bits.ok), no: tone(bits.no), duration: secs(bytes) };
  }

  // ---------- Archivos ----------
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  async function nameFor(key, card) {
    const text = [key, card.front, card.back, card.example || ''].join('\x1f');
    return hex(await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).slice(0, 24);
  }
  function unpack(buf) {
    const n = new DataView(buf).getUint32(0, true), u = new Uint8Array(buf);
    const h = JSON.parse(new TextDecoder().decode(u.subarray(4, 4 + n)));
    let at = 4 + n;
    const cut = len => u.subarray(at, at += len);
    return { es: cut(h.es), de: cut(h.de), ex: cut(h.ex) };
  }
  async function openStore() { try { return root.caches ? await root.caches.open(CACHE) : null; } catch (e) { return null; } }
  async function readIndex(store) {
    const copy = DIR + 'index.json?copia=1';
    try {
      const r = await fetch(DIR + 'index.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (store) try { await store.put(copy, r.clone()); } catch (e) {}
      return (await r.json()).files;
    } catch (e) {
      const old = store && await store.match(copy);
      if (old) return (await old.json()).files;
      throw e;
    }
  }
  async function readClip(store, key, name) {
    const url = DIR + name + '.bin';
    let r = store && await store.match(url);
    if (!r) {
      r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (store) try { await store.put(url, r.clone()); } catch (e) {}
    }
    const buf = await r.arrayBuffer();
    return unpack(await root.crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12)));
  }
  // Devuelve [{card, es, de, ex}] en el orden pedido; sin audio, la tarjeta se salta.
  async function load(cards, keyHex, limit = LIMIT) {
    if (!/^[0-9a-f]{64}$/.test(keyHex || '')) throw new Error('sin clave');
    const store = await openStore();
    const have = new Set(await readIndex(store));
    const names = await Promise.all(cards.map(c => nameFor(keyHex, c)));
    const list = cards.map((card, i) => ({ card, name: names[i] })).filter(x => have.has(x.name)).slice(0, limit);
    const key = await root.crypto.subtle.importKey('raw', Uint8Array.from(keyHex.match(/../g), h => parseInt(h, 16)), 'AES-GCM', false, ['decrypt']);
    const out = new Array(list.length);
    let next = 0, failed = null;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < list.length) {
        const i = next++;
        try { out[i] = Object.assign({ card: list[i].card }, await readClip(store, key, list[i].name)); } catch (e) { failed = e; }
      }
    }));
    const ok = out.filter(Boolean);
    if (!ok.length && failed) throw failed;
    return ok;
  }

  // ---------- Reproductor ----------
  // hooks: mark(card, good), change(), playing(bool), done()
  function player(items, think, hooks) {
    const t = track(items, think, { silence: unb64(SILENCE), ok: unb64(TONE_OK), no: unb64(TONE_NO) });
    const audio = new root.Audio();
    const url = root.URL.createObjectURL(new root.Blob(t.parts, { type: 'audio/mpeg' }));
    audio.preload = 'auto'; audio.src = url;
    const order = items.map((_, i) => i);
    let pos = 0, revealed = false, marked = false, jump = null, over = false, dead = false, shown = '';
    const cur = () => order[pos];
    const m = () => t.marks[cur()];
    const seek = s => { try { audio.currentTime = s; } catch (e) {} };

    function announce() {
      const card = items[cur()].card, key = cur() + '|' + revealed;
      if (key !== shown) {
        shown = key;
        const ms = root.navigator.mediaSession;
        if (ms && root.MediaMetadata) try { ms.metadata = new root.MediaMetadata({ title: revealed ? card.back : card.front, artist: revealed ? card.front : '¿Cómo se dice?', album: 'Alemán' }); } catch (e) {}
      }
      hooks.change();
    }
    function finish() { over = true; audio.pause(); hooks.done(); }
    // Pasa a la siguiente del orden; devuelve dónde empieza (null = se acabó).
    function step() {
      if (pos + 1 >= order.length) return null;
      pos++; revealed = false; marked = false;
      return m().start;
    }
    function goNext(tone) {
      const from = cur(), at = step();
      if (at === null) { if (tone) { jump = { until: tone.end, finish: true }; seek(tone.at); } else finish(); return; }
      if (tone) { jump = { until: tone.end, to: at }; seek(tone.at); }
      else if (cur() !== from + 1 || audio.currentTime < t.marks[from].quiet) seek(at);
      announce();
    }
    function mark(good) {
      if (marked) return false;
      marked = true;
      if (!good) order.splice(Math.min(order.length, pos + 1 + REPLAY_GAP), 0, cur());
      hooks.mark(items[cur()].card, good);
      return true;
    }
    function tick() {
      if (dead || over || audio.paused || audio.seeking) return;
      const now = audio.currentTime;
      if (jump) {
        if (now < jump.until) return;
        const j = jump; jump = null;
        if (j.finish) return finish();
        seek(j.to); return;
      }
      if (think === 'wait' && !revealed && now >= m().reveal - 1) { seek(m().think); return; }
      if (!revealed && now >= m().reveal) { revealed = true; announce(); }
      if (now >= m().quiet + 1) goNext(null);
    }
    // Botón «siguiente» de los cascos: pensando = oír ya la respuesta; con la
    // respuesta oída = me la sabía.
    function next() {
      if (over || jump) return;
      if (!revealed) { revealed = true; seek(m().reveal); announce(); }
      else goNext(mark(true) ? t.ok : null);
      play();
    }
    // Botón «anterior»: no me la sabía (la dice, si aún no había sonado).
    function prev() {
      if (over || jump) return;
      const fresh = mark(false);
      if (revealed) goNext(fresh ? t.no : null);
      else { revealed = true; jump = { until: t.no.end, to: m().reveal }; seek(t.no.at); announce(); }
      play();
    }
    function play() { if (dead || over) return Promise.resolve(); const p = audio.play(); return p && p.catch ? p.catch(() => hooks.change()) : Promise.resolve(); }
    const pause = () => audio.pause();

    const session = root.navigator.audioSession;
    let before = null;
    audio.addEventListener('timeupdate', tick);
    audio.addEventListener('ended', () => { if (!over && !dead) finish(); });
    audio.addEventListener('playing', () => { setState('playing'); hooks.playing(true); });
    audio.addEventListener('pause', () => { setState('paused'); if (!dead) hooks.playing(false); });
    const timer = setInterval(tick, 100);
    const ms = root.navigator.mediaSession;
    function setState(s) { if (ms) try { ms.playbackState = s; } catch (e) {} }
    const HANDLERS = { play, pause, nexttrack: next, previoustrack: prev, seekforward: null, seekbackward: null };
    function handlers(on) { if (ms) for (const k of Object.keys(HANDLERS)) try { ms.setActionHandler(k, on ? HANDLERS[k] : null); } catch (e) {} }

    return {
      audio, track: t, next, prev, pause,
      // Dentro del toque: iOS solo deja empezar a sonar así.
      start() {
        if (session) try { before = session.type; session.type = 'playback'; } catch (e) {}
        handlers(true); announce();
        return play();
      },
      toggle() { return audio.paused ? play() : pause(); },
      state: () => ({ card: items[cur()].card, revealed, paused: audio.paused, over }),
      destroy() {
        dead = true; clearInterval(timer); audio.pause(); handlers(false); setState('none');
        if (ms) try { ms.metadata = null; } catch (e) {}
        if (session && before) try { session.type = before; } catch (e) {}
        audio.removeAttribute('src'); audio.load(); root.URL.revokeObjectURL(url);
      },
    };
  }
  return { LIMIT, THINK, pick, shouldRecord, track, nameFor, unpack, load, player };
});
