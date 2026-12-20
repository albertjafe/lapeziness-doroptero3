import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const B = require('../../brown-noise.js');

// Generador determinista para las pruebas.
function seeded(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

describe('ruido marrón', () => {
  it('is a centred random walk within ±1 with mostly low-frequency energy', () => {
    const x = B.brownSamples(48000 * 5, seeded(7));
    let max = 0, sum = 0, diff = 0, energy = 0;
    for (let i = 0; i < x.length; i++) {
      max = Math.max(max, Math.abs(x[i])); sum += x[i]; energy += x[i] * x[i];
      if (i) diff += (x[i] - x[i - 1]) ** 2;
    }
    expect(max).toBeLessThan(1);
    expect(Math.abs(sum / x.length)).toBeLessThan(0.1);
    // Ruido blanco: diff/energy ≈ 2. Marrón: casi todo es grave → muy pequeño.
    expect(diff / energy).toBeLessThan(0.05);
  });

  it('loops without a jump: the last sample flows into the first one', () => {
    const len = 48000, fade = 4800;
    const y = B.seamlessLoop(len, fade, seeded(3));
    let maxStep = 0;
    for (let i = 1; i < len; i++) maxStep = Math.max(maxStep, Math.abs(y[i] - y[i - 1]));
    expect(Math.abs(y[0] - y[len - 1])).toBeLessThanOrEqual(maxStep * 1.5);
  });

  it('volume curve: 0 is silence, grows smoothly and is capped', () => {
    expect(B.gainFor(0)).toBe(0);
    expect(B.gainFor(50)).toBeCloseTo(0.125);
    expect(B.gainFor(100)).toBe(0.5);
    expect(B.gainFor(500)).toBe(0.5);
    expect(B.gainFor('x')).toBe(0);
  });

  it('markup has no state (Hoy compares HTML) and a labelled slider', () => {
    const h = B.html('bn-hoy');
    expect(h).toBe(B.html('bn-hoy'));
    expect(h).toContain('data-bn-act="toggle"');
    expect(h).toContain('aria-label="Volumen del ruido marrón"');
  });
});

describe('ruido marrón · bajar al escuchar', () => {
  it('ducks without effect when off and recovers', () => {
    expect(B.isDucked()).toBe(false);
    B.duck(); B.duck();
    expect(B.isDucked()).toBe(true);
    B.unduck(true);
    expect(B.isDucked()).toBe(false);
    expect(B.DUCK).toBeGreaterThan(0);
    expect(B.DUCK).toBeLessThan(0.3);
  });
});
