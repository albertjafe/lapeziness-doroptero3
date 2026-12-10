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
  function next(cards, states, { now = Date.now(), cfg = DEFAULTS, newDone = 0, reviewDone = 0, shownNew = 0, shownReview = 0, skip = null } = {}) {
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
  // Las frases con traducción guardada («alemán | español» en «Más ejemplos»).
  // El ejemplo de la tarjeta no tiene traducción, así que no entra.
  function listenPool(cards) {
    const out = [];
    for (const c of cards || []) {
      if (!c || c.deletedAt) continue;
      const seen = new Set();
      for (const e of parseExamples(c.more)) {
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
  function normWord(w) {
    const n = String(w || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ]+/g, '');
    return ES_SAME[n] || n;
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
  function checkTranslation(answer, reference) {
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

  return {
    MIN, HOUR, DAY, GRADES, DEFAULTS, config, dayStart, dayKey, addDays,
    fresh, answer, preview, formatInterval, buildStates, todayCounts, next,
    htmlToText, decodeEntities, clozeNumbers, clozeParts, plainCloze, hash, deckIdFor, textCardId,
    splitRows, parseText, parsePack, insert, exportText, parseExamples, examplesText, cardExtras,
    listenPool, checkTranslation,
  };
});
