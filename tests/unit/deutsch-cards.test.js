import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { zstdCompressSync } from 'node:zlib';
const require = createRequire(import.meta.url);
const C = require('../../deutsch-core.js');
const A = require('../../deutsch-anki.js');
const { zipSync, unzipSync } = require('fflate');
const { decompress } = require('fzstd');
const initSqlJs = require('sql.js');

const MIN = 60000, DAY = 86400000;
// Mediodía local fijo: lejos del cambio de día de las 4:00.
const T0 = new Date(2026, 10, 2, 12, 0, 0).getTime();

describe('Deutsch SRS (Anki SM-2)', () => {
  it('walks a new card through the learning steps and graduates it', () => {
    let s = C.fresh({ id: 'x' });
    expect(s.phase).toBe('new');
    const p = C.preview(s, T0);
    expect([p.again, p.hard, p.good, p.easy].map(C.formatInterval)).toEqual(['1 min', '6 min', '10 min', '4 d']);
    s = C.answer(s, 'good', T0);
    expect(s).toMatchObject({ phase: 'learning', step: 1, due: T0 + 10 * MIN, first: T0 });
    s = C.answer(s, 'good', T0 + 10 * MIN);
    expect(s.phase).toBe('review');
    expect(s.ivl).toBe(1);
    // Vence mañana a las 4:00, no a las 12:10.
    expect(new Date(s.due).getHours()).toBe(4);
    expect(C.dayKey(s.due)).toBe('2026-11-03');
  });

  it('grows review intervals with the ease and handles lapses with relearning', () => {
    let s = { phase: 'review', step: 0, ivl: 10, ease: 2.5, due: T0, reps: 5, lapses: 0 };
    const p = C.preview(s, T0);
    expect([p.hard, p.good, p.easy].map(x => x.days)).toEqual([12, 25, 33]);
    s = C.answer(s, 'again', T0);
    expect(s).toMatchObject({ phase: 'relearning', lapses: 1, ivl: 1, ease: 2.3, due: T0 + 10 * MIN });
    s = C.answer(s, 'good', T0 + 10 * MIN);
    expect(s).toMatchObject({ phase: 'review', ivl: 1 });
    // Llega tarde cinco días: «Bien» suma la mitad del retraso.
    const late = { phase: 'review', step: 0, ivl: 4, ease: 2.5, due: T0 - 5 * DAY, reps: 3, lapses: 0 };
    expect(C.answer(late, 'good', T0).ivl).toBe(Math.round((4 + 2.5) * 2.5));
  });

  it('rebuilds state from the log, honours undo and counts today', () => {
    const cards = [{ id: 'a' }, { id: 'b' }];
    const reviews = [
      { id: 'r1', c: 'a', t: T0, g: 3 },
      { id: 'r2', c: 'a', t: T0 + 10 * MIN, g: 3 },
      { id: 'r3', c: 'b', t: T0 + 11 * MIN, g: 1 },
      { id: 'u1', u: 'r3', t: T0 + 12 * MIN },
    ];
    const { states, history } = C.buildStates(cards, reviews);
    expect(states.get('a').phase).toBe('review');
    expect(states.get('b').phase).toBe('new');
    expect(history.map(h => h.id)).toEqual(['r1', 'r2']);
    expect(C.todayCounts(history, T0 + 20 * MIN)).toMatchObject({ newDone: 1, total: 2, again: 0 });
  });

  it('picks learning first, mixes new with reviews and respects the daily limits', () => {
    const cards = Array.from({ length: 30 }, (_, i) => ({ id: 'n' + i }));
    const reviewCards = Array.from({ length: 10 }, (_, i) => ({ id: 'r' + i }));
    const states = new Map();
    cards.forEach(c => states.set(c.id, C.fresh(c)));
    reviewCards.forEach((c, i) => states.set(c.id, { phase: 'review', ivl: 3, ease: 2.5, due: T0 - i * MIN, reps: 2, lapses: 0 }));
    states.set('l', { phase: 'learning', step: 0, due: T0 - 1000, ease: 2.5, ivl: 0, reps: 1, lapses: 0 });
    const all = [...cards, ...reviewCards, { id: 'l' }];
    const cfg = C.config({ newPerDay: 5 });
    let r = C.next(all, states, { now: T0, cfg });
    expect(r.card.id).toBe('l');
    expect(r.counts).toEqual({ new: 5, learn: 1, review: 10 });
    states.set('l', { ...states.get('l'), due: T0 + 60 * MIN });
    // 5 nuevas entre 10 repasos: se reparten.
    const seen = [];
    let shownNew = 0, shownReview = 0;
    for (let i = 0; i < 15; i++) {
      r = C.next(all, states, { now: T0, cfg, newDone: shownNew, reviewDone: shownReview, shownNew, shownReview });
      seen.push(r.card.id[0]);
      if (r.card.id[0] === 'n') shownNew++; else shownReview++;
      states.set(r.card.id, { phase: 'review', ivl: 5, ease: 2.5, due: T0 + 5 * DAY, reps: 1, lapses: 0 });
    }
    expect(seen.filter(x => x === 'n')).toHaveLength(5);
    expect(seen.slice(0, 6)).toContain('n');
    r = C.next(all, states, { now: T0, cfg, newDone: 5, reviewDone: 10 });
    expect(r.card).toBeNull();
    expect(r.nextLearnAt).toBe(T0 + 60 * MIN);
    // Aprender por adelantado: dentro de 20 min.
    expect(C.next(all, states, { now: T0 + 45 * MIN, cfg, newDone: 5, reviewDone: 10 }).card.id).toBe('l');
  });

  it('adds extra new cards only for the day they were asked', () => {
    expect(C.config({ newPerDay: 10, extraNew: { day: C.dayKey(T0), n: 15 } }, T0).newPerDay).toBe(25);
    expect(C.config({ newPerDay: 10, extraNew: { day: C.dayKey(T0), n: 15 } }, T0 + DAY).newPerDay).toBe(10);
  });
});

