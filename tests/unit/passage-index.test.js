import { describe, expect, it, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.DiarioSections = require('../../diario-sections.js');
const P = require('../../passage-index.js');

const T = { obraId: 'w', movId: 'm' };
const at = (day, h = 12) => new Date(2027, 0, day, h);
const key = day => '2027-01-' + String(day).padStart(2, '0');
let db;
beforeEach(() => { db = { obras: [{ id: 'w', name: 'Sonata', movimientos: [{ id: 'm', name: 'I' }] }], journalSections: [], passageTracker: { passages: [], observations: [] } }; });
const study = (p, day, mins) => P.upsertStudy(db, { runId: p.id + day, obraId: 'w', movId: 'm', startedAt: at(day).toISOString(), passages: [{ id: p.id, ms: mins * 60000 }] }, at(day));
const sum = (p, day) => P.summary(P.history(db).get(String(p.id)), key(day));

describe('passage index', () => {
  it('sections go in musical order and hold their passages; an existing name becomes the section', () => {
    DiarioSections.register(db, 'w', 'Desarrollo', at(1), 'm');
    P.addSection(db, T, 'Coda', at(1));
    P.addSection(db, T, 'Desarrollo', at(1));
    const expo = P.addSection(db, T, 'Exposición', at(1));
    P.addSection(db, T, 'Transición', at(1));
    P.addPassage(db, T, 'Octavas', { parentId: expo.id, difficulty: 7 }, at(1));
    P.addPassage(db, T, 'Suelto', {}, at(1));
    const tree = P.outline(db, T);
    expect(tree.sections.map(s => s.name)).toEqual(['Exposición', 'Desarrollo', 'Coda', 'Transición']);
    expect(tree.sections[0].passages.map(p => p.name)).toEqual(['Octavas']);
    expect(tree.loose.map(p => p.name)).toEqual(['Suelto']);
    expect(P.swapSection(db, T, tree.sections[3].id, -1, at(1))).toBe(true);
    expect(P.outline(db, T).sections.map(s => s.name)).toEqual(['Exposición', 'Desarrollo', 'Transición', 'Coda']);
  });

  it('a removed section leaves its passages loose, and the same name brings it back once', () => {
    const expo = P.addSection(db, T, 'Exposición', at(1));
    P.addPassage(db, T, 'Octavas', { parentId: expo.id }, at(1));
    P.removeRow(db, expo.id, at(1));
    expect(P.outline(db, T).loose).toHaveLength(1);
    P.addSection(db, T, 'Exposición', at(2));
    expect(db.journalSections).toHaveLength(2);
    expect(P.outline(db, T).sections[0].passages).toHaveLength(1);
  });

  it('the same tap is «in cold» or «after N minutes» depending on today’s study', () => {
    const p = P.addPassage(db, T, 'Octavas', { difficulty: 7 }, at(1));
    study(p, 1, 20);
    expect(P.mark(db, p, true, 0, at(1, 13))).toMatchObject({ kind: 'clean', secs: 1200 });
    expect(P.mark(db, p, false, 0, at(1, 13))).toBeNull();
    expect(P.mark(db, p, true, 900, at(2))).toMatchObject({ kind: 'clean', secs: 900 });
    expect(P.mark(db, p, true, 0, at(3))).toMatchObject({ kind: 'cold', ok: true, secs: 0 });
    expect(sum(p, 3)).toMatchObject({ streak: 1, settled: false, secs: 1200 });
    P.undoToday(db, p.id, at(3, 14));
    expect(sum(p, 3).streak).toBe(0);
  });

  it('settles after three working days in a row in cold; a failure or a day that needed study restarts it', () => {
    const p = P.addPassage(db, T, 'Octavas', { difficulty: 7 }, at(1));
    study(p, 1, 30);
    P.mark(db, p, true, 0, at(2)); study(p, 2, 10);
    P.mark(db, p, false, 0, at(3));
    P.mark(db, p, true, 0, at(5)); P.mark(db, p, true, 0, at(8));
    expect(sum(p, 8)).toMatchObject({ streak: 2, solid: null });
    P.mark(db, p, true, 0, at(9));
    expect(sum(p, 9)).toMatchObject({ settled: true, solid: { secs: 2400, days: 6, span: 9 } });
    study(p, 12, 5);
    expect(sum(p, 12)).toMatchObject({ settled: false, streak: 0, solid: { secs: 2400 } });
  });

  const settle = (name, mins) => {
    const p = P.addPassage(db, T, name, { difficulty: 7 }, at(1));
    study(p, 1, mins);
    [2, 3, 4].forEach(d => P.mark(db, p, true, 0, at(d)));
    return p;
  };

  it('does not predict with fewer than three, and counts the unfinished ones', () => {
    settle('a', 30); settle('b', 60);
    expect(P.forecast(db, 7, key(4))).toMatchObject({ ready: false, done: 2 });
    settle('c', 90);
    expect(P.forecast(db, 7, key(4))).toMatchObject({ ready: true, done: 3, open: 0, secs: 3600, days: 4 });
    // Dos que siguen sin salir tras 5 h: la previsión sube.
    ['d', 'e'].forEach(n => study(P.addPassage(db, T, n, { difficulty: 6 }, at(1)), 1, 300));
    expect(P.forecast(db, 7, key(4))).toMatchObject({ ready: true, open: 2, secs: 5400 });
    ['f', 'g'].forEach(n => study(P.addPassage(db, T, n, { difficulty: 6 }, at(1)), 1, 300));
    expect(P.forecast(db, 7, key(4)).ready).toBe(false);
    expect(P.forecast(db, 3, key(4))).toMatchObject({ done: 0 });
  });

  it('passages already known do not feed the forecast', () => {
    settle('a', 30).prior = true;
    const b = P.addPassage(db, T, 'b', { difficulty: 7 }, at(1));
    [1, 2, 3].forEach(d => P.mark(db, b, true, 0, at(d)));
    expect(P.forecast(db, 7, key(4))).toMatchObject({ done: 0, open: 0 });
  });

  it('older sessions count from their diary note, split evenly, and never twice', () => {
    const a = P.addPassage(db, T, 'a', {}, at(1)), b = P.addPassage(db, T, 'b', {}, at(1));
    db.sessionPlants = [{ id: 'x', mins: 40, startedAt: at(1).toISOString() }];
    db.dailyJournalEntries = [{ id: 'e', source: 'crono-passages', runId: 'r', ref: 'p:x', sectionRefs: [{ id: a.id }, { id: b.id }] }];
    expect(sum(a, 1).secs).toBe(1200);
    const run = { runId: 'r', obraId: 'w', startedAt: at(1).toISOString(), passages: [{ id: a.id, ms: 1800000 }, { id: b.id, ms: 0 }] };
    P.upsertStudy(db, run, at(1)); P.upsertStudy(db, run, at(1));
    expect(sum(a, 1).secs).toBe(1800);
    expect(P.history(db).has(String(b.id))).toBe(false);
  });
});
