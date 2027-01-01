/* Pasajes de la sesión (28-11-2026, v543).
   - Antes de plantar: bajo la obra salen sus pasajes (los del cronómetro y las
     secciones del diario) como botones. Se tocan uno o varios; «＋» crea uno
     nuevo con nombre (sección del diario). Viene marcado lo último elegido en
     esa obra o movimiento, aunque fuera en otro dispositivo (sale del diario).
     Sin tocar nada se planta igual que siempre.
   - Al terminar, en «Sesión completada», cada pasaje elegido tiene Mal ·
     Regular · Bien y una línea para escribir.
   - Al guardar se escribe una nota en el diario sobre ese bloque de estudio,
     con el pasaje como sección («[[Nombre]]»). En los pasajes del cronómetro
     la valoración también va a su curva (Mal 25 · Regular 55 · Bien 85). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SessionPassages = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const PICK_KEY = 'cronoPassagePick_v1';
  const RUN_KEY = 'cronoPassageRun_v1';
  const SOURCE = 'crono-passages';
  const RATINGS = [
    { id: 'mal', label: 'Mal', score: 25 },
    { id: 'regular', label: 'Regular', score: 55 },
    { id: 'bien', label: 'Bien', score: 85 },
  ];
  const doc = root.document || null;
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const clock = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const same = (a, b) => String(a ?? '') === String(b ?? '');
  const targetKey = t => t ? String(t.obraId) + '|' + String(t.movId || '') : '';

  // ---------- Puro (lo usan las pruebas) ----------
  function Sections() { return root.DiarioSections || null; }

  // Pasajes de la obra (con movimiento: solo los suyos; obra entera: todos).
  function choices(database, target) {
    const S = Sections();
    if (!S || !database || !target || !target.obraId) return [];
    return target.movId ? S.catalog(database, target.obraId, target.movId) : S.catalog(database, target.obraId);
  }

  // Última nota de pasajes de esa obra y movimiento, venga de donde venga.
  function lastEntry(database, target) {
    let best = null;
    for (const e of (database && Array.isArray(database.dailyJournalEntries) ? database.dailyJournalEntries : [])) {
      if (!e || e.source !== SOURCE || !same(e.obraId, target.obraId) || !same(e.movId || '', target.movId || '')) continue;
      if (!best || String(e.at || '') > String(best.at || '')) best = e;
    }
    return best;
  }

  // Lo marcado por defecto: lo que se tocó aquí, salvo que después haya una
  // nota más nueva (de otro dispositivo o de una sesión ya terminada).
  function defaultIds(database, target, stored) {
    const valid = new Set(choices(database, target).map(r => String(r.id)));
    const keep = ids => (Array.isArray(ids) ? ids : []).map(String).filter(id => valid.has(id));
    const entry = lastEntry(database, target);
    const entryAt = entry ? Date.parse(entry.at) || 0 : 0;
    if (stored && stored.key === targetKey(target) && (Number(stored.at) || 0) >= entryAt) return keep(stored.ids);
    return entry ? keep((entry.sectionRefs || []).map(r => r && r.id)) : [];
  }

  // «♩=120» escrito en una nota → 120 (para seguir el tempo del pasaje).
  function bpmFrom(text) {
    const m = /♩\s*=?\s*(\d{2,3})/.exec(String(text || ''));
    const n = m ? Number(m[1]) : NaN;
    return n >= 20 && n <= 400 ? n : null;
  }

  // Añade «♩=bpm» a una nota; si ya tenía uno, lo cambia.
  function withBpm(text, bpm) {
    const t = String(text || '').trim();
    const tag = '♩=' + bpm;
    if (/♩\s*=?\s*\d{2,3}/.test(t)) return t.replace(/♩\s*=?\s*\d{2,3}/, tag);
    return t ? t + ' ' + tag : tag;
  }

  // Texto de la nota: una sección por pasaje, con «Bien: lo escrito». La nota
  // final de la sesión (lo dictado al terminar) va debajo de los pasajes (v547).
  function noteText(rows, finalNote) {
    const lines = [];
    for (const row of rows) {
      const S = Sections();
      const name = S ? S.clean(row.name) : String(row.name || '').trim();
      if (!name) continue;
      lines.push('[[' + name + ']]');
      const rating = RATINGS.find(r => r.id === row.rating);
      const note = String(row.note || '').replace(/\s+/g, ' ').trim();
      if (rating && note) lines.push(rating.label + ': ' + note);
      else if (rating) lines.push(rating.label);
      else if (note) lines.push(note);
    }
    const extra = String(finalNote || '').trim();
    if (lines.length && extra) lines.push(extra);
    return lines.join('\n');
  }

  // ---------- Estado local ----------
  // localStorage puede estar lleno (v584): lo que no quepa vive en memoria, y la
  // sesión en marcha va además en el estado del cronómetro, que tiene IndexedDB.
  const memory = new Map();
  function readJson(key) {
    if (memory.has(key)) return memory.get(key);
    if (key === RUN_KEY) { const st = cronoState(); if (st && st.passageRun) return st.passageRun; }
    try { return JSON.parse(root.localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }
  function writeJson(key, value) {
    memory.delete(key);
    if (key === RUN_KEY) {
      const st = cronoState();
      if (st) { st.passageRun = value || null; try { root.cronoSaveState(); } catch (e) {} }
    }
    try {
      if (value == null) root.localStorage.removeItem(key);
      else root.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { memory.set(key, value); }
  }
  function appDb() {
    try { if (typeof db !== 'undefined' && db) return db; } catch (e) {}
    return root.db || null;
  }
  function cronoState() {
    try { return typeof crono !== 'undefined' ? crono : null; } catch (e) { return null; }
  }
  function persist() {
    try {
      if (typeof root.saveDataSoon === 'function') root.saveDataSoon();
      else if (typeof root.saveData === 'function') root.saveData();
    } catch (e) {}
  }
  function toast(text) { try { if (typeof root.showToast === 'function') root.showToast(text); } catch (e) {} }
  function metronomeBpm() {
    try {
      const s = root.__metronomeDebug && root.__metronomeDebug.getState();
      return s && s.bpm ? Math.round(Number(s.bpm)) : null;
    } catch (e) { return null; }
  }

  function findWork(database, obraId) {
    return (database && database.obras || []).find(o => o && same(o.id, obraId)) || null;
  }

  // Obra y movimiento elegidos ahora en el cronómetro (null si no tiene pasajes).
  function currentTarget() {
    const database = appDb();
    let t = null;
    try { t = root.PassageTracker && root.PassageTracker.currentTarget ? root.PassageTracker.currentTarget() : null; } catch (e) {}
    if (!t) {
      const value = String(doc && doc.getElementById('cronoObraSelect') ? doc.getElementById('cronoObraSelect').value : '');
      let m = /^mov::([^:]+)::([^:]+)$/.exec(value);
      if (m) t = { obraId: m[1], movId: m[2] };
      else if ((m = /^obra::([^:]+)$/.exec(value))) t = { obraId: m[1], movId: null };
      else if (value && findWork(database, value)) t = { obraId: value, movId: null };
    }
    if (!t || t.general || !t.obraId) return null;
    const work = findWork(database, t.obraId);
    if (!work || work.tipo === 'actividad') return null;
    const name = String(work.name || '').trim().toLowerCase();
    if (name === 'general') return null;
    return { obraId: String(t.obraId), movId: t.movId == null ? null : String(t.movId) };
  }

  let pickTarget = '';
  let picked = [];
  let adding = false;
  let lastSignature = '';

  function syncPick(target) {
    const key = targetKey(target);
    if (key === pickTarget) return;
    pickTarget = key;
    adding = false;
    picked = target ? defaultIds(appDb(), target, readJson(PICK_KEY)) : [];
  }

  function storePick(target) {
    writeJson(PICK_KEY, { key: targetKey(target), ids: picked.slice(), at: Date.now() });
  }

  // ---------- Botones antes de plantar ----------
  function ensureRow() {
    if (!doc) return null;
    let row = doc.getElementById('cronoPassagePick');
    if (row) return row;
    const head = doc.querySelector('#cronoStageIdle .crono-idle-head');
    if (!head || !head.parentElement) return null;
    row = doc.createElement('div');
    row.id = 'cronoPassagePick';
    row.className = 'sp-pick';
    row.hidden = true;
    row.setAttribute('aria-label', 'Pasajes de esta sesión');
    head.insertAdjacentElement('afterend', row);
    row.addEventListener('click', onRowClick);
    row.addEventListener('keydown', onRowKey);
    // scroll no sube por el árbol: se escucha en captura.
    row.addEventListener('scroll', () => markOverflow(row), true);
    return row;
  }

  // Difumina el borde por el que quedan más botones, para que se vea que la fila se desliza.
  function markOverflow(row) {
    const chips = row && row.querySelector('.sp-chips');
    if (!chips) return;
    const more = chips.scrollWidth - chips.clientWidth;
    chips.classList.toggle('fade-start', more > 2 && chips.scrollLeft > 2);
    chips.classList.toggle('fade-end', more > 2 && chips.scrollLeft < more - 2);
  }

  // La fila (v586): los pasajes se deslizan en .sp-chips y «＋ Nuevo» va aparte,
  // fijo a la derecha; al final de la fila quedaba fuera de la pantalla con
  // muchos pasajes. Al añadir, el campo baja a su propia línea y es siempre el
  // mismo elemento: si se rehiciera, el iPhone cerraría el teclado en cada uno.
  function paintLine(row, opts) {
    let line = row.querySelector('.sp-line');
    if (!line) {
      row.innerHTML = '<div class="sp-line"><div class="sp-chips"></div><div class="sp-tail"></div></div><div class="sp-below"></div>';
      line = row.querySelector('.sp-line');
    }
    const box = line.querySelector('.sp-chips');
    const tail = line.querySelector('.sp-tail');
    const below = row.querySelector('.sp-below');
    const left = line.dataset.key === opts.key ? box.scrollLeft : 0;
    line.dataset.key = opts.key;
    box.innerHTML = opts.chips;
    box.scrollLeft = left;
    line.classList.toggle('is-adding', !!opts.adding);
    if (opts.adding) {
      if (!tail.querySelector('.sp-new-input')) {
        tail.innerHTML = '<span class="sp-new"><input type="text" class="sp-new-input" maxlength="80" placeholder="Nombre del pasaje" aria-label="Nombre del pasaje nuevo" autocomplete="off" enterkeyhint="done">' +
          '<button type="button" class="sp-new-ok" data-sp-act="save">Añadir</button>' +
          '<button type="button" class="sp-new-close" data-sp-act="close">Listo</button></span>';
      }
    } else {
      tail.innerHTML = opts.canAdd ? '<button type="button" class="sp-chip sp-add" data-sp-act="add" aria-label="Añadir un pasaje">＋ ' + (opts.any ? 'Nuevo' : 'Pasaje') + '</button>' : '';
    }
    below.innerHTML = opts.below || '';
    markOverflow(row);
  }

  // Dentro del mismo toque: con un temporizador, el iPhone no saca el teclado.
  function focusNew(row) {
    const input = row && row.querySelector('.sp-new-input');
    if (input) { try { input.focus({ preventScroll: true }); } catch (e) {} }
    return input;
  }

  // Recién añadido: campo vacío para el siguiente y el nuevo a la vista.
  function readyForNext(row, id) {
    const input = focusNew(row);
    if (input) input.value = '';
    const box = row && row.querySelector('.sp-chips');
    const chip = box && Array.from(box.querySelectorAll('[data-sp-id]')).find(b => same(b.dataset.spId, id));
    if (!chip) return;
    box.scrollLeft += chip.getBoundingClientRect().left - box.getBoundingClientRect().left - (box.clientWidth - chip.offsetWidth) / 2;
    markOverflow(row);
  }

  function renderRow(force) {
    const row = ensureRow();
    if (!row) return;
    const state = cronoState();
    const idle = !state || !state.state || state.state === 'idle';
    const target = idle ? currentTarget() : null;
    // En marcha no se toca la selección: es la de esta sesión.
    if (idle) syncPick(target);
    const list = target ? choices(appDb(), target) : [];
    const plan = idle ? Pase.idlePlan() : null;
    const signature = [idle, targetKey(target), adding, picked.join(','), list.map(r => r.id + ':' + r.name).join(','), JSON.stringify(plan)].join('#');
    Live.render(force);
    if (root.PassageIndex && root.PassageIndex.render) root.PassageIndex.render(force);
    if (!force && signature === lastSignature) { markOverflow(row); return; }
    lastSignature = signature;
    if (!idle) { adding = false; row.hidden = true; row.replaceChildren(); return; }
    row.hidden = false;
    const pase = Pase.chipHtml(plan);
    if (!target) { paintLine(row, { key: '', chips: pase }); return; }
    const showMov = !target.movId;
    const chips = list.map(r => {
      const on = picked.includes(String(r.id));
      return '<button type="button" class="sp-chip' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-sp-id="' + esc(r.id) + '">' +
        (on ? '✓ ' : '') + esc(r.name) + (showMov && r.movement ? ' <small>' + esc(r.movement) + '</small>' : '') + '</button>';
    }).join('');
    // Una sola línea: el botón «Iniciar» tiene que seguir a la vista en el iPhone.
    paintLine(row, {
      key: targetKey(target), adding, canAdd: true, any: list.length > 0,
      chips: pase + '<span class="sp-sep" aria-hidden="true"></span><span class="sp-label">Pasajes</span>' + chips,
    });
  }

  function saveNew() {
    const row = doc && doc.getElementById('cronoPassagePick');
    const input = row && row.querySelector('.sp-new-input');
    const name = input ? input.value : '';
    const target = currentTarget();
    const S = Sections();
    // En blanco = no hay más que añadir.
    if (!target || !S || !String(name).trim()) { adding = false; renderRow(true); return; }
    const database = appDb();
    const created = S.register(database, target.obraId, name, new Date(), target.movId || null);
    if (!created) { toast('Ese nombre ya existe en otro movimiento'); focusNew(row); return; }
    if (!picked.includes(String(created.id))) picked.push(String(created.id));
    storePick(target);
    persist();
    renderRow(true);
    readyForNext(row, created.id);
  }

  // «Listo» guarda también lo que haya quedado escrito.
  function closeNew() {
    const input = doc.querySelector('#cronoPassagePick .sp-new-input');
    if (input && input.value.trim()) {
      saveNew();
      if (input.value.trim()) return; // no se pudo: el nombre sigue ahí
    }
    adding = false;
    renderRow(true);
  }

  function onRowClick(event) {
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.dataset.spAct === 'pase') { Pase.openPlanner(); return; }
    const target = currentTarget();
    if (!target) return;
    if (btn.dataset.spAct === 'add') { adding = true; renderRow(true); focusNew(doc.getElementById('cronoPassagePick')); return; }
    if (btn.dataset.spAct === 'close') { closeNew(); return; }
    if (btn.dataset.spAct === 'save') { saveNew(); return; }
    const id = btn.dataset.spId;
    if (!id) return;
    toggle(id);
  }

  function toggle(id) {
    const target = currentTarget();
    if (!target) return;
    syncPick(target);
    picked = picked.includes(String(id)) ? picked.filter(x => x !== String(id)) : picked.concat(String(id));
    storePick(target);
    renderRow(true);
  }

  function onRowKey(event) {
    if (!event.target.classList || !event.target.classList.contains('sp-new-input')) return;
    if (event.key === 'Enter') { event.preventDefault(); saveNew(); }
    else if (event.key === 'Escape') { adding = false; renderRow(true); }
  }

  // ---------- Pase preparado antes de plantar (v543) ----------
  // «＋ Pase» abre el mismo selector del pase rápido para elegir obras,
  // movimientos y tipo. Al terminar el cronómetro se abre ese pase ya
  // relleno (obras, tipo y minutos repartidos): solo falta decir cómo salió.
  // Sus minutos se toman del cronómetro, así que no se cuentan dos veces.
  const PASE_KEY = 'cronoPasePlan_v1';
  const PASE_TIPOS = [['solo', 'Solo'], ['informal', 'Informal'], ['evento', 'Evento'], ['concurso', 'Concurso'], ['grabacion', 'Grabación']];
  const tipoLabel = t => (PASE_TIPOS.find(x => x[0] === t) || PASE_TIPOS[0])[1];

  // Reparte `total` minutos según la duración de cada obra (mínimo 1).
  function splitMinutes(weights, total) {
    const w = weights.map(x => Math.max(1, Number(x) || 1));
    if (!w.length) return [];
    if (total <= w.length) return w.map(() => 1);
    const sum = w.reduce((a, b) => a + b, 0);
    const out = w.map(x => Math.max(1, Math.floor(x / sum * total)));
    let rest = total - out.reduce((a, b) => a + b, 0);
    const order = w.map((x, i) => i).sort((a, b) => w[b] - w[a]);
    for (let k = 0; rest > 0; k = (k + 1) % order.length, rest -= 1) out[order[k]] += 1;
    for (let k = 0; rest < 0; k = (k + 1) % order.length) { if (out[order[k]] > 1) { out[order[k]] -= 1; rest += 1; } }
    return out;
  }

  const Pase = (() => {
    let planMode = false;
    let finishRun = null;
    const call = (name, ...args) => { const fn = root[name]; return typeof fn === 'function' ? fn(...args) : undefined; };
    function getDraft() { try { return cronoPaseDraft; } catch (e) { return null; } }
    function setDraft(v) { try { cronoPaseDraft = v; } catch (e) {} }
    function getTipo() { try { return cronoPaseTipoSelected || 'solo'; } catch (e) { return 'solo'; } }
    function setTipo(v) { try { cronoPaseTipoSelected = v; } catch (e) {} }
    function minMs() { try { return (typeof CRONO_MIN_MIN !== 'undefined' ? CRONO_MIN_MIN : 10) * 60000; } catch (e) { return 600000; } }
    function modalOpen() { const m = doc.getElementById('modalCronoPaseRapido'); return !!(m && m.classList.contains('visible')); }

    function read() {
      const p = readJson(PASE_KEY);
      return p && Array.isArray(p.items) && p.items.length ? p : null;
    }
    // Con el cronómetro parado: si la sesión del pase se descartó, el pase
    // sigue preparado para la siguiente.
    // No se borra aquí su sesión: al recargar la app el cronómetro aparece
    // parado un momento antes de recuperarse, y el pase se desenganchaba y no
    // se guardaba (1-12-2026). Al plantar, onStart le pone la sesión nueva.
    function idlePlan() {
      return read();
    }

    function chipHtml(plan) {
      if (!plan) return '<button type="button" class="sp-chip sp-pase" data-sp-act="pase" aria-label="Preparar un pase">＋ Pase</button>';
      return '<button type="button" class="sp-chip sp-pase is-on" data-sp-act="pase" aria-label="Cambiar el pase" title="' + esc(plan.items.map(i => i.name).join(', ')) + '">🎭 Pase' + (plan.items.length > 1 ? ' (' + plan.items.length + ')' : '') + ' · ' + esc(tipoLabel(plan.tipo)) + '</button>';
    }

    function draftFrom(items) {
      return items.map(i => {
        try { return call('cronoPaseDraftItem', call('studyRegisterResolveValue', i.value)); } catch (e) { return null; }
      }).filter(Boolean);
    }

    function ensureExtras() {
      let bar = doc.getElementById('spPasePlanBar');
      if (!bar) {
        const stage = doc.getElementById('cronoPaseSelectStage');
        if (stage) {
          bar = doc.createElement('div');
          bar.id = 'spPasePlanBar';
          bar.className = 'sp-pase-bar';
          bar.hidden = true;
          stage.insertBefore(bar, stage.firstChild);
          bar.addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.tipo) { setTipo(b.dataset.tipo); renderBar(); }
            else if (b.dataset.act === 'clear') {
              writeJson(PASE_KEY, null);
              planMode = false;
              call('closeModal', 'modalCronoPaseRapido');
              renderRow(true);
              toast('Pase quitado');
            }
          });
        }
      }
      let skip = doc.getElementById('spPaseSkip');
      if (!skip) {
        const stage = doc.getElementById('cronoPaseDetailStage');
        if (stage) {
          skip = doc.createElement('button');
          skip.type = 'button';
          skip.id = 'spPaseSkip';
          skip.className = 'sp-pase-skip';
          skip.hidden = true;
          skip.textContent = 'Al final no hubo pase · guardar como estudio';
          const buttons = stage.querySelector('.modal-buttons');
          stage.insertBefore(skip, buttons || null);
          skip.addEventListener('click', () => {
            const run = finishRun;
            finishRun = null;
            writeJson(PASE_KEY, null);
            call('closeModal', 'modalCronoPaseRapido');
            const st = cronoState();
            if (run && st && same(st.runId, run)) root.cronoFinish(run);
            renderRow(true);
          });
        }
      }
      if (bar) bar.hidden = !planMode;
      if (skip) skip.hidden = !finishRun;
    }

    function renderBar() {
      ensureExtras();
      const bar = doc.getElementById('spPasePlanBar');
      if (!bar || !planMode) return;
      const t = getTipo();
      bar.innerHTML = '<div class="pase-tipo-label">Tipo de pase</div><div class="pase-tipo-row sp-pase-tipos">' +
        PASE_TIPOS.map(([id, label]) => '<button type="button" class="pase-tipo-btn ' + id + (t === id ? ' active' : '') + '" aria-pressed="' + (t === id) + '" data-tipo="' + id + '">' + label + '</button>').join('') +
        '</div>' + (read() ? '<button type="button" class="sp-pase-clear" data-act="clear">Quitar el pase</button>' : '');
    }

    function setTexts(title, sub) {
      const t = doc.getElementById('cronoPaseModalTitle');
      const s = doc.getElementById('cronoPaseModalSub');
      if (t) t.textContent = title;
      if (s) s.textContent = sub;
    }

    function openPlanner() {
      if (typeof root.openCronoPaseRapido !== 'function') return;
      root.openCronoPaseRapido();
      planMode = true;
      const plan = read();
      let draft = plan ? draftFrom(plan.items) : [];
      if (!plan) {
        const st = cronoState();
        const t = st && st.state && st.state !== 'idle' ? liveTarget() : currentTarget();
        const work = t && findWork(appDb(), t.obraId);
        // Una obra con movimientos se elige por movimientos en el selector.
        if (t && (t.movId || !(work && (work.movimientos || []).length))) draft = draftFrom([{ value: t.movId ? 'mov::' + t.obraId + '::' + t.movId : 'obra::' + t.obraId }]);
      }
      setDraft(draft);
      setTipo(plan ? plan.tipo : 'solo');
      setTexts('¿Qué vas a pasar?', 'Toca las obras y movimientos del pase. Al terminar solo tendrás que decir cómo salió.');
      renderBar();
      call('cronoPaseRenderSelection');
    }

    function savePlan() {
      const seen = new Set();
      const items = [];
      (getDraft() || []).forEach(it => {
        const key = it.obraId + '::' + (it.movId || '');
        if (seen.has(key)) return;
        seen.add(key);
        items.push({ value: it.movId ? 'mov::' + it.obraId + '::' + it.movId : 'obra::' + it.obraId, obraId: String(it.obraId), movId: it.movId ? String(it.movId) : null, name: it.name });
      });
      if (!items.length) { toast('Elige al menos una obra'); return; }
      // Con el cronómetro en marcha el pase va con esta sesión.
      const st = cronoState();
      const live = !!(st && st.state && st.state !== 'idle' && !st.isRest && st.runId);
      writeJson(PASE_KEY, { items, tipo: getTipo(), runId: live ? String(st.runId) : null, at: Date.now() });
      planMode = false;
      call('closeModal', 'modalCronoPaseRapido');
      // El cronómetro se pone en la primera obra del pase si lo elegido no está en él.
      const sel = doc.getElementById('cronoObraSelect');
      if (!live && sel && !items.some(i => i.value === sel.value)) {
        const opt = Array.from(sel.options).find(o => items.some(i => i.value === o.value));
        if (opt) { sel.value = opt.value; call('cronoUpdateStartBtn'); }
      }
      toast(live ? 'Pase apuntado · al terminar te pregunto cómo salió' : 'Pase preparado · se guarda al terminar la sesión');
      renderRow(true);
    }

    function onStart() {
      const st = cronoState();
      const p = read();
      if (p && st && st.state === 'running' && st.runId && !st.isRest) { p.runId = String(st.runId); writeJson(PASE_KEY, p); }
    }

    function openFinish(plan, st) {
      root.openCronoPaseRapido();
      finishRun = String(st.runId);
      const draft = draftFrom(plan.items);
      const elapsed = Math.max(1, Math.floor((Number(call('cronoEffectiveElapsedMs')) || 0) / 60000));
      splitMinutes(draft.map(d => d.minutes), elapsed).forEach((m, i) => { draft[i].minutes = m; });
      setDraft(draft);
      const tipo = plan.tipo || 'solo';
      setTipo(tipo);
      doc.querySelectorAll('#cronoPaseDetailStage .pase-tipo-btn').forEach(b => b.classList.toggle('active', b.classList.contains(tipo)));
      call('paseSetTipoHint', 'cronoPaseTipoHint', tipo);
      call('cronoPaseAdvanceToDetails');
      setTexts('¿Cómo ha salido el pase?', 'Ya están las obras y el tipo. Ajusta el resultado de cada una y guarda.');
      ensureExtras();
    }

    function afterPase(run) {
      renderRow(true);
      const st = cronoState();
      if (!st || !same(st.runId, run) || st.state === 'idle') return;
      // Si además hubo estudio, se guarda como siempre; si fue solo el pase, se cierra.
      if ((Number(call('cronoEffectiveElapsedMs')) || 0) >= minMs()) { root.cronoFinish(run); return; }
      call('cronoStopTick');
      call('cronoStopPauseCountdown');
      // Sin «Sesión completada»: los pasajes van directos al diario.
      flushRun(st);
      writeJson(RUN_KEY, null);
      call('cronoReset', 'completed');
      call('cronoRender');
      call('refreshConcentradoUI');
      renderRow(true);
    }

    function install() {
      const open = root.openCronoPaseRapido;
      if (typeof open === 'function' && !open.__sessionPase) {
        const w = function () {
          planMode = false;
          finishRun = null;
          const r = open.apply(this, arguments);
          ensureExtras();
          return r;
        };
        w.__sessionPase = true;
        root.openCronoPaseRapido = w;
      }
      const render = root.cronoPaseRenderSelection;
      if (typeof render === 'function' && !render.__sessionPase) {
        const w = function () {
          const r = render.apply(this, arguments);
          if (planMode) {
            const btn = doc.getElementById('cronoPaseContinueBtn');
            const n = (getDraft() || []).length;
            if (btn) btn.textContent = n ? 'Listo (' + n + ')' : 'Listo';
          }
          return r;
        };
        w.__sessionPase = true;
        root.cronoPaseRenderSelection = w;
      }
      const advance = root.cronoPaseAdvanceToDetails;
      if (typeof advance === 'function' && !advance.__sessionPase) {
        const w = function () { if (planMode) { savePlan(); return undefined; } return advance.apply(this, arguments); };
        w.__sessionPase = true;
        root.cronoPaseAdvanceToDetails = w;
      }
      const confirm = root.confirmCronoPaseRapido;
      if (typeof confirm === 'function' && !confirm.__sessionPase) {
        const w = function () {
          const run = finishRun;
          const plan = read();
          const r = confirm.apply(this, arguments);
          const draft = getDraft();
          if (run && Array.isArray(draft) && !draft.length) {
            savedPase = { runId: run, tipo: getTipo(), names: plan ? plan.items.map(i => i.name) : [] };
            finishRun = null;
            writeJson(PASE_KEY, null);
            afterPase(run);
          }
          return r;
        };
        w.__sessionPase = true;
        root.confirmCronoPaseRapido = w;
      }
      const finish = root.cronoFinish;
      if (typeof finish === 'function' && !finish.__sessionPase) {
        const w = function (expectedRunId) {
          const st = cronoState();
          const p = read();
          if (p && p.runId && st && st.state !== 'idle' && !st.isRest && same(p.runId, st.runId) && (!expectedRunId || same(expectedRunId, st.runId))) {
            if (!(finishRun === String(st.runId) && modalOpen())) openFinish(p, st);
            return undefined;
          }
          return finish.apply(this, arguments);
        };
        w.__sessionPase = true;
        root.cronoFinish = w;
      }
    }

    return { idlePlan, chipHtml, openPlanner, onStart, install, read };
  })();

  // ---------- Al plantar y al terminar ----------
  function rememberRun() {
    const state = cronoState();
    if (!state || state.state !== 'running' || !state.runId) return;
    const target = currentTargetFromRun(state);
    // Se apunta siempre (aunque no haya pasajes): así se pueden añadir durante
    // la sesión o al terminar.
    if (!target) { writeJson(RUN_KEY, null); return; }
    const rows = targetKey(target) === pickTarget ? choices(appDb(), target).filter(r => picked.includes(String(r.id))) : [];
    // El tiempo empieza en el primero que se tocó.
    const first = picked.find(id => rows.some(r => same(r.id, id)));
    writeJson(RUN_KEY, {
      runId: String(state.runId),
      obraId: target.obraId,
      movId: target.movId,
      startedAt: new Date(state.startTs || Date.now()).toISOString(),
      passages: rows.map(passageRef),
      focus: first ? { id: first, from: 0 } : null,
    });
  }

  // ---------- Tiempo de cada pasaje (v589) ----------
  // El reloj del pasaje marcado: descuenta las pausas y respeta el tope de 2 h.
  function elapsedMs() {
    let ms = 0, max = 120;
    try { ms = Number(root.cronoEffectiveElapsedMs()) || 0; } catch (e) {}
    try { max = CRONO_MAX_MIN; } catch (e) {}
    return Math.min(ms, max * 60000);
  }
  function settle(run) {
    if (!run || !run.focus) return run;
    const now = elapsedMs();
    const p = (run.passages || []).find(x => same(x.id, run.focus.id));
    if (p) p.ms = (Number(p.ms) || 0) + Math.max(0, now - (Number(run.focus.from) || 0));
    run.focus.from = now;
    return run;
  }
  function setFocus(run, id) {
    settle(run);
    run.focus = id == null ? null : { id: String(id), from: elapsedMs() };
  }
  // Copia de la sesión en marcha con el tiempo al día (sin guardarla).
  function liveRun() {
    const st = cronoState();
    const r = readJson(RUN_KEY);
    if (!st || !st.state || st.state === 'idle' || st.isRest || !r || !same(r.runId, st.runId)) return null;
    return settle({ ...r, focus: r.focus ? { ...r.focus } : null, passages: (r.passages || []).map(p => ({ ...p })) });
  }
  function focusPassage(id) {
    const run = liveRun();
    if (!run || !run.passages.some(p => same(p.id, id))) return;
    setFocus(run, id);
    writeJson(RUN_KEY, run);
  }
  function commitStudy(expectedRunId) {
    const run = liveRun();
    if (!run || !root.PassageIndex || (expectedRunId && !same(expectedRunId, run.runId))) return;
    if (root.PassageIndex.upsertStudy(appDb(), run)) persist();
  }

  const passageRef = r => ({ id: r.id, kind: r.kind, name: r.name, obraId: r.obraId, movId: r.movId || null });

  function currentTargetFromRun(state) {
    if (state.obraId) {
      if (state.obraId === '_rest_') return null;
      const work = findWork(appDb(), state.obraId);
      if (!work || work.tipo === 'actividad' || String(work.name || '').trim().toLowerCase() === 'general') return null;
      return { obraId: String(state.obraId), movId: state.movId == null ? null : String(state.movId) };
    }
    return currentTarget();
  }

  // Obra del cronómetro en marcha (null en descanso o en actividades).
  function liveTarget() {
    const state = cronoState();
    if (!state || !state.state || state.state === 'idle' || state.isRest) return null;
    return currentTargetFromRun(state);
  }

  // ---------- Durante la sesión (1-12-2026) ----------
  // Bajo la obra, con el cronómetro en marcha: el pase apuntado (o «＋ Pase»),
  // los pasajes de la obra (tocar uno lo añade; tocar uno ya añadido abre su
  // nota) y «＋ Nuevo». La nota lleva «♩=bpm» con un toque. Todo queda en la
  // sesión y sale relleno al terminar.
  const Live = (() => {
    let editing = null; // id del pasaje con la nota abierta
    let adding = false;
    let signature = '';

    function run() {
      const st = cronoState();
      const r = readJson(RUN_KEY);
      if (!st || !st.runId || !r || !same(r.runId, st.runId)) return null;
      if (!Array.isArray(r.passages)) r.passages = [];
      return r;
    }

    // Si el cronómetro arrancó sin apuntar la sesión (recarga, otra versión), se apunta ahora.
    function ensureRun() {
      let r = run();
      if (r) return r;
      const st = cronoState();
      const t = liveTarget();
      if (!st || !st.runId || !t) return null;
      r = { runId: String(st.runId), obraId: t.obraId, movId: t.movId, passages: [] };
      writeJson(RUN_KEY, r);
      return r;
    }

    function ensure() {
      if (!doc) return null;
      let row = doc.getElementById('cronoPassageLive');
      if (row) return row;
      const head = doc.querySelector('#cronoStageRun .crono-run-head');
      if (!head) return null;
      row = doc.createElement('div');
      row.id = 'cronoPassageLive';
      row.className = 'sp-pick sp-live';
      row.hidden = true;
      row.setAttribute('aria-label', 'Pasajes y pase de esta sesión');
      head.insertAdjacentElement('afterend', row);
      row.addEventListener('click', onClick);
      row.addEventListener('keydown', onKey);
      row.addEventListener('scroll', () => markOverflow(row), true);
      return row;
    }

    function render(force) {
      const row = ensure();
      if (!row) return;
      const st = cronoState();
      const t = liveTarget();
      const on = !!(st && st.state && st.state !== 'idle' && !st.isRest && st.runId);
      const r = on ? run() : null;
      const plan = Pase.read();
      const planHere = !!(on && plan && plan.runId && same(plan.runId, st.runId));
      const list = t ? choices(appDb(), t) : [];
      const sig = [on, targetKey(t), editing, adding, JSON.stringify(r && r.passages), list.map(x => x.id + ':' + x.name).join(','), planHere && JSON.stringify(plan)].join('#');
      // Mientras se escribe no se repinta (perdería el foco).
      if (!force && (sig === signature || row.contains(doc.activeElement) && doc.activeElement.tagName === 'INPUT')) { markOverflow(row); return; }
      signature = sig;
      if (!on) { editing = null; adding = false; row.hidden = true; row.replaceChildren(); return; }
      row.hidden = false;
      const pase = planHere
        ? '<button type="button" class="sp-chip sp-pase is-on" data-sp-act="pase" aria-label="Cambiar el pase de esta sesión" title="' + esc(plan.items.map(i => i.name).join(', ')) + '">🎭 Pase' + (plan.items.length > 1 ? ' (' + plan.items.length + ')' : '') + ' · ' + esc(tipoLabel(plan.tipo)) + ' ✓</button>'
        : '<button type="button" class="sp-chip sp-pase" data-sp-act="pase" aria-label="Apuntar un pase en esta sesión">＋ Pase</button>';
      const mine = (r && r.passages) || [];
      const ids = new Set(mine.map(p => String(p.id)));
      // Primero los de la sesión (aunque sean de otro movimiento), luego el resto.
      const extra = list.filter(x => !ids.has(String(x.id)));
      const chips = mine.map(p => '<button type="button" class="sp-chip is-on' + (editing === String(p.id) ? ' is-editing' : '') + '" aria-pressed="true" aria-label="' + esc('Nota de ' + p.name) + '" data-sp-id="' + esc(p.id) + '">✓ ' + esc(p.name) + (p.note ? ' <small>✎</small>' : '') + '</button>').join('') +
        extra.map(x => '<button type="button" class="sp-chip" aria-pressed="false" data-sp-id="' + esc(x.id) + '">' + esc(x.name) + (!t.movId && x.movement ? ' <small>' + esc(x.movement) + '</small>' : '') + '</button>').join('');
      let html = '';
      const p = editing ? mine.find(x => same(x.id, editing)) : null;
      if (p) {
        const bpm = metronomeBpm();
        html = '<div class="sp-live-note">' +
          '<input type="text" class="sp-note sp-live-input" maxlength="300" value="' + esc(p.note || '') + '" placeholder="' + esc(p.name) + ': p. ej. sale limpio a ♩=120" aria-label="' + esc('Nota de ' + p.name) + '" enterkeyhint="done">' +
          (bpm ? '<button type="button" class="sp-bpm" data-sp-act="bpm" aria-label="Añadir el tempo del metrónomo">♩ ' + bpm + '</button>' : '') +
          '<button type="button" class="sp-new-ok" data-sp-act="note-ok">OK</button>' +
          '<button type="button" class="sp-live-remove" data-sp-act="remove" aria-label="' + esc('Quitar ' + p.name + ' de la sesión') + '">Quitar</button>' +
        '</div>';
      }
      paintLine(row, {
        key: targetKey(t), adding: adding && !!t, canAdd: !!t, any: list.length > 0, below: html,
        chips: pase + (t || mine.length ? '<span class="sp-sep" aria-hidden="true"></span><span class="sp-label">Pasajes</span>' + chips : ''),
      });
      const note = row.querySelector('.sp-live-input');
      if (note) { try { note.focus({ preventScroll: true }); } catch (e) {} }
    }

    function saveNote() {
      const r = run();
      const input = doc.querySelector('#cronoPassageLive .sp-live-input');
      const p = r && editing ? r.passages.find(x => same(x.id, editing)) : null;
      if (p && input) { p.note = String(input.value || '').replace(/\s+/g, ' ').trim().slice(0, 300); writeJson(RUN_KEY, r); }
      editing = null;
      render(true);
      if (p && p.note) toast('Nota apuntada · se guarda en el diario al terminar');
    }

    function addNew() {
      const input = doc.querySelector('#cronoPassageLive .sp-new-input');
      const name = input ? input.value : '';
      const t = liveTarget();
      const S = Sections();
      const row = doc.getElementById('cronoPassageLive');
      if (!t || !S || !String(name).trim()) { adding = false; render(true); return; }
      const created = S.register(appDb(), t.obraId, name, new Date(), t.movId || null);
      if (!created) { toast('Ese nombre ya existe en otro movimiento'); focusNew(row); return; }
      const r = ensureRun();
      if (r && !r.passages.some(x => same(x.id, created.id))) { r.passages.push(passageRef(created)); setFocus(r, created.id); writeJson(RUN_KEY, r); }
      persist();
      render(true);
      readyForNext(row, created.id);
    }

    function closeNew() {
      const input = doc.querySelector('#cronoPassageLive .sp-new-input');
      if (input && input.value.trim()) {
        addNew();
        if (input.value.trim()) return;
      }
      adding = false;
      render(true);
    }

    function onClick(event) {
      const btn = event.target.closest('button');
      if (!btn) return;
      const act = btn.dataset.spAct;
      if (act === 'pase') { Pase.openPlanner(); return; }
      if (act === 'add') { editing = null; adding = true; render(true); focusNew(doc.getElementById('cronoPassageLive')); return; }
      if (act === 'close') { closeNew(); return; }
      if (act === 'save') { addNew(); return; }
      if (act === 'note-ok') { saveNote(); return; }
      if (act === 'bpm') {
        const input = doc.querySelector('#cronoPassageLive .sp-live-input');
        const bpm = metronomeBpm();
        if (input && bpm) { input.value = withBpm(input.value, bpm); input.focus(); }
        return;
      }
      if (act === 'remove') {
        const r = run();
        if (r) {
          settle(r);
          r.passages = r.passages.filter(x => !same(x.id, editing));
          if (r.focus && same(r.focus.id, editing)) setFocus(r, r.passages.length ? r.passages[r.passages.length - 1].id : null);
          writeJson(RUN_KEY, r);
        }
        editing = null;
        render(true);
        return;
      }
      const id = btn.dataset.spId;
      if (!id) return;
      const r = ensureRun();
      if (!r) return;
      if (r.passages.some(x => same(x.id, id))) {
        // Ya está: se abre (o se cierra) su nota.
        if (editing === String(id)) saveNote();
        else { editing = String(id); adding = false; render(true); }
        return;
      }
      const t = liveTarget();
      const found = t ? choices(appDb(), t).find(x => same(x.id, id)) : null;
      if (!found) return;
      r.passages.push(passageRef(found));
      setFocus(r, found.id);
      writeJson(RUN_KEY, r);
      render(true);
    }

    function onKey(event) {
      const cls = event.target.classList;
      if (!cls) return;
      if (cls.contains('sp-new-input')) {
        if (event.key === 'Enter') { event.preventDefault(); addNew(); }
        else if (event.key === 'Escape') { adding = false; render(true); }
      } else if (cls.contains('sp-live-input')) {
        if (event.key === 'Enter') { event.preventDefault(); saveNote(); }
        else if (event.key === 'Escape') { editing = null; render(true); }
      }
    }

    return { render };
  })();

  let hecho = null; // { run, plantId, startedAt, endedAt, rows: [{...passage, rating, note}], pase }
  // Último pase guardado al terminar una sesión: se enseña en «Sesión completada».
  let savedPase = null;

  function ensureHechoSection() {
    if (!doc) return null;
    let section = doc.getElementById('hechoSessionPassages');
    if (section) return section;
    const body = doc.querySelector('#modalHechoDatos .hecho-modal-body');
    if (!body) return null;
    section = doc.createElement('section');
    section.id = 'hechoSessionPassages';
    section.className = 'sp-hecho';
    section.hidden = true;
    // v547: justo encima de la nota final, que se escribe debajo de los pasajes.
    const anchor = body.querySelector('.hecho-note-section');
    if (anchor) body.insertBefore(section, anchor);
    else body.appendChild(section);
    section.addEventListener('click', event => {
      const btn = event.target.closest('button');
      if (!btn || !hecho) return;
      const act = btn.dataset.spAct;
      if (act === 'bpm') {
        const row = hecho.rows[Number(btn.dataset.spRow)];
        const bpm = metronomeBpm();
        if (row && bpm) { row.note = withBpm(row.note, bpm); renderHecho(); }
        return;
      }
      if (act === 'add') { hecho.adding = true; renderHecho(); return; }
      if (act === 'save') { hechoAddNew(); return; }
      if (btn.dataset.spAddId) {
        const found = hechoChoices().find(x => same(x.id, btn.dataset.spAddId));
        if (found && !hecho.rows.some(x => same(x.id, found.id))) hecho.rows.push({ ...passageRef(found), rating: null, note: '' });
        renderHecho();
        return;
      }
      if (!btn.dataset.spRate) return;
      const row = hecho.rows[Number(btn.dataset.spRow)];
      if (!row) return;
      row.rating = row.rating === btn.dataset.spRate ? null : btn.dataset.spRate;
      renderHecho();
    });
    section.addEventListener('keydown', event => {
      if (!event.target.classList || !event.target.classList.contains('sp-new-input') || !hecho) return;
      if (event.key === 'Enter') { event.preventDefault(); hechoAddNew(); }
      else if (event.key === 'Escape') { hecho.adding = false; renderHecho(); }
    });
    section.addEventListener('input', event => {
      const input = event.target.closest('input[data-sp-note]');
      if (!input || !hecho) return;
      const row = hecho.rows[Number(input.dataset.spNote)];
      if (row) row.note = input.value;
    });
    return section;
  }

  function renderHecho() {
    const section = ensureHechoSection();
    if (!section) return;
    const modal = doc.getElementById('modalHechoDatos');
    if (modal) modal.classList.toggle('sp-pase-saved', !!(hecho && hecho.pase));
    if (!hecho) { section.hidden = true; section.replaceChildren(); noteLabel(false); paseNotice(''); return; }
    // Lo escrito a medio teclear no se pierde al repintar.
    section.querySelectorAll('input[data-sp-note]').forEach(input => {
      const row = hecho.rows[Number(input.dataset.spNote)];
      if (row) row.note = input.value;
    });
    const extra = hechoChoices().filter(x => !hecho.rows.some(r => same(r.id, x.id)));
    const t = hecho.run;
    if (!hecho.rows.length && !extra.length && !t) {
      section.hidden = true; section.replaceChildren(); noteLabel(false);
      paseNotice(hecho.pase ? paseHtml(hecho.pase) : '');
      return;
    }
    section.hidden = false;
    const bpm = metronomeBpm();
    const rows = hecho.rows.map((row, i) =>
      '<div class="sp-hecho-row">' +
        '<strong class="sp-hecho-name">' + esc(row.name) + '</strong>' +
        '<div class="sp-rates" role="group" aria-label="' + esc('Cómo salió ' + row.name) + '">' +
          RATINGS.map(r => '<button type="button" class="sp-rate is-' + r.id + (row.rating === r.id ? ' is-on' : '') + '" aria-pressed="' + (row.rating === r.id) + '" data-sp-row="' + i + '" data-sp-rate="' + r.id + '">' + r.label + '</button>').join('') +
        '</div>' +
        '<div class="sp-hecho-note">' +
          '<input type="text" class="sp-note" data-sp-note="' + i + '" maxlength="300" placeholder="Algo que anotar, p. ej. sale limpio a ♩=120" value="' + esc(row.note || '') + '">' +
          (bpm ? '<button type="button" class="sp-bpm" data-sp-act="bpm" data-sp-row="' + i + '" aria-label="' + esc('Añadir el tempo del metrónomo a ' + row.name) + '">♩ ' + bpm + '</button>' : '') +
        '</div>' +
      '</div>').join('');
    const add = hecho.adding
      ? '<span class="sp-new"><input type="text" class="sp-new-input" maxlength="80" placeholder="Nombre del pasaje" aria-label="Nombre del pasaje nuevo" enterkeyhint="done"><button type="button" class="sp-new-ok" data-sp-act="save">OK</button></span>'
      : '<button type="button" class="sp-chip sp-add" data-sp-act="add" aria-label="Añadir un pasaje nuevo">＋ ' + (extra.length ? 'Nuevo' : 'Pasaje') + '</button>';
    const picker = '<div class="sp-chips sp-hecho-add">' +
      extra.map(x => '<button type="button" class="sp-chip" data-sp-add-id="' + esc(x.id) + '" aria-label="' + esc('Añadir ' + x.name) + '">＋ ' + esc(x.name) + '</button>').join('') + add + '</div>';
    const pase = hecho.pase ? paseHtml(hecho.pase) : '';
    paseNotice(pase);
    section.innerHTML = '<div class="sp-hecho-label">' + (hecho.rows.length ? '¿Qué tal salieron los pasajes?' : '¿Trabajaste algún pasaje?') + '</div>' + rows +
      (hecho.rows.length ? '<div class="sp-hecho-sub">¿Otro pasaje?</div>' : '') + picker;
    noteLabel(hecho.rows.length > 0);
    if (hecho.adding) { const input = section.querySelector('.sp-new-input'); if (input) setTimeout(() => input.focus(), 30); }
  }

  function paseHtml(p) {
    return '🎭 Pase guardado · ' + esc(tipoLabel(p.tipo)) + (p.names.length ? ' · ' + esc(p.names.join(', ')) : '') +
      '<span>Lo tienes en el diario y en el historial de pases.</span>';
  }

  // Aviso arriba, junto a «X min guardados», de que el pase ya está guardado.
  function paseNotice(html) {
    if (!doc) return;
    let el = doc.getElementById('hechoSessionPase');
    if (!el) {
      if (!html) return;
      const body = doc.querySelector('#modalHechoDatos .hecho-modal-body');
      if (!body) return;
      el = doc.createElement('div');
      el.id = 'hechoSessionPase';
      el.className = 'sp-hecho-pase';
      el.setAttribute('role', 'status');
      const summary = body.querySelector('.hecho-save-summary');
      if (summary) summary.insertAdjacentElement('afterend', el);
      else body.insertBefore(el, body.firstChild);
    }
    el.hidden = !html;
    el.innerHTML = html || '';
  }

  // Qué pasa con la nota final: siempre va al diario; con pasajes, debajo de ellos.
  function noteLabel(withPassages) {
    const label = doc && doc.querySelector('#modalHechoDatos .hecho-note-section .hecho-field-label');
    if (!label) return;
    label.innerHTML = 'Nota final <span>' + (withPassages ? 'va al diario, debajo de los pasajes' : 'va al diario') + '</span>';
  }

  // Pasajes que se pueden añadir al terminar: los de la obra y movimiento de la sesión.
  function hechoChoices() {
    if (!hecho || !hecho.run || !hecho.run.obraId) return [];
    return choices(appDb(), { obraId: hecho.run.obraId, movId: hecho.run.movId || null });
  }

  function hechoAddNew() {
    const section = doc.getElementById('hechoSessionPassages');
    const input = section && section.querySelector('.sp-new-input');
    const name = input ? input.value : '';
    const S = Sections();
    hecho.adding = false;
    if (!S || !hecho.run || !String(name).trim()) { renderHecho(); return; }
    const created = S.register(appDb(), hecho.run.obraId, name, new Date(), hecho.run.movId || null);
    if (!created) { toast('Ese nombre ya existe en otro movimiento'); renderHecho(); return; }
    if (!hecho.rows.some(x => same(x.id, created.id))) hecho.rows.push({ ...passageRef(created), rating: null, note: '' });
    persist();
    renderHecho();
  }

  function openHecho(planId, opts) {
    hecho = null;
    // Nada de la sesión anterior (renderHecho conserva lo tecleado al repintar).
    const old = doc && doc.getElementById('hechoSessionPassages');
    if (old) old.replaceChildren();
    const o = opts || {};
    if (o.subSession && !o.editMode) {
      const run = readJson(RUN_KEY);
      let pending = null;
      try { pending = typeof sessionAggregate !== 'undefined' && sessionAggregate[planId] ? sessionAggregate[planId]._pendingTimes : null; } catch (e) {}
      if (run && pending && pending.runId && same(run.runId, pending.runId) && run.obraId) {
        const database = appDb();
        const plant = (database && database.sessionPlants || []).find(p => p && same(p.runId, run.runId)) || null;
        hecho = {
          run,
          plantId: plant ? plant.id : null,
          startedAt: pending.startedAt || (plant && plant.startedAt) || null,
          endedAt: pending.endedAt || (plant && plant.endedAt) || null,
          // Lo apuntado durante la sesión sale ya escrito.
          rows: (Array.isArray(run.passages) ? run.passages : []).map(p => ({ ...p, rating: null, note: p.note || '' })),
          adding: false,
          pase: savedPase && same(savedPase.runId, run.runId) ? savedPase : null,
        };
      }
    }
    renderHecho();
  }

  function aboutFor(database, run, startMs, endMs) {
    const work = findWork(database, run.obraId);
    const title = work ? (work.composer ? work.composer + ' · ' : '') + (work.name || '') : 'Estudio';
    const mov = run.movId && work ? (work.movimientos || []).find(m => m && same(m.id, run.movId)) : null;
    const time = startMs ? clock(new Date(startMs)) + (endMs ? '–' + clock(new Date(endMs)) : '') : '';
    return [title, mov && mov.name, time].filter(Boolean).join(' · ');
  }

  // Escribe la nota en el diario y, en los pasajes del cronómetro, su medida.
  function saveHecho(database, data, now) {
    if (!data || !data.rows.length || !database) return null;
    const D = root.Diario;
    const S = Sections();
    if (!D || !S) return null;
    const stamp = (now || new Date());
    const startMs = Date.parse(data.startedAt || '') || stamp.getTime();
    const endMs = Date.parse(data.endedAt || '') || null;
    const text = noteText(data.rows, data.finalNote);
    if (!text) return null;
    const refs = data.rows.map(r => ({ id: r.id, kind: r.kind, name: S.clean(r.name), obraId: r.obraId, ...(r.movId ? { movId: r.movId } : {}) }));
    const id = D.write(database, {
      key: dayKey(new Date(startMs)),
      ref: data.plantId ? 'p:' + data.plantId : undefined,
      about: aboutFor(database, data.run, startMs, endMs),
      text,
      obraId: data.run.obraId,
      movId: data.run.movId || undefined,
      sectionRefs: refs,
    }, stamp);
    const entry = (database.dailyJournalEntries || []).find(e => e && e.id === id);
    if (entry) {
      entry.source = SOURCE;
      entry.runId = data.run.runId;
      const ratings = {};
      data.rows.forEach(r => { if (r.rating) ratings[r.id] = r.rating; });
      if (Object.keys(ratings).length) entry.ratings = ratings;
    }
    const tracker = database.passageTracker;
    if (tracker && Array.isArray(tracker.passages)) {
      if (!Array.isArray(tracker.observations)) tracker.observations = [];
      data.rows.forEach(r => {
        const rating = RATINGS.find(x => x.id === r.rating);
        if (!rating || r.kind !== 'passage') return;
        const passage = tracker.passages.find(p => p && same(p.id, r.id) && !p.deletedAt);
        if (!passage) return;
        tracker.observations.push({
          id: 'passobs_' + stamp.getTime().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
          passageId: passage.id,
          obraId: passage.obraId,
          movId: passage.movId == null ? null : passage.movId,
          passageName: passage.name,
          difficulty: passage.difficulty == null ? null : Number(passage.difficulty),
          score: rating.score,
          ...(bpmFrom(r.note) ? { bpm: bpmFrom(r.note) } : {}),
          recordedAt: stamp.toISOString(),
          sessionStartedAt: data.startedAt || null,
          runId: data.run.runId,
          source: 'session-passages-v1',
        });
        tracker.updatedAt = stamp.toISOString();
      });
    }
    return id;
  }

  // Sesión que termina sin «Sesión completada» (muy corta, o todo fue pase):
  // lo apuntado durante la sesión se guarda igual en el diario.
  function flushRun(st) {
    const r = readJson(RUN_KEY);
    if (!st || !r || !same(r.runId, st.runId) || !Array.isArray(r.passages) || !r.passages.length) return null;
    const now = new Date();
    const id = saveHecho(appDb(), {
      run: r,
      plantId: null,
      startedAt: st.startTs ? new Date(st.startTs).toISOString() : null,
      endedAt: now.toISOString(),
      rows: r.passages.map(p => ({ ...p, rating: null, note: p.note || '' })),
    }, now);
    writeJson(RUN_KEY, null);
    if (id) { persist(); toast('Pasajes guardados en el diario'); }
    return id;
  }

  function flushShortRun(expectedRunId) {
    commitStudy(expectedRunId);
    const st = cronoState();
    if (!st || !st.state || st.state === 'idle' || st.isRest || !st.runId) return;
    if (expectedRunId && !same(expectedRunId, st.runId)) return;
    let minMin = 10;
    try { if (typeof CRONO_MIN_MIN !== 'undefined') minMin = CRONO_MIN_MIN; } catch (e) {}
    let ms = 0;
    try { ms = Number(root.cronoEffectiveElapsedMs()) || 0; } catch (e) { return; }
    if (ms >= minMin * 60000) return;
    // Con un pase apuntado, la ventana del pase va primero (y luego afterPase).
    const p = Pase.read();
    if (p && p.runId && same(p.runId, st.runId)) return;
    flushRun(st);
  }

  function closeHecho(save) {
    const data = hecho;
    hecho = null;
    // Se vacía ya: si no, lo escrito aquí volvía a salir en la sesión siguiente.
    renderHecho();
    if (!data) return;
    writeJson(RUN_KEY, null);
    if (save !== true) return;
    const nota = doc && doc.getElementById('hechoNota');
    data.finalNote = nota ? nota.value : '';
    const database = appDb();
    if (!saveHecho(database, data, new Date())) return;
    // Lo elegido queda como punto de partida de la próxima sesión.
    writeJson(PICK_KEY, null);
    pickTarget = '';
    lastSignature = '';
    persist();
  }

  // ---------- Enganche ----------
  function wrap(name, after, before) {
    const original = root[name];
    if (typeof original !== 'function' || original.__sessionPassages) return;
    const wrapped = function (...args) {
      if (before) { try { before.apply(this, args); } catch (e) {} }
      const result = original.apply(this, args);
      const done = value => { if (after) { try { after.apply(this, args); } catch (e) {} } return value; };
      if (result && typeof result.then === 'function') return result.then(done);
      return done(result);
    };
    wrapped.__sessionPassages = true;
    root[name] = wrapped;
  }

  function init() {
    if (!doc) return;
    wrap('cronoStart', () => { rememberRun(); Pase.onStart(); });
    // Antes que el del pase: así este se mira solo cuando de verdad se termina.
    wrap('cronoFinish', null, flushShortRun);
    Pase.install();
    wrap('openHechoDatos', (planId, minPlan, opts) => openHecho(planId, opts));
    // Antes del original: la ventana se cierra y su estado se limpia dentro.
    wrap('closeHechoDatos', null, save => closeHecho(save));
    renderRow(true);
    root.addEventListener('app:viewchange', e => { if (e.detail && e.detail.name === 'cronometro') renderRow(false); });
    setInterval(() => {
      const view = doc.getElementById('view-cronometro');
      if (!view || view.offsetParent === null) return;
      renderRow(false);
    }, 700);
  }

  if (doc) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
    else init();
  }

  return { RATINGS, SOURCE, PICK_KEY, RUN_KEY, PASE_KEY, splitMinutes, bpmFrom, withBpm, renderLive: () => Live.render(true), pasePlan: () => Pase.read(), openPasePlanner: () => Pase.openPlanner(), choices, lastEntry, defaultIds, noteText, saveHecho, render: () => renderRow(true), picked: () => picked.slice(), toggle, liveRun, focusPassage, currentTarget, appDb, persist, toast, isIdle: () => { const st = cronoState(); return !st || !st.state || st.state === 'idle'; } };
});