describe('Deutsch text import', () => {
  it('reads an Anki plain-text export with headers, HTML, deck column and quotes', () => {
    const src = '#separator:tab\n#html:true\n#deck column:3\n#tags column:4\n' +
      'der Hund\tel perro<br>(animal)\tDeutsch::A1\ttier\n' +
      '"die Straße\nvoll"\tla calle &amp; avenida\tDeutsch::A1\t\n' +
      '{{c1::Ich}} {{c2::bin}} müde\t\tDeutsch::Grammatik\t\n';
    const r = C.parseText(src, { filename: 'Deutsch.txt' });
    expect(r.decks.map(d => d.name)).toEqual(['Deutsch::A1', 'Deutsch::Grammatik']);
    expect(r.decks[0].cards).toEqual([
      { front: 'der Hund', back: 'el perro\n(animal)', extra: '', tags: ['tier'] },
      { front: 'die Straße\nvoll', back: 'la calle & avenida', extra: '' },
    ]);
    expect(r.decks[1].cards.map(c => [c.kind, c.ord])).toEqual([['cloze', 1], ['cloze', 2]]);
  });

  it('guesses the separator of pasted lists and CSV headers', () => {
    expect(C.parseText('der Hund - el perro\ndie Katze - el gato', { deckName: 'Tiere' }).decks[0])
      .toEqual({ name: 'Tiere', cards: [{ front: 'der Hund', back: 'el perro', extra: '' }, { front: 'die Katze', back: 'el gato', extra: '' }] });
    expect(C.parseText('Wort;Bedeutung;Beispiel\nlaufen;correr;Ich laufe.\n', { filename: 'verbos.csv' }).decks[0])
      .toEqual({ name: 'verbos', cards: [{ front: 'laufen', back: 'correr', extra: 'Ich laufe.' }] });
    expect(C.parseText('a,b\n"x, y",z', { filename: 'q.csv' }).decks[0].cards).toEqual([{ front: 'a', back: 'b', extra: '' }, { front: 'x, y', back: 'z', extra: '' }]);
    expect(() => C.parseText('solo una cosa\nsin separador')).toThrow(/separar/);
  });

  it('converts the old class pack and inserts without duplicates, with reverse cards', () => {
    const pack = JSON.stringify({ schema: 'german-study-pack.v1', metadata: { title: 'Clase 1' }, cards: [{ type: 'de_es', front: 'der Bahnhof', back: 'la estación', explanation: 'masculino', examples: ['Ich warte am Bahnhof.'] }], exercises: [] });
    const parsed = C.parseText(pack, { filename: 'clase.json' });
    expect(parsed.decks[0].cards[0]).toEqual({ front: 'der Bahnhof', back: 'la estación', extra: 'masculino\nIch warte am Bahnhof.' });
    const store = { decks: [], cards: [] };
    expect(C.insert(store, parsed, T0, { reverse: true })).toMatchObject({ added: 2, duplicates: 0 });
    expect(store.cards.map(c => c.front)).toEqual(['der Bahnhof', 'la estación']);
    expect(C.insert(store, parsed, T0 + 1, { reverse: true })).toMatchObject({ added: 0, duplicates: 2 });
    expect(store.decks).toHaveLength(1);
    expect(C.exportText(store)).toContain('der Bahnhof\t"la estación\n\nmasculino\nIch warte am Bahnhof."\tClase 1');
  });

  it('keeps imported HTML inert and renders clozes', () => {
    expect(C.htmlToText('<img src=x onerror=alert(1)><b>Hallo</b>&nbsp;Welt [sound:a.mp3]')).toBe('Hallo Welt');
    expect(C.clozeParts('{{c1::Ich}} {{c2::bin::sein}} müde', 2, false).map(p => p.text).join('')).toBe('Ich [sein] müde');
    expect(C.plainCloze('{{c1::Ich}} {{c2::bin}} müde', 2, true)).toBe('Ich bin müde');
  });
});

// ---------- Mazos .apkg fabricados ----------
let SQL;
async function sql() { return SQL || (SQL = await initSqlJs()); }
const libs = async () => ({ unzipSync, zstd: decompress, SQL: await sql() });
const crt = Math.floor(new Date(2026, 0, 1, 4).getTime() / 1000);

