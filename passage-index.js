/* Índice de la obra y pasajes «a la primera, en frío» (1-1-2027, v589).
   Pedido de Alberto: bajo «Iniciar», un esquema de la obra (secciones y, dentro,
   pasajes), elegir qué pasaje se estudia, y apuntar cuándo sale perfecto (sin
   fallos, sin tensión y con la técnica clara) a la primera.
   Un solo gesto: «ya sale». La app sabe si es en frío (hoy aún no se ha
   estudiado ese pasaje) o tras N minutos, que son los estudiados hoy.

   Datos:
   - Secciones y pasajes: db.journalSections y db.passageTracker.passages (los de
     siempre) con role:'section', parentId, order, difficulty, prior.
   - db.passageLog = [{ id, kind, passageId, obraId, movId, day, at, secs, … }],
     solo se añade; deshacer = undone:true.
       kind 'study' (secs del pasaje en una sesión), 'cold' (ok sí/no, primera
       vez del día) y 'clean' (salió tras `secs` de hoy).
   - Sesiones con pasajes anteriores a la v589: salen de su nota del diario.
   Asentado = SOLID días de trabajo seguidos saliendo en frío. Un día en que
   hizo falta estudiarlo antes, o en que no salió, vuelve a empezar la cuenta. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PassageIndex = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const SOLID = 3;        // días seguidos en frío
  const MIN_SECS = 60;    // por debajo, todavía cuenta como «en frío»
  const NEED = 3;         // pasajes asentados para atreverse a prever
  const BANDS = [
    { id: 'facil', label: 'Fácil', value: 3, max: 3.5 },
    { id: 'media', label: 'Media', value: 5, max: 5.5 },
    { id: 'dificil', label: 'Difícil', value: 7, max: 7.5 },
    { id: 'muydificil', label: 'Muy difícil', value: 9, max: 10 },
  ];
  const FORM = ['Introducción', 'Exposición', 'Desarrollo', 'Reexposición', 'Cadencia', 'Coda'];
  const SONATA = ['Exposición', 'Desarrollo', 'Reexposición', 'Coda'];

  const doc = root.document || null;
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const same = (a, b) => String(a ?? '') === String(b ?? '');
  const list = v => Array.isArray(v) ? v : [];
  const S = () => root.DiarioSections;

  // ---------- Puro ----------
  function rawRow(database, id) {
    return list(database.journalSections).find(r => r && same(r.id, id)) ||
      list(database.passageTracker && database.passageTracker.passages).find(r => r && same(r.id, id)) || null;
  }

  function band(difficulty) {
    const n = Number(difficulty);
    return Number.isFinite(n) && n > 0 ? BANDS.find(b => n <= b.max) || BANDS[BANDS.length - 1] : null;
  }

  // Secciones en orden, cada una con sus pasajes, y los pasajes sueltos.
  function outline(database, target) {
    const rows = (target.movId ? S().catalog(database, target.obraId, target.movId) : S().catalog(database, target.obraId)).map(r => {
      const raw = rawRow(database, r.id) || {};
      return { ...r, role: raw.role || 'passage', parentId: raw.parentId || null, order: Number(raw.order) || 0, difficulty: raw.difficulty == null ? null : Number(raw.difficulty), prior: !!raw.prior, createdAt: String(raw.createdAt || '') };
    });
    const sections = rows.filter(r => r.role === 'section').sort((a, b) => a.movement.localeCompare(b.movement, 'es') || a.order - b.order || a.createdAt.localeCompare(b.createdAt));
    const ids = new Set(sections.map(s => String(s.id)));
    const passages = rows.filter(r => r.role !== 'section').sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name, 'es'));
    return {
      sections: sections.map(s => ({ ...s, passages: passages.filter(p => same(p.parentId, s.id)) })),
      loose: passages.filter(p => !p.parentId || !ids.has(String(p.parentId))),
    };
  }

  function touch(row, fields, now) {
    Object.assign(row, fields, { updatedAt: now.toISOString() });
    return row;
  }

  function addSection(database, target, name, now = new Date()) {
    const row = S().register(database, target.obraId, name, now, target.movId || null);
    if (!row) return null;
    const raw = rawRow(database, row.id);
    if (raw.role === 'section') return raw;
    // El orden musical de las secciones habituales; las demás, al final.
    const known = FORM.findIndex(f => S().key(f) === S().key(name));
    const used = outline(database, target).sections.map(s => s.order);
    const order = known >= 0 ? (known + 1) * 10 : Math.max(FORM.length * 10, ...used) + 10;
    return touch(raw, { role: 'section', parentId: null, order }, now);
  }

  function addPassage(database, target, name, opts = {}, now = new Date()) {
    const row = S().register(database, target.obraId, name, now, target.movId || null);
    if (!row) return null;
    const raw = rawRow(database, row.id);
    if (raw.role === 'section') return null; // ese nombre ya es una sección
    const fields = { role: 'passage', parentId: opts.parentId || raw.parentId || null };
    if (opts.difficulty) fields.difficulty = opts.difficulty;
    if (opts.prior) fields.prior = true;
    return touch(raw, fields, now);
  }

  function removeRow(database, id, now = new Date()) {
    const raw = rawRow(database, id);
    if (raw) touch(raw, { deletedAt: now.toISOString() }, now);
    return raw;
  }

  function swapSection(database, target, id, dir, now = new Date()) {
    const sections = outline(database, target).sections;
    const i = sections.findIndex(s => same(s.id, id)), j = i + dir;
    if (i < 0 || j < 0 || j >= sections.length) return false;
    const moved = sections.slice();
    [moved[i], moved[j]] = [moved[j], moved[i]];
    moved.forEach((s, k) => { if (s.order !== (k + 1) * 10) touch(rawRow(database, s.id), { order: (k + 1) * 10 }, now); });
    return true;
  }

  // Map pasaje → { día: { secs, cold, coldAt, clean } }
  function history(database) {
    const out = new Map();
    const day = (id, key) => {
      const k = String(id);
      if (!out.has(k)) out.set(k, {});
      const days = out.get(k);
      return days[key] || (days[key] = { secs: 0, cold: null, coldAt: '', clean: null });
    };
    const logged = new Set();
    for (const r of list(database.passageLog)) {
      if (!r || r.undone || !r.passageId || !r.day) continue;
      const d = day(r.passageId, r.day);
      if (r.kind === 'study') { d.secs += Number(r.secs) || 0; if (r.runId) logged.add(String(r.runId)); }
      else if (r.kind === 'cold') { if (String(r.at) >= d.coldAt) { d.cold = !!r.ok; d.coldAt = String(r.at); } }
      else if (r.kind === 'clean') d.clean = d.clean == null ? Number(r.secs) || 0 : Math.min(d.clean, Number(r.secs) || 0);
    }
    // Sin reparto por pasaje: los minutos del bloque, a partes iguales.
    const old = list(database.dailyJournalEntries).filter(e => e && e.source === 'crono-passages' && !e.deletedAt && e.ref && !logged.has(String(e.runId)) && list(e.sectionRefs).length);
    if (old.length) {
      const refs = new Set(old.map(e => String(e.ref)));
      const plants = new Map();
      for (const p of list(database.sessionPlants)) if (p && !p.deletedAt && refs.has('p:' + p.id)) plants.set('p:' + p.id, p);
      for (const e of old) {
        const p = plants.get(String(e.ref));
        const at = p && new Date(p.startedAt || e.at);
        if (!p || Number.isNaN(at.getTime())) continue;
        for (const ref of e.sectionRefs) day(ref.id, dayKey(at)).secs += (Number(p.mins) || 0) * 60 / e.sectionRefs.length;
      }
    }
    return out;
  }

  const dayNumber = key => Math.round(Date.parse(key + 'T12:00:00Z') / 86400000);

  // Resumen de un pasaje. `solid` = lo que costó asentarlo (o null).
  function summary(days, today) {
    const keys = Object.keys(days || {}).sort();
    let secs = 0, streak = 0, solid = null, firstCold = null;
    keys.forEach((key, i) => {
      const d = days[key];
      if (d.cold === true) {
        streak += 1;
        const mark = { day: key, secs: Math.round(secs), days: i + 1, span: dayNumber(key) - dayNumber(keys[0]) + 1 };
        if (!firstCold) firstCold = mark;
        if (streak === SOLID && !solid) solid = mark;
      } else if (d.cold === false || d.clean != null || d.secs >= MIN_SECS) {
        streak = 0;
      }
      secs += d.secs;
    });
    const now = (days && days[today]) || { secs: 0, cold: null, clean: null };
    return { keys, secs: Math.round(secs), streak: Math.min(streak, SOLID), settled: streak >= SOLID, solid, firstCold, today: now, span: keys.length ? dayNumber(today || keys[keys.length - 1]) - dayNumber(keys[0]) + 1 : 0 };
  }

  // Mediana de Kaplan–Meier: los pasajes aún sin asentar cuentan como «más de
  // esto». Mirar solo los terminados saldría demasiado optimista: los fáciles
  // acaban antes.
  function median(samples, field) {
    const sorted = samples.slice().sort((a, b) => a[field] - b[field] || Number(b.done) - Number(a.done));
    let left = sorted.length, alive = 1;
    for (const s of sorted) {
      if (s.done) alive *= 1 - 1 / left;
      left -= 1;
      if (s.done && alive <= 0.5 + 1e-9) return s[field];
    }
    return null;
  }

  // Cuánto suele costar asentar un pasaje de esa dificultad, con sus datos.
  function forecast(database, difficulty, today, skipId) {
    const b = band(difficulty);
    if (!b) return null;
    const all = history(database);
    const samples = [];
    for (const row of [...list(database.passageTracker && database.passageTracker.passages), ...list(database.journalSections)]) {
      if (!row || row.role === 'section' || row.prior || band(row.difficulty) !== b || same(row.id, skipId) || !all.has(String(row.id))) continue;
      const days = all.get(String(row.id));
      const s = summary(days, today);
      // Si salió en frío el primer día, ya se lo sabía: no enseña cuánto cuesta.
      if (!s.keys.length || (days[s.keys[0]].cold === true)) continue;
      samples.push(s.solid ? { done: true, secs: s.solid.secs, days: s.solid.days, span: s.solid.span } : { done: false, secs: s.secs, days: s.keys.length, span: s.span });
    }
    const done = samples.filter(s => s.done);
    const out = { band: b, done: done.length, open: samples.length - done.length, need: NEED, ready: false };
    if (done.length < NEED) return out;
    const secs = median(samples, 'secs'), days = median(samples, 'days'), span = median(samples, 'span');
    if (secs == null || days == null || span == null) return out;
    const range = f => [Math.min(...done.map(s => s[f])), Math.max(...done.map(s => s[f]))];
    return { ...out, ready: true, secs, days, span, secsRange: range('secs'), daysRange: range('days') };
  }

  const duration = secs => {
    const m = Math.max(1, Math.round(secs / 60));
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60), r = Math.round((m % 60) / 5) * 5;
    return r === 60 ? h + 1 + ' h' : h + ' h' + (r ? ' ' + r + ' min' : '');
  };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  function forecastText(f) {
    if (!f) return 'Ponle dificultad antes de empezar: luego servirá para prever otros parecidos.';
    const name = '«' + f.band.label + '»';
    if (!f.ready) {
      if (f.done < f.need) return 'Aún no se puede prever: llevas ' + f.done + ' de ' + f.need + ' pasajes ' + name + ' asentados.';
      return 'Aún no se puede prever: la mayoría de tus pasajes ' + name + ' siguen sin asentarse.';
    }
    return 'Los ' + name + ' te suelen costar ' + duration(f.secs) + ' en ' + plural(f.days, 'día', 'días') + ' de trabajo (' + plural(f.span, 'día', 'días') + ' de calendario). ' +
      'Entre ' + duration(f.secsRange[0]) + ' y ' + duration(f.secsRange[1]) + ', con ' + plural(f.done, 'pasaje asentado', 'pasajes asentados') + (f.open ? ' y ' + f.open + ' en camino' : '') + '.';
  }

  function upsertStudy(database, run, now = new Date()) {
    if (!database || !run || !run.runId) return 0;
    let n = 0;
    for (const p of list(run.passages)) {
      const secs = Math.round((Number(p.ms) || 0) / 1000);
      if (secs < 30) continue;
      if (!Array.isArray(database.passageLog)) database.passageLog = [];
      const id = 'pl_s_' + run.runId + '_' + p.id;
      const prev = database.passageLog.find(r => r && r.id === id);
      const stamp = now.toISOString();
      if (prev) { if (prev.secs !== secs) { prev.secs = secs; prev.updatedAt = stamp; n += 1; } continue; }
      database.passageLog.push({ id, kind: 'study', passageId: p.id, obraId: run.obraId, movId: run.movId || null, runId: String(run.runId), day: dayKey(run.startedAt ? new Date(run.startedAt) : now), at: stamp, secs, updatedAt: stamp });
      n += 1;
    }
    return n;
  }

  // «Sale» (ok) o «no sale». Devuelve el registro: en frío si hoy no se ha estudiado.
  function mark(database, passage, ok, liveSecs = 0, now = new Date()) {
    const key = dayKey(now);
    const d = (history(database).get(String(passage.id)) || {})[key];
    const secs = Math.round((d ? d.secs : 0) + liveSecs);
    const cold = secs < MIN_SECS;
    if (!cold && !ok) return null; // «no sale» solo tiene sentido en frío
    if (!Array.isArray(database.passageLog)) database.passageLog = [];
    const stamp = now.toISOString();
    const rec = { id: 'pl_m_' + now.getTime().toString(36) + '_' + Math.random().toString(36).slice(2, 8), kind: cold ? 'cold' : 'clean', ok: !!ok, passageId: passage.id, obraId: passage.obraId, movId: passage.movId || null, day: key, at: stamp, secs: cold ? 0 : secs, updatedAt: stamp };
    database.passageLog.push(rec);
    return rec;
  }

  function undoToday(database, passageId, now = new Date()) {
    const key = dayKey(now);
    const last = list(database.passageLog).filter(r => r && !r.undone && r.kind !== 'study' && same(r.passageId, passageId) && r.day === key).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    if (last) { last.undone = true; last.updatedAt = now.toISOString(); }
    return last || null;
  }

  const pure = { SOLID, BANDS, FORM, band, outline, addSection, addPassage, removeRow, swapSection, history, summary, median, forecast, forecastText, upsertStudy, mark, undoToday, duration };
  if (!doc) return pure;

  // ---------- Interfaz ----------
  const FOLD_KEY = 'passageIndexFold_v1';
  let form = null;        // { kind: 'section' | 'passage', parentId, difficulty, prior }
  let formSig = '';
  let signature = '';
  let nowSignature = '';
  let bump = 0;
  let detailId = null;
  let folded = new Set();
  try { folded = new Set(JSON.parse(root.localStorage.getItem(FOLD_KEY) || '[]')); } catch (e) {}

  const SP = () => root.SessionPassages;
  const appDb = () => SP() && SP().appDb();
  const today = () => dayKey(new Date());

  function changed() {
    bump += 1;
    SP().persist();
    SP().render();
  }

  function liveSecs(id) {
    const run = SP().liveRun();
    const p = run && run.passages.find(x => same(x.id, id));
    if (!p) return 0;
    // Si la sesión ya se guardó y sigue, no contar dos veces lo apuntado.
    const saved = list(appDb().passageLog).find(r => r && r.id === 'pl_s_' + run.runId + '_' + id);
    return Math.max(0, (Number(p.ms) || 0) / 1000 - (saved ? Number(saved.secs) || 0 : 0));
  }

  const dots = s => '<span class="pi-dots" aria-hidden="true">' + Array.from({ length: SOLID }, (_, i) => '<i' + (i < s.streak ? ' class="on"' : '') + '></i>').join('') + '</span>';

  function stateHtml(row, s) {
    const label = s.settled ? 'asentado' : s.streak + ' de ' + SOLID + ' días seguidos en frío';
    return '<button type="button" class="pi-state" data-pi="detail" data-id="' + esc(row.id) + '" aria-label="' + esc(row.name + ': ' + label + '. Ver evolución') + '">' + dots(s) + '</button>';
  }

  // Lo que se puede apuntar ahora mismo de un pasaje.
  function actionsHtml(row, s, extraSecs) {
    const t = s.today, id = esc(row.id), secs = t.secs + (extraSecs || 0);
    const done = text => '<button type="button" class="pi-done" data-pi="undo" data-id="' + id + '" aria-label="' + esc(row.name + ': ' + text + '. Tocar para deshacer') + '">' + esc(text) + '</button>';
    if (t.clean != null) return done('✓ tras ' + duration(t.clean));
    if (t.cold === true) return done('✓ en frío');
    if (secs >= MIN_SECS) return '<button type="button" class="pi-yes pi-wide" data-pi="yes" data-id="' + id + '" aria-label="' + esc(row.name + ': ya sale perfecto') + '">Ya sale</button>';
    if (t.cold === false) return done('hoy no');
    return '<button type="button" class="pi-yes" data-pi="yes" data-id="' + id + '" aria-label="' + esc(row.name + ': ha salido a la primera, en frío') + '">✓</button>' +
      '<button type="button" class="pi-no" data-pi="no" data-id="' + id + '" aria-label="' + esc(row.name + ': en frío no ha salido') + '">✗</button>';
  }

  function ensureIndex() {
    let box = doc.getElementById('passageIndex');
    if (box) return box;
    const controls = doc.querySelector('#cronoStageIdle .crono-idle-controls');
    if (!controls) return null;
    box = doc.createElement('section');
    box.id = 'passageIndex';
    box.className = 'pi';
    box.hidden = true;
    box.setAttribute('aria-label', 'Índice de la obra');
    box.innerHTML = '<header class="pi-head"></header><div class="pi-form"></div><div class="pi-body"></div>';
    controls.insertAdjacentElement('afterend', box);
    box.addEventListener('click', onClick);
    box.addEventListener('keydown', onKey);
    box.addEventListener('change', e => { if (form && e.target.matches('[data-pi-prior]')) form.prior = e.target.checked; });
    return box;
  }

  function bandPills(current, act) {
    return '<div class="pi-bands" role="group" aria-label="Dificultad">' + BANDS.map(b => {
      const on = band(current) === b;
      return '<button type="button" class="pi-band' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-pi="' + act + '" data-value="' + b.value + '">' + b.label + '</button>';
    }).join('') + '</div>';
  }

  // El campo no se rehace entre un pasaje y otro: el iPhone cerraría el teclado.
  function paintForm(box, target, tree) {
    const el = box.querySelector('.pi-form');
    const sig = form ? form.kind + '|' + (form.parentId || '') + '|' + target.obraId + '|' + (target.movId || '') : '';
    if (sig !== formSig) {
      formSig = sig;
      const parent = form && form.parentId ? tree.sections.find(s => same(s.id, form.parentId)) : null;
      el.innerHTML = !form ? '' :
        '<b class="pi-form-title">' + (form.kind === 'section' ? 'Nueva sección' : 'Nuevo pasaje' + (parent ? ' en ' + esc(parent.name) : '')) + '</b><div class="pi-form-top"></div>' +
        '<div class="pi-form-line"><input type="text" class="pi-input" maxlength="80" autocomplete="off" enterkeyhint="done" placeholder="' + (form.kind === 'section' ? 'Otro nombre' : 'Nombre') + '" aria-label="' + (form.kind === 'section' ? 'Nombre de la sección' : 'Nombre del pasaje') + '">' +
        '<button type="button" class="pi-add" data-pi="save">Añadir</button><button type="button" class="pi-link" data-pi="close">Listo</button></div><div class="pi-form-below"></div>';
    }
    if (!form) return;
    if (form.kind === 'section') {
      const have = new Set(tree.sections.map(s => S().key(s.name)));
      el.querySelector('.pi-form-top').innerHTML = '<div class="pi-bands">' + FORM.filter(f => !have.has(S().key(f))).map(f => '<button type="button" class="pi-band" data-pi="quick" data-value="' + f + '">' + f + '</button>').join('') + '</div>';
    } else {
      el.querySelector('.pi-form-below').innerHTML = bandPills(form.difficulty, 'form-band') +
        '<p class="pi-hint">' + esc(forecastText(forecast(appDb(), form.difficulty, today()))) + '</p>' +
        '<label class="pi-check"><input type="checkbox" data-pi-prior' + (form.prior ? ' checked' : '') + '> Ya lo tenía trabajado (no cuenta para la previsión)</label>';
    }
  }

  function passageRow(row, all, picked, showMov) {
    const s = summary(all.get(String(row.id)), today());
    const on = picked.includes(String(row.id));
    return '<div class="pi-row"><button type="button" class="pi-name' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-pi="pick" data-id="' + esc(row.id) + '">' + (on ? '✓ ' : '') + esc(row.name) +
      (showMov && row.movement ? ' <small>' + esc(row.movement) + '</small>' : '') + '</button>' + stateHtml(row, s) + '<span class="pi-acts">' + actionsHtml(row, s, 0) + '</span></div>';
  }

  function renderIndex(force) {
    const box = ensureIndex();
    if (!box) return;
    const sp = SP();
    const target = sp.isIdle() ? sp.currentTarget() : null;
    doc.documentElement.classList.toggle('pi-on', !!target);
    if (!target) { doc.documentElement.classList.remove('pi-tree'); box.hidden = true; form = null; signature = ''; return; }
    const database = appDb();
    const picked = sp.picked();
    const sig = [target.obraId, target.movId, picked.join(), bump, today(), database._savedAt, list(database.passageLog).length, list(database.journalSections).length, list(database.dailyJournalEntries).length].join('|');
    if (!force && sig === signature) return;
    if (signature && !signature.startsWith(target.obraId + '|' + target.movId + '|')) form = null;
    signature = sig;
    box.hidden = false;
    const tree = outline(database, target);
    const all = history(database);
    doc.documentElement.classList.toggle('pi-tree', tree.sections.length > 0);
    const showMov = !target.movId;
    const any = tree.sections.length || tree.loose.length;
    box.querySelector('.pi-head').innerHTML = '<b>Índice</b><span><button type="button" class="pi-link" data-pi="new-section">＋ Sección</button><button type="button" class="pi-link" data-pi="new-passage">＋ Pasaje</button></span>';
    paintForm(box, target, tree);
    const hasPassages = tree.loose.length || tree.sections.some(s => s.passages.length);
    box.querySelector('.pi-body').innerHTML =
      (tree.sections.length || form ? '' : '<div class="pi-empty"><p>' + (any ? 'Ordena tus pasajes por secciones.' : 'Divide la obra en secciones y añade dentro los pasajes que quieras seguir.') + '</p><button type="button" class="pi-band" data-pi="sonata">Forma sonata</button></div>') +
      (hasPassages ? '<p class="pi-question">Toca el nombre para estudiarlo. A la derecha: ¿ha salido a la primera, sin fallos ni tensión?</p>' : '') +
      tree.sections.map(s => {
        const open = !folded.has(String(s.id)), on = picked.includes(String(s.id));
        return '<div class="pi-sec"><div class="pi-sec-head"><button type="button" class="pi-fold" data-pi="fold" data-id="' + esc(s.id) + '" aria-expanded="' + open + '" aria-label="' + esc((open ? 'Plegar ' : 'Abrir ') + s.name) + '"><i></i></button>' +
          '<button type="button" class="pi-name' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-pi="pick" data-id="' + esc(s.id) + '">' + (on ? '✓ ' : '') + esc(s.name) + (showMov && s.movement ? ' <small>' + esc(s.movement) + '</small>' : '') + '</button>' +
          '<button type="button" class="pi-icon" data-pi="new-passage" data-id="' + esc(s.id) + '" aria-label="' + esc('Añadir un pasaje en ' + s.name) + '">＋</button>' +
          '<button type="button" class="pi-icon" data-pi="detail" data-id="' + esc(s.id) + '" aria-label="' + esc('Opciones de ' + s.name) + '">···</button></div>' +
          (open ? s.passages.map(p => passageRow(p, all, picked, false)).join('') : '') + '</div>';
      }).join('') +
      (tree.loose.length ? '<div class="pi-sec">' + (tree.sections.length ? '<div class="pi-loose">Sin sección</div>' : '') + tree.loose.map(p => passageRow(p, all, picked, showMov)).join('') + '</div>' : '');
  }

  // ---------- En marcha ----------
  function ensureNow() {
    let box = doc.getElementById('passageNow');
    if (box) return box;
    const stage = doc.getElementById('cronoStageRun');
    if (!stage) return null;
    box = doc.createElement('section');
    box.id = 'passageNow';
    box.className = 'pi pi-now';
    box.hidden = true;
    box.setAttribute('aria-label', 'Pasaje que estudias ahora');
    const message = doc.getElementById('cronoRunDestello');
    if (message && message.parentElement === stage) stage.insertBefore(box, message);
    else stage.appendChild(box);
    box.addEventListener('click', onClick);
    return box;
  }

  function renderNow(force) {
    const box = ensureNow();
    if (!box) return;
    const run = SP().liveRun();
    const database = appDb();
    const rows = run ? run.passages : [];
    if (!rows.length) { box.hidden = true; nowSignature = ''; return; }
    const ready = rows.map(p => liveSecs(p.id) >= MIN_SECS);
    const sig = [run.runId, run.focus && run.focus.id, rows.map(p => p.id).join(), ready.join(), bump, list(database.passageLog).length, today()].join('|');
    if (!force && sig === nowSignature) return;
    nowSignature = sig;
    box.hidden = false;
    const all = history(database);
    box.innerHTML = (rows.length > 1 ? '<p class="pi-question">Toca el pasaje al que pases: el tiempo va al marcado.</p>' : '') + rows.map(p => {
      const s = summary(all.get(String(p.id)), today()), on = !!run.focus && same(run.focus.id, p.id);
      const raw = rawRow(database, p.id);
      return '<div class="pi-row"><button type="button" class="pi-name' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-pi="focus" data-id="' + esc(p.id) + '">' + (on ? '● ' : '') + esc(p.name) + '</button>' +
        (raw && raw.role === 'section' ? '' : '<span class="pi-acts">' + actionsHtml(p, s, liveSecs(p.id)) + '</span>') + '</div>';
    }).join('');
  }

  // ---------- Ficha de un pasaje o sección ----------
  function ensureDetail() {
    let overlay = doc.getElementById('modalPassageDetail');
    if (overlay) return overlay;
    overlay = doc.createElement('div');
    overlay.id = 'modalPassageDetail';
    overlay.className = 'modal-overlay';
    overlay.innerHTML = '<div class="modal pi-modal" role="dialog" aria-modal="true" aria-label="Pasaje"><div class="pi-detail"></div></div>';
    doc.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) closeDetail(); else onClick(e); });
    overlay.addEventListener('change', onDetailChange);
    return overlay;
  }

  function dayText(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function renderDetail() {
    const database = appDb();
    const raw = detailId && rawRow(database, detailId);
    const el = ensureDetail().querySelector('.pi-detail');
    if (!raw) return;
    const target = { obraId: raw.obraId, movId: raw.movId || null };
    const name = '<label class="pi-field"><span>Nombre</span><input type="text" class="pi-input" data-field="name" maxlength="80" value="' + esc(raw.name) + '"></label>';
    const foot = '<div class="pi-detail-foot"><button type="button" class="pi-link pi-danger" data-pi="remove">Eliminar</button><button type="button" class="pi-add" data-pi="close-detail">Cerrar</button></div>';
    if (raw.role === 'section') {
      el.innerHTML = '<h3>' + esc(raw.name) + '</h3>' + name + '<div class="pi-bands"><button type="button" class="pi-band" data-pi="up">↑ Subir</button><button type="button" class="pi-band" data-pi="down">↓ Bajar</button></div>' + foot;
      return;
    }
    const days = history(database).get(String(raw.id)) || {};
    const s = summary(days, today());
    const last = s.keys.slice(-12).reverse();
    // La barra es el tiempo hasta que salió (o el estudiado, si ese día no salió).
    const need = k => days[k].cold === true ? 0 : days[k].clean != null ? days[k].clean : days[k].secs;
    const top = Math.max(1, ...last.map(need));
    const say = k => { const d = days[k]; return d.cold === true ? 'a la primera' : d.clean != null ? 'salió tras ' + duration(d.clean) : d.secs >= MIN_SECS ? duration(d.secs) + ', sin salir' : 'en frío, no'; };
    const secs = outline(database, target).sections;
    el.innerHTML = '<h3>' + esc(raw.name) + '</h3>' +
      '<p class="pi-sum">' + dots(s) + ' ' + (s.settled ? 'Asentado: ' + SOLID + ' días seguidos en frío.' : 'En frío ' + plural(s.streak, 'día seguido', 'días seguidos') + '; asentado a los ' + SOLID + '.') +
      (s.solid ? ' Costó ' + duration(s.solid.secs) + ' en ' + plural(s.solid.days, 'día', 'días') + ' de trabajo.' : s.secs ? ' Llevas ' + duration(s.secs) + ' en ' + plural(s.keys.length, 'día', 'días') + '.' : '') + '</p>' +
      (last.length ? '<ol class="pi-hist">' + last.map(k => '<li><span>' + esc(dayText(k)) + '</span><i class="' + (days[k].cold === true ? 'is-cold' : days[k].clean != null ? 'is-clean' : '') + '" style="--w:' + Math.round(need(k) / top * 100) + '%"></i><em>' + esc(say(k)) + '</em></li>').join('') + '</ol>' : '<p class="pi-hint">Sin registros todavía.</p>') +
      '<div class="pi-field"><span>Dificultad</span>' + bandPills(raw.difficulty, 'detail-band') + '</div><p class="pi-hint">' + esc(forecastText(forecast(database, raw.difficulty, today(), raw.id))) + '</p>' +
      name + '<label class="pi-field"><span>Sección</span><select class="pi-input" data-field="parentId"><option value="">Sin sección</option>' + secs.map(x => '<option value="' + esc(x.id) + '"' + (same(x.id, raw.parentId) ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></label>' +
      '<label class="pi-check"><input type="checkbox" data-field="prior"' + (raw.prior ? ' checked' : '') + '> Ya lo tenía trabajado (no cuenta para la previsión)</label>' + foot;
  }

  function openDetail(id) {
    detailId = id;
    ensureDetail();
    renderDetail();
    root.openModal('modalPassageDetail');
  }
  function closeDetail() { detailId = null; root.closeModal('modalPassageDetail'); }

  function onDetailChange(event) {
    const field = event.target.dataset.field;
    const database = appDb();
    const raw = detailId && rawRow(database, detailId);
    if (!raw || !field) return;
    let value = field === 'prior' ? event.target.checked : event.target.value;
    if (field === 'name') {
      value = S().clean(value);
      const clash = S().catalog(database, raw.obraId, raw.movId || null).some(x => !same(x.id, raw.id) && S().key(x.name) === S().key(value));
      if (!value || clash) { if (clash) SP().toast('Ya hay otro con ese nombre'); event.target.value = raw.name; return; }
    }
    touch(raw, { [field]: field === 'parentId' ? value || null : value }, new Date());
    changed();
    renderDetail();
  }

  // ---------- Acciones ----------
  function openForm(kind, parentId) {
    form = { kind, parentId: parentId || null, difficulty: null, prior: false };
    renderIndex(true);
    // Dentro del mismo toque: si no, el iPhone no saca el teclado.
    const input = doc.querySelector('#passageIndex .pi-form .pi-input');
    if (input) { input.focus({ preventScroll: true }); input.scrollIntoView({ block: 'center' }); }
  }

  function saveForm(name) {
    const target = SP().currentTarget();
    const input = doc.querySelector('#passageIndex .pi-form .pi-input');
    const value = S().clean(name || (input && input.value));
    if (!form || !target) return false;
    if (!value) { form = null; renderIndex(true); return true; }
    const made = form.kind === 'section' ? addSection(appDb(), target, value) : addPassage(appDb(), target, value, form);
    if (!made) { SP().toast('Ese nombre ya existe en esta obra'); return false; }
    if (form.parentId) folded.delete(String(form.parentId));
    if (input && !name) { input.value = ''; input.focus({ preventScroll: true }); }
    changed();
    return true;
  }

  function onKey(event) {
    if (!event.target.matches('.pi-form .pi-input')) return;
    if (event.key === 'Enter') { event.preventDefault(); saveForm(); }
    else if (event.key === 'Escape') { form = null; renderIndex(true); }
  }

  function onClick(event) {
    const btn = event.target.closest('button[data-pi]');
    if (!btn) return;
    const database = appDb(), act = btn.dataset.pi, id = btn.dataset.id, value = btn.dataset.value;
    const target = SP().currentTarget();
    if (act === 'pick') { SP().toggle(id); return; }
    if (act === 'focus') { SP().focusPassage(id); renderNow(true); return; }
    if (act === 'fold') {
      if (folded.has(id)) folded.delete(id); else folded.add(id);
      try { root.localStorage.setItem(FOLD_KEY, JSON.stringify([...folded])); } catch (e) {}
      renderIndex(true);
      return;
    }
    if (act === 'new-section') { openForm('section'); return; }
    if (act === 'new-passage') { openForm('passage', id); return; }
    if (act === 'close') {
      const input = doc.querySelector('#passageIndex .pi-form .pi-input');
      if (input && input.value.trim() && !saveForm()) return;
      form = null;
      renderIndex(true);
      return;
    }
    if (act === 'save') { saveForm(); return; }
    if (act === 'quick') { saveForm(value); return; }
    if (act === 'sonata') { if (target) { SONATA.forEach(n => addSection(database, target, n)); changed(); } return; }
    if (act === 'form-band') { form.difficulty = band(form.difficulty) === band(value) ? null : Number(value); renderIndex(true); return; }
    if (act === 'yes' || act === 'no') {
      const raw = rawRow(database, id);
      const rec = raw && mark(database, raw, act === 'yes', liveSecs(id));
      if (!rec) return;
      changed();
      const s = summary(history(database).get(String(id)), today());
      SP().toast(rec.kind === 'clean' ? 'Apuntado: salió tras ' + duration(rec.secs) : !rec.ok ? 'Apuntado: hoy en frío no' : s.settled ? 'En frío. Ya van ' + SOLID + ' días seguidos: asentado' : 'Apuntado: a la primera, en frío');
      return;
    }
    if (act === 'undo') { if (undoToday(database, id)) { changed(); SP().toast('Deshecho'); } return; }
    if (act === 'detail') { openDetail(id); return; }
    if (act === 'close-detail') { closeDetail(); return; }
    const raw = detailId && rawRow(database, detailId);
    if (!raw) return;
    if (act === 'detail-band') { touch(raw, { difficulty: band(raw.difficulty) === band(value) ? null : Number(value) }, new Date()); changed(); renderDetail(); }
    else if (act === 'up' || act === 'down') { if (swapSection(database, { obraId: raw.obraId, movId: raw.movId || null }, raw.id, act === 'up' ? -1 : 1)) changed(); }
    else if (act === 'remove') {
      removeRow(database, raw.id);
      closeDetail();
      changed();
      if (typeof root.showUndoToast === 'function') root.showUndoToast('«' + raw.name + '» eliminado', () => { touch(rawRow(appDb(), raw.id), { deletedAt: null }, new Date()); changed(); });
    }
  }

  function render(force) {
    if (!SP() || !S() || !appDb()) return;
    renderIndex(force);
    renderNow(force);
  }

  return { ...pure, render };
});
