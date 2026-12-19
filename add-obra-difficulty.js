/* Añadir obra · dificultad técnica estimada (dic 2026, v575).
 * Antes el deslizador empezaba siempre en 3 y el catálogo nunca lo tocaba.
 * Ahora cada obra muestra la estimación de WorkDifficultyModel (curada, por
 * repertorio o por tipo de obra) con su fuente y confianza. Si la mueves, pasa a
 * ser tu valoración (`dificultadFuente: 'manual'`) y la estimación ya no la pisa.
 */
(function (root) {
  'use strict';

  const DEFAULT = 5.5;
  const state = { estimate: null, manual: false };
  let timer = 0;

  const $ = id => document.getElementById(id);
  const round1 = n => Math.round(Number(n) * 10) / 10;
  const fmt = n => round1(n).toFixed(1).replace('.', ',');
  const model = () => root.WorkDifficultyModel || null;

  function estimateFor(name, composer) {
    const m = model();
    if (!m || !String(name || '').trim()) return null;
    try {
      const r = m.resolve({ name: String(name).trim(), composer: String(composer || '').trim() });
      return r && Number.isFinite(Number(r.score)) ? r : null;
    } catch (e) { return null; }
  }

  function label(score) {
    const m = model();
    return m ? m.label(score) : '';
  }

  // Tramos de WorkDifficultyModel.label agrupados en cuatro para la escala.
  function band(score) {
    if (score < 3.5) return 0;
    if (score < 6.8) return 1;
    if (score < 9) return 2;
    return 3;
  }

  function sourceText(nameTyped) {
    const m = model();
    const est = state.estimate;
    if (state.manual) {
      return est ? 'Tu valoración · la estimación era ' + fmt(est.score) : 'Tu valoración';
    }
    if (est) {
      const src = m ? m.sourceLabel(est.source) : 'Estimación';
      const conf = m ? m.confidenceLabel(est.confidence) : est.confidence;
      return src + ' · confianza ' + conf + '. Muévela si no te cuadra.';
    }
    return nameTyped
      ? 'No la reconozco. Muévela para ponerle tu valoración.'
      : 'Elige una obra del catálogo o escribe título y compositor.';
  }

  function paint() {
    const input = $('newObraDificultad');
    const box = $('addObraDif');
    if (!input || !box) return;
    const v = Number(input.value) || DEFAULT;
    const has = state.manual || !!state.estimate;
    input.style.setProperty('--fp', ((v - 1) / 9 * 100) + '%');
    box.dataset.state = state.manual ? 'manual' : state.estimate ? 'estimate' : 'empty';
    box.dataset.band = has ? String(band(v)) : '';
    const val = $('newObraDificultadVal');
    if (val) val.textContent = has ? fmt(v) : '–';
    const lvl = $('newObraDifLevel');
    if (lvl) lvl.textContent = has ? label(v) : 'Sin estimar';
    const src = $('newObraDifSource');
    const nameTyped = !!String(($('newObraName') || {}).value || '').trim();
    if (src) src.textContent = sourceText(nameTyped);
    const reset = $('newObraDifReset');
    if (reset) reset.hidden = !(state.manual && state.estimate && round1(v) !== round1(state.estimate.score));
    box.querySelectorAll('.aod-bands span').forEach((el, i) => el.classList.toggle('is-on', has && i === band(v)));
  }

  function prediction() {
    if (typeof root.updateAddObraPrediccion === 'function') root.updateAddObraPrediccion();
  }

  function refresh() {
    const input = $('newObraDificultad');
    if (!input) return;
    state.estimate = estimateFor(($('newObraName') || {}).value, ($('newObraComposer') || {}).value);
    if (!state.manual) input.value = state.estimate ? round1(state.estimate.score) : DEFAULT;
    paint();
    prediction();
  }

  function refreshSoon() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  }

  function reset() {
    clearTimeout(timer);
    state.estimate = null;
    state.manual = false;
    const input = $('newObraDificultad');
    if (input) input.value = DEFAULT;
    paint();
  }

  // Lo que guarda addObra: null si no hay estimación ni valoración tuya.
  function value() {
    const input = $('newObraDificultad');
    if (state.manual && input) {
      return { score: round1(Math.max(1, Math.min(10, Number(input.value) || DEFAULT))), source: 'manual', confidence: 'high' };
    }
    if (state.estimate) {
      return { score: round1(state.estimate.score), source: state.estimate.source, confidence: state.estimate.confidence || 'low' };
    }
    return null;
  }

  // Para el predictor de horas: sin dato usa 3, como el resto de la app.
  function scoreForPrediction() {
    const v = value();
    return v ? v.score : 3;
  }

  function init() {
    const input = $('newObraDificultad');
    if (!input || input.dataset.aodReady) return;
    input.dataset.aodReady = '1';
    input.addEventListener('input', () => {
      state.manual = true;
      paint();
      prediction();
    });
    ['newObraName', 'newObraComposer'].forEach(id => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('input', refreshSoon);
      el.addEventListener('change', refresh);
    });
    const resetBtn = $('newObraDifReset');
    if (resetBtn) resetBtn.addEventListener('click', () => { state.manual = false; refresh(); });
    paint();
  }

  root.AddObraDifficulty = { init, refresh, reset, value, scoreForPrediction, estimateFor, band, _state: state };
  if (typeof document !== 'undefined') {
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', init) : init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