async function legacyApkg() {
  const S = await sql();
  const db = new S.Database();
  db.run('create table col (id integer primary key, crt integer, mod integer, scm integer, ver integer, dty integer, usn integer, ls integer, conf text, models text, decks text, dconf text, tags text)');
  db.run('create table notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld text, csum integer, flags integer, data text)');
  db.run('create table cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text)');
  const models = {
    11: { name: 'Basic (and reversed)', type: 0, flds: [{ name: 'Front', ord: 0 }, { name: 'Back', ord: 1 }, { name: 'Notes', ord: 2 }],
      tmpls: [{ ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}<hr id=answer>{{Back}}{{#Notes}}<br><i>{{Notes}}</i>{{/Notes}}' }, { ord: 1, qfmt: '{{Back}}{{type:Front}}', afmt: '{{FrontSide}}<hr id=answer>{{Front}}' }] },
    12: { name: 'Cloze', type: 1, flds: [{ name: 'Text', ord: 0 }, { name: 'Back Extra', ord: 1 }], tmpls: [{ ord: 0, qfmt: '{{cloze:Text}}', afmt: '{{cloze:Text}}<br>{{Back Extra}}' }] },
  };
  const decks = { 1: { name: 'Default' }, 21: { name: 'Deutsch::Vokabeln' } };
  db.run('insert into col values (1, ?, 0, 0, 11, 0, 0, 0, "{}", ?, ?, "{}", "{}")', [crt, JSON.stringify(models), JSON.stringify(decks)]);
  db.run('insert into notes values (101, "g1", 11, 0, 0, "", ?, "", 0, 0, "")', ['der <b>Hund</b>\x1fel perro\x1fmasculino']);
  db.run('insert into notes values (102, "g2", 12, 0, 0, "", ?, "", 0, 0, "")', ['{{c1::Ich}} {{c2::bin}} müde\x1fsein']);
  // Hund: repaso cada 10 días, vence el día 300 de la colección; el reverso, nueva y suspendida.
  db.run('insert into cards values (1001, 101, 21, 0, 0, 0, 2, 2, 300, 10, 2300, 6, 1, 0, 0, 0, 0, "")');
  db.run('insert into cards values (1002, 101, 21, 1, 0, 0, 0, -1, 5, 0, 0, 0, 0, 0, 0, 0, 0, "")');
  db.run('insert into cards values (1003, 102, 21, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, "")');
  db.run('insert into cards values (1004, 102, 21, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, "")');
  const bytes = db.export();
  db.close();
  return zipSync({ 'collection.anki2': bytes, media: new TextEncoder().encode('{"0":"hund.mp3"}'), 0: new Uint8Array([1, 2, 3]) });
}

// Formato nuevo (Anki 23+): tablas notetypes/fields/templates/decks con protobuf y zstd.
const varint = n => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; out.push(b); } while (n); return out; };
const pbString = (field, s) => { const b = [...new TextEncoder().encode(s)]; return [...varint(field * 8 + 2), ...varint(b.length), ...b]; };
const pbVarint = (field, n) => [...varint(field * 8), ...varint(n)];
async function modernApkg() {
  const S = await sql();
  const db = new S.Database();
  db.run('create table col (id integer primary key, crt integer, mod integer, scm integer, ver integer, dty integer, usn integer, ls integer, conf text, models text, decks text, dconf text, tags text)');
  db.run('create table notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld text, csum integer, flags integer, data text)');
  db.run('create table cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text)');
  db.run('create table notetypes (id integer primary key, name text, mtime_secs integer, usn integer, config blob)');
  db.run('create table fields (ntid integer, ord integer, name text, config blob)');
  db.run('create table templates (ntid integer, ord integer, name text, mtime_secs integer, usn integer, config blob)');
  db.run('create table decks (id integer primary key, name text, mtime_secs integer, usn integer, common blob, kind blob)');
  db.run('insert into col values (1, ?, 0, 0, 18, 0, 0, 0, "", "", "", "", "")', [crt]);
  db.run('insert into notetypes values (7, "Wortschatz", 0, 0, ?)', [new Uint8Array(pbVarint(1, 0))]);
  ['Wort', 'Artikel', 'Bedeutung', 'Audio'].forEach((n, i) => db.run('insert into fields values (7, ?, ?, x\'\')', [i, n]));
  db.run('insert into templates values (7, 0, "Karte", 0, 0, ?)', [new Uint8Array([...pbString(1, '{{#Artikel}}{{Artikel}} {{/Artikel}}{{Wort}}{{hint:Bedeutung}}'), ...pbString(2, '{{FrontSide}}<hr id=answer>{{Bedeutung}}{{Audio}}')])]);
  db.run('insert into decks values (31, ?, 0, 0, x\'\', x\'\')', ['Alemán\x1fVerbos']);
  db.run('insert into notes values (201, "g", 7, 0, 0, "", ?, "", 0, 0, "")', ['Tisch\x1fder\x1fla mesa\x1f[sound:tisch.mp3]']);
  db.run('insert into cards values (2001, 201, 31, 0, 0, 0, 1, 1, ?, 0, 2500, 1, 0, 0, 0, 0, 0, "")', [Math.floor(T0 / 1000)]);
  const bytes = db.export();
  db.close();
  const placeholder = new TextEncoder().encode('old');
  return zipSync({ 'collection.anki21b': new Uint8Array(zstdCompressSync(bytes)), 'collection.anki2': placeholder });
}

describe('Deutsch examples (one on the card, more in the sheet)', () => {
  it('reads «alemán | español» lines; the translation is optional', () => {
    expect(C.parseExamples('Man gewöhnt sich an alles. | Uno se acostumbra a todo.\n\n  Ich gewöhne mich daran.  \n')).toEqual([
      { de: 'Man gewöhnt sich an alles.', es: 'Uno se acostumbra a todo.' },
      { de: 'Ich gewöhne mich daran.', es: '' },
    ]);
    expect(C.examplesText(['A | a', { de: 'B', es: 'b' }, { de: 'C' }, ''])).toBe('A | a\nB | b\nC');
  });

  it('shows old notes on the card only when there is no example, and never repeats an example in the sheet', () => {
    expect(C.cardExtras({ extra: 'Das hängt davon ab.' })).toMatchObject({ example: '', extra: 'Das hängt davon ab.', sheet: false });
    const x = C.cardExtras({ example: 'Das hängt davon ab.', more: 'Es hängt vom Wetter ab. | Depende del tiempo.', note: 'von + dativo; separable.', extra: 'Das hängt davon ab.\nmasculino' });
    expect(x).toMatchObject({ example: 'Das hängt davon ab.', note: 'von + dativo; separable.', extra: 'masculino', sheet: true });
    expect(x.examples).toEqual([{ de: 'Es hängt vom Wetter ab.', es: 'Depende del tiempo.' }]);
    expect(C.cardExtras({ example: 'Ich warte.' }).sheet).toBe(false);
    expect(C.cardExtras({ note: 'Coloquial.' }).sheet).toBe(true);
  });

  it('imports the pack format with example, examples and note into their own fields', () => {
    const pack = JSON.stringify({ schema: 'german-study-pack.v1', metadata: { title: 'Clase 3' }, cards: [{ type: 'es_de', front: 'acostumbrarse a algo', back: 'sich an etwas gewöhnen', example: 'Ich habe mich an das Wetter gewöhnt.', examples: ['Man gewöhnt sich an alles. | Uno se acostumbra a todo.', { de: 'Ich gewöhne mich daran.', es: 'Me acostumbro.' }], note: 'an + acusativo.' }], exercises: [] });
    const card = C.parseText(pack, { filename: 'clase.json' }).decks[0].cards[0];
    expect(card).toEqual({ front: 'acostumbrarse a algo', back: 'sich an etwas gewöhnen', example: 'Ich habe mich an das Wetter gewöhnt.', more: 'Man gewöhnt sich an alles. | Uno se acostumbra a todo.\nIch gewöhne mich daran. | Me acostumbro.', note: 'an + acusativo.' });
    const store = { decks: [], cards: [] };
    C.insert(store, { decks: [{ name: 'Clase 3', cards: [card] }] }, T0);
    expect(store.cards[0]).toMatchObject({ example: card.example, more: card.more, note: card.note });
    expect(C.exportText(store)).toContain('Ich habe mich an das Wetter gewöhnt.');
  });
});

describe('Deutsch listen and translate', () => {
  it('takes only example lines with a Spanish translation, once each, and skips deleted cards', () => {
    const pool = C.listenPool([
      { id: 'a', example: 'Ich warte.', more: 'Das Eis schmilzt. | El hielo se derrite.\nOhne Übersetzung\nDas Eis schmilzt. | Repetida.' },
      { id: 'b', deletedAt: 1, more: 'Weg. | Fuera.' },
      { id: 'c' },
    ]);
    expect(pool.map(x => [x.cardId, x.de, x.es])).toEqual([['a', 'Das Eis schmilzt.', 'El hielo se derrite.']]);
    expect(pool[0].id).toMatch(/^a#/);
  });

  it('the card example enters too once it has a translation (exampleEs)', () => {
    const pool = C.listenPool([{ id: 'a', example: 'Mach das Licht an.', exampleEs: 'Enciende la luz.', more: 'Mach das Licht an. | Repetida.\nIch mache das Radio an. | Enciendo la radio.' }]);
    expect(pool.map(x => [x.de, x.es])).toEqual([['Mach das Licht an.', 'Enciende la luz.'], ['Ich mache das Radio an.', 'Enciendo la radio.']]);
  });

  it('orients without grading: accents, case, typos, word stems and small synonyms do not matter', () => {
    const ref = 'El chocolate se ha derretido en el coche.';
    expect(C.checkTranslation('el chocolate se ha derretido en el coche', ref)).toMatchObject({ level: 'ok', exact: true });
    expect(C.checkTranslation('El chocolate se derritió en el auto', ref).level).toBe('ok');
    expect(C.checkTranslation('Te veo manana en la uni', 'Te veo mañana en la universidad.').level).toBe('ok');
    expect(C.checkTranslation('la cosa de la mesa es mia', 'Esa cosa de ahí, en la mesa, es mía.').level).toBe('close');
    expect(C.checkTranslation('no sé', 'Esa cosa de ahí, en la mesa, es mía.').level).toBe('off');
    expect(C.checkTranslation('   ', 'Algo.').level).toBe('empty');
  });

  it('marks which words matched on both sides, keeping the original spelling', () => {
    const r = C.checkTranslation('El hielo se funde', '¿El hielo se derrite?');
    expect(r.reference).toEqual([{ w: '¿El', ok: true }, { w: 'hielo', ok: true }, { w: 'se', ok: true }, { w: 'derrite?', ok: false }]);
    expect(r.answer.map(t => t.ok)).toEqual([true, true, true, false]);
    expect(r.level).toBe('close');
  });
});

describe('Deutsch listen: dictation (checkDictation)', () => {
  const ref = 'Ich gehe zum Bahnhof, weil ich müde bin.';
  it('ignores punctuation and commas, accepts the exact sentence', () => {
    expect(C.checkDictation('Ich gehe zum Bahnhof weil ich müde bin', ref)).toMatchObject({ level: 'ok', notes: [] });
    expect(C.checkDictation('  ', ref).level).toBe('empty');
  });
  it('points at nouns without capital and Umlaut', () => {
    const r = C.checkDictation('Ich gehe zum bahnhof, weil ich muede bin', ref);
    expect(r.level).toBe('close');
    expect(r.notes).toEqual(['Sustantivo con mayúscula: Bahnhof', 'Umlaut / ß: müde']);
  });
  it('names a changed article as such (gender or case)', () => {
    const g = C.checkDictation('Die Eis schmilzt in der Sonne', 'Das Eis schmilzt in der Sonne.');
    expect(g.level).toBe('close');
    expect(g.notes).toEqual(['Artículo: Das Eis (no Die)']);
    expect(g.answer[0]).toMatchObject({ st: 'gender', ref: 'Das' });
    const c = C.checkDictation('Er hat den Mann geholfen', 'Er hat dem Mann geholfen.');
    expect(c.notes).toEqual(['Artículo: dem Mann (no den)']);
  });
  it('a number in digits is worth the same as in words (German and Spanish)', () => {
    expect(C.checkDictation('Der Kurs beginnt um 9', 'Der Kurs beginnt um neun.')).toMatchObject({ level: 'ok', notes: [] });
    expect(C.checkDictation('Ich bin 25 Jahre alt', 'Ich bin fünfundzwanzig Jahre alt.').level).toBe('ok');
    expect(C.checkDictation('Er kommt um zwölf', 'Er kommt um 12.').level).toBe('ok');
    expect(C.checkTranslation('El curso empieza a las 9', 'El curso empieza a las nueve.').level).toBe('ok');
    expect(C.checkTranslation('tengo veinte años', 'Tengo 20 años.').level).toBe('ok');
  });
  it('common Spanish synonyms count, conjugated or not (sacar = retirar)', () => {
    expect(C.checkTranslation('Ha sacado 50 euros', 'Ha retirado cincuenta euros.').level).toBe('ok');
    expect(C.checkTranslation('Empecé a las nueve', 'Comencé a las nueve.').level).toBe('ok');
    expect(C.checkTranslation('Cogí el autobús', 'Tomé el autobús.').level).toBe('ok');
    expect(C.checkTranslation('Es una casa preciosa', 'Es una casa bonita.').level).toBe('ok');
    expect(C.checkTranslation('Lo comprendo', 'Lo entiendo.').level).toBe('ok');
    // Una palabra que solo empieza igual no es sinónimo.
    expect(C.checkTranslation('Compro tomates', 'Cojo el tren.').level).toBe('off');
  });
  it('«Mi traducción también vale»: a saved translation (acceptEs) is accepted for that sentence', () => {
    const card = { acceptEs: C.addListenAlt({}, 'Ich bringe den Müll raus.', 'Saco la  basura') };
    expect(card.acceptEs).toBe('Ich bringe den Müll raus. | Saco la basura');
    expect(C.addListenAlt(card, 'Ich bringe den Müll raus.', 'Saco la basura')).toBe(card.acceptEs);
    const alts = C.listenAlts(card, 'Ich bringe den Müll raus.');
    expect(alts).toEqual(['Saco la basura']);
    expect(C.listenAlts(card, 'Otra frase.')).toEqual([]);
    expect(C.checkTranslation('Saco la basura', 'Tiro la basura.').level).not.toBe('ok');
    expect(C.checkTranslation('saco la basura', 'Tiro la basura.', alts)).toMatchObject({ level: 'ok', alt: true });
  });
  it('says what is missing or different', () => {
    const r = C.checkDictation('Ich gehe Bahnhof', ref);
    expect(r.level).toBe('off');
    expect(r.notes.join(' | ')).toContain('Falta: zum weil ich müde bin');
  });
});

describe('Deutsch typed sentences (checkGerman)', () => {
  const ref = 'Ich weiß, dass du wenig Zeit hast.';
  it('only sentences get the box, unless the card says otherwise', () => {
    expect(C.isTypeCard({ front: 'Sé que tienes poco tiempo. (dass)', back: ref })).toBe(true);
    expect(C.isTypeCard({ front: 'derretir', back: 'schmelzen' })).toBe(false);
    expect(C.isTypeCard({ front: 'x', back: 'sich an etwas gewöhnen' })).toBe(false);
    expect(C.isTypeCard({ front: 'x', back: ref, typeIn: 0 })).toBe(false);
    expect(C.isTypeCard({ front: 'x', back: 'schmelzen', typeIn: 1 })).toBe(true);
    expect(C.isTypeCard({ kind: 'cloze', front: '{{c1::x}}', back: ref })).toBe(false);
  });
  it('the exact sentence, contractions and equivalent words are right', () => {
    expect(C.checkGerman(ref, ref).level).toBe('ok');
    expect(C.checkGerman('Ich gehe in das Kino.', 'Ich gehe ins Kino.').level).toBe('ok');
    expect(C.checkGerman('Morgen habe ich ein Konzert, deswegen übe ich heute.', 'Morgen habe ich ein Konzert, deshalb übe ich heute.').level).toBe('ok');
  });
  it('flags a noun without capital, a lower-case start, umlauts and the comma', () => {
    const noun = C.checkGerman('Weißt du, wann das konzert anfängt?', 'Weißt du, wann das Konzert anfängt?');
    expect(noun.level).toBe('close');
    expect(noun.notes).toEqual(['Sustantivo con mayúscula: Konzert']);
    expect(C.checkGerman('ich übe viel.', 'Ich übe viel.').notes).toEqual(['Mayúscula al empezar: Ich']);
    expect(C.checkGerman('Ich ube viel.', 'Ich übe viel.').notes).toEqual(['Umlaut / ß: übe']);
    expect(C.checkGerman('Ich bin muede.', 'Ich bin müde.').notes).toEqual(['Umlaut / ß: müde']);
    expect(C.checkGerman('Ich weiß dass du wenig Zeit hast.', ref).notes).toEqual(['Falta la coma tras: weiß']);
  });
  it('a verb in the wrong place is word order, not a missing word', () => {
    const r = C.checkGerman('Ich weiß, dass du hast wenig Zeit.', ref);
    expect(r.notes).toEqual(['En otro sitio: hast (mira dónde va el verbo)']);
    expect(r.answer.find(x => x.w === 'hast').st).toBe('order');
  });
  it('missing and different words, and answers accepted on the card', () => {
    const r = C.checkGerman('Ich bin müde, weil ich spät ins Bett ging.', 'Ich bin müde, weil ich gestern spät ins Bett gegangen bin.');
    expect(r.level).toBe('off');
    expect(r.missing).toEqual(['gestern', 'gegangen', 'bin']);
    const alt = C.checkGerman('Wenn ich Zeit hab, ruf ich dich an.', 'Wenn ich Zeit habe, rufe ich dich an.', 'Wenn ich Zeit hab, ruf ich dich an.');
    expect(alt.level).toBe('ok');
    expect(alt.alt).toBe('Wenn ich Zeit hab, ruf ich dich an.');
    expect(C.checkGerman('  ', ref).level).toBe('empty');
  });
});

describe('Deutsch Anki .apkg import', () => {
  it('reads a legacy collection: templates, reversed card, clozes, progress and suspension', async () => {
    const r = A.parseCollection(await legacyApkg(), await libs(), { now: T0 });
    expect(r).toMatchObject({ format: 'apkg', media: 1, notes: 2, skipped: 0 });
    expect(r.decks.map(d => d.name)).toEqual(['Deutsch::Vokabeln']);
    const cards = r.decks[0].cards;
    const byId = Object.fromEntries(cards.map(c => [c.id, c]));
    expect(byId.a1001).toMatchObject({ front: 'der Hund', back: 'el perro\nmasculino' });
    expect(byId.a1001.seed).toMatchObject({ p: 'review', ivl: 10, ease: 2.3, reps: 6, lapses: 1 });
    expect(C.dayKey(byId.a1001.seed.due)).toBe(C.dayKey(C.addDays(C.dayStart(crt * 1000), 300)));
    expect(byId.a1002).toMatchObject({ front: 'el perro', back: 'der Hund', suspended: true });
    expect(byId.a1003).toMatchObject({ kind: 'cloze', ord: 1, front: '{{c1::Ich}} {{c2::bin}} müde', back: 'sein' });
    // Las nuevas, en el orden de Anki (posición 1 antes que 2).
    expect(cards.filter(c => c.kind === 'cloze').map(c => c.ord)).toEqual([2, 1]);
    const state = C.fresh(byId.a1001);
    expect(state).toMatchObject({ phase: 'review', ivl: 10, ease: 2.3 });
  });

  it('reads the new zstd collection with protobuf note types, hints and nested decks', async () => {
    const r = A.parseCollection(await modernApkg(), await libs(), { now: T0 });
    expect(r.decks).toHaveLength(1);
    expect(r.decks[0].name).toBe('Alemán::Verbos');
    expect(r.decks[0].cards[0]).toMatchObject({ id: 'a2001', front: 'der Tisch', back: 'la mesa', hint: 'la mesa' });
    expect(r.decks[0].cards[0].seed).toMatchObject({ p: 'learning', due: Math.floor(T0 / 1000) * 1000 });
    const store = { decks: [], cards: [] };
    expect(C.insert(store, r, T0)).toMatchObject({ added: 1 });
    expect(C.insert(store, r, T0)).toMatchObject({ added: 0, duplicates: 1 });
  });

  it('rejects files that are not Anki decks', async () => {
    expect(() => A.parseCollection(new Uint8Array([1, 2, 3]), { unzipSync, zstd: decompress, SQL: {} })).toThrow(/Anki/);
    expect(() => A.parseCollection(zipSync({ 'hola.txt': new Uint8Array([1]) }), { unzipSync, zstd: decompress, SQL: {} })).toThrow(/colección/);
  });
});

describe('Deutsch type-every-card mode (checkCard)', () => {
  const check = (a, back, extra = {}) => C.checkCard(a, Object.assign({ front: 'x', back }, extra));
  it('is strict with the gender', () => {
    const wrong = check('die Ausdruck', 'der Ausdruck');
    expect(wrong.level).toBe('off');
    expect(wrong.notes[0]).toBe('Género: der Ausdruck (no die)');
    expect(wrong.answer[0].st).toBe('gender');
    expect(check('Ausdruck', 'der Ausdruck').notes[0]).toBe('Falta el artículo: der Ausdruck');
    expect(check('das Weltmeisterschaft', 'die WM / die Weltmeisterschaft').level).toBe('off');
  });
  it('is lenient with punctuation and capitals where lower case goes', () => {
    expect(check('Der Ausdruck.', 'der Ausdruck').level).toBe('ok');
    expect(check('Anmachen!', 'anmachen').level).toBe('ok');
    expect(check('der ausdruck', 'der Ausdruck').notes).toEqual(['Sustantivo con mayúscula: Ausdruck']);
  });
  it('reads alternatives, the singular and parentheses from the back', () => {
    expect(check('sehen', 'schauen / sehen').level).toBe('ok');
    expect(check('Fernsehen gucken', 'Fernsehen schauen / gucken').level).toBe('ok');
    expect(check('der Zahn', 'der Zahn · die Zähne').level).toBe('ok');
    expect(check('anfangen', 'anfangen (fängt an)').level).toBe('ok');
    expect(check('anschalten', 'anmachen', { accept: 'anschalten' }).level).toBe('ok');
  });
  it('sentence cards keep the v556 check', () => {
    expect(check('Ich weiß dass du wenig Zeit hast.', 'Ich weiß, dass du wenig Zeit hast.').notes).toEqual(['Falta la coma tras: weiß']);
  });
  it('suggests a grade from the result and how long it took to start typing', () => {
    expect(C.suggestGrade('off', 1000)).toBe(1);
    expect(C.suggestGrade('close', 1000)).toBe(2);
    expect(C.suggestGrade('ok', 2000)).toBe(4);
    expect(C.suggestGrade('ok', 6000)).toBe(3);
    expect(C.suggestGrade('ok', 15000)).toBe(2);
    expect(C.suggestGrade('empty', 1000)).toBe(0);
  });
});

describe('Deutsch route for new cards (newRoute)', () => {
  const decks = [
    { id: 'g', name: 'Goethe A2 · Vocabulario' },
    { id: 'b', name: 'Goethe B1 · Vocabulario' },
    { id: 'c3', name: 'Clase 3 · Verbos con prefijo' },
    { id: 'c4', name: 'Clase 4 · Personas' },
  ];
  const mk = (deckId, backs) => backs.map((back, i) => ({ id: deckId + ':' + i, deckId, front: 'x', back }));

  it('recognises the kind of card from the German side', () => {
    const t = back => C.cardType({ back });
    expect(t('abholen')).toBe('separable');
    expect(t('stattfinden')).toBe('separable');
    expect(t('antworten')).toBe('verbo');
    expect(t('beantworten')).toBe('verbo');
    expect(t('der Anfang')).toBe('sustantivo');
    expect(t('sich freuen auf')).toBe('verbo-prep');
    expect(t('stolz sein auf')).toBe('verbo-prep');
    expect(t('Wovor hast du Angst?')).toBe('frase');
    expect(t('übrigens')).toBe('palabra');
    expect(t('keine Ahnung haben')).toBe('expresion');
  });

  it('mixes decks, never two of a kind in a row and at most one separable every five', () => {
    const cards = [
      ...mk('g', ['abgeben', 'abholen', 'abschließen', 'anbieten', 'anfangen', 'ankommen', 'die Adresse', 'allein', 'das Angebot', 'ändern', 'der Anfang', 'die Angst', 'bald', 'die Bank', 'billig', 'bleiben']),
      ...mk('c3', ['nachfragen', 'nachdenken', 'herstellen', 'beten', 'die Quelle', 'sich befinden', 'verlassen', 'schnell', 'der Tisch', 'umsonst', 'jedoch', 'die Ruhe']),
      ...mk('c4', ['der Wohnort', 'unsichtbar', 'die Spende', 'Geld anlegen', 'das Aussehen', 'die Herkunft', 'ledig', 'faul']),
    ];
    const route = C.newRoute(cards, decks);
    expect(route).toHaveLength(cards.length);
    const types = route.map(C.cardType);
    const firstTwenty = types.slice(0, 20);
    for (let i = 1; i < firstTwenty.length; i++) expect(firstTwenty[i]).not.toBe(firstTwenty[i - 1]);
    const seps = firstTwenty.map((t, i) => t === 'separable' ? i : -1).filter(i => i >= 0);
    for (let i = 1; i < seps.length; i++) expect(seps[i] - seps[i - 1]).toBeGreaterThanOrEqual(5);
    expect(new Set(route.slice(0, 12).map(c => c.deckId)).size).toBe(3);
    // Igual en todos los aparatos.
    expect(C.newRoute(cards.slice().reverse().reverse(), decks).map(c => c.id)).toEqual(route.map(c => c.id));
  });

  it('puts basic levels first and the latest class a little earlier', () => {
    const cards = [...mk('b', ['das Abenteuer', 'der Abfall', 'die Abbildung']), ...mk('g', ['die Adresse', 'der Anfang', 'die Angst'])];
    expect(C.newRoute(cards, decks)[0].deckId).toBe('g');
    expect(C.deckLevel({ name: 'Goethe A1 · Familie' })).toBeLessThan(C.deckLevel({ name: 'Goethe A2 · Vocabulario' }));
    expect(C.deckLevel({ name: 'x', level: 'b1' })).toBe(2);
    const classes = [...mk('c3', ['der Tisch', 'die Bank']), ...mk('c4', ['der Wohnort', 'die Spende'])];
    expect(C.newRoute(classes, decks)[0].deckId).toBe('c4');
  });

  it('continues the alternation from the last new card shown and next() follows the route', () => {
    const cards = mk('g', ['abholen', 'die Adresse']);
    expect(C.newRoute(cards, decks, { recent: ['separable'] })[0].back).toBe('die Adresse');
    const states = new Map(cards.map(c => [c.id, C.fresh()]));
    const route = new Map([[cards[1].id, 0], [cards[0].id, 1]]);
    expect(C.next(cards, states, { route }).card.id).toBe(cards[1].id);
    expect(C.next(cards, states, {}).card.id).toBe(cards[0].id);
  });
});

describe('Deutsch order the sentence', () => {
  it('uses single sentences of 4–11 words, without dialogue, brackets or alternatives', () => {
    expect(C.orderUsable('Ab und zu brauche ich eine Pause.')).toBe(true);
    expect(C.orderUsable('Bis übermorgen!')).toBe(false);
    expect(C.orderUsable('„Ich habe gewonnen!“ – „Tatsächlich?“')).toBe(false);
    expect(C.orderUsable('Ich komme. Du bleibst hier.')).toBe(false);
    expect(C.orderUsable('Ich nehme den Bus / die Bahn heute.')).toBe(false);
    const pool = C.orderPool([{ id: 'a', more: 'Ich stehe jeden Tag früh auf. | Me levanto pronto cada día.\nBis bald! | ¡Hasta pronto!' }]);
    expect(pool.map(x => x.de)).toEqual(['Ich stehe jeden Tag früh auf.']);
  });

  it('splits the words without punctuation and hides the capital of a first word that is not a noun', () => {
    const items = [{ de: 'Als wir ankamen, war das Konzert schon vorbei.' }, { de: 'Trotzdem gehe ich heute ins Kino.' }, { de: 'Das Wetter ist schön, aber kalt.' }, { de: 'Gestern war das Wetter schlecht.' }];
    const sets = C.orderLowerSet(items);
    expect(C.orderItem(items[0].de, sets)).toEqual({ words: ['als', 'wir', 'ankamen', 'war', 'das', 'Konzert', 'schon', 'vorbei'], end: '.' });
    expect(C.orderItem(items[1].de, sets).words[0]).toBe('trotzdem');
    expect(C.orderItem('Wetter ist heute gut, sagt sie.', sets).words[0]).toBe('Wetter');
    expect(C.orderItem('Kannst du mir bitte helfen?', sets)).toMatchObject({ end: '?' });
  });

  it('checks the order: exact, one word out of place, or compare; repeated words are interchangeable', () => {
    const ref = ['trotzdem', 'gehe', 'ich', 'heute', 'ins', 'Kino'];
    expect(C.checkOrder(['Trotzdem', 'gehe', 'ich', 'heute', 'ins', 'Kino'], ref)).toMatchObject({ level: 'ok', exact: true });
    const close = C.checkOrder(['trotzdem', 'ich', 'gehe', 'heute', 'ins', 'Kino'], ref);
    expect(close.level).toBe('close');
    expect(close.answer.filter(x => x.st !== 'ok')).toHaveLength(1);
    expect(C.checkOrder(['ich', 'heute', 'Kino', 'ins', 'gehe', 'trotzdem'], ref).level).toBe('off');
    expect(C.checkOrder(['die', 'Frau', 'sieht', 'die', 'Katze'], ['die', 'Frau', 'sieht', 'die', 'Katze']).level).toBe('ok');
  });

  it('«Mi orden también vale» is kept per sentence and accepted next time', () => {
    const de = 'Ab und zu brauche ich eine Pause.';
    const mine = ['ich', 'brauche', 'ab', 'und', 'zu', 'eine', 'Pause'];
    const card = { acceptOrder: C.addOrderAlt({}, de, mine) };
    expect(card.acceptOrder).toBe(de + ' | ich brauche ab und zu eine Pause');
    expect(C.addOrderAlt(card, de, mine)).toBe(card.acceptOrder);
    const alts = C.orderAlts(card, de);
    expect(C.checkOrder(mine, C.orderItem(de).words, alts)).toMatchObject({ level: 'ok', alt: true });
    expect(C.orderAlts(card, 'Otra frase.')).toEqual([]);
  });

  it('a hint keeps the right beginning and gives the next word', () => {
    const ref = ['ich', 'stehe', 'jeden', 'Tag', 'früh', 'auf'];
    expect(C.orderHint([], ref)).toEqual({ keep: 0, next: 'ich' });
    expect(C.orderHint(['ich', 'stehe', 'auf'], ref)).toEqual({ keep: 2, next: 'jeden' });
    expect(C.orderHint(ref, ref)).toEqual({ keep: 6, next: null });
  });
});

describe('Deutsch article and case', () => {
  const lex = C.caseLexicon([{ front: 'la mesa', back: 'der Tisch' }, { front: 'las mancuernas', back: 'die Hanteln' }], []);
  const gaps = de => (C.caseItem(de, lex) || { gaps: [] }).gaps;
  it('hides articles before a noun and explains the case from the preposition and the verb', () => {
    expect(lex.Tisch).toEqual(['m']);
    expect(lex.Hanteln).toEqual(['pl']);
    const [a] = gaps('Wir fahren mit dem Bus.');
    expect(a).toMatchObject({ kind: 'art', answer: 'dem', options: ['der', 'die', 'das', 'den', 'dem', 'des'] });
    expect(a.reason).toContain('mit → siempre dativo');
    expect(a.reason).toContain('Bus: masculino');
    const legen = gaps('Ich lege das Handy auf den Tisch.');
    expect(legen.map(g => g.answer)).toEqual(['das', 'den']);
    expect(legen[1].reason).toMatch(/auf \+ acusativo: ¿adónde\?.*lege \(legen\)/);
    const liegen = gaps('Das Handy liegt auf dem Tisch.');
    expect(liegen[0].options[0]).toBe('Der');
    expect(liegen[1].reason).toMatch(/auf \+ dativo: ¿dónde\?.*liegt \(liegen\)/);
    expect(gaps('Ich gebe dem Mann das Buch.')[0].reason).toContain('gebe (geben) pide dativo');
  });
  it('asks for the adjective ending after the article, with ein-words and der-words', () => {
    const g = gaps('Ich sehe einen großen Hund.');
    expect(g.map(x => [x.kind, x.answer])).toEqual([['art', 'einen'], ['adj', 'en']]);
    expect(g[0].options).toEqual(['ein', 'eine', 'einen', 'einem', 'einer', 'eines']);
    expect(g[0].reason).toContain('Acusativo');
    expect(g[1]).toMatchObject({ stem: 'groß', options: ['e', 'en', 'er', 'es'] });
    expect(gaps('Das ist ein schönes Haus.')[1].reason).toContain('-es (neutro)');
  });
  it('skips what is not an article: pronouns, relative clauses, verbs and «ein paar»', () => {
    expect(gaps('Das ist gut.')).toEqual([]);
    expect(gaps('Was meinen Sie dazu?')).toEqual([]);
    expect(gaps('Ich muss noch ein paar Dinge erledigen.')).toEqual([]);
    expect(gaps('Der Mann, der Klavier spielt, ist mein Bruder.').map(x => x.answer)).toEqual(['Der', 'mein']);
    expect(C.caseSame('Dem', 'dem')).toBe(true);
  });
  it('builds the pool from your example sentences', () => {
    const cards = [{ id: 'a', front: 'el autobús', back: 'der Bus', more: 'Wir fahren mit dem Bus. | Vamos en autobús.\nBis bald! | ¡Hasta pronto!' }];
    expect(C.casePool(cards).map(x => x.de)).toEqual(['Wir fahren mit dem Bus.']);
  });
});

describe('Deutsch another valid word order (verb second)', () => {
  const ref = 'Morgen habe ich ein Konzert, deshalb übe ich heute.';
  it('accepts the subject first when the card puts the time first, and the other way round', () => {
    const a = C.checkGerman('Ich habe morgen ein Konzert, deshalb übe ich heute.', ref, '');
    expect(a.level).toBe('ok');
    expect(a.v2).toBe(true);
    const b = C.checkGerman('Morgen habe ich ein Konzert, deshalb übe ich heute.', 'Ich habe morgen ein Konzert, deshalb übe ich heute.', '');
    expect(b.level).toBe('ok');
    expect(C.checkGerman('Mit dir gehe ich heute ins Kino.', 'Ich gehe heute mit dir ins Kino.', '').level).toBe('ok');
    expect(C.checkGerman('Aber heute habe ich Zeit.', 'Aber ich habe heute Zeit.', '').level).toBe('ok');
  });
  it('still marks a verb that is no longer second, and keeps the other checks', () => {
    for (const bad of ['Morgen ich habe ein Konzert, deshalb übe ich heute.', 'Ich morgen habe ein Konzert, deshalb übe ich heute.', 'Ich habe morgen ein Konzert, deshalb ich übe heute.'])
      expect(C.checkGerman(bad, ref, '').level).not.toBe('ok');
    expect(C.checkGerman('Mit dir gehe heute ich ins Kino.', 'Ich gehe heute mit dir ins Kino.', '').level).not.toBe('ok');
    expect(C.checkGerman('Weil morgen ich ein Konzert habe.', 'Weil ich morgen ein Konzert habe.', '').level).not.toBe('ok');
    expect(C.checkGerman('Du kommst wann?', 'Wann kommst du?', '').level).not.toBe('ok');
    const caps = C.checkGerman('ich habe Morgen ein konzert, deshalb übe ich heute.', ref, '');
    expect(caps.notes.join(' ')).toMatch(/Konzert/);
    expect(caps.notes.join(' ')).toMatch(/minúscula: morgen/);
    expect(C.checkGerman('Ich habe morgen ein Konzert deshalb übe ich heute.', ref, '').notes.join(' ')).toMatch(/coma/);
  });
  it('the order exercise accepts it too', () => {
    expect(C.checkOrder('ich habe morgen ein Konzert'.split(' '), 'Morgen habe ich ein Konzert'.split(' '), []).level).toBe('ok');
    expect(C.checkOrder('morgen ich habe ein Konzert'.split(' '), 'Morgen habe ich ein Konzert'.split(' '), []).level).not.toBe('ok');
  });
});
