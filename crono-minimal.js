/* Cronómetro minimalista (v547, 2-12-2026).
   1) Taxímetro opcional: Ajustes → «Taxímetro en el cronómetro» oculta la
      hucha con los euros (#cronoPianoMoney y #cronoPianoGoalIdle). Oculto por
      defecto desde la v589 (en su sitio va el índice de la obra); se enciende
      por dispositivo (localStorage 'crono_taximetro_v2' = 'on').
   2) Solidez mínima. Alberto: «una raya y una flecha o
   indicador para saber dónde está, con la cifra». La solidez la pone sobre
   todo la IA al leer el diario; aquí solo queda una línea discreta.
   - Cronómetro (#cronoTargetSolidityMeter) y «Sesión completada»
     (#hechoSolidezMeter): la barra líquida pasa a raya + flecha + cifra.
   - Sin el título de la obra (ya sale arriba), ni escala, ni guía.
   La lógica de guardar no cambia: el mismo <input type=range> sigue encima. */
(function () {
  'use strict';
  const IDS = ['cronoTargetSolidityMeter', 'hechoSolidezMeter'];

  function valueOf(input) {
    const m = /(\d+(?:[.,]\d+)?)/.exec(input.getAttribute('aria-valuetext') || '');
    if (m) return { v: Math.round(Number(m[1].replace(',', '.'))), set: true };
    let v = Number(input.value);
    try { if (typeof window.pasePositionToPct === 'function') v = window.pasePositionToPct(v); } catch (e) {}
    return { v: Math.round(v), set: false };
  }

  function setup(meter) {
    if (meter.dataset.sm) return;
    const input = meter.querySelector('input[type=range]');
    if (!input) return;
    meter.dataset.sm = '1';
    meter.classList.add('sm-meter');
    const num = document.createElement('span');
    num.className = 'sm-num';
    num.setAttribute('aria-hidden', 'true');
    meter.appendChild(num);
    const update = () => {
      const r = valueOf(input);
      num.textContent = Number.isFinite(r.v) ? String(r.v) : '–';
      meter.classList.toggle('sm-unset', !r.set);
    };
    input.addEventListener('input', () => requestAnimationFrame(update));
    new MutationObserver(update).observe(input, { attributes: true, attributeFilter: ['aria-valuetext', 'value'] });
    new MutationObserver(update).observe(meter, { attributes: true, attributeFilter: ['style'] });
    update();
  }

  const TAXI_KEY = 'crono_taximetro_v2';
  function taximetroOn() {
    try { return localStorage.getItem(TAXI_KEY) === 'on'; } catch (e) { return false; }
  }
  function applyTaximetro() {
    const on = taximetroOn();
    document.documentElement.classList.toggle('sin-taximetro', !on);
    const btn = document.getElementById('taximetroToggleBtn');
    if (btn) { btn.classList.toggle('on', on); btn.setAttribute('aria-checked', on ? 'true' : 'false'); }
  }
  function toggleTaximetro() {
    try { localStorage.setItem(TAXI_KEY, taximetroOn() ? 'off' : 'on'); } catch (e) {}
    applyTaximetro();
  }

  function init() {
    applyTaximetro();
    document.documentElement.classList.add('solidez-minima');
    IDS.forEach(id => { const m = document.getElementById(id); if (m) setup(m); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  window.CronoMinimal = { init, toggleTaximetro, taximetroOn };
})();
