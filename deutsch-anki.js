/* Importar mazos de Anki (.apkg / .colpkg), 29-11-2026.
 * Lee la colección (SQLite, comprimida con zstd en las versiones nuevas),
 * pinta cada tarjeta con su plantilla como haría Anki y conserva el progreso
 * (intervalo, facilidad, vencimiento, suspendidas). Imágenes y audio no se
 * importan: se guarda el texto. Las bibliotecas (fflate, fzstd, sql.js) están
 * en vendor/anki y solo se cargan al importar un .apkg. */
(function(root, factory) {
  const core = typeof module === 'object' && module.exports ? require('./deutsch-core') : root.DeutschCore;
  const api = factory(root, core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeutschAnki = api;
})(typeof window !== 'undefined' ? window : globalThis, function(root, C) {
  'use strict';
  const utf8 = bytes => bytes ? new TextDecoder().decode(bytes) : '';

  // Protobuf mínimo: solo lo que guarda Anki en notetypes/templates.
  function pb(bytes) {
    const out = {};
    if (!bytes || !bytes.length) return out;
    let i = 0;
    const varint = () => { let r = 0, s = 0, b; do { b = bytes[i++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80 && i < bytes.length); return r; };
    while (i < bytes.length) {
      const key = varint(), field = Math.floor(key / 8), wire = key & 7;
      let value;
      if (wire === 0) value = varint();
      else if (wire === 2) { const len = varint(); value = bytes.subarray(i, i + len); i += len; }
      else if (wire === 1) { i += 8; continue; }
      else if (wire === 5) { i += 4; continue; }
      else break;
      (out[field] || (out[field] = [])).push(value);
    }
    return out;
  }

  // Plantillas de Anki: {{Campo}}, {{#Campo}}…{{/Campo}}, {{^Campo}}, filtros.
  function render(template, fields, hints) {
    let s = String(template || '');
    const value = name => fields[name] !== undefined ? fields[name] : '';
    for (let guard = 0; guard < 30; guard++) {
      const before = s;
      s = s.replace(/\{\{([#^])\s*([^}]+?)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/g, (m, kind, name, inner) => {
        const has = !!C.htmlToText(value(name.split(':').pop().trim()));
        return (kind === '#') === has ? inner : '';
      });
      if (s === before) break;
    }
    return s.replace(/\{\{([^{}]+)\}\}/g, (m, expr) => {
      const parts = expr.trim().split(':');
      const name = parts.pop().trim();
      const filters = parts.map(p => p.trim().split(/\s+/)[0].toLowerCase());
      if (name === 'FrontSide' || filters.includes('type')) return '';
      if (['Tags', 'Deck', 'Subdeck', 'Card', 'CardFlag', 'Type', 'CardID'].includes(name)) return '';
      if (filters.includes('hint')) { const h = C.htmlToText(value(name)); if (h && hints) hints.push(h); return ''; }
      return value(name);
    });
  }

  function rows(db, sql) {
    const result = db.exec(sql);
    if (!result.length) return [];
    const { columns, values } = result[0];
    return values.map(v => { const o = {}; columns.forEach((c, i) => { o[c] = v[i]; }); return o; });
  }
  const byOrd = (a, b) => (a.ord || 0) - (b.ord || 0);

  function readModels(db, col, hasTable) {
    const models = new Map();
    if (col.models && String(col.models).length > 2) {
      for (const [id, m] of Object.entries(JSON.parse(col.models))) {
        models.set(String(id), {
          cloze: m.type === 1,
          fields: (m.flds || []).slice().sort(byOrd).map(f => f.name),
          tmpls: (m.tmpls || []).slice().sort(byOrd).map(t => ({ q: t.qfmt || '', a: t.afmt || '' })),
        });
      }
      return models;
    }
    if (!hasTable('notetypes')) return models;
    for (const nt of rows(db, 'select id, config from notetypes')) {
      const cfg = pb(nt.config);
      const id = String(nt.id);
      models.set(id, {
        cloze: (cfg[1] && cfg[1][0]) === 1,
        fields: rows(db, 'select ord, name from fields where ntid = ' + nt.id + ' order by ord').map(f => f.name),
        tmpls: rows(db, 'select ord, config from templates where ntid = ' + nt.id + ' order by ord').map(t => {
          const c = pb(t.config);
          return { q: utf8(c[1] && c[1][0]), a: utf8(c[2] && c[2][0]) };
        }),
      });
    }
    return models;
  }

  function readDecks(db, col, hasTable) {
    const decks = new Map();
    if (col.decks && String(col.decks).length > 2) {
      for (const [id, d] of Object.entries(JSON.parse(col.decks))) decks.set(String(id), String(d.name || 'Anki'));
    } else if (hasTable('decks')) {
      for (const d of rows(db, 'select id, name from decks')) decks.set(String(d.id), String(d.name || 'Anki').replace(/\x1f/g, '::'));
    }
    return decks;
  }

  // bytes: el .apkg entero. libs: {unzipSync, zstd, SQL}.
  function parseCollection(bytes, libs, { now = Date.now() } = {}) {
    const names = [];
    let files;
    try {
      files = libs.unzipSync(bytes, { filter: f => { names.push(f.name); return /^collection\.anki(2|21|21b)$/.test(f.name); } });
    } catch (e) { throw new Error('No puedo abrir el archivo: no parece un mazo de Anki (.apkg).'); }
    let raw = null;
    if (files['collection.anki21b']) raw = libs.zstd(files['collection.anki21b']);
    else raw = files['collection.anki21'] || files['collection.anki2'];
    if (!raw) throw new Error('Este archivo no tiene una colección de Anki dentro.');
    const media = names.filter(n => /^\d+$/.test(n)).length;
    const db = new libs.SQL.Database(raw);
    try {
      const tables = new Set(rows(db, "select name from sqlite_master where type = 'table'").map(r => r.name));
      const hasTable = name => tables.has(name);
      if (!hasTable('notes') || !hasTable('cards')) throw new Error('La colección de Anki no tiene notas.');
      const colCols = rows(db, 'pragma table_info(col)').map(r => r.name);
      const col = rows(db, 'select ' + ['crt', 'models', 'decks'].filter(c => colCols.includes(c)).join(', ') + ' from col')[0] || {};
      const crtDay = C.dayStart((Number(col.crt) || Math.floor(now / 1000)) * 1000);
      const dayDue = n => C.addDays(crtDay, Number(n) || 0);
      const models = readModels(db, col, hasTable);
      const decks = readDecks(db, col, hasTable);
      const notes = new Map(rows(db, 'select id, mid, flds, tags from notes').map(n => [n.id, n]));
      const cards = rows(db, 'select id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses, odid, odue from cards order by id');
      const out = new Map();
      let skipped = 0;
      for (const c of cards) {
        const note = notes.get(c.nid);
        const model = note && models.get(String(note.mid));
        if (!note || !model) { skipped++; continue; }
        const values = String(note.flds || '').split('\x1f');
        const fields = {};
        model.fields.forEach((name, i) => { fields[name] = values[i] !== undefined ? values[i] : ''; });
        const hints = [];
        const card = { id: 'a' + c.id };
        if (model.cloze) {
          const tmpl = model.tmpls[0] || { q: '', a: '' };
          const m = /\{\{cloze:([^}]+)\}\}/i.exec(tmpl.q);
          const fieldName = m ? m[1].split(':').pop().trim() : model.fields[0];
          const text = C.htmlToText(fields[fieldName] || '');
          const ord = Number(c.ord) + 1;
          if (!C.clozeNumbers(text).includes(ord)) { skipped++; continue; }
          card.kind = 'cloze'; card.ord = ord; card.front = text;
          card.back = model.fields.filter(n => n !== fieldName).map(n => C.htmlToText(fields[n])).filter(Boolean).join('\n');
        } else {
          const tmpl = model.tmpls[c.ord] || model.tmpls[0] || { q: '{{' + model.fields[0] + '}}', a: '{{' + (model.fields[1] || model.fields[0]) + '}}' };
          let answerHtml = render(tmpl.a, fields, null);
          const hr = answerHtml.search(/<hr[^>]*id\s*=\s*["']?answer["']?[^>]*>/i);
          if (hr >= 0) answerHtml = answerHtml.slice(hr).replace(/^<hr[^>]*>/i, '');
          card.front = C.htmlToText(render(tmpl.q, fields, hints));
          card.back = C.htmlToText(answerHtml);
          if (!card.front) { skipped++; continue; }
          if (!card.back) card.back = '—';
          if (hints.length) card.hint = hints.join('\n');
        }
        let did = c.did, due = c.due;
        if (c.odid) { did = c.odid; due = c.odue; }
        const ease = c.factor ? c.factor / 1000 : 2.5;
        if (c.type === 2) card.seed = { p: 'review', ivl: Math.max(1, c.ivl), ease, due: dayDue(due), reps: c.reps, lapses: c.lapses };
        else if (c.type === 1) card.seed = { p: 'learning', ivl: 0, ease, due: c.queue === 1 ? due * 1000 : 0, reps: c.reps, lapses: c.lapses };
        else if (c.type === 3) card.seed = { p: 'relearning', ivl: Math.max(1, c.ivl), ease, due: c.queue === 1 ? due * 1000 : c.queue === 3 ? dayDue(due) : 0, reps: c.reps, lapses: c.lapses };
        if (c.queue === -1) card.suspended = true;
        const order = c.type === 0 ? Number(due) || 0 : -1;
        const name = decks.get(String(did)) || 'Anki';
        if (!out.has(name)) out.set(name, []);
        out.get(name).push({ card, order, id: c.id });
      }
      const result = [...out].map(([name, list]) => ({
        name,
        cards: list.sort((a, b) => a.order - b.order || a.id - b.id).map(x => x.card),
      })).filter(d => d.cards.length);
      if (!result.length) throw new Error('No he encontrado tarjetas en este mazo de Anki.');
      return { decks: result, skipped, media, notes: notes.size, format: 'apkg' };
    } finally { db.close(); }
  }

  // ---------- Navegador: bibliotecas bajo demanda ----------
  let libsPromise = null;
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('No he podido cargar el lector de Anki. Hace falta conexión la primera vez que importas un .apkg.'));
      document.head.appendChild(s);
    });
  }
  function libs() {
    if (!libsPromise) {
      libsPromise = (async () => {
        const base = 'vendor/anki/';
        if (!root.fflate) await loadScript(base + 'fflate.js?v=0.8.2');
        if (!root.fzstd) await loadScript(base + 'fzstd.js?v=0.1.1');
        if (!root.initSqlJs) await loadScript(base + 'sql-wasm.js?v=1.13.0');
        const SQL = await root.initSqlJs({ locateFile: f => base + f + '?v=1.13.0' });
        return { unzipSync: root.fflate.unzipSync, zstd: root.fzstd.decompress, SQL };
      })().catch(e => { libsPromise = null; throw e; });
    }
    return libsPromise;
  }
  async function parseFile(buffer) {
    return parseCollection(new Uint8Array(buffer), await libs());
  }

  return { pb, render, parseCollection, parseFile, libs };
});
