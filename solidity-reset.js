/* Puesta a 1 % de una obra nueva que nació con una solidez falsa (22-12-2026).
   El concierto de Mozart se añadió con la nube bloqueada, así que solo existe en
   los aparatos de Alberto y no se puede corregir por SQL. Se añade una medida de
   1 % con id y fecha fijos (todos los aparatos escriben la misma), sin borrar el
   historial; una medida posterior manda sobre ella. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SolidityReset = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const STAMP = '2026-12-22T17:04:08.000Z'; // cuando lo pidió
  const FROM = Date.parse('2026-12-01T00:00:00Z');
  const FLAG = 'solReset20261222';

  function createdAt(work) {
    const fromId = /^o(\d{13})$/.exec(String(work.id || ''));
    return Date.parse(work.createdAt || '') || (fromId ? Number(fromId[1]) : NaN);
  }

  function applies(work) {
    if (!work || work[FLAG] || work.deletedAt || work.tipo === 'actividad') return false;
    if (!/mozart/i.test(work.composer || '') || !/con[cz]ert/i.test(work.name || '')) return false;
    const created = createdAt(work);
    return created >= FROM && created <= Date.parse(STAMP);
  }

  function resetEntity(entity) {
    const history = Array.isArray(entity.solHistory) ? entity.solHistory : (entity.solHistory = []);
    const id = 'solreset_20261222_' + entity.id;
    if (history.some(entry => entry && entry.id === id)) return;
    const at = Date.parse(STAMP);
    const measuredLater = entry => entry && Date.parse(entry.date || '') > at;
    const passedLater = (entity.paseHistory || []).some(measuredLater);
    const later = history.filter(measuredLater).length;
    // El historial va de la más reciente a la más antigua.
    history.splice(later, 0, {
      id, date: STAMP, val: 1, inputVal: 1, context: 'observacion-libre', source: 'reinicio',
    });
    if (!later && !passedLater) entity.sol = 1;
  }

  function apply(data) {
    let changed = 0;
    (data && Array.isArray(data.obras) ? data.obras : []).filter(applies).forEach(work => {
      [work].concat(Array.isArray(work.movimientos) ? work.movimientos : [])
        .filter(entity => entity && !entity.deletedAt).forEach(resetEntity);
      work[FLAG] = true;
      changed += 1;
    });
    return changed;
  }

  function database() { try { return typeof db !== 'undefined' ? db : root.db; } catch (e) { return root.db; } }

  function run() {
    let changed = 0;
    try { changed = apply(database()); } catch (e) { console.warn('[solidity-reset]', e); return 0; }
    if (!changed) return 0;
    try { root.saveData(); } catch (e) {}
    ['renderObras', 'renderCronoTargetSolidity'].forEach(name => {
      try { if (typeof root[name] === 'function') root[name](); } catch (e) {}
    });
    return changed;
  }

  // No espera a la nube (puede estar bloqueada): no crea obras, solo corrige una
  // que ya exista. Se repite por si el rescate de IndexedDB la trae más tarde.
  if (root.document && root.addEventListener) {
    [0, 4000, 12000].forEach(ms => setTimeout(run, ms));
    root.addEventListener('study-cloud-hydrated', run);
  }

  return { apply, run };
});
