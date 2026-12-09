/* Hábitos, versión sencilla (dic 2026).

   Sustituye a los retos de 21 días, reglamentos, mantenimiento, reaperturas,
   acciones y colección de trofeos. Un hábito es un nombre y una fecha de inicio;
   cada día se cumple salvo que se apunte un fallo (un toque). Nada caduca ni se
   «reabre»: el hábito sigue y la cuadrícula enseña qué días se cumplió (verde) y
   cuáles no (rojo).

   Datos (listas con id: la fusión las une registro a registro, nunca borra por
   ausencia):
   - db.habitosSimples = [{id, title, since:'YYYY-MM-DD', legacy:'id1,id2',
     order, archivedAt, createdAt, updatedAt}]. `legacy` son los ids de los
     retos antiguos (db.habitChallenges) cuyo historial forma parte de este
     hábito, en un solo texto para que la fusión no duplique una lista sin id.
   - db.habitFallos = [{id:'hf_<hábito>_<día>', habitId, date, fail, at,
     updatedAt}]: un registro por hábito y día, el que manda para ese día
     (`fail:false` deshace un fallo, también uno antiguo).
   Los retos antiguos no se tocan: sus recaídas (`logs[día].status ===
   'failed'`) y caídas de mantenimiento (`maintenanceLogs[día].status ===
   'lapse'`) se leen como fallos desde `since`.

   A propósito (USUARIO.md): sin rachas, porcentajes ni contadores. Hoy no es
   verde hasta que termina: un día en curso no está cumplido todavía. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HabitsSimple = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const doc = root.document;
  const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const UNDO_MS = 5000;

  const pad = n => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseDay = key => { const [y, m, d] = String(key).split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const shiftDay = (key, n) => { const d = parseDay(key); d.setDate(d.getDate() + n); return dayKey(d); };
  const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const jsq = v => String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const database = () => { try { return typeof db !== 'undefined' ? db : root.db; } catch (e) { return root.db; } };
  const dayLabel = key => { const d = parseDay(key); return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()]; };

  /* ── Datos (puros) ────────────────────────────────────────────────── */
  function all(data) { return data && Array.isArray(data.habitosSimples) ? data.habitosSimples.filter(h => h && h.id) : []; }
  function habits(data) {
    return all(data).filter(h => !h.archivedAt && isDay(h.since))
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.since).localeCompare(String(b.since)));
  }
  function find(data, id) { return all(data).find(h => h.id === id) || null; }
  const logStatus = v => (typeof v === 'string' ? v : v && v.status) || '';

  // Fallos de un hábito: {día: true}. Primero el historial antiguo; luego cada
  // registro nuevo manda para su día.
  function failMap(data, habit) {
    const out = {};
    if (!habit) return out;
    const since = habit.since;
    const ids = String(habit.legacy || '').split(',').map(s => s.trim()).filter(Boolean);
    const challenges = data && Array.isArray(data.habitChallenges) ? data.habitChallenges : [];
    ids.forEach(id => {
      const c = challenges.find(x => x && x.id === id);
      if (!c) return;
      Object.keys(c.logs || {}).forEach(k => { if (isDay(k) && k >= since && logStatus(c.logs[k]) === 'failed') out[k] = true; });
      Object.keys(c.maintenanceLogs || {}).forEach(k => { if (isDay(k) && k >= since && logStatus(c.maintenanceLogs[k]) === 'lapse') out[k] = true; });
    });
    (data && Array.isArray(data.habitFallos) ? data.habitFallos : []).forEach(r => {
      if (!r || r.habitId !== habit.id || !isDay(r.date) || r.date < since) return;
      if (r.fail) out[r.date] = true; else delete out[r.date];
    });
    return out;
  }
  function isFail(data, habit, date) { return !!failMap(data, habit)[date]; }

  // Estado de un día: 'none' (antes de empezar o futuro), 'fail', 'today'
  // (hoy sin fallo: aún no está cumplido) u 'ok'.
  function dayState(habit, date, fails, today) {
    if (!habit || date < habit.since || date > today) return 'none';
    if (fails[date]) return 'fail';
    return date === today ? 'today' : 'ok';
  }

  // Cuadrícula de `weeks` semanas (lunes a domingo) que termina en la de hoy.
  function grid(data, habit, today = dayKey(), weeks = 15) {
    const fails = failMap(data, habit);
    const t = parseDay(today);
    const monday = shiftDay(today, -((t.getDay() + 6) % 7));
    const start = shiftDay(monday, -7 * (weeks - 1));
    const cols = [];
    for (let w = 0; w < weeks; w++) {
      const days = [];
      for (let i = 0; i < 7; i++) {
        const date = shiftDay(start, w * 7 + i);
        days.push({ date, state: date > today ? 'future' : dayState(habit, date, fails, today) });
      }
      const firstOfMonth = days.find(d => d.date.slice(8) === '01');
      cols.push({ days, month: w === 0 ? parseDay(start).getMonth() : firstOfMonth ? parseDay(firstOfMonth.date).getMonth() : null });
    }
    return cols;
  }

  function setFail(data, habitId, date, fail, now = new Date()) {
    const habit = find(data, habitId);
    if (!habit || !isDay(date) || date < habit.since || date > dayKey(now)) return null;
    if (!Array.isArray(data.habitFallos)) data.habitFallos = [];
    const id = 'hf_' + habitId + '_' + date;
    const stamp = now.toISOString();
    let rec = data.habitFallos.find(r => r && r.id === id);
    if (!rec) { rec = { id, habitId, date }; data.habitFallos.push(rec); }
    rec.fail = !!fail; rec.at = stamp; rec.updatedAt = stamp;
    return rec;
  }
  function toggleFail(data, habitId, date, now = new Date()) {
    const habit = find(data, habitId);
    if (!habit) return null;
    return setFail(data, habitId, date, !isFail(data, habit, date), now);
  }

  function add(data, title, now = new Date()) {
    const name = String(title || '').trim().slice(0, 80);
    if (!data || !name) return null;
    if (!Array.isArray(data.habitosSimples)) data.habitosSimples = [];
    const stamp = now.toISOString();
    const order = habits(data).reduce((m, h) => Math.max(m, Number(h.order) || 0), 0) + 1;
    const rec = { id: 'hs_' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6), title: name, since: dayKey(now), legacy: '', order, archivedAt: 0, createdAt: stamp, updatedAt: stamp };
    data.habitosSimples.push(rec);
    return rec;
  }
  function rename(data, id, title, now = new Date()) {
    const h = find(data, id), name = String(title || '').trim().slice(0, 80);
    if (!h || !name || name === h.title) return null;
    h.title = name; h.updatedAt = now.toISOString();
    return h;
  }
  function archive(data, id, on = true, now = new Date()) {
    const h = find(data, id);
    if (!h) return null;
    h.archivedAt = on ? now.toISOString() : 0; h.updatedAt = now.toISOString();
    return h;
  }

  // Una línea para la hoja del día del calendario: «Hábitos: ✓ Baño · ✗ Cama».
  function dayLine(data, date, today = dayKey()) {
    const parts = habits(data).map(h => {
      const st = dayState(h, date, failMap(data, h), today);
      return st === 'ok' ? '✓ ' + h.title : st === 'fail' ? '✗ ' + h.title : '';
    }).filter(Boolean);
    return parts.length ? 'Hábitos: ' + parts.join(' · ') : '';
  }

  /* ── Interfaz ─────────────────────────────────────────────────────── */
  let editing = false;
  const wide = () => { try { return !!(root.matchMedia && root.matchMedia('(min-width: 700px)').matches); } catch (e) { return false; } };
  function persist() { try { if (typeof root.saveData === 'function') root.saveData(); } catch (e) {} }
  function toast(msg, undo) {
    try {
      if (undo && typeof root.showUndoToast === 'function') root.showUndoToast(msg, undo, UNDO_MS);
      else if (typeof root.showToast === 'function') root.showToast(msg);
    } catch (e) {}
  }
  function refresh() {
    try { if (root.MobileV2 && typeof root.MobileV2.renderHoy === 'function') root.MobileV2.renderHoy(); } catch (e) {}
    try { if (doc && doc.body.getAttribute('data-view') === 'habitos') render(); } catch (e) {}
    try { if (doc && doc.body.getAttribute('data-view') === 'calendario' && root.MobileV2) root.MobileV2.renderCal(); } catch (e) {}
    paintPanels();
  }

  function todayButton(data, h, today) {
    const failed = isFail(data, h, today);
    return '<button type="button" class="hs-today' + (failed ? ' is-fail' : '') + '" aria-pressed="' + failed + '" onclick="HabitsSimple.tap(\'' + jsq(h.id) + '\')">' +
      (failed ? 'Fallo hoy · deshacer' : 'Fallé hoy') + '</button>';
  }
  function rowsHtml(data, today) {
    return habits(data).map(h => '<div class="hs-row"><span class="hs-name">' + esc(h.title) + '</span>' + todayButton(data, h, today) + '</div>').join('');
  }

  // Tarjeta de Hoy: el nombre y un botón por hábito. Sin rachas ni números.
  function hoyCardHtml() {
    const data = database(), today = dayKey();
    const icon = root.MobileV2 && root.MobileV2.icon ? root.MobileV2.icon('habitos') : '';
    const list = habits(data);
    return '<section class="mv2-card mv2-habits hs-card"><div class="mv2-line"><span class="mv2-lbl has-ico">' + icon + 'Hábitos</span>' +
      '<button type="button" class="mv2-link" onclick="openHabitos()">Ver días ›</button></div>' +
      (list.length ? rowsHtml(data, today) : '<p class="mv2-muted">Sin hábitos todavía.</p>') + '</section>';
  }

  // Semanas a la vista: como mucho 26 (iPad) o 12 (teléfono), y no antes del
  // primer hábito (todas las tarjetas con las mismas columnas).
  function weeksFor(list, today) {
    const max = wide() ? 26 : 12;
    const first = list.reduce((m, h) => (h.since < m ? h.since : m), today);
    const days = Math.round((parseDay(today) - parseDay(first)) / 86400000) + ((parseDay(today).getDay() + 6) % 7);
    return Math.max(4, Math.min(max, Math.floor(days / 7) + 1));
  }
  function gridHtml(data, h, today, weeks) {
    const cols = grid(data, h, today, weeks);
    const STATE = { ok: 'cumplido', fail: 'fallo', today: 'hoy, en curso', none: 'sin empezar', future: '' };
    return '<div class="hs-grid" role="grid" aria-label="Días de ' + esc(h.title) + '">' + cols.map(col =>
      '<div class="hs-col" role="row"><span class="hs-month" aria-hidden="true">' + (col.month == null ? '' : MONTHS_SHORT[col.month]) + '</span>' +
      col.days.map(d => d.state === 'future' ? '<span class="hs-sq is-future" aria-hidden="true"></span>'
        : d.state === 'none' ? '<span class="hs-sq is-none" role="gridcell" aria-label="' + esc(dayLabel(d.date)) + ': sin empezar"></span>'
        : '<button type="button" role="gridcell" class="hs-sq is-' + d.state + '" data-day="' + d.date + '" aria-label="' + esc(dayLabel(d.date)) + ': ' + STATE[d.state] + '" onclick="HabitsSimple.tapDay(\'' + jsq(h.id) + '\',\'' + d.date + '\')"></button>').join('') +
      '</div>').join('') + '</div>';
  }

  function render() {
    const host = doc && doc.getElementById('habitsPageContent');
    if (!host) return;
    const data = database(), today = dayKey(), list = habits(data), weeks = weeksFor(list, today);
    const cards = list.map(h => '<section class="hs-habit" data-habit="' + esc(h.id) + '">' +
      (editing
        ? '<div class="hs-edit-row"><input class="hs-title-input" aria-label="Nombre del hábito" maxlength="80" value="' + esc(h.title) + '" onchange="HabitsSimple.rename(\'' + jsq(h.id) + '\',this.value)">' +
          '<button type="button" class="hs-remove" onclick="HabitsSimple.remove(\'' + jsq(h.id) + '\')">Quitar</button></div>'
        : '<div class="hs-head"><h3>' + esc(h.title) + '</h3>' + todayButton(data, h, today) + '</div>') +
      gridHtml(data, h, today, weeks) + '</section>').join('');
    host.innerHTML = '<div class="hs-page">' +
      (list.length ? cards : '<p class="hs-empty">Aún no hay hábitos.</p>') +
      '<div class="hs-legend" aria-hidden="true"><span><i class="hs-sq is-ok"></i>Cumplido</span><span><i class="hs-sq is-fail"></i>Fallo</span><span><i class="hs-sq is-today"></i>Hoy</span></div>' +
      '<p class="hs-hint">Toca un día para apuntar o quitar un fallo.</p>' +
      (editing
        ? '<form class="hs-add" onsubmit="event.preventDefault();HabitsSimple.addFromForm(this)"><input name="title" maxlength="80" placeholder="Nuevo hábito" aria-label="Nuevo hábito" autocomplete="off"><button type="submit">Añadir</button></form>'
        : '') +
      '<button type="button" class="hs-edit-toggle" onclick="HabitsSimple.edit()">' + (editing ? 'Hecho' : 'Editar') + '</button></div>';
  }

  // Panel de hábitos del cronómetro y pestaña del calendario clásico.
  function compactHtml() {
    const data = database(), today = dayKey(), list = habits(data);
    return '<section class="hs-compact"><button type="button" class="hs-compact-head" onclick="openHabitos()"><b>Hábitos</b><span aria-hidden="true">›</span></button>' +
      (list.length ? rowsHtml(data, today) : '<p class="hs-empty">Sin hábitos todavía.</p>') + '</section>';
  }
  function paintPanels() {
    if (!doc) return;
    const cal = doc.getElementById('habitCalendarDashboard');
    if (cal) cal.innerHTML = compactHtml();
    const crono = doc.getElementById('cronoObjectivesPanel');
    if (crono) crono.innerHTML = compactHtml();
  }

  /* ── Acciones ─────────────────────────────────────────────────────── */
  function change(habitId, date) {
    const data = database(), h = find(data, habitId);
    if (!h) return;
    const before = isFail(data, h, date);
    if (!setFail(data, habitId, date, !before)) return;
    persist(); refresh();
    const when = date === dayKey() ? 'hoy' : dayLabel(date);
    toast((before ? 'Quitado el fallo de ' : 'Fallo apuntado · ') + when, () => { setFail(database(), habitId, date, before); persist(); refresh(); });
  }
  function tap(habitId) { change(habitId, dayKey()); }
  function tapDay(habitId, date) { change(habitId, date); }
  function edit() { editing = !editing; render(); }
  function renameUi(id, title) { if (rename(database(), id, title)) { persist(); refresh(); } }
  function removeUi(id) {
    const data = database(), h = find(data, id);
    if (!h || !archive(data, id, true)) return;
    persist(); refresh();
    toast('Quitado «' + h.title + '»', () => { archive(database(), id, false); persist(); refresh(); });
  }
  function addFromForm(form) {
    const input = form && form.elements && form.elements.title;
    if (!input || !add(database(), input.value)) return;
    persist(); refresh();
  }

  let prevView = '';
  function open() {
    if (!doc) return;
    const current = doc.body.getAttribute('data-view');
    if (current && current !== 'habitos') prevView = current;
    editing = false;
    if (typeof root.showView === 'function') root.showView('habitos');
    const scroller = doc.querySelector('.app-content');
    if (scroller) scroller.scrollTop = 0;
    render();
  }
  function close() {
    if (typeof root.showView === 'function') root.showView(prevView && prevView !== 'habitos' ? prevView : 'session');
  }

  // Las pantallas antiguas repintan con renderHabitCalendar: tras ella, lo nuestro.
  function hook() {
    if (typeof root.renderHabitCalendar !== 'function' || root.renderHabitCalendar.__habitsSimple) return;
    const original = root.renderHabitCalendar;
    const wrapped = function () {
      let result;
      try { result = original.apply(this, arguments); } catch (e) {}
      paintPanels();
      return result;
    };
    wrapped.__habitsSimple = true;
    root.renderHabitCalendar = wrapped;
  }

  if (doc) {
    root.openHabitos = open;
    root.closeHabitos = close;
    hook();
    doc.addEventListener('DOMContentLoaded', hook, { once: true });
    root.addEventListener && root.addEventListener('load', () => { hook(); paintPanels(); }, { once: true });
  }

  return {
    habits, find, failMap, isFail, dayState, grid, setFail, toggleFail, add, rename: renameUi, remove: removeUi, archive, dayLine,
    renameHabit: rename, hoyCardHtml, compactHtml, render, open, close, tap, tapDay, edit, addFromForm, paintPanels, dayKey,
  };
});
