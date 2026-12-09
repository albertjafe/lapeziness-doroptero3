import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const H = require('../../habits-simple.js');

const at = (m, d, h = 12) => new Date(2026, m - 1, d, h);
function fixture() {
  return {
    habitosSimples: [
      { id: 'hs_cama', title: 'Sin móvil en la cama', since: '2026-11-01', legacy: 'old_a, old_b', order: 2, archivedAt: 0 },
      { id: 'hs_bano', title: 'Sin móvil en el baño', since: '2026-11-20', legacy: '', order: 1, archivedAt: 0 },
      { id: 'hs_old', title: 'Quitado', since: '2026-10-01', archivedAt: '2026-11-01T00:00:00.000Z' },
    ],
    habitChallenges: [
      // Una recaída antigua y otra anterior al inicio (no cuenta), y una caída de mantenimiento.
      { id: 'old_a', logs: { '2026-11-03': { status: 'failed' }, '2026-08-02': { status: 'failed' }, '2026-11-04': { status: 'clear' } } },
      { id: 'old_b', logs: { '2026-11-06': 'failed' }, maintenanceLogs: { '2026-11-10': { status: 'lapse' }, '2026-11-11': { status: 'clear' } } },
      { id: 'other', logs: { '2026-11-07': { status: 'failed' } } },
    ],
  };
}

describe('hábitos sencillos: días cumplidos y fallos', () => {
  it('lists the live habits in order and reads the old history as failures from their start', () => {
    const data = fixture();
    expect(H.habits(data).map(h => h.id)).toEqual(['hs_bano', 'hs_cama']);
    const cama = H.find(data, 'hs_cama');
    expect(Object.keys(H.failMap(data, cama)).sort()).toEqual(['2026-11-03', '2026-11-06', '2026-11-10']);
    const fails = H.failMap(data, cama);
    expect(H.dayState(cama, '2026-10-31', fails, '2026-12-09')).toBe('none');
    expect(H.dayState(cama, '2026-11-03', fails, '2026-12-09')).toBe('fail');
    expect(H.dayState(cama, '2026-11-05', fails, '2026-12-09')).toBe('ok');
    // Hoy sin fallo no está cumplido todavía.
    expect(H.dayState(cama, '2026-12-09', fails, '2026-12-09')).toBe('today');
  });

  it('a new record rules its day, also undoing an old failure; never in the future or before the start', () => {
    const data = fixture();
    const now = at(12, 9);
    expect(H.setFail(data, 'hs_cama', '2026-12-09', true, now)).toMatchObject({ id: 'hf_hs_cama_2026-12-09', fail: true });
    expect(H.isFail(data, H.find(data, 'hs_cama'), '2026-12-09')).toBe(true);
    H.toggleFail(data, 'hs_cama', '2026-12-09', now);
    expect(H.isFail(data, H.find(data, 'hs_cama'), '2026-12-09')).toBe(false);
    expect(data.habitFallos).toHaveLength(1);
    H.setFail(data, 'hs_cama', '2026-11-03', false, now);
    expect(H.isFail(data, H.find(data, 'hs_cama'), '2026-11-03')).toBe(false);
    expect(H.setFail(data, 'hs_cama', '2026-12-10', true, now)).toBeNull();
    expect(H.setFail(data, 'hs_bano', '2026-11-19', true, now)).toBeNull();
  });

  it('draws whole weeks ending this week, with month labels', () => {
    const data = fixture();
    const cols = H.grid(data, H.find(data, 'hs_bano'), '2026-12-09', 4);
    expect(cols).toHaveLength(4);
    expect(cols[0].days[0].date).toBe('2026-11-16'); // lunes
    expect(cols[3].days[6].date).toBe('2026-12-13');
    expect(cols[3].days[6].state).toBe('future');
    expect(cols[0].days.map(d => d.state)).toEqual(['none', 'none', 'none', 'none', 'ok', 'ok', 'ok']);
    expect(cols.map(c => c.month)).toEqual([10, null, 11, null]);
  });

  it('adds, renames and removes without deleting anything; one line per day for the calendar', () => {
    const data = fixture();
    const h = H.add(data, '  Leer antes de dormir ', at(12, 9));
    expect(h).toMatchObject({ title: 'Leer antes de dormir', since: '2026-12-09', archivedAt: 0, order: 3 });
    H.renameHabit(data, h.id, 'Leer', at(12, 9));
    H.archive(data, h.id, true, at(12, 9));
    expect(H.habits(data).map(x => x.id)).toEqual(['hs_bano', 'hs_cama']);
    expect(data.habitosSimples).toHaveLength(4);
    expect(H.dayLine(data, '2026-11-03', '2026-12-09')).toBe('Hábitos: ✗ Sin móvil en la cama');
    expect(H.dayLine(data, '2026-11-25', '2026-12-09')).toBe('Hábitos: ✓ Sin móvil en el baño · ✓ Sin móvil en la cama');
    expect(H.dayLine({}, '2026-11-25')).toBe('');
  });
});
