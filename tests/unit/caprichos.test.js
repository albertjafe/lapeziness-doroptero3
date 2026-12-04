import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../../caprichos.js');

const at = (m, d, h = 12) => new Date(2026, m - 1, d, h);

describe('caprichos: importes', () => {
  it('reads euros written the Spanish or the English way, and rejects nonsense', () => {
    expect(C.parseAmount('12')).toBe(1200);
    expect(C.parseAmount('12,5')).toBe(1250);
    expect(C.parseAmount('12.50')).toBe(1250);
    expect(C.parseAmount('1.234,56')).toBe(123456);
    expect(C.parseAmount('1.234')).toBe(123400);
    expect(C.parseAmount(' 3 € ')).toBe(300);
    expect(C.parseAmount('')).toBeNull();
    expect(C.parseAmount('0')).toBeNull();
    expect(C.parseAmount('-5')).toBeNull();
    expect(C.parseAmount('doce')).toBeNull();
    expect(C.euros(1250)).toBe('12,50 €');
    expect(C.euros(1200)).toBe('12 €');
  });
});

describe('caprichos: balance', () => {
  it('adds per month and per type; a deleted entry does not count and can come back', () => {
    const data = {};
    C.add(data, { cents: 1250, text: 'Libro', kind: 'capricho', date: '2026-12-02' }, at(12, 2));
    const gift = C.add(data, { cents: 3000, text: 'Regalo cumpleaños', kind: 'regalo', date: '2026-12-03' }, at(12, 3));
    const gone = C.add(data, { cents: 999, text: 'Café', date: '2026-12-04' }, at(12, 4));
    C.add(data, { cents: 2000, text: 'Auriculares', date: '2026-11-20' }, at(11, 20));
    C.remove(data, gone.id, at(12, 4, 13));
    let b = C.balance(data, '2026-12', at(12, 5));
    expect(b).toMatchObject({ total: 4250, capricho: 1250, regalo: 3000, count: 2, current: true });
    expect(b.rows.map(r => r.text)).toEqual(['Regalo cumpleaños', 'Libro']);
    expect(b.prev).toMatchObject({ total: 2000, count: 1, before: false });
    expect(b.year.total).toBe(6250);
    expect(b.months.map(m => [m.ym, m.total])).toEqual([['2026-12', 4250], ['2026-11', 2000]]);
    C.restore(data, gone.id, at(12, 4, 14));
    expect(C.balance(data, '2026-12', at(12, 5)).total).toBe(5249);
    // Borrar nunca quita el registro (la fusión no borra por ausencia).
    expect(data.caprichos).toHaveLength(4);
    C.edit(data, gift.id, { cents: 2500, kind: 'capricho' }, at(12, 6));
    expect(C.balance(data, '2026-12', at(12, 6))).toMatchObject({ capricho: 1250 + 999 + 2500, regalo: 0 });
  });

  it('is honest about empty months: nothing recorded is not zero spent', () => {
    expect(C.balance({}, '2026-12', at(12, 5)).empty).toBe(true);
    const data = {};
    C.add(data, { cents: 500, date: '2026-12-01' }, at(12, 1));
    const b = C.balance(data, '2026-12', at(12, 5));
    // Antes del primer apunte el mes anterior no existe (no es «0 €»).
    expect(b.prev.before).toBe(true);
    expect(C.balance(data, '2027-01', at(1, 5)).count).toBe(0);
  });
});
