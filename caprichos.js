/* Caprichos y regalos: lo que se compra sin necesitarlo (dic 2026).

   Apuntar = importe + (opcional) qué fue + tipo (capricho / regalo) + día.
   Se guarda en db.caprichos = [{id, at, date, text, cents, kind, updatedAt,
   deletedAt?}]: lista con id, así que la fusión la une registro a registro.
   Borrar marca `deletedAt` (nunca se quita un registro: la fusión no borra por
   ausencia) y «Deshacer» lo vuelve a poner a 0.

   A propósito (ver USUARIO.md): en Hoy solo está el acceso, sin totales; el
   balance se mira cuando se abre. Un mes sin apuntes dice «nada apuntado», no
   «0 €». Importes en céntimos para no arrastrar decimales. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Caprichos = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const KINDS = { capricho: 'Capricho', regalo: 'Regalo' };
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const UNDO_MS = 5000;
  const doc = root.document;

  const pad = n => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const shiftDay = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n, 12)); };
  const monthOf = key => String(key || '').slice(0, 7);
  const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1, 12); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
  const monthLabel = ym => { const [y, m] = ym.split('-').map(Number); return MONTHS[m - 1] + ' de ' + y; };
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const database = () => { try { return typeof db !== 'undefined' ? db : root.db; } catch (e) { return root.db; } };
  const newId = now => 'cap_' + now.getTime().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

  /* ── Datos (puros) ────────────────────────────────────────────────── */
  // «12», «12,5», «12.50», «1.234,56», «3 €» → céntimos (entero) o null.
  function parseAmount(text) {
    let s = String(text == null ? '' : text).replace(/[€\s]/g, '');
    if (!s) return null;
    if (/,/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const cents = Math.round(Number(s) * 100);
    return cents > 0 && cents < 100000000 ? cents : null;
  }
  function euros(cents) {
    const v = (Number(cents) || 0) / 100;
    return v.toLocaleString('es-ES', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
  }
  function list(data) { return data && Array.isArray(data.caprichos) ? data.caprichos : []; }
  function live(data) { return list(data).filter(e => e && !e.deletedAt && KINDS[e.kind] && Number(e.cents) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(e.date || '')); }

  function add(data, { cents, text = '', kind = 'capricho', date } = {}, now = new Date()) {
    if (!data || !(cents > 0) || !KINDS[kind]) return null;
    if (!Array.isArray(data.caprichos)) data.caprichos = [];
    const stamp = now.toISOString();
    const rec = { id: newId(now), at: stamp, date: date || dayKey(now), text: String(text || '').trim().slice(0, 120), cents: Math.round(cents), kind, updatedAt: stamp };
    data.caprichos.push(rec);
    return rec;
  }
  function edit(data, id, changes, now = new Date()) {
    const rec = list(data).find(e => e && e.id === id);
    if (!rec) return null;
    if (changes.cents != null) { if (!(changes.cents > 0)) return null; rec.cents = Math.round(changes.cents); }
    if (changes.text != null) rec.text = String(changes.text).trim().slice(0, 120);
    if (changes.kind && KINDS[changes.kind]) rec.kind = changes.kind;
    if (changes.date && /^\d{4}-\d{2}-\d{2}$/.test(changes.date)) rec.date = changes.date;
    rec.updatedAt = now.toISOString();
    return rec;
  }
  function remove(data, id, now = new Date()) {
    const rec = list(data).find(e => e && e.id === id);
    if (!rec) return null;
    rec.deletedAt = now.toISOString(); rec.updatedAt = rec.deletedAt;
    return rec;
  }
  function restore(data, id, now = new Date()) {
    const rec = list(data).find(e => e && e.id === id);
    if (!rec) return null;
    rec.deletedAt = 0; rec.updatedAt = now.toISOString();
    return rec;
  }

  // Balance de un mes: total, por tipo, apuntes; y para comparar, el mes
  // anterior, lo que va de año y los últimos meses con algo apuntado.
  function balance(data, ym, now = new Date()) {
    const rows = live(data);
    const sum = arr => arr.reduce((n, e) => n + Math.round(Number(e.cents) || 0), 0);
    const inMonth = m => rows.filter(e => monthOf(e.date) === m);
    const month = inMonth(ym).sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
    const prevYm = shiftMonth(ym, -1);
    const year = ym.slice(0, 4);
    const byMonth = {};
    rows.forEach(e => { const m = monthOf(e.date); byMonth[m] = (byMonth[m] || 0) + Math.round(Number(e.cents) || 0); });
    const firstYm = rows.length ? rows.map(e => monthOf(e.date)).sort()[0] : null;
    return {
      ym, label: monthLabel(ym), current: ym === dayKey(now).slice(0, 7),
      total: sum(month), capricho: sum(month.filter(e => e.kind === 'capricho')), regalo: sum(month.filter(e => e.kind === 'regalo')),
      count: month.length, rows: month,
      prev: { ym: prevYm, label: monthLabel(prevYm), total: sum(inMonth(prevYm)), count: inMonth(prevYm).length, before: !firstYm || prevYm < firstYm },
      year: { label: year, total: sum(rows.filter(e => e.date.slice(0, 4) === year && monthOf(e.date) <= ym)) },
      months: Object.keys(byMonth).sort().reverse().slice(0, 12).map(m => ({ ym: m, label: monthLabel(m), total: byMonth[m] })),
      empty: !rows.length,
    };
  }

  /* ── Interfaz ─────────────────────────────────────────────────────── */
  const view = { ym: null, editing: null, kind: 'capricho', day: 'hoy', date: null };
  const M = 'modalCaprichos';

  function persist() { try { if (typeof root.saveData === 'function') root.saveData(); } catch (e) {} }
  function haptic() { try { if (typeof Haptics !== 'undefined') Haptics.light(); } catch (e) {} }
  function toast(msg, undo) {
    try {
      if (undo && typeof root.showUndoToast === 'function') root.showUndoToast(msg, undo, UNDO_MS);
      else if (typeof root.showToast === 'function') root.showToast(msg);
    } catch (e) {}
  }

  function formHtml(rec) {
    const today = dayKey();
    const day = rec ? (rec.date === today ? 'hoy' : rec.date === shiftDay(today, -1) ? 'ayer' : 'otro') : view.day;
    const date = rec ? rec.date : (view.date || today);
    const kind = rec ? rec.kind : view.kind;
    const seg = (name, items, cur) => '<div class="cap-seg" role="radiogroup">' + items.map(([v, l]) =>
      '<button type="button" role="radio" aria-checked="' + (v === cur) + '" class="' + (v === cur ? 'is-on' : '') + '" onclick="Caprichos.pick(\'' + name + '\',\'' + v + '\')">' + l + '</button>').join('') + '</div>';
    return '<form class="cap-form" onsubmit="event.preventDefault();Caprichos.save()">' +
      '<div class="cap-row"><label class="cap-amount"><span>Importe</span><input id="capAmount" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + (rec ? esc(String((rec.cents / 100).toFixed(2)).replace('.', ',')) : '') + '"><b aria-hidden="true">€</b></label>' +
        '<label class="cap-text"><span>Qué fue</span><input id="capText" maxlength="120" autocomplete="off" placeholder="Opcional" value="' + esc(rec ? rec.text : '') + '"></label></div>' +
      '<div class="cap-row cap-row-opts">' + seg('kind', Object.entries(KINDS), kind) +
        seg('day', [['hoy', 'Hoy'], ['ayer', 'Ayer'], ['otro', 'Otro día']], day) +
        '<input type="date" id="capDate" class="cap-date" value="' + esc(date) + '" max="' + today + '"' + (day === 'otro' ? '' : ' hidden') + ' onchange="Caprichos.pick(\'date\',this.value)"></div>' +
      '<div class="cap-actions">' + (rec ? '<button type="button" class="modal-btn secondary cap-del" onclick="Caprichos.del(\'' + esc(rec.id) + '\')">Borrar</button><button type="button" class="modal-btn secondary" onclick="Caprichos.cancelEdit()">Cancelar</button>' : '') +
        '<button type="submit" class="modal-btn primary">' + (rec ? 'Guardar cambios' : 'Apuntar') + '</button></div>' +
      '<p class="cap-msg" id="capMsg" role="status"></p></form>';
  }

  function balanceHtml(b) {
    if (b.empty) return '<p class="cap-empty">Aún no hay nada apuntado. Lo que apuntes saldrá aquí, sumado por meses.</p>';
    const nav = '<div class="cap-month"><button type="button" onclick="Caprichos.month(-1)" aria-label="Mes anterior">‹</button><b>' + esc(cap(b.label)) + '</b>' +
      '<button type="button" onclick="Caprichos.month(1)" aria-label="Mes siguiente"' + (b.current ? ' disabled' : '') + '>›</button></div>';
    const head = b.count
      ? '<div class="cap-total"><strong>' + euros(b.total) + '</strong><span>' + (b.current ? 'en lo que va de mes' : 'en todo el mes') + '</span></div>' +
        '<div class="cap-split"><span>Caprichos <b>' + euros(b.capricho) + '</b></span><span>Regalos <b>' + euros(b.regalo) + '</b></span></div>'
      : '<p class="cap-empty">Nada apuntado en ' + esc(b.label) + '.</p>';
    const prev = b.prev.before ? '' : '<p class="cap-compare">' + (b.prev.count ? esc(cap(b.prev.label)) + ': ' + euros(b.prev.total) : 'Nada apuntado en ' + esc(b.prev.label)) +
      ' · en ' + esc(b.year.label) + ', ' + euros(b.year.total) + '</p>';
    const rows = b.rows.map(e => '<li><button type="button" onclick="Caprichos.startEdit(\'' + esc(e.id) + '\')">' +
      '<span class="cap-d">' + esc(shortDay(e.date)) + '</span><span class="cap-t">' + esc(e.text || KINDS[e.kind]) + (e.kind === 'regalo' ? ' <em>regalo</em>' : '') + '</span><b>' + euros(e.cents) + '</b></button></li>').join('');
    const months = b.months.length > 1 ? '<details class="cap-months"><summary>Por meses</summary><ul>' +
      b.months.map(m => '<li><span>' + esc(cap(m.label)) + '</span><b>' + euros(m.total) + '</b></li>').join('') + '</ul></details>' : '';
    return nav + head + prev + (rows ? '<ul class="cap-list">' + rows + '</ul>' : '') + months;
  }
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  function shortDay(key) {
    const today = dayKey();
    if (key === today) return 'Hoy';
    if (key === shiftDay(today, -1)) return 'Ayer';
    const [, m, d] = key.split('-').map(Number);
    return d + ' ' + MONTHS[m - 1].slice(0, 3);
  }

  function paint() {
    const el = doc && doc.getElementById(M);
    if (!el) return;
    const data = database();
    const rec = view.editing ? list(data).find(e => e && e.id === view.editing && !e.deletedAt) : null;
    if (view.editing && !rec) view.editing = null;
    const keep = !rec && doc.getElementById('capAmount') ? { a: doc.getElementById('capAmount').value, t: doc.getElementById('capText').value } : null;
    el.innerHTML = '<div class="modal cap-modal" role="dialog" aria-modal="true" aria-labelledby="capTitle">' +
      '<div class="cap-head"><h2 id="capTitle">' + (rec ? 'Cambiar apunte' : 'Caprichos y regalos') + '</h2><button type="button" class="cap-close" onclick="Caprichos.close()" aria-label="Cerrar">✕</button></div>' +
      '<div class="cap-body">' + formHtml(rec) + (rec ? '' : '<section class="cap-balance" aria-label="Balance">' + balanceHtml(balance(data, view.ym || dayKey().slice(0, 7))) + '</section>') + '</div></div>';
    if (keep) { doc.getElementById('capAmount').value = keep.a; doc.getElementById('capText').value = keep.t; }
  }

  function open(opts = {}) {
    if (!doc) return;
    view.ym = dayKey().slice(0, 7); view.editing = null; view.kind = 'capricho'; view.day = 'hoy'; view.date = null;
    let el = doc.getElementById(M);
    if (!el) {
      el = doc.createElement('div');
      el.id = M; el.className = 'modal-overlay';
      el.addEventListener('click', e => { if (e.target === el) close(); });
      doc.body.appendChild(el);
    }
    paint();
    if (typeof root.openModal === 'function') root.openModal(M); else el.classList.add('visible');
    if (opts.add) setTimeout(() => { try { doc.getElementById('capAmount').focus(); } catch (e) {} }, 120);
  }
  function close() {
    if (typeof root.closeModal === 'function') root.closeModal(M);
    else { const el = doc && doc.getElementById(M); if (el) el.classList.remove('visible'); }
  }
  function pick(name, value) {
    if (name === 'kind' && KINDS[value]) view.kind = value;
    if (name === 'day') view.day = value;
    if (name === 'date') view.date = value;
    // Marca la elección sin rehacer la ventana (no perder lo escrito).
    const el = doc.getElementById(M);
    if (!el) return;
    if (name === 'kind' || name === 'day') {
      const group = [...el.querySelectorAll('.cap-seg')][name === 'kind' ? 0 : 1];
      group && group.querySelectorAll('button').forEach(b => { const on = b.getAttribute('onclick').includes(",'" + value + "')"); b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); });
    }
    if (name === 'day') { const d = doc.getElementById('capDate'); if (d) d.hidden = value !== 'otro'; }
  }
  function chosen() {
    const el = doc.getElementById(M);
    const on = [...el.querySelectorAll('.cap-seg')].map(g => { const b = g.querySelector('.is-on'); return b ? (b.getAttribute('onclick').match(/,'([^']+)'\)$/) || [])[1] : null; });
    const today = dayKey();
    const day = on[1] || 'hoy';
    const date = day === 'hoy' ? today : day === 'ayer' ? shiftDay(today, -1) : (doc.getElementById('capDate').value || today);
    return { kind: on[0] || 'capricho', date: date > today ? today : date };
  }
  function msg(text) { const p = doc.getElementById('capMsg'); if (p) p.textContent = text; }
  function save() {
    const cents = parseAmount(doc.getElementById('capAmount').value);
    if (!cents) { msg('Escribe el importe (por ejemplo 12,50).'); doc.getElementById('capAmount').focus(); return null; }
    const { kind, date } = chosen();
    const text = doc.getElementById('capText').value;
    const data = database();
    let rec;
    if (view.editing) {
      rec = edit(data, view.editing, { cents, text, kind, date });
      view.editing = null;
      persist(); haptic(); view.ym = monthOf(rec.date); paint();
      toast('Apunte cambiado');
    } else {
      rec = add(data, { cents, text, kind, date });
      persist(); haptic(); view.ym = monthOf(rec.date);
      view.kind = kind; view.day = 'hoy'; view.date = null;
      doc.getElementById('capAmount').value = ''; doc.getElementById('capText').value = '';
      paint();
      toast((kind === 'regalo' ? 'Regalo' : 'Capricho') + ' apuntado · ' + euros(cents), () => { remove(database(), rec.id); persist(); paint(); });
    }
    return rec;
  }
  function startEdit(id) { view.editing = id; paint(); }
  function cancelEdit() { view.editing = null; paint(); }
  function del(id) {
    const rec = remove(database(), id);
    if (!rec) return;
    view.editing = null; persist(); paint();
    toast('Apunte borrado', () => { restore(database(), id); persist(); paint(); });
  }
  function month(n) {
    const next = shiftMonth(view.ym || dayKey().slice(0, 7), n);
    if (next > dayKey().slice(0, 7)) return;
    view.ym = next; paint();
  }

  return { KINDS, parseAmount, euros, add, edit, remove, restore, balance, open, close, pick, save, startEdit, cancelEdit, del, month };
});
