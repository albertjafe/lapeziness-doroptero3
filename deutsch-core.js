/* Alemán tipo Anki (29-11-2026): repaso espaciado SM-2 como el de Anki, con
 * pasos de aprendizaje, límites diarios y cambio de día a las 4:00; lectura de
 * tarjetas en texto (Anki .txt, Quizlet, CSV, pegar) y del paquete antiguo de
 * clases (german-study-pack.v1). Puro: sin DOM, se prueba en Node.
 *
 * Datos (db.deutschCards), todo con id para que la sincronización una registros:
 *   decks   {id, name, createdAt, updatedAt?, deletedAt?, legacyId?}
 *   cards   {id, deckId, front, back, extra?, hint?, example?, more?, note?, known?: ms|0 («Ya la sé»), kind?:'cloze', ord?, seed?, suspended?, deletedAt?, createdAt, updatedAt?}
 *           example = una frase en alemán (sale en la tarjeta al dar la vuelta);
 *           more = más ejemplos, uno por línea «alemán | español» (texto, no lista:
 *           una lista sin id se duplicaría al editarla en la fusión); note = nota
 *           breve (caso, separable, registro…). more y note salen en «Más ejemplos ›».
 *   reviews {id, c: cardId, t: ms, g: 1..4, d?: ms pensando}  ·  deshacer: {id, u: reviewId, t}
 *   settings {newPerDay, reviewsPerDay, autoSpeak, extraNew:{day,n}}
 */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeutschCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  'use strict';
  const MIN = 60000, HOUR = 3600000, DAY = 86400000;
  const GRADES = ['again', 'hard', 'good', 'easy'];
  const DEFAULTS = Object.freeze({
    learnSteps: [1, 10], relearnSteps: [10], graduating: 1, easy: 4,
    startEase: 2.5, minEase: 1.3, easyBonus: 1.3, hardFactor: 1.2, lapseMin: 1, maxInterval: 36500,
    newPerDay: 20, reviewsPerDay: 200, rolloverHour: 4, learnAheadMin: 20,
  });

  function config(settings, now = Date.now()) {
    const c = Object.assign({}, DEFAULTS);
    const s = settings || {};
    for (const key of ['newPerDay', 'reviewsPerDay']) {
      const n = Number(s[key]);
      if (s[key] !== undefined && s[key] !== null && s[key] !== '' && Number.isFinite(n) && n >= 0) c[key] = Math.min(9999, Math.round(n));
    }
    // «Estudiar más nuevas» solo vale para el día en que se pidió.
    if (s.extraNew && s.extraNew.day === dayKey(now, c)) c.newPerDay += Math.max(0, Math.round(Number(s.extraNew.n) || 0));
    return c;
  }

  // ---------- Días (cambian a las 4:00, como en Anki) ----------
  function dayStart(t, cfg = DEFAULTS) {
    const d = new Date(t - cfg.rolloverHour * HOUR);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.rolloverHour).getTime();
  }
  function dayKey(t, cfg = DEFAULTS) {
    const d = new Date(t - cfg.rolloverHour * HOUR);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function addDays(start, n, cfg = DEFAULTS) {
    const d = new Date(start);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, cfg.rolloverHour).getTime();
  }
  const daysBetween = (a, b, cfg) => Math.round((dayStart(b, cfg) - dayStart(a, cfg)) / DAY);

  // ---------- Programador ----------
  function fresh(card, cfg = DEFAULTS) {
    const seed = card && card.seed;
    if (seed && (seed.p === 'review' || seed.p === 'learning' || seed.p === 'relearning')) {
      return {
        phase: seed.p, step: 0, ivl: Math.max(seed.p === 'learning' ? 0 : 1, Math.round(Number(seed.ivl) || 0)),
        ease: Math.max(cfg.minEase, Number(seed.ease) || cfg.startEase), due: Number(seed.due) || 0,
        reps: Number(seed.reps) || 0, lapses: Number(seed.lapses) || 0, seeded: true,
      };
    }
    return { phase: 'new', step: 0, ivl: 0, ease: cfg.startEase, due: 0, reps: 0, lapses: 0 };
  }
  const gradeName = g => typeof g === 'number' ? GRADES[g - 1] : g;

  function answer(state, grade, now, cfg = DEFAULTS) {
    const g = gradeName(grade);
    if (!GRADES.includes(g)) throw new Error('Valoración desconocida');
    const s = Object.assign({}, state, { reps: (state.reps || 0) + 1, last: now });
    if (s.phase === 'new') { s.phase = 'learning'; s.step = 0; s.first = now; }
    if (s.phase === 'learning' || s.phase === 'relearning') {
      const steps = s.phase === 'learning' ? cfg.learnSteps : cfg.relearnSteps;
      const toReview = ivl => {
        s.phase = 'review'; s.step = 0;
        s.ivl = Math.min(cfg.maxInterval, Math.max(1, Math.round(ivl)));
        s.due = addDays(dayStart(now, cfg), s.ivl, cfg);
      };
      const step = Math.min(s.step || 0, steps.length - 1);
      if (g === 'again') { s.step = 0; s.due = now + steps[0] * MIN; }
      else if (g === 'hard') {
        const delay = step === 0 ? (steps.length > 1 ? (steps[0] + steps[1]) / 2 : steps[0] * 1.5) : steps[step];
        s.step = step; s.due = now + delay * MIN;
      } else if (g === 'good') {
        if (step + 1 < steps.length) { s.step = step + 1; s.due = now + steps[s.step] * MIN; }
        else toReview(s.phase === 'learning' ? cfg.graduating : s.ivl);
      } else toReview(s.phase === 'learning' ? cfg.easy : s.ivl + 1);
      return s;
    }
    // Repaso: el retraso cuenta (la mitad con «Bien», entero con «Fácil»).
    const late = Math.max(0, daysBetween(s.due || now, now, cfg));
    if (g === 'again') {
      s.lapses = (s.lapses || 0) + 1;
      s.ease = Math.max(cfg.minEase, s.ease - 0.2);
      s.ivl = Math.max(cfg.lapseMin, 1);
      s.phase = 'relearning'; s.step = 0; s.due = now + cfg.relearnSteps[0] * MIN;
      return s;
    }
    const hard = Math.max(s.ivl + 1, Math.round(s.ivl * cfg.hardFactor));
    const good = Math.max(hard + 1, Math.round((s.ivl + late / 2) * s.ease));
    const easy = Math.max(good + 1, Math.round((s.ivl + late) * s.ease * cfg.easyBonus));
    if (g === 'hard') { s.ease = Math.max(cfg.minEase, s.ease - 0.15); s.ivl = hard; }
    else if (g === 'good') s.ivl = good;
    else { s.ease = s.ease + 0.15; s.ivl = easy; }
    s.ivl = Math.min(cfg.maxInterval, s.ivl);
    s.due = addDays(dayStart(now, cfg), s.ivl, cfg);
    return s;
  }

  // Lo que dirá cada botón: cuánto falta para volver a verla.
  function preview(state, now, cfg = DEFAULTS) {
    const out = {};
    for (const g of GRADES) {
      const next = answer(state, g, now, cfg);
      out[g] = next.phase === 'review' ? { days: next.ivl } : { ms: Math.max(0, next.due - now) };
    }
    return out;
  }
  function formatInterval(p) {
    if (!p) return '';
    if (p.days !== undefined) {
      const d = p.days;
      if (d < 30) return d + ' d';
      if (d < 365) return String(Math.round(d / 30 * 10) / 10).replace('.', ',') + ' mes' + (d >= 45 ? 'es' : '');
      return String(Math.round(d / 365 * 10) / 10).replace('.', ',') + ' año' + (d >= 548 ? 's' : '');
    }
    const m = Math.max(1, Math.round(p.ms / MIN));
    return m < 60 ? m + ' min' : Math.round(m / 60) + ' h';
  }

  // Reconstruye cada tarjeta repitiendo su historial (deshacer = un registro más).
  function buildStates(cards, reviews, cfg = DEFAULTS) {
    const states = new Map();
    for (const c of cards) states.set(c.id, fresh(c, cfg));
    const undone = new Set();
    for (const r of reviews) if (r && r.u) undone.add(r.u);
    const valid = reviews.filter(r => r && r.c && !r.u && !undone.has(r.id) && states.has(r.c) && GRADES[r.g - 1]);
    valid.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const history = [];
    for (const r of valid) {
      const before = states.get(r.c);
      const after = answer(before, r.g, r.t, cfg);
      states.set(r.c, after);
      history.push({ id: r.id, c: r.c, t: r.t, g: r.g, d: r.d || 0, from: before.phase, ivl: after.ivl });
    }
    return { states, history };
  }

  function todayCounts(history, now, cfg = DEFAULTS) {
    const start = dayStart(now, cfg);
    let newDone = 0, reviewDone = 0, total = 0, again = 0, ms = 0;
    for (let i = history.length - 1; i >= 0 && history[i].t >= start; i--) {
      const h = history[i];
      total++; ms += Math.min(60000, h.d || 0);
      if (h.from === 'new') newDone++;
      if (h.from === 'review') reviewDone++;
      if (h.g === 1) again++;
    }
    return { newDone, reviewDone, total, again, ms };
  }

  // La siguiente tarjeta, como Anki: aprendizaje que toca, luego repasos y
  // nuevas mezclados; si no queda nada, adelanta aprendizaje (20 min).
  // route: Map id → puesto en la hoja de ruta de las nuevas (newRoute).
  function next(cards, states, { now = Date.now(), cfg = DEFAULTS, newDone = 0, reviewDone = 0, shownNew = 0, shownReview = 0, skip = null, route = null } = {}) {
    let learnNow = null, learnAhead = null, learnCount = 0, nextLearnAt = Infinity;
    const reviews = [], news = [];
    const ahead = now + cfg.learnAheadMin * MIN;
    for (const c of cards) {
      const s = states.get(c.id);
      if (!s) continue;
      if (s.phase === 'learning' || s.phase === 'relearning') {
        if (s.due <= ahead) learnCount++;
        if (s.due <= now) { if (!learnNow || s.due < learnNow.s.due) learnNow = { c, s }; }
        else if (s.due <= ahead) { if (!learnAhead || s.due < learnAhead.s.due) learnAhead = { c, s }; }
        else nextLearnAt = Math.min(nextLearnAt, s.due);
      } else if (s.phase === 'review') { if (s.due <= now) reviews.push({ c, s }); }
      else news.push(c);
    }
    reviews.sort((a, b) => a.s.due - b.s.due);
    if (route) news.sort((a, b) => (route.has(a.id) ? route.get(a.id) : Infinity) - (route.has(b.id) ? route.get(b.id) : Infinity));
    const counts = {
      new: Math.min(news.length, Math.max(0, cfg.newPerDay - newDone)),
      learn: learnCount,
      review: Math.min(reviews.length, Math.max(0, cfg.reviewsPerDay - reviewDone)),
    };
    let card = null;
    if (learnNow && !(skip && learnNow.c.id === skip && (counts.review || counts.new))) card = learnNow.c;
    else if (counts.review && counts.new) {
      // Reparte las nuevas entre los repasos.
      const share = counts.new / (counts.new + counts.review);
      card = shownNew < share * (shownNew + shownReview + 1) ? news[0] : reviews[0].c;
    } else if (counts.review) card = reviews[0].c;
    else if (counts.new) card = news[0];
    else if (learnNow) card = learnNow.c;
    else if (learnAhead) card = learnAhead.c;
    if (learnAhead) nextLearnAt = Math.min(nextLearnAt, learnAhead.s.due);
    return { card, counts, nextLearnAt: Number.isFinite(nextLearnAt) ? nextLearnAt : null };
  }

  // ---------- Texto ----------
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", shy: '', zwnj: '', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ' };
  function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
    });
  }
  // HTML de Anki → texto limpio (se guarda y se pinta como texto, nunca como HTML).
  function htmlToText(value) {
    let s = String(value == null ? '' : value);
    s = s.replace(/\[sound:[^\]]*\]/gi, '').replace(/\[anki:[^\]]*\][\s\S]*?\[\/anki:[^\]]*\]/gi, '');
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
    s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li|tr|h[1-6]|blockquote)>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<hr[^>]*>/gi, '\n');
    s = s.replace(/<img[^>]*>/gi, '').replace(/<[^>]+>/g, '');
    s = decodeEntities(s).replace(/\r\n?/g, '\n').replace(/[ \t ]+/g, ' ');
    return s.split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const looksHtml = s => /<\/?(br|div|p|b|i|u|span|font|ul|ol|li|img|hr|sup|sub|strong|em|table)\b[^>]*>|&(nbsp|amp|lt|gt|quot|#\d+);/i.test(s);
  const clean = (s, html) => html || looksHtml(s) ? htmlToText(s) : String(s == null ? '' : s).replace(/\r\n?/g, '\n').trim();

  // Huecos de Anki: {{c1::respuesta::pista}}. Devuelve trozos para pintar.
  const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
  function clozeNumbers(text) {
    const set = new Set();
    String(text).replace(CLOZE, (m, n) => { set.add(Number(n)); return m; });
    return [...set].sort((a, b) => a - b);
  }
  function clozeParts(text, ord, revealed) {
    const parts = [];
    let last = 0;
    const src = String(text);
    src.replace(CLOZE, (m, n, answerText, hint, offset) => {
      if (offset > last) parts.push({ text: src.slice(last, offset) });
      if (Number(n) === ord) parts.push(revealed ? { text: answerText, cloze: true } : { text: hint ? '[' + hint + ']' : '[…]', cloze: true, hidden: true });
      else parts.push({ text: answerText });
      last = offset + m.length;
      return m;
    });
    if (last < src.length) parts.push({ text: src.slice(last) });
    return parts;
  }
  const plainCloze = (text, ord, revealed) => clozeParts(text, ord, revealed).map(p => p.text).join('');

  // Huella estable (cyrb53): el mismo texto da el mismo id en todos los aparatos.
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  const deckIdFor = name => 'd' + hash(String(name).trim().toLocaleLowerCase('de'));
  const textCardId = (deckName, front, back) => 't' + hash(String(deckName).trim().toLocaleLowerCase('de') + '\u001f' + front + '\u001f' + back);

  // Filas con comillas (CSV/TSV de Anki y hojas de cálculo).
  function splitRows(source, delimiter) {
    const rows = [];
    let row = [], value = '', quoted = false, i = 0;
    const n = source.length, dl = delimiter.length;
    const atStart = () => value === '';
    while (i < n) {
      const c = source[i];
      if (quoted) {
        if (c === '"' && source[i + 1] === '"') { value += '"'; i += 2; continue; }
        if (c === '"') { quoted = false; i++; continue; }
        value += c; i++; continue;
      }
      if (c === '"' && atStart()) { quoted = true; i++; continue; }
      if (source.startsWith(delimiter, i)) { row.push(value); value = ''; i += dl; continue; }
      if (c === '\n' || c === '\r') {
        row.push(value); value = '';
        if (row.some(x => x.trim())) rows.push(row);
        row = [];
        i += c === '\r' && source[i + 1] === '\n' ? 2 : 1; continue;
      }
      value += c; i++;
    }
    row.push(value);
    if (row.some(x => x.trim())) rows.push(row);
    return rows;
  }

  const SEPARATORS = { tab: '\t', comma: ',', semicolon: ';', pipe: '|', colon: ':', space: ' ' };
  const FRONT_NAMES = ['front', 'anverso', 'frente', 'pregunta', 'question', 'term', 'término', 'termino', 'deutsch', 'alemán', 'aleman', 'german', 'vorderseite', 'wort'];
  const BACK_NAMES = ['back', 'reverso', 'respuesta', 'answer', 'definition', 'definición', 'definicion', 'español', 'espanol', 'spanisch', 'spanish', 'rückseite', 'rueckseite', 'bedeutung', 'significado'];
  const EXTRA_NAMES = ['extra', 'notes', 'notas', 'explanation', 'explicación', 'ejemplo', 'example', 'examples', 'beispiel', 'hint'];

  // Texto de tarjetas: export «Notas en texto plano» de Anki, Quizlet, CSV o pegado.
  function parseText(source, { filename = '', deckName = '' } = {}) {
    let text = String(source || '').replace(/^﻿/, '');
    const trimmed = text.trim();
    if (!trimmed) throw new Error('No hay tarjetas en el texto.');
    const baseName = String(filename).replace(/\.[^.]+$/, '').trim();
    if (/^[{[]/.test(trimmed) && /\.json$/i.test(filename || '.json')) return parsePack(trimmed);
    const meta = { html: false, deckColumn: 0, tagsColumn: 0, notetypeColumn: 0, deck: '', separator: '' };
    const lines = text.split(/\r?\n/);
    let skip = 0;
    for (; skip < lines.length; skip++) {
      const m = /^#([a-z ]+):(.*)$/i.exec(lines[skip]);
      if (!m) break;
      const key = m[1].trim().toLowerCase(), value = m[2].trim();
      if (key === 'separator') meta.separator = SEPARATORS[value.toLowerCase()] || value;
      else if (key === 'html') meta.html = value.toLowerCase() === 'true';
      else if (key === 'deck') meta.deck = value;
      else if (key === 'deck column') meta.deckColumn = Number(value) || 0;
      else if (key === 'tags column') meta.tagsColumn = Number(value) || 0;
      else if (key === 'notetype column') meta.notetypeColumn = Number(value) || 0;
    }
    text = lines.slice(skip).join('\n');
    const sample = lines.slice(skip).filter(l => l.trim()).slice(0, 50);
    let delimiter = meta.separator;
    if (!delimiter) {
      const candidates = ['\t', ';', ' = ', ' — ', ' – ', ' - ', '|', ','];
      // El que parte más líneas; a igualdad, el primero de la lista.
      let best = '', bestScore = 0;
      for (const cand of candidates) {
        const score = sample.filter(l => l.includes(cand)).length;
        if (score > bestScore) { best = cand; bestScore = score; }
      }
      delimiter = best;
      if (!delimiter) throw new Error('No encuentro cómo separar anverso y reverso. Usa una tarjeta por línea con un tabulador, «;» o « - » entre los dos lados.');
    }
    let rows = splitRows(text, delimiter);
    if (!rows.length) throw new Error('No hay tarjetas en el texto.');
    const head = rows[0].map(h => h.trim().toLowerCase());
    let fi = 0, bi = 1, extraCols = [];
    const findCol = names => head.findIndex(h => names.includes(h));
    if (findCol(FRONT_NAMES) >= 0 && findCol(BACK_NAMES) >= 0) {
      fi = findCol(FRONT_NAMES); bi = findCol(BACK_NAMES);
      extraCols = head.map((h, i) => EXTRA_NAMES.includes(h) ? i : -1).filter(i => i >= 0);
      rows = rows.slice(1);
    }
    const special = new Set([meta.deckColumn, meta.tagsColumn, meta.notetypeColumn].filter(Boolean).map(n => n - 1));
    const fallbackDeck = meta.deck || deckName || baseName || 'Tarjetas';
    const decks = new Map();
    let skipped = 0;
    for (const row of rows) {
      const cols = row.map(x => x);
      const front = clean(cols[fi], meta.html);
      const back = clean(cols[bi], meta.html);
      if (!front || (!back && !clozeNumbers(front).length)) { skipped++; continue; }
      let extra = extraCols.length ? extraCols : cols.map((_, i) => i).filter(i => i !== fi && i !== bi && !special.has(i));
      extra = extra.map(i => clean(cols[i], meta.html)).filter(Boolean).join('\n');
      const name = (meta.deckColumn && clean(cols[meta.deckColumn - 1], false)) || fallbackDeck;
      const tags = meta.tagsColumn ? String(cols[meta.tagsColumn - 1] || '').split(/\s+/).filter(Boolean) : [];
      if (!decks.has(name)) decks.set(name, []);
      const card = { front, back, extra };
      if (tags.length) card.tags = tags;
      const nums = clozeNumbers(front);
      if (nums.length) nums.forEach(ord => decks.get(name).push(Object.assign({}, card, { kind: 'cloze', ord, back: back })));
      else decks.get(name).push(card);
    }
    const out = [...decks].map(([name, cards]) => ({ name, cards }));
    if (!out.length) throw new Error('No he encontrado ninguna tarjeta con anverso y reverso.');
    return { decks: out, skipped, format: delimiter === '\t' ? 'tsv' : 'text' };
  }

  // Paquete antiguo de clases (german-study-pack.v1): cada clase, un mazo.
  function parsePack(json) {
    let input;
    try { input = JSON.parse(json); } catch (e) { throw new Error('JSON inválido: revisa las comillas, comas y llaves.'); }
    const packs = Array.isArray(input) ? input : [input];
    const decks = [];
    for (const p of packs) {
      if (!p || typeof p !== 'object' || !Array.isArray(p.cards)) throw new Error('El JSON no tiene una lista «cards».');
      const name = (p.metadata && String(p.metadata.title || '').trim()) || 'Clase';
      const cards = p.cards.filter(c => c && c.front && c.back).map(c => {
        const card = { front: htmlToText(c.front), back: htmlToText(c.back) };
        const list = Array.isArray(c.examples) ? c.examples : [];
        if (c.example || c.note) {
          // Formato con ejemplo: uno en la tarjeta, el resto y la nota en la hoja.
          if (c.example) card.example = htmlToText(String(c.example));
          const more = examplesText(list);
          if (more) card.more = htmlToText(more);
          const note = [c.note, c.explanation].filter(Boolean).map(String).join('\n');
          if (note) card.note = htmlToText(note);
        } else {
          const extra = [c.explanation, ...list.map(e => examplesText([e]))].filter(Boolean).map(String).join('\n');
          if (extra) card.extra = htmlToText(extra);
        }
        if (c.hint) card.hint = htmlToText(c.hint);
        return card;
      });
      if (cards.length) decks.push({ name: htmlToText(name), cards });
    }
    if (!decks.length) throw new Error('No hay tarjetas en el JSON.');
    return { decks, skipped: 0, format: 'json' };
  }

  // Ejemplos de una tarjeta: «alemán | español» por línea (la traducción es opcional).
  function parseExamples(text) {
    return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
      const m = /^(.*?)\s*\|\s*(.*)$/.exec(l);
      return m ? { de: m[1].trim(), es: m[2].trim() } : { de: l, es: '' };
    }).filter(e => e.de);
  }
  function examplesText(list) {
    return (Array.isArray(list) ? list : []).map(e => {
      if (e && typeof e === 'object') return [String(e.de || e.text || '').trim(), String(e.es || e.translation || '').trim()].filter(Boolean).join(' | ');
      return String(e || '').trim();
    }).filter(Boolean).join('\n');
  }
  // Lo que se enseña de una tarjeta: el ejemplo de la tarjeta y lo de la hoja.
  // Las notas antiguas (extra) siguen saliendo en la tarjeta si no hay ejemplo;
  // si lo hay, pasan a la hoja (salvo que repitan un ejemplo).
  function cardExtras(card) {
    const c = card || {};
    const example = String(c.example || '').trim();
    const examples = parseExamples(c.more);
    const note = String(c.note || '').trim();
    let extra = String(c.extra || '').trim();
    if (example && extra) {
      const seen = new Set([example, ...examples.map(e => e.de)].map(t => t.toLowerCase()));
      extra = extra.split(/\r?\n/).filter(l => l.trim() && !seen.has(l.trim().toLowerCase())).join('\n');
    }
    return { example, examples, note, extra, sheet: !!(examples.length || note || (example && extra)) };
  }

  // ---------- Escuchar y traducir ----------
  // Las frases con traducción guardada: las líneas «alemán | español» de «Más
  // ejemplos» y el ejemplo de la tarjeta si tiene traducción (`exampleEs`).
  function listenPool(cards) {
    const out = [];
    for (const c of cards || []) {
      if (!c || c.deletedAt) continue;
      const seen = new Set();
      const own = String(c.example || '').trim() && String(c.exampleEs || '').trim() ? [{ de: String(c.example).trim(), es: String(c.exampleEs).trim() }] : [];
      for (const e of own.concat(parseExamples(c.more))) {
        if (!e.es || seen.has(e.de)) continue;
        seen.add(e.de);
        out.push({ id: c.id + '#' + hash(e.de), cardId: c.id, de: e.de, es: e.es });
      }
    }
    return out;
  }
  // Una traducción no se puede corregir a máquina con seguridad: se compara con
  // la guardada palabra a palabra (sin tildes ni mayúsculas, con erratas de una
  // letra y la misma raíz) y se da una orientación, no una nota. Decides tú.
  const ES_STOP = new Set(('a al ante con de del el en es la las le les lo los me mi mis nos o os para por que se si su sus te tu tus un una unas uno unos y ya ' +
    'yo tú el ella ello ellos ellas usted ustedes nosotros vosotros este esta esto ese esa eso estos estas esos esas muy he has ha hemos habéis han').split(' ').map(w => w.normalize('NFD').replace(/[̀-ͯ]/g, '')));
  const ES_SAME = { tele: 'television', tv: 'television', auto: 'coche', carro: 'coche', uni: 'universidad', facultad: 'universidad', vale: 'ok', okay: 'ok', chico: 'nino', chica: 'nina', crio: 'nino' };
  // Números: «9» vale lo mismo que «nueve» (y en alemán, que «neun»).
  const ES_NUM = {};
  ('cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte ' +
    'veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta').split(' ').forEach((w, i) => { ES_NUM[w] = String(i); });
  ['cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'].forEach((w, i) => { ES_NUM[w] = String(40 + 10 * i); });
  ES_NUM.cien = '100'; ES_NUM.mil = '1000';
  // Sinónimos frecuentes que cambian de forma (verbos conjugados, adjetivos con
  // género y número): se reconocen por la raíz y una terminación posible, así
  // «ha sacado» = «ha retirado» y «preciosa» = «bonita». La primera raíz de cada
  // grupo es la que se usa para comparar. Solo orienta: si falta alguno, «Mi
  // traducción también vale» lo guarda en la tarjeta.
  const ES_VERB_END = /^(ar|er|ir|o|as|a|amos|ais|an|es|e|emos|eis|en|imos|is|i|aste|asteis|aron|iste|io|isteis|ieron|aba|abas|abamos|abais|aban|ia|ias|iamos|iais|ian|ado|ada|ados|adas|ido|ida|idos|idas|ando|iendo|are|aras|ara|aremos|areis|aran|ere|eras|era|eremos|ereis|eran|ire|iras|ira|iremos|ireis|iran|aria|arias|ariamos|arian|eria|erias|eriamos|erian|iria|irias|iriamos|irian|ase|ases|aramos|asen|iera|ieras|ieramos|ieran|iese|iesen)(lo|la|los|las|le|les|me|te|se|nos)?$/;
  const ES_NOUN_END = /^(|o|a|os|as|e|es|s|ito|ita|itos|itas|isimo|isima|isimos|isimas)$/;
  const ES_SYN = [
    ['v', 'retir', 'sac', 'saqu'],
    ['v', 'empez', 'empiez', 'empec', 'comenz', 'comienz', 'comenc', 'inici'],
    ['v', 'termin', 'acab', 'finaliz'],
    ['v', 'cog', 'coj', 'tom'],
    ['v', 'volv', 'vuelv', 'regres'],
    ['v', 'consegu', 'consig', 'logr'],
    ['v', 'recib', 'obten', 'obtien', 'obtuv'],
    ['v', 'eleg', 'elig', 'elij', 'escog', 'escoj'],
    ['v', 'arregl', 'repar'],
    ['v', 'us', 'utiliz'],
    ['v', 'envi', 'mand'],
    ['v', 'entend', 'entiend', 'comprend'],
    ['v', 'cerr', 'cierr'],
    ['v', 'enfad', 'enoj'],
    ['v', 'charl', 'convers'],
    ['n', 'bonit', 'precios', 'lind', 'guap'],
    ['n', 'rapid', 'veloz'],
    ['n', 'genial', 'estupend', 'fantastic', 'guay'],
    ['n', 'enfadad', 'enojad'],
    ['n', 'alumn', 'estudiant'],
    ['n', 'trabaj', 'emple'],
    ['n', 'pis', 'apartament', 'departament'],
    ['n', 'ordenador', 'computador'],
    ['n', 'movil', 'celular'],
    ['n', 'dificil', 'complicad'],
    ['n', 'facil', 'sencill'],
    ['n', 'content', 'feliz', 'felic', 'alegr'],
  ];
  const ES_SYN_LIST = [];
  for (const [kind, canon, ...rest] of ES_SYN) for (const stem of [canon, ...rest]) ES_SYN_LIST.push({ stem, canon: '~' + canon, end: kind === 'v' ? ES_VERB_END : ES_NOUN_END });
  ES_SYN_LIST.sort((a, b) => b.stem.length - a.stem.length);
  const ES_WORD_SAME = { deprisa: 'rapido', rapidamente: 'rapido', temprano: 'pronto', despues: 'luego', todavia: 'aun', quizas: 'quiza', profe: 'profesor', maestro: 'profesor', maestra: 'profesora', plata: 'dinero' };
  function synonym(n) {
    if (ES_WORD_SAME[n]) return ES_WORD_SAME[n];
    for (const s of ES_SYN_LIST) if (n.startsWith(s.stem) && s.end.test(n.slice(s.stem.length))) return s.canon;
    return n;
  }
  function normWord(w) {
    const n = String(w || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ]+/g, '');
    return ES_SAME[n] || ES_NUM[n] || synonym(n);
  }
  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        best = Math.min(best, cur[j]);
      }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  function sameWord(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    const short = Math.min(a.length, b.length);
    if (short < 4) return false;
    // Misma raíz: «derrite» / «derretir», «cosas» / «cosa», «visto» / «vista».
    let k = 0;
    while (k < short && a[k] === b[k]) k++;
    if (k >= Math.max(4, short - 2)) return true;
    return editDistance(a, b, short >= 8 ? 2 : 1) <= (short >= 8 ? 2 : 1);
  }
  function tokens(text) {
    // Se enseña tal cual (con su puntuación); se compara sin ella.
    return String(text || '').split(/\s+/).filter(Boolean).map(w => ({ w, n: normWord(w) })).filter(t => t.n);
  }
  // Con `alts` (otras traducciones que guardaste para esa frase) vale la que
  // más se parezca; `alt` dice si fue una de las tuyas.
  function checkTranslation(answer, reference, alts) {
    let best = checkOne(answer, reference);
    for (const a of alts || []) {
      if (!String(a || '').trim()) continue;
      const r = checkOne(answer, a);
      if (r.score > best.score || (r.exact && !best.exact)) best = Object.assign(r, { alt: true });
    }
    return best;
  }
  // Las traducciones que guardaste para una frase: `acceptEs`, líneas «alemán | español».
  function listenAlts(card, de) {
    const key = String(de || '').trim().toLowerCase();
    return parseExamples(card && card.acceptEs).filter(e => e.es && e.de.toLowerCase() === key).map(e => e.es);
  }
  function addListenAlt(card, de, es) {
    const line = String(de || '').trim() + ' | ' + String(es || '').replace(/\s+/g, ' ').trim();
    const list = String(card && card.acceptEs || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!list.includes(line)) list.push(line);
    return list.join('\n');
  }
  function checkOne(answer, reference) {
    const ans = tokens(answer), ref = tokens(reference);
    const content = list => { const c = list.filter(t => !ES_STOP.has(t.n)); return c.length ? c : list; };
    const used = new Set();
    // Cada palabra de la referencia busca su pareja en lo escrito (una vez).
    for (const r of ref) {
      const i = ans.findIndex((a, j) => !used.has(j) && sameWord(a.n, r.n));
      r.ok = i >= 0;
      if (i >= 0) { used.add(i); ans[i].ok = true; }
    }
    for (const a of ans) a.ok = !!a.ok;
    const refC = content(ref), ansC = content(ans);
    const recall = refC.length ? refC.filter(t => t.ok).length / refC.length : 0;
    const precision = ansC.length ? ansC.filter(t => t.ok).length / ansC.length : 0;
    const score = ans.length ? 0.75 * recall + 0.25 * precision : 0;
    const exact = ans.map(t => t.n).join(' ') === ref.map(t => t.n).join(' ');
    const level = !ans.length ? 'empty' : exact || score >= 0.85 ? 'ok' : score >= 0.5 ? 'close' : 'off';
    return { level, score, exact, answer: ans.map(t => ({ w: t.w, ok: t.ok })), reference: ref.map(t => ({ w: t.w, ok: t.ok })) };
  }

  // ---------- Ordenar la frase ----------
  // Las palabras de una de tus frases («alemán | español») salen desordenadas y
  // se colocan en orden: verbo en segunda posición, inversión tras trotzdem o
  // dagegen, prefijo separable al final, verbo al final de la subordinada.
  // Se compara sin puntuación ni mayúsculas (la primera palabra se enseña en
  // minúscula si no es sustantivo, para que no delate el principio).
  const ORDER_MIN = 4, ORDER_MAX = 11;
  const ORDER_LOWER = new Set(('ich du er sie es wir ihr man der die das den dem des ein eine einen einem einer kein keine mein meine dein deine sein seine ' +
    'unser unsere euer eure ihr ihre dieser diese dieses jeder jede jedes alle alles viele wie was wer wo wann warum wohin woher welche welcher welches ' +
    'ist bin bist sind seid war waren hat habe hast haben hatte hatten wird werde wirst werden kann kannst können muss musst müssen soll sollst sollen ' +
    'will willst wollen darf darfst dürfen möchte möchtest möchten mag gibt geht gehe komm kommt komme mach macht mache ' +
    'heute gestern morgen jetzt dann danach später früher oft immer nie manchmal ab hier dort da trotzdem deshalb deswegen darum dagegen stattdessen ' +
    'außerdem leider zum zur im am beim vom ins ans in an auf mit nach bei von zu aus für ohne um seit vor als wenn weil dass ob obwohl damit nachdem bevor ' +
    'während bis und aber oder denn sondern doch nur auch noch schon sehr so zuerst endlich vielleicht natürlich eigentlich hoffentlich bitte nein ja ' +
    'kein wann gern gerne letzte letzten letztes nächste nächsten nächstes').split(' '));
  function orderSplit(de) {
    const raw = String(de || '').normalize('NFC').trim();
    const end = (/[.!?]+$/.exec(raw) || [''])[0].slice(-1);
    const words = raw.replace(/[.!?]+$/, '').split(/\s+/).map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
    return { words, end };
  }
  // Una frase sirve si es una sola oración sin diálogo, paréntesis ni alternativas.
  function orderUsable(de) {
    const raw = String(de || '').trim();
    if (/[„“"«»–—()\/;:…]|\.\.\./.test(raw)) return false;
    if (/[.!?]\s+\S/.test(raw)) return false;
    const n = orderSplit(raw).words.length;
    return n >= ORDER_MIN && n <= ORDER_MAX;
  }
  function orderPool(cards) { return listenPool(cards).filter(x => orderUsable(x.de)); }
  // Palabras que aparecen en minúscula dentro de alguna frase: si una frase
  // empieza por una de ellas, se enseña en minúscula.
  function orderLowerSet(items) {
    const lower = new Set(), upper = new Set();
    for (const it of items || []) orderSplit(it.de).words.slice(1).forEach(w => (w[0] === w[0].toLowerCase() ? lower : upper).add(w.toLowerCase()));
    return { lower, upper };
  }
  function orderItem(de, sets) {
    const { words, end } = orderSplit(de);
    const first = words[0] || '', low = first.toLowerCase();
    const s = sets || { lower: new Set(), upper: new Set() };
    const noun = s.upper.has(low) && !s.lower.has(low);
    if (first && first !== low && !noun && (s.lower.has(low) || ORDER_LOWER.has(low))) words[0] = low;
    return { words, end };
  }
  const orderKey = w => String(w || '').toLowerCase();
  // Las alternativas que guardaste: `acceptOrder`, líneas «frase | tu orden».
  function orderAlts(card, de) {
    const key = String(de || '').trim().toLowerCase();
    return parseExamples(card && card.acceptOrder).filter(e => e.es && e.de.toLowerCase() === key).map(e => e.es);
  }
  function addOrderAlt(card, de, words) {
    const line = String(de || '').trim() + ' | ' + (words || []).join(' ');
    const list = String(card && card.acceptOrder || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!list.includes(line)) list.push(line);
    return list.join('\n');
  }
  // answer: palabras en el orden elegido; ref: las de la frase. Devuelve el
  // nivel (ok / close / off) y, por palabra, si está en su sitio (ok) o no (moved).
  function checkOrder(answer, ref, alts) {
    const A = (answer || []).map(orderKey), R = (ref || []).map(orderKey);
    const same = (x, y) => x.length === y.length && x.every((w, i) => w === y[i]);
    if (same(A, R)) return { level: 'ok', exact: true, answer: answer.map(w => ({ w, st: 'ok' })) };
    for (const alt of alts || []) {
      const altWords = orderSplit(alt).words.map(orderKey);
      if (same(A, altWords)) return { level: 'ok', exact: false, alt: true, answer: answer.map(w => ({ w, st: 'ok' })) };
    }
    // Otro elemento delante con el verbo aún segundo: también es correcto.
    if (v2Clause(A, R, (x, y) => x === y)) return { level: 'ok', exact: false, v2: true, answer: answer.map(w => ({ w, st: 'ok' })) };
    const n = A.length, m = R.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === R[j] ? 1 + L[i + 1][j + 1] : Math.max(L[i + 1][j], L[i][j + 1]);
    const st = new Array(n).fill('moved');
    for (let i = 0, j = 0; i < n && j < m;) {
      if (A[i] === R[j]) { st[i] = 'ok'; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    const moved = st.filter(x => x !== 'ok').length;
    const level = moved <= 1 || (m >= 8 && moved <= 2) ? 'close' : 'off';
    return { level, exact: false, answer: answer.map((w, i) => ({ w, st: st[i] })) };
  }
  // Pista: cuántas palabras del principio ya están bien y cuál va después.
  function orderHint(answer, ref) {
    const A = (answer || []).map(orderKey), R = (ref || []).map(orderKey);
    let k = 0;
    while (k < A.length && k < R.length && A[k] === R[k]) k++;
    return { keep: k, next: k < R.length ? ref[k] : null };
  }

  // ---------- El artículo y el caso ----------
  // En tus frases se tapan los artículos (der/den/dem…, ein/einen/einem…,
  // mein/kein…) y, si hay, la terminación del adjetivo que va detrás; eliges la
  // forma y se explica por qué: la preposición (mit + dativo; auf + ¿dónde? /
  // ¿adónde?), quién recibe (geben + dativo), sujeto o complemento directo y el
  // género del sustantivo. La respuesta es siempre la de tu frase; la
  // explicación solo se da cuando se puede deducir con seguridad.
  const CASE_DEF = ['der', 'die', 'das', 'den', 'dem', 'des'];
  const CASE_ENDS = ['', 'e', 'en', 'em', 'er', 'es'];
  const CASE_STEMS = ['unser', 'kein', 'mein', 'dein', 'sein', 'ein', 'ihr'];
  const CASE_TABLE_DEF = {
    der: [['nom', 'm'], ['dat', 'f'], ['gen', 'f'], ['gen', 'pl']], die: [['nom', 'f'], ['akk', 'f'], ['nom', 'pl'], ['akk', 'pl']],
    das: [['nom', 'n'], ['akk', 'n']], den: [['akk', 'm'], ['dat', 'pl']], dem: [['dat', 'm'], ['dat', 'n']], des: [['gen', 'm'], ['gen', 'n']],
  };
  const CASE_TABLE_EIN = {
    '': [['nom', 'm'], ['nom', 'n'], ['akk', 'n']], e: [['nom', 'f'], ['akk', 'f'], ['nom', 'pl'], ['akk', 'pl']], en: [['akk', 'm'], ['dat', 'pl']],
    em: [['dat', 'm'], ['dat', 'n']], er: [['dat', 'f'], ['gen', 'f'], ['gen', 'pl']], es: [['gen', 'm'], ['gen', 'n']],
  };
  const P_DAT = new Set('aus bei mit nach seit von zu gegenüber ab außer'.split(' '));
  const P_AKK = new Set('für durch gegen ohne um'.split(' '));
  const P_GEN = new Set('wegen trotz statt innerhalb außerhalb'.split(' '));
  const P_WECHSEL = new Set('in an auf über unter vor hinter neben zwischen'.split(' '));
  const CASE_NAME = { nom: 'nominativo', akk: 'acusativo', dat: 'dativo', gen: 'genitivo' };
  const GENDER_NAME = { m: 'masculino', f: 'femenino', n: 'neutro', pl: 'plural' };
  const verbForms = spec => {
    const map = new Map();
    spec.split(';').forEach(part => { const [inf, forms] = part.split(':'); forms.trim().split(' ').forEach(f => map.set(f, inf.trim())); });
    return map;
  };
  const V_DAT = verbForms('geben: gebe gibst gibt geben gebt gab gaben gegeben gib;schenken: schenke schenkst schenkt schenken schenkte schenkten geschenkt;' +
    'zeigen: zeige zeigst zeigt zeigen zeigte zeigten gezeigt;helfen: helfe hilfst hilft helfen half halfen geholfen hilf;' +
    'gefallen: gefällt gefallen gefiel gefielen;gehören: gehört gehören gehörte;danken: danke dankst dankt danken dankte;' +
    'antworten: antworte antwortest antwortet antworteten geantwortet;bringen: bringe bringst bringt bringen brachte brachten gebracht bring;' +
    'schicken: schicke schickst schickt schicken schickte geschickt;erklären: erkläre erklärst erklärt erklären erklärte;' +
    'empfehlen: empfehle empfiehlst empfiehlt empfehlen empfahl empfohlen;sagen: sage sagst sagt sagen sagte sagten gesagt;' +
    'schreiben: schreibe schreibst schreibt schreiben schrieb schrieben geschrieben;leihen: leihe leihst leiht leihen lieh geliehen;' +
    'erzählen: erzähle erzählst erzählt erzählen erzählte;schmecken: schmeckt schmecken schmeckte;passen: passt passen passte;fehlen: fehlt fehlen fehlte;' +
    'wehtun: tut tat;verzeihen: verzeih verzeihen verzieh;glauben: glaube glaubst glaubt glauben glaubte;wünschen: wünsche wünschst wünscht wünschen wünschte');
  const V_WHERE = verbForms('liegen: liege liegst liegt liegen lag lagen gelegen;stehen: stehe stehst steht stehen stand standen gestanden;' +
    'sitzen: sitze sitzt sitzen saß saßen gesessen;hängen: hing hingen gehangen;wohnen: wohne wohnst wohnt wohnen wohnte gewohnt;' +
    'sein: bin bist ist sind seid war warst waren gewesen;bleiben: bleibe bleibst bleibt bleiben blieb geblieben;' +
    'arbeiten: arbeite arbeitest arbeitet arbeiten arbeitete gearbeitet;leben: lebe lebst lebt leben lebte gelebt;treffen: treffe triffst trifft treffen traf getroffen');
  const V_WHERETO = verbForms('legen: lege legst legt legen legte legten gelegt leg;stellen: stelle stellst stellt stellen stellte stellten gestellt stell;' +
    'setzen: setze setzt setzen setzte gesetzt;hängen: hängte hängten gehängt;gehen: gehe gehst geht gehen ging gingen gegangen geh;' +
    'fahren: fahre fährst fährt fahren fuhr fuhren gefahren fahr;fliegen: fliege fliegst fliegt fliegen flog flogen geflogen;' +
    'laufen: laufe läufst läuft laufen lief liefen gelaufen;kommen: komme kommst kommt kommen kam kamen gekommen komm;' +
    'werfen: werfe wirfst wirft werfen warf geworfen;stecken: stecke steckst steckt stecken steckte gesteckt;' +
    'steigen: steige steigst steigt steigen stieg gestiegen;reisen: reise reist reisen reiste gereist;ziehen: ziehe ziehst zieht ziehen zog gezogen;' +
    'schauen: schaue schaust schaut schauen schaute;sehen: sehe siehst sieht sehen sah gesehen');
  // Género de palabras frecuentes (A1–B1); se completa con tus tarjetas y frases.
  const CASE_LEX = {};
  ('m:Mann Tisch Bus Hund Zug Bahnhof Tag Abend Morgen Monat Freund Bruder Vater Sohn Onkel Opa Lehrer Arzt Chef Kollege Nachbar Kunde Herr Mensch ' +
    'Stuhl Schrank Kühlschrank Boden Teppich Garten Park Platz Weg Berg See Fluss Wald Strand Himmel Baum Supermarkt Markt Laden Bäcker Kaffee Tee Saft Wein ' +
    'Apfel Kuchen Käse Fisch Salat Computer Laptop Fernseher Schlüssel Brief Koffer Rucksack Mantel Pullover Rock Schuh Hut Film Urlaub Termin Unterricht Kurs ' +
    'Beruf Job Sport Fußball Name Geburtstag Winter Sommer Frühling Herbst Januar Juni Montag Sonntag Wagen Flughafen Hafen Raum Saal Flur Keller Balkon Stadtteil ' +
    'Wunsch Traum Plan Fehler Satz Text Preis Euro Kopf Arm Fuß Bauch Rücken Hals Zahn Körper Sänger Schüler Student Pianist Flügel Ton Lärm Regen Schnee Wind Haken Turm Stift ' +
    'f:Frau Mutter Schwester Tochter Tante Oma Freundin Lehrerin Ärztin Familie Stadt Straße Wohnung Küche Tür Wand Lampe Tasche Uhr Zeit Woche Stunde Minute ' +
    'Nacht Schule Universität Uni Arbeit Firma Bank Post Apotheke Kirche Brücke Insel Reise Fahrt Bahn Haltestelle Zeitung Zeitschrift Nachricht Frage Antwort ' +
    'Prüfung Klasse Musik Sprache Idee Party Pause Hand Nase Brille Jacke Hose Milch Butter Wurst Suppe Pizza Torte Schokolade Flasche Tasse Kasse Rechnung ' +
    'Miete Heizung Dusche Toilette Treppe Ecke Mitte Welt Sonne Natur Luft Stimme Probe Bühne Oper Stelle Freizeit Gesundheit Polizei Kneipe Bibliothek Mensa Wäsche Blume Flasche Schublade Kette ' +
    'n:Kind Baby Haus Zimmer Bad Bett Sofa Fenster Auto Fahrrad Flugzeug Schiff Taxi Ticket Buch Heft Handy Telefon Bild Foto Geld Essen Frühstück Brot ' +
    'Wasser Bier Ei Obst Gemüse Fleisch Hemd Kleid Wetter Jahr Wochenende Konzert Theater Kino Museum Hotel Restaurant Café Krankenhaus Büro Land Dorf Meer ' +
    'Klavier Instrument Lied Stück Spiel Problem Wort Leben Ende Geschenk Paket Glas Messer Mittagessen Abendessen Gespräch Gesicht Herz Auge Ohr Bein Knie ' +
    'Mädchen Wohnzimmer Schlafzimmer Badezimmer Studium Semester Training Hobby Internet Radio Licht Feuer Tier Pferd Gebäude Rathaus Zentrum Handtuch ' +
    'pl:Leute Eltern Kinder Frauen Männer Tische Autos Zeitungen Häuser Bücher Freunde Hunde Jahre Tage Ferien Geschwister Großeltern Schuhe Sachen Hände ' +
    'Augen Füße Zähne Fotos Stühle Zimmer Bilder Lieder Stunden Minuten Wochen Blumen Preise Schlüssel').split(/\s+/).reduce((g, w) => {
    const m = /^(m|f|n|pl):(.*)$/.exec(w);
    if (m) { g = m[1]; w = m[2]; }
    if (w) CASE_LEX[w] = [g];
    return g;
  }, 'm');
  CASE_LEX.Zimmer = ['n', 'pl']; CASE_LEX.Schlüssel = ['m', 'pl'];
  const genderSet = (a, b) => a ? (b ? a.filter(x => b.includes(x)) : a) : b;
  // Géneros de tus tarjetas («der Zahn · die Zähne»; «las …» = plural) y de lo
  // que no deja dudas en tus frases (das X, eine X, einen X…).
  function caseLexicon(cards, items) {
    const lex = {}, add = (w, g) => { if (!w) return; const now = genderSet(lex[w], g); if (now && now.length) lex[w] = now; };
    for (const c of cards || []) {
      if (!c || c.deletedAt) continue;
      for (const [de, es] of [[c.back, c.front], [c.front, c.back]]) {
        const segs = String(de || '').split(/\s*[·;]\s*/);
        segs.forEach((seg, k) => {
          const m = /^(der|die|das)\s+(\p{Lu}[\p{L}-]*)$/u.exec(seg.trim());
          if (!m) return;
          const pl = k > 0 || (k === 0 && m[1] === 'die' && /^(las|los)\s/i.test(String(es || '').trim()));
          lex[m[2]] = pl ? ['pl'] : [{ der: 'm', die: 'f', das: 'n' }[m[1]]];
        });
      }
    }
    const corpus = {};
    const SURE = { das: ['n'], eine: ['f'], einer: ['f'], einen: ['m'], ein: ['m', 'n'], einem: ['m', 'n'], dem: ['m', 'n'] };
    for (const it of items || []) {
      const ws = String(it.de || '').match(/[\p{L}\p{N}]+/gu) || [];
      for (let i = 0; i + 1 < ws.length; i++) {
        const g = SURE[ws[i].toLowerCase()];
        if (g && /^\p{Lu}/u.test(ws[i + 1]) && !/^(Sie|Ihr|Ihnen|Ihre|Ihren|Ihrem|Ihrer)$/.test(ws[i + 1])) {
          const now = genderSet(corpus[ws[i + 1]] || null, g);
          corpus[ws[i + 1]] = now && now.length ? now : ['?'];
        }
      }
    }
    const out = Object.assign({}, CASE_LEX);
    for (const [w, g] of Object.entries(corpus)) if (!out[w] && !g.includes('?')) out[w] = g;
    return Object.assign(out, lex);
  }
  function caseArticle(word, prev) {
    const low = String(word || '').toLowerCase();
    if (CASE_DEF.includes(low)) return { type: 'def', stem: '', end: low, plural: true };
    for (const stem of CASE_STEMS) {
      if (!low.startsWith(stem)) continue;
      const end = low.slice(stem.length);
      if (!CASE_ENDS.includes(end)) continue;
      // «ihr» suelto también es «vosotros»: solo tras una preposición.
      if (stem === 'ihr' && !end && !(prev && (P_DAT.has(prev) || P_AKK.has(prev) || P_WECHSEL.has(prev)))) return null;
      return { type: 'ein', stem, end, plural: stem !== 'ein' };
    }
    return null;
  }
  const ADJ_STOP = new Set('aber oder wieder immer unter hinter über nie gerne heute morgen gestern später lieber besser mehr weniger sehr eben ' +
    'jeder jede jedes jeden jedem dieser diese dieses diesen diesem einer eines einem einen keine meine deine seine ihre unsere euer eure etwas wenige'.split(' '));
  function caseAdjective(word) {
    const w = String(word || '');
    if (!/^\p{Ll}+$/u.test(w) || ADJ_STOP.has(w)) return null;
    const m = /^(\p{Ll}{2,}?)(en|em|er|es|e)$/u.exec(w);
    if (!m || m[1].length < 2) return null;
    return { stem: m[1], end: m[2] };
  }
  // Compuestos (Aufnahmeprüfung → Prüfung) y terminaciones que no fallan.
  function caseGuessGender(noun, lex) {
    for (let k = 3; k <= noun.length - 4; k++) {
      const tail = noun.slice(k), key = tail[0].toUpperCase() + tail.slice(1);
      if (lex[key] && !lex[key].includes('pl')) return lex[key];
    }
    if (/(ung|heit|keit|schaft|tät|ion)$/.test(noun)) return ['f'];
    if (/(chen|lein|ment|um)$/.test(noun)) return ['n'];
    if (/(ismus|ling)$/.test(noun)) return ['m'];
    return null;
  }
  // «der = masculino nominativo, o femenino dativo o genitivo…»
  function caseList(cands) {
    const by = {};
    cands.forEach(([c, g]) => { (by[g] = by[g] || []).push(CASE_NAME[c]); });
    const keys = Object.keys(by), same = keys.every(g => by[g].join() === by[keys[0]].join());
    if (same) return keys.map(g => GENDER_NAME[g]).join(' o ') + ', en ' + by[keys[0]].join(' o ');
    return keys.map(g => GENDER_NAME[g] + ' ' + by[g].join(' o ')).join('; ');
  }
  const caseOptions = art => art.type === 'def' ? CASE_DEF.slice() : CASE_ENDS.map(e => art.stem + e);
  const verbTxt = v => v.form.toLowerCase() === v.inf ? v.form : v.form + ' (' + v.inf + ')';
  const findVerb = (words, map) => { for (const w of words) { const v = map.get(w.toLowerCase()); if (v) return { form: w, inf: v }; } return null; };
  function caseReason(art, word, noun, prev, gender, words, cands) {
    const cases = [...new Set(cands.map(c => c[0]))];
    const genders = [...new Set(cands.map(c => c[1]))];
    const form = word.toLowerCase();
    const g = genders.length === 1 ? genders[0] : null;
    const gTxt = g ? (g === 'pl' ? noun + ': plural.' : noun + ': ' + GENDER_NAME[g] + '.') : '';
    let main = '';
    if (prev && P_DAT.has(prev)) main = prev + ' → siempre dativo.';
    else if (prev && P_AKK.has(prev)) main = prev + ' → siempre acusativo.';
    else if (prev && P_GEN.has(prev)) main = prev + ' → genitivo.';
    else if (prev && P_WECHSEL.has(prev)) {
      const where = findVerb(words, V_WHERE), whereTo = findVerb(words, V_WHERETO);
      if (cases.length === 1 && cases[0] === 'dat') main = prev + ' + dativo: ¿dónde? (en un sitio, sin ir hacia él)' + (where && !whereTo ? ' · ' + verbTxt(where) : '') + '.';
      else if (cases.length === 1 && cases[0] === 'akk') main = prev + ' + acusativo: ¿adónde? (hacia un sitio)' + (whereTo && !where ? ' · ' + verbTxt(whereTo) : ', o lo pide el verbo (warten auf, denken an…)') + '.';
      else main = prev + ' + ' + form + ': ' + caseList(cands) + ' (¿adónde? → acusativo; ¿dónde? → dativo).';
    } else if (cases.length === 1) {
      const c = cases[0];
      if (c === 'nom') main = 'Nominativo: es el sujeto (quién hace o quién es), o va tras sein.';
      else if (c === 'akk') main = 'Acusativo: el complemento directo (lo que se ve, se tiene, se busca…) o un tiempo (jeden Tag).';
      else if (c === 'gen') main = 'Genitivo: «de» (das Auto des Vaters).';
      else {
        const v = findVerb(words, V_DAT);
        main = v ? 'Dativo: ' + verbTxt(v) + ' pide dativo para la persona: a quién.' : 'Dativo: la persona que recibe algo, o lo pide el verbo (helfen, gefallen…).';
      }
    } else if (cases.length === 2 && cases.includes('nom') && cases.includes('akk') && g) {
      main = noun + ': ' + GENDER_NAME[g] + '. En nominativo y en acusativo es igual: ' + form + '.';
    } else main = form + ' = ' + caseList(cands) + '.';
    return (main + (gTxt && !main.startsWith(noun + ':') ? ' ' + gTxt : '')).trim();
  }
  function adjReason(art, artWord, end) {
    const a = artWord.toLowerCase();
    if (art.type === 'def') return end === 'e' ? 'Tras ' + a + ' el adjetivo lleva -e (der/die/das ya marcan el caso: nominativo, o acusativo femenino y neutro).'
      : 'Tras ' + a + ' el adjetivo lleva -en (acusativo masculino, dativo, genitivo y plural).';
    if (end === 'er') return a + ' no dice el género: lo dice el adjetivo con -er (masculino, nominativo).';
    if (end === 'es') return a + ' no dice el género: lo dice el adjetivo con -es (neutro).';
    if (end === 'e') return 'Tras ' + a + ' (femenino, nominativo o acusativo) el adjetivo lleva -e.';
    return 'Tras ' + a + ' el adjetivo lleva -en (acusativo masculino, dativo, genitivo y plural).';
  }
  // Una frase → partes (palabras y lo que hay entre ellas) y huecos.
  function caseItem(de, lex) {
    const raw = String(de || '').normalize('NFC');
    const parts = [], words = [];
    let last = 0;
    for (const m of raw.matchAll(/[\p{L}\p{N}]+/gu)) {
      parts.push(raw.slice(last, m.index));
      words.push(m[0]); parts.push({ w: words.length - 1 });
      last = m.index + m[0].length;
    }
    parts.push(raw.slice(last));
    const sepAfter = i => { const k = parts.findIndex(p => p && p.w === i); return typeof parts[k + 1] === 'string' ? parts[k + 1] : ''; };
    const gaps = [];
    const lowWords = words.map(w => w.toLowerCase());
    const hasZu = lowWords.includes('zu');
    for (let i = 0; i < words.length - 1; i++) {
      let prev = i > 0 && /^\s+$/.test(sepAfter(i - 1)) ? lowWords[i - 1] : null;
      if ((prev === 'um' || prev === 'ohne' || prev === 'statt') && hasZu) prev = null;
      const art = caseArticle(words[i], prev);
      if (!art) continue;
      // Tras una coma, der/die/das suele ser relativo («der Mann, der …»).
      if (art.type === 'def' && i > 0 && /,/.test(sepAfter(i - 1))) continue;
      if (!/^\s+$/.test(sepAfter(i))) continue;
      let adj = null, n = i + 1;
      if (!/^\p{Lu}/u.test(words[n])) {
        adj = caseAdjective(words[n]);
        if (!adj || n + 1 >= words.length || !/^\s+$/.test(sepAfter(n))) continue;
        n++;
        if (!/^\p{Lu}/u.test(words[n])) continue;
      }
      const noun = words[n];
      if (/^(Sie|Ihr|Ihnen|Ihre|Ihren|Ihrem|Ihrer|Ich)$/.test(noun)) continue;
      // «meinen», «seine»… pueden ser verbo/pronombre: hace falta un sustantivo claro detrás.
      const table = art.type === 'def' ? CASE_TABLE_DEF[art.end] : CASE_TABLE_EIN[art.end];
      const allowed = prev && P_DAT.has(prev) ? ['dat'] : prev && P_AKK.has(prev) ? ['akk'] : prev && P_GEN.has(prev) ? ['gen'] : prev && P_WECHSEL.has(prev) ? ['akk', 'dat'] : null;
      let gender = null;
      if (lex) {
        if (lex[noun]) gender = lex[noun];
        else if (caseGuessGender(noun, lex)) gender = caseGuessGender(noun, lex);
        else if (/s$/.test(noun) && (art.end === 'es' || art.end === 'des')) gender = lex[noun.replace(/e?s$/, '')] || null;
        else if (/n$/.test(noun) && lex[noun.slice(0, -1)] && lex[noun.slice(0, -1)].includes('pl')) gender = ['pl'];
      }
      let cands = table.filter(c => (!allowed || allowed.includes(c[0])) && (art.plural || c[1] !== 'pl'));
      if (gender) {
        const base = cands;
        cands = base.filter(c => gender.includes(c[1]));
        // der Lehrer / die Lehrer: en -er, -el, -en el plural suele ser igual.
        if (!cands.length && !gender.includes('pl') && /(er|el|en)$/.test(noun)) { gender = ['pl']; cands = base.filter(c => c[1] === 'pl'); }
      }
      if (!cands.length) continue;
      const word = words[i];
      const cap = /^\p{Lu}/u.test(word);
      const opts = caseOptions(art).map(o => cap ? o[0].toUpperCase() + o.slice(1) : o);
      gaps.push({ wi: i, kind: 'art', answer: word, options: opts, noun, reason: caseReason(art, word, noun, prev, gender, words, cands) });
      if (adj) {
        const ends = ['e', 'en', 'er', 'es'];
        if (!ends.includes(adj.end)) continue;
        gaps.push({ wi: i + 1, kind: 'adj', answer: adj.end, stem: adj.stem, options: ends, noun, reason: adjReason(art, word, adj.end) });
      }
      i = n - 1;
    }
    if (!gaps.length) return null;
    return { parts, words, gaps };
  }
  function casePool(cards, lex) {
    const items = listenPool(cards);
    const L = lex || caseLexicon(cards, items);
    return items.filter(x => {
      const raw = String(x.de || '');
      if (raw.length > 140 || /[„“"«»()\/]/.test(raw)) return false;
      return !!caseItem(x.de, L);
    });
  }
  const caseSame = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

  // Frases para escribir (alemán): se comprueban palabra a palabra con
  // mayúsculas (los sustantivos), orden, erratas y Umlaut, aceptando algunas
  // equivalencias y las respuestas que guardes en la tarjeta (`accept`, una
  // por línea). Orienta; no pone nota.
  function isTypeCard(card) {
    if (!card || card.kind === 'cloze') return false;
    if (card.typeIn === 1 || card.typeIn === true) return true;
    if (card.typeIn === 0 || card.typeIn === false) return false;
    const back = String(card.back || '').trim();
    return /[.!?…]$/.test(back) && back.split(/\s+/).filter(Boolean).length >= 3 && !/\n/.test(back);
  }
  const DE_SAME = [['deshalb', 'deswegen', 'darum', 'daher'], ['schauen', 'gucken'], ['schaue', 'gucke'], ['schaust', 'guckst'], ['schaut', 'guckt'],
    ['bekommen', 'kriegen'], ['bekomme', 'kriege'], ['bekommt', 'kriegt'], ['samstag', 'sonnabend'], ['jänner', 'januar'], ['ok', 'okay', 'o.k.']];
  const DE_SAME_MAP = new Map();
  for (const g of DE_SAME) for (const w of g) DE_SAME_MAP.set(w, g[0]);
  const DE_CONTRACT = [[/\bin dem\b/gi, 'im'], [/\bin das\b/gi, 'ins'], [/\ban dem\b/gi, 'am'], [/\ban das\b/gi, 'ans'], [/\bzu dem\b/gi, 'zum'], [/\bzu der\b/gi, 'zur'],
    [/\bbei dem\b/gi, 'beim'], [/\bvon dem\b/gi, 'vom'], [/\bzu hause\b/gi, 'zuhause'], [/\bnach hause\b/gi, 'nachhause']];
  const DE_NUM = new Map();
  (function() {
    const ones = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
    const tens = { 20: 'zwanzig', 30: 'dreißig', 40: 'vierzig', 50: 'fünfzig', 60: 'sechzig', 70: 'siebzig', 80: 'achtzig', 90: 'neunzig' };
    ones.forEach((w, i) => DE_NUM.set(w, String(i)));
    for (const t in tens) {
      DE_NUM.set(tens[t], t);
      for (let u = 1; u < 10; u++) DE_NUM.set((u === 1 ? 'ein' : ones[u]) + 'und' + tens[t], String(+t + u));
    }
    DE_NUM.set('hundert', '100'); DE_NUM.set('einhundert', '100'); DE_NUM.set('tausend', '1000'); DE_NUM.set('eintausend', '1000');
  })();
  function deFold(w) { return w.replace(/ae/g, 'ä').replace(/oe/g, 'ö').replace(/ue/g, 'ü').replace(/ss/g, 'ß'); }
  function deStrip(w) { return w.normalize('NFC').replace(/[^\p{L}\p{N}'-]+/gu, ''); }
  function deTokens(text) {
    let t = String(text || '').normalize('NFC');
    for (const [re, to] of DE_CONTRACT) t = t.replace(re, m => (m[0] === m[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to));
    return t.split(/\s+/).map(w => ({ w, c: deStrip(w) })).filter(x => x.c).map(x => {
      const low = x.c.toLowerCase();
      const fold = deFold(low).replace(/ß/g, 'ss');
      const num = /^\d+$/.test(low) ? String(+low) : DE_NUM.get(low) || '';
      return { w: x.w, c: x.c, low, num, key: DE_SAME_MAP.get(low) || low, fold, base: fold.replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u') };
    });
  }
  // Cómo se parecen dos palabras: exact, same (equivalencia), case, umlaut, typo o null.
  function deMatch(a, r) {
    if (a.c === r.c) return 'exact';
    if (a.num && a.num === r.num) return 'exact';
    if (a.key === r.key && a.low !== r.low) return 'same';
    if (a.low === r.low) return 'case';
    if (a.fold === r.fold || a.base === r.base) return 'umlaut';
    const short = Math.min(a.base.length, r.base.length);
    if (short >= 5 && editDistance(a.base, r.base, 1) <= 1) return 'typo';
    return null;
  }
  function checkGermanOne(ans, ref) {
    // Alineación (LCS) con las palabras que se parecen: lo que queda fuera de
    // la alineación pero está en la otra frase va en otro orden.
    const n = ans.length, m = ref.length;
    const kind = ans.map(a => ref.map(r => deMatch(a, r)));
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      L[i][j] = kind[i][j] ? 1 + L[i + 1][j + 1] : Math.max(L[i + 1][j], L[i][j + 1]);
    const A = ans.map(a => ({ w: a.w, st: 'extra' })), R = ref.map(r => ({ w: r.w, c: r.c, st: 'missing' }));
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (kind[i][j] && L[i][j] === 1 + L[i + 1][j + 1]) {
        const k = kind[i][j]; A[i].st = k === 'exact' || k === 'same' ? 'ok' : k; A[i].ref = ref[j].c; A[i].at = j; R[j].st = 'ok';
        // La coma antes de una subordinada (o tras ella) también es gramática.
        if (/,$/.test(ref[j].w) && !/,$/.test(ans[i].w) && j < m - 1) A[i].comma = true;
        i++; j++;
      }
      else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    // Palabras fuera de sitio: están en las dos frases, pero no alineadas.
    for (let a = 0; a < n; a++) {
      if (A[a].st !== 'extra') continue;
      const b = R.findIndex((r, k) => r.st === 'missing' && kind[a][k] && kind[a][k] !== 'typo');
      if (b >= 0) { A[a].st = 'order'; A[a].ref = ref[b].c; R[b].st = 'order'; }
    }
    const count = st => A.filter(x => x.st === st).length;
    const missing = R.filter(x => x.st === 'missing').map(x => x.c);
    const issues = { case: count('case'), umlaut: count('umlaut'), typo: count('typo'), order: count('order'), extra: count('extra'), missing: missing.length, comma: A.filter(x => x.comma).length };
    const cost = issues.case * 1 + issues.umlaut * 0.5 + issues.typo * 1 + issues.order * 2 + issues.extra * 2 + issues.missing * 2 + issues.comma * 0.5;
    return { answer: A, reference: R, missing, issues, cost };
  }
  // Modo «escribir la respuesta» en cualquier tarjeta (vocabulario): tolerante
  // con la puntuación y con la mayúscula de lo que va en minúscula, estricto
  // con el género (der/die/das).
  const DE_GENDER = new Set(['der', 'die', 'das']);
  const DE_ART_ANY = new Set(['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines', 'kein', 'keine']);
  // Otro orden válido (verbo en segundo lugar): en la oración principal
  // alemana lo que manda es que el verbo conjugado vaya segundo, no qué va
  // delante. «Morgen habe ich ein Konzert» = «Ich habe morgen ein Konzert».
  // Si tu oración solo cambia lo de delante por algo que en la tarjeta iba
  // detrás del verbo, y el verbo sigue segundo, vale. «Morgen ich habe…» no.
  const V2_PRON = new Set('ich du er sie es wir ihr man mich mir dich dir ihn ihm uns euch ihnen sich'.split(' '));
  const V2_CONJ = new Set('und aber oder denn sondern'.split(' '));
  const V2_SUB = new Set('weil dass ob wenn als obwohl damit nachdem bevor während bis falls sodass seitdem sobald solange wie was wer wo wann warum wohin woher wieso weshalb'.split(' '));
  const V2_NOVERB = new Set([...V2_PRON, ...V2_CONJ, ...V2_SUB, ...DE_ART_ANY, 'mein', 'meine', 'dein', 'deine', 'sein', 'seine', 'unser', 'unsere', 'ihre',
    'nicht', 'auch', 'noch', 'schon', 'sehr', 'in', 'an', 'auf', 'mit', 'nach', 'bei', 'von', 'zu', 'aus', 'für', 'ohne', 'um', 'seit', 'vor', 'über',
    'unter', 'hinter', 'neben', 'zwischen', 'durch', 'gegen', 'im', 'am', 'ins', 'ans', 'zum', 'zur', 'beim', 'vom']);
  // A y R: palabras (en minúscula) de una misma oración, tuya y de la tarjeta.
  // Devuelve los índices de R en tu orden, o null si no es un cambio válido.
  function v2Clause(A, R, eq) {
    const n = R.length;
    const W = R.map(x => (typeof x === 'string' ? x : x.low));
    if (A.length !== n || n < 3) return null;
    let s = 0;
    while (s < n - 2 && V2_CONJ.has(W[s]) && eq(A[s], R[s])) s++;
    if (V2_SUB.has(W[s])) return null; // subordinada o pregunta: el orden es fijo
    const range = (a, b) => { const o = []; for (let k = a; k < b; k++) o.push(k); return o; };
    const seqEq = (a, ix) => a.length === ix.length && a.every((w, k) => eq(w, R[ix[k]]));
    for (let p = s + 1; p <= Math.min(s + 4, n - 1); p++) {
      if (V2_NOVERB.has(W[p])) continue;
      for (let q = s + 1; q <= Math.min(s + 4, n - 1); q++) {
        if (!eq(A[q], R[p])) continue;
        const X = range(s, p), rest = range(p + 1, n), Z = A.slice(s, q);
        if (seqEq(Z, X)) continue;
        for (let pz = 0; pz + Z.length <= rest.length; pz++) {
          if (!seqEq(Z, rest.slice(pz, pz + Z.length))) continue;
          const left = rest.slice(0, pz).concat(rest.slice(pz + Z.length));
          // Lo que sale de delante va donde estaba lo otro o justo tras el
          // verbo (después de los pronombres); un pronombre, siempre tras el verbo.
          let k0 = 0;
          while (k0 < left.length && V2_PRON.has(W[left[k0]])) k0++;
          const spots = X.length === 1 && V2_PRON.has(W[X[0]]) ? [k0, Math.min(pz, k0)] : [pz, k0];
          for (const at of spots) {
            const mid = left.slice(0, at).concat(X, left.slice(at));
            if (seqEq(A.slice(q + 1), mid)) return range(0, s).concat(rest.slice(pz, pz + Z.length), [p], mid);
          }
        }
      }
    }
    return null;
  }
  // Frase escrita: la referencia reordenada como tú (tokens de deTokens), o null.
  function v2Variant(ans, ref) {
    const eq = (a, r) => !!deMatch(a, r);
    const out = [];
    let i = 0, changed = false, start = true;
    while (i < ref.length) {
      let j = i;
      while (j < ref.length - 1 && !/[,;:.!?]$/.test(ref[j].w)) j++;
      const R = ref.slice(i, j + 1), A = ans.slice(i, j + 1);
      const perm = A.length === R.length ? v2Clause(A, R, eq) : null;
      if (perm && perm.some((k, t) => k !== t)) {
        changed = true;
        const tail = (/[^\p{L}\p{N}'-]+$/u.exec(R[R.length - 1].w) || [''])[0];
        const strip = t => Object.assign({}, t, { w: t.w.replace(/[^\p{L}\p{N}'-]+$/u, '') });
        const re = perm.map(k => strip(R[k]));
        if (start) {
          const up = t => Object.assign(t, { w: t.w[0].toUpperCase() + t.w.slice(1), c: t.c[0].toUpperCase() + t.c.slice(1) });
          const down = t => Object.assign(t, { w: t.w.toLowerCase(), c: t.c.toLowerCase() });
          const oldFirst = re[perm.indexOf(0)];
          if (perm[0] !== 0 && ORDER_LOWER.has(oldFirst.low)) down(oldFirst);
          up(re[0]);
        }
        re[re.length - 1].w += tail;
        out.push(...re);
      } else out.push(...R);
      start = /[.!?]$/.test(ref[j].w);
      i = j + 1;
    }
    return changed ? out : null;
  }
  // Respuestas válidas que se leen del reverso: «schauen / sehen» son dos,
  // «der Zahn · die Zähne» vale con el singular, lo de entre paréntesis sobra.
  function backVariants(back) {
    const out = [];
    const add = t => { t = String(t || '').replace(/\s+/g, ' ').trim(); if (t && !out.includes(t)) out.push(t); };
    const full = String(back || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (!full) return [String(back || '').trim()];
    add(full);
    const head = full.split(/\s+·\s+|\s*;\s*/)[0];
    add(head);
    const parts = head.split(/\s+\/\s+/);
    if (parts.length > 1) {
      const first = parts[0].split(' ');
      parts.forEach(p => {
        add(p);
        // «Fernsehen schauen / gucken»: la alternativa cambia la última palabra.
        if (first.length > 1 && !/\s/.test(p.trim())) add(first.slice(0, -1).concat(p.trim()).join(' '));
      });
    }
    return out;
  }
  function genderPass(ans, ref, res) {
    if (!ref.length || !DE_GENDER.has(ref[0].low) || ref.length < 2) return;
    const want = ref[0].low, got = ans[0] ? ans[0].low : '';
    if (got === want) return;
    if (got && DE_ART_ANY.has(got)) {
      res.gender = { want: ref[0].c, got: ans[0].c, noun: ref[1].c };
      if (res.answer[0].st === 'extra' && res.reference[0].st === 'missing') { res.answer[0].st = 'gender'; res.answer[0].ref = ref[0].c; res.reference[0].st = 'ok'; }
    } else res.gender = { want: ref[0].c, got: '', noun: ref[1].c };
  }
  // Dictado (escuchar y escribir): la coma no cuenta, y un artículo cambiado
  // («die Hund» por «der Hund», «den» por «dem») se dice como tal: género o caso.
  function articlePass(ans, ref, res) {
    res.articles = [];
    const A = res.answer, R = res.reference;
    for (let a = 0; a < A.length; a++) {
      if (A[a].st !== 'extra' || !DE_ART_ANY.has(ans[a].low)) continue;
      const b = A.findIndex((x, k) => k > a && x.at !== undefined && (x.st === 'ok' || x.st === 'case' || x.st === 'umlaut' || x.st === 'typo'));
      const j = b >= 0 ? A[b].at - 1 : -1;
      if (j < 0 || R[j].st !== 'missing' || !DE_ART_ANY.has(ref[j].low)) continue;
      A[a].st = 'gender'; A[a].ref = ref[j].c; R[j].st = 'ok';
      res.articles.push({ want: ref[j].c, got: ans[a].c, noun: ref[j + 1] ? ref[j + 1].c : '' });
    }
  }
  function scoreOne(ans, ref, word, dict) {
    const res = checkGermanOne(ans, ref);
    if (dict) {
      res.answer.forEach(x => { x.comma = false; });
      articlePass(ans, ref, res);
      const count = st => res.answer.filter(x => x.st === st).length;
      res.missing = res.reference.filter(x => x.st === 'missing').map(x => x.c);
      const is = res.issues = { case: count('case'), umlaut: count('umlaut'), typo: count('typo'), order: count('order'), extra: count('extra'), missing: res.missing.length, comma: 0, article: res.articles.length };
      res.cost = is.case + is.umlaut * 0.5 + is.typo + is.order * 2 + is.extra * 2 + is.missing * 2 + is.article * 2;
      return res;
    }
    if (!word) return res;
    // Mayúscula donde va minúscula (p. ej. «Der» al empezar): no cuenta.
    res.answer.forEach(x => { if (x.st === 'case' && x.ref && x.ref[0] === x.ref[0].toLowerCase()) x.st = 'ok'; x.comma = false; });
    genderPass(ans, ref, res);
    const count = st => res.answer.filter(x => x.st === st).length;
    res.missing = res.reference.filter(x => x.st === 'missing').map(x => x.c);
    if (res.gender && !res.gender.got) res.missing = res.missing.filter((w, k) => !(k === 0 && w.toLowerCase() === res.gender.want.toLowerCase()));
    const is = res.issues = { case: count('case'), umlaut: count('umlaut'), typo: count('typo'), order: count('order'), extra: count('extra'), missing: res.missing.length, comma: 0, gender: res.gender ? 1 : 0 };
    res.cost = is.case + is.umlaut * 0.5 + is.typo + is.order * 2 + is.extra * 2 + is.missing * 2 + is.gender * 3;
    return res;
  }
  function checkGerman(answer, reference, accept, opts) {
    const word = !!(opts && opts.word), dict = !!(opts && opts.dictation);
    const ans = deTokens(answer);
    if (!ans.length) return { level: 'empty', answer: [], reference: deTokens(reference).map(t => ({ w: t.w, st: 'missing' })), notes: [], issues: {} };
    const refs = (Array.isArray(reference) ? reference : [reference]).concat(String(accept || '').split('\n').map(x => x.trim()).filter(Boolean));
    let best = null;
    refs.forEach((r, k) => {
      const toks = deTokens(r);
      const res = scoreOne(ans, toks, word, dict); res.alt = k > 0 && !(Array.isArray(reference) && k < reference.length) ? r : '';
      if (!best || res.cost < best.cost) best = res;
      // Frase: también vale con otro elemento delante si el verbo sigue segundo.
      const v2 = !word && !dict ? v2Variant(ans, toks) : null;
      if (v2) { const alt = scoreOne(ans, v2, word, dict); alt.alt = res.alt; alt.v2 = true; if (alt.cost < best.cost) best = alt; }
    });
    const is = best.issues;
    const big = is.order + is.extra + is.missing + (is.article || 0);
    best.level = best.gender ? 'off' : !best.cost ? 'ok' : !big && !is.typo && is.case + is.umlaut + is.comma <= 2 ? 'close' : big <= 1 && best.cost <= 3 ? 'close' : 'off';
    const pick = st => best.answer.filter(x => x.st === st);
    const notes = [];
    if (best.gender) notes.push(best.gender.got
      ? 'Género: ' + best.gender.want + ' ' + best.gender.noun + ' (no ' + best.gender.got + ')'
      : 'Falta el artículo: ' + best.gender.want + ' ' + best.gender.noun);
    (best.articles || []).forEach(x => notes.push('Artículo: ' + x.want + (x.noun ? ' ' + x.noun : '') + ' (no ' + x.got + ')'));
    const upper = w => !!w && w[0] !== w[0].toLowerCase();
    const caseWords = pick('case');
    const starts = caseWords.filter(x => upper(x.ref) && x.at === 0 && !word);
    const nouns = caseWords.filter(x => upper(x.ref) && (x.at !== 0 || word));
    const lowers = caseWords.filter(x => !upper(x.ref));
    if (nouns.length) notes.push('Sustantivo con mayúscula: ' + nouns.map(x => x.ref).join(', '));
    if (starts.length) notes.push('Mayúscula al empezar: ' + starts.map(x => x.ref).join(', '));
    if (lowers.length) notes.push('Va en minúscula: ' + lowers.map(x => x.ref).join(', '));
    const commas = best.answer.filter(x => x.comma);
    if (commas.length) notes.push('Falta la coma tras: ' + commas.map(x => x.ref).join(', '));
    if (pick('umlaut').length) notes.push('Umlaut / ß: ' + pick('umlaut').map(x => x.ref).join(', '));
    if (pick('typo').length) notes.push('Errata: ' + pick('typo').map(x => x.ref).join(', '));
    if (pick('order').length) notes.push('En otro sitio: ' + pick('order').map(x => x.ref).join(', ') + (word ? '' : ' (mira dónde va el verbo)'));
    if (best.missing.length) notes.push('Falta: ' + best.missing.join(' '));
    if (pick('extra').length) notes.push('Sobra o es distinto: ' + pick('extra').map(x => x.w).join(' '));
    best.notes = notes;
    return best;
  }
  // Comprueba lo escrito para una tarjeta: frase (v556) o palabra (modo escribir).
  function checkCard(answer, card) {
    card = card || {};
    if (isTypeCard(card)) return checkGerman(answer, card.back, card.accept);
    return checkGerman(answer, backVariants(card.back), card.accept, { word: true });
  }
  // Calificación que se sugiere (él la confirma): lo que tardó en empezar a
  // escribir dice cuánto le costó recordarla. Nunca se aplica sola.
  // Dictado: lo que oíste, comparado con la frase alemana guardada.
  function checkDictation(answer, de) { return checkGerman(answer, de, '', { dictation: true }); }
  function suggestGrade(level, startMs) {
    if (level === 'off') return 1;
    if (level === 'close') return 2;
    if (level !== 'ok') return 0;
    const t = Number(startMs);
    if (!Number.isFinite(t) || t <= 0) return 3;
    return t <= 3000 ? 4 : t <= 9000 ? 3 : 2;
  }

  // Añade lo leído a db.deutschCards sin duplicar (ids estables).
  function insert(store, parsed, now = Date.now(), { reverse = false } = {}) {
    store.decks = store.decks || []; store.cards = store.cards || [];
    const deckById = new Map(store.decks.map(d => [d.id, d]));
    const cardIds = new Set(store.cards.map(c => c.id));
    let added = 0, duplicates = 0;
    const touched = [];
    for (const deck of parsed.decks) {
      const name = String(deck.name || 'Tarjetas').trim() || 'Tarjetas';
      const id = deck.id || deckIdFor(name);
      let d = deckById.get(id);
      if (!d) { d = { id, name, createdAt: now }; store.decks.push(d); deckById.set(id, d); }
      else if (d.deletedAt) { delete d.deletedAt; d.updatedAt = now; }
      touched.push(d);
      for (const raw of deck.cards) {
        const variants = [raw];
        if (reverse && raw.kind !== 'cloze' && !raw.id) variants.push(Object.assign({}, raw, { front: raw.back, back: raw.front, reversed: true }));
        for (const c of variants) {
          const cid = c.id || textCardId(name + (c.kind === 'cloze' ? '#c' + c.ord : ''), c.front, c.back);
          if (cardIds.has(cid)) { duplicates++; continue; }
          const card = { id: cid, deckId: id, front: c.front, back: c.back, createdAt: now };
          for (const k of ['extra', 'hint', 'example', 'more', 'note', 'known', 'kind', 'ord', 'seed', 'suspended', 'tags']) if (c[k] !== undefined && c[k] !== '' && c[k] !== false) card[k] = c[k];
          store.cards.push(card); cardIds.add(cid); added++;
        }
      }
    }
    return { added, duplicates, decks: touched };
  }

  // Exporta como «Notas en texto plano» de Anki (se puede volver a importar en Anki).
  function exportText(store, deckIds) {
    const want = deckIds ? new Set(deckIds) : null;
    const decks = new Map((store.decks || []).map(d => [d.id, d]));
    const q = s => /[\t\n"]/.test(s) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s);
    const lines = ['#separator:tab', '#html:false', '#deck column:3'];
    for (const c of store.cards || []) {
      if (c.deletedAt || (want && !want.has(c.deckId))) continue;
      const d = decks.get(c.deckId);
      if (!d || d.deletedAt) continue;
      const notes = [c.example, c.more, c.note, c.extra].map(x => String(x || '').trim()).filter(Boolean).join('\n\n');
      lines.push([q(c.front), q(c.back + (notes ? '\n\n' + notes : '')), q(d.name)].join('\t'));
    }
    return lines.join('\n') + '\n';
  }

  // ---------- Hoja de ruta de las nuevas ----------
  // Las nuevas ya no salen en el orden de importación (mazo tras mazo, y los
  // Goethe en orden alfabético: ab-, an-, auf-… = separables seguidas). La
  // ruta se calcula del contenido, igual en todos los aparatos:
  // 1) nivel del mazo (A1 antes que A2…; deck.level o el nombre; una clase
  //    cuenta como el nivel del curso y la más reciente lleva un empujón),
  // 2) todos los mazos mezclados en proporción a lo que les queda,
  // 3) lo fácil antes dentro del mismo nivel,
  // 4) nunca dos del mismo tipo seguidas y como mucho una separable de cada 5.
  const LEVELS = { A1: 0, A2: 1, B1: 2, B2: 3, C1: 4, C2: 5 };
  const CLASS_LEVEL = 1.5, LOW_LEVEL = 4, SEP_GAP = 5, ROUTE_WINDOW = 40;
  const SEP_PREFIX = /^(ab|an|auf|aus|bei|ein|fern|fest|her|hin|los|mit|nach|statt|vor|weg|weiter|zu|zurück|zusammen|um|durch|dabei|dazu|vorbei|herein|heraus|hinaus|hinein)(?=[a-zäöüß]{3,})/;
  const NOT_SEP = new Set(['antworten', 'zusammen', 'mitten', 'außen', 'umsonst', 'ebenfalls', 'überzeugen', 'zuerst', 'zuletzt', 'nachher', 'vorher', 'herzlichen', 'zufrieden', 'abends', 'morgens']);
  const NOT_VERB = new Set(['zusammen', 'mitten', 'außen', 'umsonst', 'ebenfalls', 'zuerst', 'zuletzt', 'nachher', 'vorher', 'herzlichen', 'zufrieden', 'abends', 'morgens', 'oben', 'unten', 'innen', 'neben', 'zwischen', 'gestern', 'morgen', 'trotzdem', 'deswegen', 'deshalb', 'wegen', 'eigentlich', 'übrigens', 'unbedingt', 'insgesamt', 'mindestens', 'damals', 'zunächst', 'jedoch', 'allerdings', 'stattdessen', 'dagegen', 'danach', 'gelegentlich', 'zufällig', 'eben', 'seltsam']);
  function mainGerman(back) {
    return String(back || '').split(/\s+[\/·|]\s+|\n/)[0].replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function cardType(card) {
    if (!card) return 'palabra';
    if (card.kind === 'cloze') return 'frase';
    const de = mainGerman(card.back), words = de.split(' ').filter(Boolean);
    if (/[.!?…]$/.test(de) || words.length >= 5) return 'frase';
    if (/^(der|die|das)\s/i.test(de) && /^[A-ZÄÖÜ]/.test(words[1] || '')) return 'sustantivo';
    if (/(^|\s)sich(\s|$)/.test(de) || /\b(etwas|jemandem|jemanden|jdm|jdn|etw)\b/.test(de)) return 'verbo-prep';
    if (words.length >= 2 && /^[a-zäöüß]+$/.test(words[0]) && /^(von|auf|über|um|an|mit|für|vor|nach|zu|bei|aus|in)$/.test(words[words.length - 1])) return 'verbo-prep';
    const w = words.length === 1 ? words[0] : '';
    if (w && /^[a-zäöüß]+$/.test(w) && /(en|ern|eln)$/.test(w) && !NOT_SEP.has(w) && SEP_PREFIX.test(w)) return 'separable';
    if (w && /^[a-zäöüß]+$/.test(w) && /[^aeiouäöü](en|ern|eln)$/.test(w) && w.length > 4 && !NOT_VERB.has(w)) return 'verbo';
    if (words.length >= 2) return 'expresion';
    return 'palabra';
  }
  // 0 (fácil) … 1 (difícil): varios significados, largo, tipo complicado.
  function cardDifficulty(card) {
    const front = String(card && card.front || ''), back = String(card && card.back || '');
    const type = cardType(card);
    const meanings = (front.match(/\s\/\s|,\s|;/g) || []).length + (front.includes('(') ? 0.5 : 0) + (back.match(/\s\/\s/g) || []).length * 0.5;
    const len = Math.min(1, mainGerman(back).length / 40);
    const base = { separable: 0.35, 'verbo-prep': 0.35, frase: 0.4, expresion: 0.25, verbo: 0.15, sustantivo: 0.1, palabra: 0.05 }[type] || 0.2;
    return Math.max(0, Math.min(1, base + Math.min(0.35, meanings * 0.12) + len * 0.3));
  }
  function classNumber(deck) {
    const m = /^clase[\s-]*(\d+)/i.exec(String(deck && (deck.name || '')).trim()) || /^clase-(\d+)/i.exec(String(deck && deck.id || ''));
    return m ? Number(m[1]) : 0;
  }
  function deckLevel(deck) {
    if (!deck) return CLASS_LEVEL;
    const own = String(deck.level || '').toUpperCase();
    if (own in LEVELS) return LEVELS[own];
    const name = String(deck.name || '');
    if (/prioridad baja|reconocimiento/i.test(name)) return LOW_LEVEL;
    const m = /\b([ABC][12])\b/i.exec(name);
    if (m) return LEVELS[m[1].toUpperCase()];
    return CLASS_LEVEL;
  }
  // cards: las nuevas (en su orden de mazo); decks: Map o lista de mazos.
  // recent: tipos de las últimas nuevas ya enseñadas (la más reciente al final),
  // para que la ruta siga alternando desde donde lo dejaste.
  // Devuelve las mismas tarjetas en el orden de la ruta.
  function newRoute(cards, decks, { recent = [] } = {}) {
    const deckMap = decks instanceof Map ? decks : new Map((decks || []).map(d => [d.id, d]));
    let latest = 0;
    for (const d of deckMap.values()) latest = Math.max(latest, classNumber(d));
    const byDeck = new Map();
    for (const c of cards || []) { if (!byDeck.has(c.deckId)) byDeck.set(c.deckId, []); byDeck.get(c.deckId).push(c); }
    const rows = [];
    for (const [deckId, list] of byDeck) {
      const deck = deckMap.get(deckId);
      let level = deckLevel(deck);
      if (latest && classNumber(deck) === latest) level -= 0.5; // la clase de esta semana, un poco antes
      list.forEach((c, i) => {
        const frac = list.length > 1 ? i / (list.length - 1) : 0.5;
        const diff = cardDifficulty(c);
        rows.push({ c, type: cardType(c), key: level * 0.6 + frac + diff * 0.5, tie: hash(String(c.id)) });
      });
    }
    rows.sort((a, b) => a.key - b.key || (a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0));
    const out = [];
    let prevType = recent.length ? recent[recent.length - 1] : '', sinceSep = SEP_GAP;
    for (let i = recent.length - 1, n = 1; i >= 0 && n < SEP_GAP; i--, n++) if (recent[i] === 'separable') { sinceSep = n; break; }
    while (rows.length) {
      const limit = Math.min(rows.length, ROUTE_WINDOW);
      let pick = -1;
      for (let i = 0; i < limit && pick < 0; i++) {
        const t = rows[i].type;
        if (t === prevType) continue;
        if (t === 'separable' && sinceSep < SEP_GAP) continue;
        pick = i;
      }
      if (pick < 0) for (let i = 0; i < limit && pick < 0; i++) if (rows[i].type !== prevType) pick = i;
      if (pick < 0) pick = 0;
      const r = rows.splice(pick, 1)[0];
      out.push(r.c);
      prevType = r.type;
      sinceSep = r.type === 'separable' ? 1 : sinceSep + 1;
    }
    return out;
  }

  return {
    MIN, HOUR, DAY, GRADES, DEFAULTS, config, dayStart, dayKey, addDays,
    fresh, answer, preview, formatInterval, buildStates, todayCounts, next,
    htmlToText, decodeEntities, clozeNumbers, clozeParts, plainCloze, hash, deckIdFor, textCardId,
    splitRows, parseText, parsePack, insert, exportText, parseExamples, examplesText, cardExtras,
    listenPool, checkTranslation, listenAlts, addListenAlt, checkDictation, isTypeCard, checkGerman, checkCard, backVariants, suggestGrade,
    cardType, cardDifficulty, deckLevel, newRoute,
    orderSplit, orderUsable, orderPool, orderLowerSet, orderItem, orderAlts, addOrderAlt, checkOrder, orderHint,
    caseLexicon, caseItem, casePool, caseSame,
  };
});
