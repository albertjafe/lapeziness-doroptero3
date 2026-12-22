import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const R = require('../../solidity-reset.js');

const id = iso => 'o' + Date.parse(iso);
const concerto = extra => ({ id: id('2026-12-20T10:00:00Z'), name: 'Piano Concerto No. 14', composer: 'Mozart', sol: 6, solHistory: [], ...extra });

describe('solidity-reset: concierto de Mozart nuevo a 1 %', () => {
  it('pone obra y movimientos a 1 % conservando el historial, una sola vez', () => {
    const old = { id: 'x', date: '2026-12-21T10:00:00Z', val: 60, inputVal: 60 };
    const data = { obras: [concerto({ solHistory: [old], movimientos: [{ id: 'm1', sol: 6 }] })] };
    expect(R.apply(data)).toBe(1);
    const [work] = data.obras;
    expect(work.sol).toBe(1);
    expect(work.solHistory.map(h => h.val)).toEqual([1, 60]);
    expect(work.movimientos[0]).toMatchObject({ sol: 1, solHistory: [{ val: 1, inputVal: 1 }] });
    const before = JSON.stringify(data);
    expect(R.apply(data)).toBe(0);
    expect(JSON.stringify(data)).toBe(before);
  });

  it('dos aparatos escriben exactamente la misma medida', () => {
    const a = { obras: [concerto()] }, b = { obras: [concerto()] };
    R.apply(a); R.apply(b);
    expect(a).toEqual(b);
  });

  it('una medida posterior a la petición manda', () => {
    const later = { id: 'y', date: '2026-12-23T10:00:00Z', val: 25, inputVal: 25 };
    const data = { obras: [concerto({ sol: 25, solHistory: [later] })] };
    R.apply(data);
    expect(data.obras[0].sol).toBe(25);
    expect(data.obras[0].solHistory.map(h => h.val)).toEqual([25, 1]);
  });

  it('no toca otras obras, conciertos antiguos ni futuros', () => {
    const obras = [
      concerto({ name: 'Sonata K. 576' }),
      concerto({ composer: 'Beethoven' }),
      concerto({ id: id('2026-05-01T10:00:00Z') }),
      concerto({ id: id('2026-12-30T10:00:00Z') }),
      concerto({ id: 'o_concierto_sin_fecha' }),
    ];
    const before = JSON.stringify(obras);
    expect(R.apply({ obras })).toBe(0);
    expect(JSON.stringify(obras)).toBe(before);
  });
});
