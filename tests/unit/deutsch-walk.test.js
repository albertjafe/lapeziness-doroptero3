import { describe, expect, it } from 'vitest';
import W from '../../deutsch-walk.js';

const bits = { silence: new Uint8Array(144).fill(7), ok: new Uint8Array(144 * 10), no: new Uint8Array(144 * 10) };
const clip = frames => new Uint8Array(144 * frames).fill(1);

describe('Deutsch walk (Escuchar paseando)', () => {
  it('due cards first, then other seen ones; new ones only when almost nothing is seen', () => {
    const now = 1e6, ids = n => Array.from({ length: n }, (_, i) => ({ id: 's' + i }));
    const seen = ids(12), cards = [{ id: 'new' }, ...seen];
    const states = new Map([['new', { phase: 'new', due: 0 }], ...seen.map((c, i) => [c.id, { phase: i === 3 ? 'relearning' : 'review', due: i < 2 ? now - 10 + i : now + 999 }])]);
    const out = W.pick(cards, states, { now }).map(c => c.id);
    expect(out.slice(0, 3)).toEqual(['s3', 's0', 's1']);
    expect(out).toHaveLength(12);
    expect(W.pick(cards.slice(0, 3), states, { now }).map(c => c.id)).toEqual(['s0', 's1', 'new']);
  });
  it('knowing a card that is not due yet is not recorded; a failure is', () => {
    expect(W.shouldRecord({ phase: 'review', due: 200 }, true, 100)).toBe(false);
    expect(W.shouldRecord({ phase: 'review', due: 200 }, false, 100)).toBe(true);
    expect(W.shouldRecord({ phase: 'review', due: 50 }, true, 100)).toBe(true);
    expect(W.shouldRecord({ phase: 'learning', due: 200 }, true, 100)).toBe(true);
  });
  it('one track of whole frames, with the marks where each part starts', () => {
    const items = [{ es: clip(50), de: clip(100), ex: clip(100) }, { es: clip(50), de: clip(100), ex: clip(0) }];
    const t = W.track(items, '5', bits), size = t.parts.reduce((n, p) => n + p.length, 0);
    expect(size % 144).toBe(0);
    expect(t.duration).toBeCloseTo(size / 6000, 6);
    expect(t.marks[0].reveal - t.marks[0].think).toBeCloseTo(5 + 2.4, 1);
    expect(t.marks[1].start).toBe(t.marks[0].end);
    expect(t.ok.at).toBeGreaterThan(t.marks[1].end + 2.9);
  });
  it('file names and format match scripts/german-audio/generate.py', async () => {
    expect(await W.nameFor('ab'.repeat(32), { front: 'el día', back: 'der Tag', example: 'Guten Tag!' })).toBe('0e93accae1186f27b7a31d46');
    const head = Buffer.from(JSON.stringify({ v: 1, es: 2, de: 3, ex: 0 })), n = Buffer.alloc(4); n.writeUInt32LE(head.length);
    const u = new Uint8Array(Buffer.concat([n, head, Buffer.from([1, 2, 3, 4, 5])]));
    const x = W.unpack(u.buffer);
    expect([[...x.es], [...x.de], x.ex.length]).toEqual([[1, 2], [3, 4, 5], 0]);
  });
});
