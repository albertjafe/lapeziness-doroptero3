import { test, expect } from '@playwright/test';
import { zipSync } from 'fflate';
import initSqlJs from 'sql.js';

// 29-11-2026: Alemán tipo Anki. Repaso a pantalla completa, mazos, importar
// (.apkg, texto, JSON de clase), y el taxímetro de la hucha por debajo.
const fixture = { obras: [{ id: 'piano', name: 'Bach', movimientos: [] }], eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [] };
const pack = { schema: 'german-study-pack.v1', metadata: { title: 'Clase de prueba' }, cards: [{ type: 'de_es', front: 'der Bahnhof', back: 'la estación', explanation: 'Sustantivo masculino.' }], exercises: [] };

async function prepare(page, data = fixture) {
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline test */' }));
  await page.addInitScript(d => { if (!localStorage.getItem('german_test_seed')) { localStorage.setItem('alberto_piano_v2', JSON.stringify(d)); localStorage.setItem('german_test_seed', '1'); } }, data);
  await page.goto('/');
  await page.waitForFunction(() => window.GermanStudy && window.UpdateSafety && window.DeutschCore);
  await page.evaluate(() => { try { closeModal('modalCloudSync'); } catch (e) {} showView('deutsch'); });
}
async function importFile(page, name, buffer) {
  await page.locator('#view-deutsch [data-dk="import"]').first().click();
  await page.locator('#dkImportFile').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
  await expect(page.locator('#dkImportPreview .dk-preview-card, #dkImportPreview .dk-error')).toBeVisible({ timeout: 15000 });
}
async function importPack(page, data = pack) {
  await importFile(page, 'clase.json', Buffer.from(JSON.stringify(data)));
  await page.locator('[data-dk="import-confirm"]').click();
  await expect(page.locator('#dkSheet')).toBeHidden();
}
async function pasteCards(page, text, deck = 'Vokabeln') {
  await page.locator('#view-deutsch [data-dk="import"]').first().click();
  await page.locator('#dkPaste').fill(text);
  await page.locator('#dkPasteDeck').fill(deck);
  await page.locator('[data-dk="paste-preview"]').click();
  await page.locator('[data-dk="import-confirm"]').click();
  await expect(page.locator('#dkSheet')).toBeHidden();
}
async function openWallet(page) { await page.evaluate(() => openPremios()); return page.locator('#germanSharedGoal'); }
async function createGoal(page, name = 'Kindle', amount = '150', stay = false) {
  const wallet = await openWallet(page);
  await wallet.getByLabel('Objetivo', { exact: true }).fill(name);
  await wallet.getByLabel('Precio (€)', { exact: true }).fill(amount);
  await wallet.getByRole('button', { name: 'Añadir objetivo', exact: true }).click();
  await expect(wallet).toContainText(name);
  if (!stay) await page.evaluate(() => showView('deutsch'));
}
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('alberto_piano_v2')));
const seconds = page => page.evaluate(() => db.germanStudy.sessions.reduce((n, s) => n + s.segments.reduce((m, x) => m + x.seconds, 0), 0));

async function apkg() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('create table col (id integer primary key, crt integer, models text, decks text)');
  db.run('create table notes (id integer primary key, mid integer, flds text, tags text)');
  db.run('create table cards (id integer primary key, nid integer, did integer, ord integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, odue integer, odid integer)');
  const models = { 5: { type: 0, flds: [{ name: 'Front', ord: 0 }, { name: 'Back', ord: 1 }], tmpls: [{ ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}<hr id=answer>{{Back}}' }] } };
  db.run('insert into col values (1, ?, ?, ?)', [Math.floor(Date.now() / 1000) - 86400 * 10, JSON.stringify(models), JSON.stringify({ 9: { name: 'Anki Deutsch::Essen' } })]);
  db.run('insert into notes values (1, 5, ?, "")', ['der Apfel\x1fla manzana']);
  db.run('insert into notes values (2, 5, ?, "")', ['<b>die Birne</b>\x1fla pera<img src=x onerror=alert(1)>']);
  // La manzana ya se repasaba en Anki y vence hoy (día 10 de la colección).
  db.run('insert into cards values (11, 1, 9, 0, 2, 2, 10, 8, 2500, 4, 0, 0, 0)');
  db.run('insert into cards values (12, 2, 9, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0)');
  const bytes = db.export(); db.close();
  return Buffer.from(zipSync({ 'collection.anki2': bytes }));
}

test('review end to end: Anki-like grades, undo, keyboard, and it is saved with the time', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page);
  await pasteCards(page, 'der Hund - el perro\ndie Katze - el gato');
  await expect(page.locator('.dk-hero h2')).toHaveText('2 tarjetas');
  await page.locator('.dk-start').click();
  await expect(page.locator('#dkReview')).toBeVisible();
  await expect(page.locator('.dk-q')).toContainText('der Hund');
  await page.keyboard.press('Space');
  await expect(page.locator('.dk-a')).toContainText('el perro');
  await expect(page.locator('.dk-g3')).toContainText('10 min');
  await expect(page.locator('.dk-g4')).toContainText('4 d');
  await page.locator('.dk-g3').click();
  await expect(page.locator('.dk-q')).toContainText('die Katze');
  // Deshacer vuelve a la tarjeta anterior.
  await page.keyboard.press('z');
  await expect(page.locator('.dk-q')).toContainText('der Hund');
  await page.keyboard.press('Space'); await page.keyboard.press('4');
  await page.keyboard.press('Space'); await page.keyboard.press('1');
  // «Otra vez» vuelve en 1 min: aprender por adelantado la enseña ya.
  await expect(page.locator('.dk-q')).toContainText('die Katze');
  await page.keyboard.press('Space'); await page.keyboard.press('4');
  await expect(page.locator('.dk-done h2')).toHaveText('¡Hecho por ahora!');
  // Nada se ha guardado todavía en disco: es lo que quita el lag.
  expect((await saved(page)).deutschCards?.reviews?.length || 0).toBe(0);
  await page.locator('.dk-done-actions [data-dk="close"]').click();
  await expect(page.locator('#dkReview')).toBeHidden();
  const doc = await saved(page);
  expect(doc.deutschCards.reviews.filter(r => r.c).length).toBe(4);
  expect(doc.deutschCards.reviews.filter(r => r.u).length).toBe(1);
  expect(doc.germanStudy.sessions).toHaveLength(1);
  expect(doc.germanStudy.sessions[0].endedAt).toBeTruthy();
  await expect(page.locator('.dk-hero h2')).toHaveText('Estás al día');
  expect(errors).toEqual([]);
});

test('one example on the card and the rest, with a note, in «Más ejemplos ›»', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page);
  await importPack(page, { schema: 'german-study-pack.v1', metadata: { title: 'Clase 3' }, cards: [
    { type: 'es_de', front: 'acostumbrarse a algo', back: 'sich an etwas gewöhnen', example: 'Ich habe mich an das Wetter gewöhnt.',
      examples: ['Man gewöhnt sich an alles. | Uno se acostumbra a todo.', 'Hast du dich schon an den Lärm gewöhnt? | ¿Ya te has acostumbrado al ruido?'], note: 'an + acusativo. Con pronombre: daran.' },
  ], exercises: [] });
  await page.locator('.dk-start').click();
  await expect(page.locator('.dk-q')).toContainText('acostumbrarse');
  // Antes de dar la vuelta no hay ejemplo (sería la respuesta).
  await expect(page.locator('.dk-ex, .dk-more-ex')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(page.locator('.dk-ex')).toHaveText('Ich habe mich an das Wetter gewöhnt.');
  await expect(page.locator('.dk-flash')).not.toContainText('acusativo');
  await page.locator('.dk-more-ex').click();
  const sheet = page.locator('#dkSheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('#dkSheetTitle')).toHaveText('Más ejemplos');
  await expect(sheet.locator('.dk-exs-note')).toContainText('an + acusativo');
  await expect(sheet.locator('.dk-exs li')).toHaveCount(2);
  await expect(sheet.locator('.dk-exs li').first()).toContainText('Uno se acostumbra a todo.');
  await sheet.locator('[data-dk="sheet-close"]').click();
  await expect(sheet).toBeHidden();
  // La hoja no califica: la tarjeta sigue esperando nota.
  await expect(page.locator('.dk-grades')).toBeVisible();
  // Se edita en la tarjeta: vaciar la nota deja '' y la hoja solo con ejemplos.
  await page.keyboard.press('e');
  await expect(page.locator('#dkCardForm [name="example"]')).toHaveValue('Ich habe mich an das Wetter gewöhnt.');
  await page.locator('#dkCardForm [name="note"]').fill('');
  await page.locator('#dkCardForm [type="submit"]').click();
  await expect.poll(() => page.evaluate(() => db.deutschCards.cards[0].note)).toBe('');
  expect(errors).toEqual([]);
});

test('listen and translate: a random example plays, the typed Spanish is compared and the time counts', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.__spoken = [];
    const fake = { speak: u => window.__spoken.push({ text: u.text, rate: u.rate }), cancel() {}, getVoices: () => [], addEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => fake });
    window.SpeechSynthesisUtterance = function(text) { this.text = text; };
  });
  await prepare(page);
  await importPack(page, { schema: 'german-study-pack.v1', metadata: { title: 'Clase 4' }, cards: [
    { type: 'es_de', front: 'derretir', back: 'schmelzen', example: 'Der Schnee schmilzt.', examples: ['Das Eis schmilzt in der Sonne. | El hielo se derrite al sol.'] },
  ], exercises: [] });
  await page.locator('#view-deutsch [data-dk="listen"]').click();
  const sheet = page.locator('#dkSheet');
  await expect(sheet.locator('#dkSheetTitle')).toHaveText('Escuchar y traducir');
  // Suena al abrir; el texto en alemán no se ve hasta pedirlo o corregir.
  await expect.poll(() => page.evaluate(() => window.__spoken.map(x => x.text))).toEqual(['Das Eis schmilzt in der Sonne.']);
  await expect(sheet.locator('.dk-listen-de')).toHaveCount(0);
  await sheet.locator('[data-dk="listen-slow"]').click();
  await expect.poll(() => page.evaluate(() => window.__spoken.at(-1).rate)).toBe(0.7);
  // Primero lo que se oye, en alemán: Intro pasa a la traducción.
  await expect(sheet.locator('#dkListenHeard')).toBeFocused();
  // Ctrl+Espacio la repite sin salir de la caja (con Mayús, más despacio) y no escribe nada.
  await page.keyboard.press('Control+Space');
  await expect.poll(() => page.evaluate(() => [window.__spoken.length, window.__spoken.at(-1).rate])).toEqual([3, 0.95]);
  await page.keyboard.press('Control+Shift+Space');
  await expect.poll(() => page.evaluate(() => window.__spoken.at(-1).rate)).toBe(0.7);
  await expect(sheet.locator('#dkListenHeard')).toBeFocused();
  await expect(sheet.locator('#dkListenHeard')).toHaveValue('');
  await sheet.locator('#dkListenHeard').fill('Das Eis schmilzt in die sonne');
  await sheet.locator('#dkListenHeard').press('Enter');
  await expect(sheet.locator('#dkListenAnswer')).toBeFocused();
  await expect(sheet.locator('.dk-listen-dict')).toHaveCount(0);
  await sheet.locator('#dkListenAnswer').fill('el hielo se derrite con el sol');
  await sheet.locator('#dkListenAnswer').press('Enter');
  await expect(sheet.locator('.dk-listen-dict')).toContainText('Lo que oíste · Casi');
  await expect(sheet.locator('.dk-listen-dict .dk-verify-notes')).toContainText('Artículo: der Sonne (no die)');
  await expect(sheet.locator('.dk-listen-dict .dk-verify-notes')).toContainText('Sustantivo con mayúscula: Sonne');
  await expect(sheet.locator('.dk-listen-dict .dk-w.is-gender')).toHaveText('die');
  await expect(sheet.locator('.dk-listen-verdict')).toContainText('Bien');
  await expect(sheet.locator('.dk-listen-de')).toHaveText('Das Eis schmilzt in der Sonne.');
  await expect(sheet.locator('.dk-listen-line').last()).toContainText('El hielo se derrite al sol.');
  await expect(sheet.locator('.dk-listen-card')).toContainText('schmelzen');
  await expect(sheet.locator('[data-dk="listen-accept"]')).toHaveCount(0);
  // Otra forma de decirlo: «Mi traducción también vale» la guarda en la tarjeta.
  await sheet.locator('[data-dk="listen-next"]').click();
  await sheet.locator('#dkListenAnswer').fill('el hielo se va con el calor del sol');
  await sheet.locator('#dkListenAnswer').press('Enter');
  await expect(sheet.locator('.dk-listen-verdict')).not.toContainText('Bien');
  await sheet.locator('[data-dk="listen-accept"]').click();
  await expect(sheet.locator('.dk-listen-verdict')).toContainText('Bien');
  await expect(sheet.locator('.dk-listen-line').last()).toContainText('Tu traducción guardada');
  expect(await page.evaluate(() => db.deutschCards.cards.find(c => c.back === 'schmelzen').acceptEs)).toBe('Das Eis schmilzt in der Sonne. | el hielo se va con el calor del sol');
  // «No lo sé» enseña la traducción y propone repetirla más tarde.
  await sheet.locator('[data-dk="listen-next"]').click();
  await sheet.locator('[data-dk="listen-skip"]').click();
  await expect(sheet.locator('.dk-listen-verdict')).toContainText('Sin respuesta');
  await expect(sheet.locator('.dk-listen-dict')).toHaveCount(0);
  await expect(sheet.locator('[data-dk="listen-again"]')).toHaveClass(/dk-primary/);
  await page.waitForTimeout(1300);
  await sheet.locator('[data-dk="sheet-close"]').click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => page.evaluate(() => db.germanStudy.sessions.filter(s => s.mode === 'listen' && s.endedAt).length)).toBe(1);
  expect(await seconds(page)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('«Ya la sé»: a new card leaves the queue from the review, and a deck list strikes known words', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page);
  await pasteCards(page, 'der Hund - el perro\ndie Katze - el gato\ndas Pferd - el caballo', 'Goethe');
  await page.locator('.dk-start').click();
  await expect(page.locator('.dk-q')).toContainText('der Hund');
  // Antes de dar la vuelta no hay botón; después sí (es nueva).
  await expect(page.locator('.dk-know')).toHaveCount(0);
  await page.keyboard.press('Space');
  await page.locator('.dk-know').click();
  await expect(page.locator('.dk-q')).toContainText('die Katze');
  expect(await page.evaluate(() => db.deutschCards.cards.find(c => c.front === 'der Hund').known)).toBeGreaterThan(0);
  // Deshacer la devuelve.
  await page.locator('#dkToast .dk-toast-undo').click();
  expect(await page.evaluate(() => db.deutschCards.cards.find(c => c.front === 'der Hund').known)).toBe(0);
  await page.locator('[data-dk="close"]').first().click();
  // Lista del mazo: tachar dos.
  const deckId = await page.evaluate(() => db.deutschCards.decks.find(x => x.name === 'Goethe').id);
  await page.locator(`[data-dk="deck-menu"][data-id="${deckId}"]`).first().click();
  await page.locator('[data-dk="deck-list"]').click();
  const rows = page.locator('#dkBrowseList .dk-hit-row');
  await expect(rows).toHaveCount(3);
  await rows.filter({ hasText: 'el gato' }).locator('.dk-known-toggle').click();
  await expect(rows.filter({ hasText: 'el gato' })).toHaveClass(/is-known/);
  await expect(rows.filter({ hasText: 'el gato' })).toContainText('Ya la sé');
  // Solo queda el caballo (y el perro, devuelto) en la cola de nuevas.
  expect(await page.evaluate(() => db.deutschCards.cards.filter(c => c.known).map(c => c.front))).toEqual(['die Katze']);
  expect(errors).toEqual([]);
});

test('a discreet × deletes a card from the review, before or after flipping, with undo', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page);
  await pasteCards(page, 'der Hund - el perro\ndie Katze - el gato\ndas Pferd - el caballo', 'Goethe');
  await page.locator('.dk-start').click();
  await expect(page.locator('.dk-q')).toContainText('der Hund');
  // Sin dar la vuelta: tocar la × no da la vuelta, elimina y pasa a la siguiente.
  await page.locator('.dk-flash .dk-del').click();
  await expect(page.locator('.dk-q')).toContainText('die Katze');
  expect(await page.evaluate(() => db.deutschCards.cards.find(c => c.front === 'der Hund').deletedAt)).toBeGreaterThan(0);
  // Deshacer la devuelve y la vuelve a enseñar.
  await page.locator('#dkToast .dk-toast-undo').click();
  await expect(page.locator('.dk-q')).toContainText('der Hund');
  expect(await page.evaluate(() => db.deutschCards.cards.find(c => c.front === 'der Hund').deletedAt)).toBe(0);
  // Después de dar la vuelta también está.
  await page.keyboard.press('Space');
  await expect(page.locator('#dkAnswer')).toContainText('el perro');
  await page.locator('.dk-flash .dk-del').click();
  await expect(page.locator('.dk-q')).toContainText('die Katze');
  expect(await page.evaluate(() => db.deutschCards.cards.filter(c => !c.deletedAt).map(c => c.front))).toEqual(['die Katze', 'das Pferd']);
  // El registro se queda (con su fecha de borrado): nunca se quita.
  expect(await page.evaluate(() => db.deutschCards.cards.length)).toBe(3);
  expect(errors).toEqual([]);
});

test('sentence cards get a box to type the German; the check flags a noun without capital and the order', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page);
  await pasteCards(page, 'Sé que tienes poco tiempo. (dass) - Ich weiß, dass du wenig Zeit hast.\nderretir - schmelzen', 'Satzbau');
  await page.locator('.dk-start').click();
  await expect(page.locator('.dk-q')).toContainText('Sé que tienes poco tiempo');
  // La caja tiene el foco: escribir (con espacios) no da la vuelta ni puntúa.
  const box = page.locator('#dkType');
  await expect(box).toBeFocused();
  await page.keyboard.type('Ich weiß, dass du hast wenig zeit.');
  await expect(page.locator('#dkAnswer')).toHaveCount(0);
  await page.keyboard.press('Enter');
  const check = page.locator('.dk-verify');
  await expect(check).toContainText('Casi');
  await expect(check).toContainText('Sustantivo con mayúscula: Zeit');
  await expect(check).toContainText('En otro sitio: hast');
  await expect(page.locator('#dkAnswer')).toContainText('Ich weiß, dass du wenig Zeit hast.');
  // «Mi respuesta también vale» la guarda en la tarjeta.
  await check.locator('[data-dk="accept-typed"]').click();
  expect(await page.evaluate(() => db.deutschCards.cards.find(c => c.front.startsWith('Sé que')).accept)).toBe('Ich weiß, dass du hast wenig zeit.');
  await expect(page.locator('.dk-verify')).toContainText('Bien');
  // Puntuar sigue igual; la tarjeta de vocabulario no lleva caja.
  await page.keyboard.press('3');
  await expect(page.locator('.dk-q')).toContainText('derretir');
  await expect(page.locator('#dkType')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('optional mode: a discreet box on every card, strict with the gender, with a suggested grade he confirms', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page);
  await pasteCards(page, 'la expresión - der Ausdruck\nel perro - der Hund\nla casa - das Haus', 'Vokabeln');
  await page.locator('.dk-start').click();
  await expect(page.locator('.dk-q')).toContainText('la expresión');
  // Apagado por defecto: el modo normal de siempre.
  await expect(page.locator('#dkType')).toHaveCount(0);
  await page.locator('[data-dk="toggle-type"]').click();
  expect(await page.evaluate(() => db.deutschCards.settings.typeAll)).toBe(1);
  const box = page.locator('#dkType.is-word');
  await expect(box).toBeFocused();
  await page.keyboard.type('die Ausdruck');
  await page.keyboard.press('Enter');
  const check = page.locator('.dk-verify');
  await expect(check).toContainText('Compara');
  await expect(check).toContainText('Género: der Ausdruck (no die)');
  // Sugerida, nunca aplicada sola: Intro la confirma.
  await expect(page.locator('.dk-g1')).toHaveClass(/is-suggested/);
  await expect(page.locator('.dk-g1')).toHaveClass(/is-picked/);
  await page.keyboard.press('Enter');
  await expect(page.locator('.dk-q')).toContainText('el perro');
  await page.keyboard.type('Der Hund.');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dk-verify')).toContainText('Bien');
  await expect(page.locator('.dk-g.is-suggested')).toHaveCount(1);
  await page.keyboard.press('3');
  // En blanco: solo mirar, sin comprobación ni sugerencia.
  await expect(page.locator('.dk-q')).toContainText('la casa');
  await page.keyboard.press('Enter');
  await expect(page.locator('#dkAnswer')).toContainText('das Haus');
  await expect(page.locator('.dk-verify')).toHaveCount(0);
  await expect(page.locator('.dk-g.is-suggested')).toHaveCount(0);
  // Sin sugerencia, la elegida es Bien; ← → la mueven (sin pasarse de los extremos).
  await expect(page.locator('.dk-g.is-picked')).toHaveCount(1);
  await expect(page.locator('.dk-g3')).toHaveClass(/is-picked/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.dk-g4')).toHaveClass(/is-picked/);
  await expect(page.locator('.dk-g.is-picked')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.dk-g1')).toHaveClass(/is-picked/);
  expect(errors).toEqual([]);
});

test('«Estudiar un poco más» stays available in Alemán and Hoy after saying no at the end', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 1366, height: 860 });
  await prepare(page);
  await pasteCards(page, 'der Hund - el perro\ndie Katze - el gato\ndas Haus - la casa');
  // Límite de 1 nueva al día: se aprende una y al terminar se dice «Terminar» (no a «Aprender más»).
  await page.locator('#view-deutsch [data-dk="settings"]').click();
  await page.locator('#dkSettingsForm [name="newPerDay"]').fill('1');
  await page.locator('#dkSettingsForm [type="submit"]').click();
  await expect(page.locator('#view-deutsch .dk-hero h2')).toHaveText('1 tarjeta');
  await page.locator('.dk-start').click();
  await page.locator('.dk-show').click();
  await page.keyboard.press('4');
  await expect(page.locator('.dk-done')).toBeVisible();
  await expect(page.locator('[data-dk="more-new"]')).toHaveText('Aprender 2 nuevas más');
  await page.locator('.dk-done-actions .dk-primary').click();
  await expect(page.locator('#dkReview')).toBeHidden();
  // Cambio de idea: Alemán lo sigue ofreciendo…
  const more = page.locator('#view-deutsch [data-dk="study-more"]');
  await expect(more).toHaveText('Estudiar un poco más · 2 nuevas');
  // …y también Hoy.
  await page.evaluate(() => showView('session'));
  await expect(page.locator('#mv2Hoy .dk-hoy .dk-hoy-go')).toHaveText('Estudiar más');
  await page.locator('#mv2Hoy .dk-hoy-main').click();
  await expect(page.locator('#dkReview')).toBeVisible();
  await expect(page.locator('.dk-q')).toBeVisible();
  expect(await page.evaluate(() => GermanStudy._debug.store().settings.extraNew.n)).toBe(10);
  expect(errors).toEqual([]);
});

test('imports an Anki .apkg in the browser, keeps its progress and drops HTML', async ({ page }) => {
  await prepare(page);
  await importFile(page, 'deutsch.apkg', await apkg());
  await expect(page.locator('#dkImportPreview')).toContainText('2 tarjetas nuevas');
  await expect(page.locator('#dkImportPreview')).toContainText('Se conserva tu progreso de Anki en 1 tarjeta');
  await page.locator('[data-dk="import-confirm"]').click();
  await expect(page.locator('#dkSheet')).toBeHidden();
  await expect(page.locator('.dk-deck-name')).toHaveText(['Anki Deutsch', 'Essen']);
  expect(await page.locator('img').evaluateAll(list => list.filter(i => i.getAttribute('src') === 'x').length)).toBe(0);
  const cards = await page.evaluate(() => db.deutschCards.cards.map(c => ({ id: c.id, front: c.front, back: c.back, seed: !!c.seed })));
  expect(cards).toEqual([{ id: 'a11', front: 'der Apfel', back: 'la manzana', seed: true }, { id: 'a12', front: 'die Birne', back: 'la pera', seed: false }]);
  // Repaso de Anki (verde) y una nueva (azul).
  await expect(page.locator('.dk-hero .dk-counts .n')).toHaveText('1');
  await expect(page.locator('.dk-hero .dk-counts .r')).toHaveText('1');
  // Importar otra vez no duplica.
  await importFile(page, 'deutsch.apkg', await apkg());
  await expect(page.locator('[data-dk="import-confirm"]')).toBeDisabled();
});

test('old class packs become decks; duplicates are detected and imported HTML is inert', async ({ page }) => {
  await prepare(page, { ...fixture, germanStudy: { version: 1, materials: [{ id: 'pack-old', importHash: 'old', metadata: { title: 'Clase 1' }, cards: [{ id: 'old:c:0', type: 'de_es', front: 'der Zug', back: 'el tren' }], exercises: [] }], reviews: [{ id: 'rv1', cardId: 'old:c:0', at: new Date(Date.now() - 3 * 86400000).toISOString(), grade: 'easy' }], sessions: [], goals: [], ledger: [] } });
  await expect(page.locator('.dk-deck-name')).toHaveText(['Clase 1']);
  expect(await page.evaluate(() => db.deutschCards.reviews)).toEqual([expect.objectContaining({ id: 'rv1', c: 'old:c:0', g: 4 })]);
  await importPack(page);
  await importFile(page, 'clase.json', Buffer.from(JSON.stringify(pack, null, 2)));
  await expect(page.locator('#dkImportPreview')).toContainText('1 ya estaba');
  await page.locator('[data-dk="sheet-close"]').click();
  await importFile(page, 'mal.json', Buffer.from('{"cards": 3'));
  await expect(page.locator('#dkImportPreview .dk-error')).toContainText('JSON inválido');
  await page.locator('[data-dk="sheet-close"]').click();
  await importPack(page, { ...pack, metadata: { title: '<img src=x onerror=alert(1)>Hack' }, cards: [{ front: '<script>alert(1)</script>Wort', back: 'palabra' }] });
  expect(await page.locator('#view-deutsch img, #dkSheet img').count()).toBe(0);
  await expect(page.locator('.dk-deck-name').last()).toHaveText('Hack');
});

test('add, edit, suspend and search cards; reverse cards are created too', async ({ page }) => {
  await prepare(page);
  await page.locator('#view-deutsch [data-dk="add"]').click();
  await page.locator('#dkCardForm [name="newDeck"]').fill('Verben');
  await page.locator('#dkCardForm [name="front"]').fill('laufen');
  await page.locator('#dkCardForm [name="back"]').fill('correr');
  await page.locator('#dkCardForm [name="reverse"]').check();
  await page.locator('#dkCardForm [type="submit"]').click();
  await expect(page.locator('#dkCardForm [name="front"]')).toHaveValue('');
  await page.locator('[data-dk="sheet-close"]').click();
  expect(await page.evaluate(() => db.deutschCards.cards.map(c => c.front + '→' + c.back))).toEqual(['laufen→correr', 'correr→laufen']);
  await page.locator('#view-deutsch [data-dk="browse"]').click();
  await page.locator('#dkSearch').fill('corr');
  await expect(page.locator('.dk-hit')).toHaveCount(2);
  await page.locator('.dk-hit').first().click();
  await page.locator('#dkCardForm [name="back"]').fill('correr, ir a pie');
  await page.locator('#dkCardForm [type="submit"]').click();
  expect(await page.evaluate(() => db.deutschCards.cards[0].back)).toBe('correr, ir a pie');
  await page.locator('#view-deutsch [data-dk="review"]').first().click();
  await page.locator('[data-dk="edit-current"]').click();
  await page.locator('[data-dk="card-suspend"]').click();
  await expect(page.locator('.dk-q')).toHaveCount(1);
  await page.locator('[data-dk="close"]').first().click();
  await expect(page.locator('.dk-hero h2')).toHaveText('1 tarjeta');
});

test('qualifies at 15:00 and stops counting when the review closes', async ({ page }) => {
  await prepare(page); await pasteCards(page, 'der Hund - el perro'); await createGoal(page);
  await page.clock.install();
  await page.locator('.dk-start').click();
  await expect.poll(() => page.evaluate(() => !!db.germanStudy.sessions[0])).toBe(true);
  await page.evaluate(() => { const s = db.germanStudy.sessions[0], day = GermanRewards.dayKey(); s.segments = [{ id: day, day, seconds: 899 }]; });
  await page.locator('.dk-show').click();
  await page.clock.runFor(2000);
  await expect(page.locator('#dkToast')).toContainText('Día conseguido');
  expect(await page.evaluate(() => db.germanStudy.ledger.reduce((n, e) => n + e.finalReward, 0))).toBeGreaterThanOrEqual(1);
  await page.locator('[data-dk="close"]').first().click();
  expect(await page.evaluate(() => db.germanStudy.sessions[0].endedAt)).toBeTruthy();
  const before = await seconds(page);
  await page.clock.fastForward(3600000);
  expect(await seconds(page)).toBe(before);
});

test('a second tab can review but does not count the time twice', async ({ page, context }) => {
  await prepare(page); await pasteCards(page, 'der Hund - el perro');
  await page.locator('.dk-start').click();
  await expect.poll(() => page.evaluate(() => db.germanStudy.sessions.length)).toBe(1);
  const other = await context.newPage(); await prepare(other);
  await other.locator('.dk-start').click();
  await expect(other.locator('#dkToast')).toContainText('otra pestaña');
  expect(await other.evaluate(() => db.germanStudy.sessions.filter(s => !s.endedAt).length)).toBe(0);
  await other.close();
});

test('the iPhone Hoy card goes straight into the review and everything fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page); await pasteCards(page, 'der Hund - el perro\ndie Katze - el gato');
  await page.evaluate(() => showView('session'));
  const card = page.locator('.dk-hoy');
  if (await card.count()) {
    await expect(card).toContainText('2 tarjetas');
    // Solo «Escuchar paseando» y «Mazos ›» (v590): sin ellos no se llegaba al menú.
    await expect(card.locator('.dk-hoy-more button:visible')).toHaveText(['Escuchar paseando', 'Mazos ›']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await card.getByText('Mazos ›').click();
    await expect(page.locator('.dk-walk-entry')).toBeVisible();
    await page.evaluate(() => showView('session'));
    await card.getByText('Escuchar paseando').click();
    await expect(page.locator('#dkSheet')).toContainText('Escuchar paseando');
    await page.locator('#dkSheet [data-dk="sheet-close"]').first().click();
    await expect(page.locator('#dkSheet')).toBeHidden();
    await page.evaluate(() => showView('session')); // la hoja se abre sobre la pantalla de Alemán
    await card.locator('.dk-hoy-main').click();
  } else await page.evaluate(() => GermanStudy.review());
  await expect(page.locator('#dkReview')).toBeVisible();
  await page.locator('.dk-show').click();
  for (const g of ['.dk-g1', '.dk-g2', '.dk-g3', '.dk-g4']) await expect(page.locator(g)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('pending reviews are saved before a cloud sync and when the app hides', async ({ page }) => {
  await prepare(page); await pasteCards(page, 'der Hund - el perro');
  await page.locator('.dk-start').click();
  await page.locator('.dk-show').click(); await page.locator('.dk-g3').click();
  expect(await page.evaluate(() => GermanStudy._debug.isDirty())).toBe(true);
  await page.evaluate(() => flushSaveDataSoon());
  expect((await saved(page)).deutschCards.reviews).toHaveLength(1);
});

test('a completed goal can be redeemed and a new goal preserves reviews and history', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await prepare(page); await pasteCards(page, 'der Hund - el perro'); await createGoal(page, 'Libro', '0.50');
  await page.locator('.dk-start').click();
  await page.locator('.dk-show').click(); await page.locator('.dk-g3').click();
  await expect.poll(() => page.evaluate(() => !!db.germanStudy.sessions[0])).toBe(true);
  await page.evaluate(() => { const s = db.germanStudy.sessions[0], day = GermanRewards.dayKey(); s.segments = [{ id: day, day, seconds: 900 }]; });
  await page.locator('[data-dk="close"]').first().click();
  const wallet = await openWallet(page);
  await wallet.getByRole('button', { name: 'Canjear · comprado', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(db.germanStudy.goals[0].archivedAt))).toBe(true);
  await wallet.getByRole('button', { name: /Añadir/ }).first().click();
  await createGoal(page, 'Kindle', '150', true);
  expect(await page.evaluate(() => ({ goals: db.germanStudy.goals.length, reviews: db.deutschCards.reviews.length, sessions: db.germanStudy.sessions.length }))).toEqual({ goals: 2, reviews: 1, sessions: 1 });
});

test('shared economic goal can be edited and deleted without deleting session evidence', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await prepare(page); await createGoal(page, 'Kindle', '150', true);
  const wallet = page.locator('#germanSharedGoal');
  await wallet.getByRole('button', { name: 'Editar', exact: true }).click();
  await wallet.getByLabel('Objetivo', { exact: true }).fill('E-reader');
  await wallet.getByLabel('Precio (€)', { exact: true }).fill('249.99');
  await wallet.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(wallet).toContainText('E-reader');
  expect(await page.evaluate(() => db.germanStudy.goals[0])).toMatchObject({ name: 'E-reader', amount: 249.99 });
  await page.evaluate(() => {
    const goalId = db.germanStudy.goals[0].id, now = new Date().toISOString();
    db.pianoRewards = { version: 1, sessions: [{ id: 'kept-piano-session', goalId, startedAt: now, endedAt: now, date: PianoRewards.dayKey(), seconds: 1800, policyVersion: 2 }] };
    saveData();
  });
  await wallet.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(db.germanStudy.goals[0].deletedAt))).toBe(true);
  const result = await page.evaluate(() => db.pianoRewards.sessions);
  expect(result).toHaveLength(1);
  expect(result[0].id).toBe('kept-piano-session');
});

test('free study uses the same taximeter and reloads paused without counting closed time', async ({ page }) => {
  await prepare(page); await createGoal(page);
  await page.clock.install();
  await page.locator('#view-deutsch [data-dk="free"]').click();
  await expect(page.locator('.dk-free h2')).toHaveText('Contando tiempo');
  await page.evaluate(() => showView('session'));
  await page.clock.runFor(301000);
  expect(await page.evaluate(() => db.germanStudy.sessions[0].status)).toBe('running');
  // El contador de cada segundo corre en tiempo real: se le da un momento.
  await expect.poll(() => seconds(page), { timeout: 15000 }).toBeGreaterThan(0);
  await page.evaluate(() => showView('deutsch'));
  await page.locator('[data-dk="free-pause"]').click();
  await page.reload(); await page.waitForFunction(() => window.GermanStudy);
  await page.evaluate(() => showView('deutsch'));
  await expect(page.locator('.dk-free h2')).toHaveText('En pausa');
  const before = await seconds(page);
  await page.waitForTimeout(1500);
  expect(await seconds(page)).toBe(before);
  await page.locator('[data-dk="free-finish"]').click();
  expect(await page.evaluate(() => db.germanStudy.sessions[0].endedAt)).toBeTruthy();
});

test.describe('Deutsch installed PWA', () => {
  test.use({ serviceWorkers: 'allow' });
  test('studies offline and keeps the reviews after a reload', async ({ page, context }) => {
    test.setTimeout(60000);
    await prepare(page); await pasteCards(page, 'der Hund - el perro');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; }); await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.GermanStudy && window.DeutschCore);
    await page.evaluate(() => showView('deutsch'));
    await page.locator('.dk-start').click();
    await page.locator('.dk-show').click(); await page.locator('.dk-g3').click();
    await page.locator('[data-dk="close"]').first().click();
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.GermanStudy);
    expect(await page.evaluate(() => db.deutschCards.reviews.length)).toBe(1);
  });
});

test('review: typing a sentence is not interrupted by the cloud sync saving the whole document', async ({ page }) => {
  // La sincronización (cada 30 s) guardaba antes el alemán pendiente, el
  // documento entero, en medio de la frase: tirones al escribir.
  await page.clock.install();
  await prepare(page);
  await pasteCards(page, 'Voy a casa. - Ich gehe nach Hause.', 'Satzbau');
  await page.clock.runFor(2000);
  await page.locator('.dk-start').click();
  const box = page.locator('#dkType');
  await expect(box).toBeFocused();
  await page.clock.runFor(3000);
  await page.evaluate(() => { window.__saves = 0; const orig = window.saveData; window.saveData = function() { window.__saves++; return orig.apply(this, arguments); }; });
  for (let i = 0; i < 4; i++) { await box.press('a'); await page.clock.runFor(5000); await page.evaluate(() => flushSaveDataSoon()); }
  expect(await page.evaluate(() => window.__saves)).toBe(0);
  expect(await page.evaluate(() => GermanStudy.typingDelay())).toBeGreaterThan(0);
  // Al comprobar (Intro) la caja suelta el foco y ya se puede guardar.
  await box.press('Enter');
  await expect(page.locator('.dk-verify')).toBeVisible();
  expect(await page.evaluate(() => GermanStudy.typingDelay())).toBe(0);
  await page.evaluate(() => flushSaveDataSoon());
  expect(await page.evaluate(() => window.__saves)).toBeGreaterThan(0);
});

test('listening: typing is not interrupted by saving the whole document every 30 s', async ({ page }) => {
  // El documento real pesa ~6 MB y cada guardado congela ~0,5 s: mientras se
  // escribe en «Escuchar y traducir» no se guarda; al cerrar, sí.
  await page.clock.install();
  await page.addInitScript(() => {
    const fake = { speak() {}, cancel() {}, getVoices: () => [], addEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => fake });
    window.SpeechSynthesisUtterance = function(text) { this.text = text; };
  });
  await prepare(page);
  await importPack(page, { schema: 'german-study-pack.v1', metadata: { title: 'Clase 4' }, cards: [
    { type: 'es_de', front: 'derretir', back: 'schmelzen', example: 'Der Schnee schmilzt.', examples: ['Das Eis schmilzt in der Sonne. | El hielo se derrite al sol.'] },
  ], exercises: [] });
  await page.clock.runFor(2000);
  await page.locator('#view-deutsch [data-dk="listen"]').click();
  await page.evaluate(() => { window.__saves = 0; const orig = window.saveData; window.saveData = function() { window.__saves++; return orig.apply(this, arguments); }; });
  for (let i = 0; i < 12; i++) { await page.locator('#dkListenHeard').press('a'); await page.clock.runFor(10000); }
  expect(await page.evaluate(() => window.__saves)).toBe(0);
  expect(await page.evaluate(() => GermanStudy.typingDelay())).toBeGreaterThan(0);
  await page.locator('[data-dk="sheet-close"]').click();
  await expect.poll(() => page.evaluate(() => window.__saves)).toBeGreaterThan(0);
});

// 15-12-2026: mando tipo Xbox (Gamepad API). Se simula un mando «standard».
test('gamepad: the D-pad moves the focus, A presses; in the review each face button is a grade and any of them flips', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.addInitScript(() => {
    const pad = { id: 'Xbox test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad;
    navigator.getGamepads = () => [pad];
    Document.prototype.hasFocus = () => true;
  });
  await prepare(page);
  await pasteCards(page, 'der Hund - el perro\ndie Katze - el gato\ndas Haus - la casa');
  const tap = async i => {
    await page.evaluate(i => { window.__pad.buttons[i] = { pressed: true, value: 1 }; }, i);
    await page.waitForTimeout(80);
    await page.evaluate(i => { window.__pad.buttons[i] = { pressed: false, value: 0 }; }, i);
    await page.waitForTimeout(80);
  };
  await page.evaluate(() => window.dispatchEvent(new Event('gamepadconnected')));
  const A = 0, B = 1, X = 2, Y = 3, LB = 4, VIEW = 8, DOWN = 13, LEFT = 14, RIGHT = 15, UP = 12;
  await page.locator('.dk-start').focus();
  await tap(DOWN);
  await expect(page.locator('.dk-start')).not.toBeFocused();
  await expect(page.locator('html')).toHaveClass(/pad-on/);
  await tap(UP);
  await expect(page.locator('.dk-start')).toBeFocused();
  await tap(A);
  await expect(page.locator('#dkReview')).toBeVisible();
  await expect(page.locator('.dk-q')).toContainText('der Hund');
  const lastGrade = () => page.evaluate(() => db.deutschCards.reviews.at(-1).g);
  // Sin girar, X da la vuelta (no califica); X otra vez = Difícil.
  await tap(X);
  await expect(page.locator('.dk-a')).toContainText('el perro');
  await tap(X);
  await expect(page.locator('.dk-q')).toContainText('die Katze');
  expect(await lastGrade()).toBe(2);
  // A gira y la siguiente A pasa a la tarjeta siguiente sin perder pulsaciones.
  await tap(A);
  await expect(page.locator('.dk-a')).toContainText('el gato');
  // ← → mueven la recuadrada y A la confirma.
  await expect(page.locator('.dk-g3')).toHaveClass(/is-picked/);
  await tap(RIGHT);
  await expect(page.locator('.dk-g4')).toHaveClass(/is-picked/);
  await tap(LEFT); await tap(LEFT);
  await expect(page.locator('.dk-g2')).toHaveClass(/is-picked/);
  await tap(A);
  expect(await lastGrade()).toBe(2);
  await expect(page.locator('.dk-q')).toContainText('das Haus');
  await tap(A);
  await tap(B);
  expect(await lastGrade()).toBe(4);
  // LB deshace.
  await tap(LB);
  await expect(page.locator('.dk-q')).toContainText('das Haus');
  await tap(A);
  await tap(Y);
  expect(await lastGrade()).toBe(1);
  // Mientras se repasa con el mando no se guarda ni sincroniza el documento entero (bloquea y se perderían pulsaciones).
  expect(await page.evaluate(() => GermanStudy.typingDelay())).toBeGreaterThan(0);
  // View cierra el repaso.
  await tap(VIEW);
  await expect(page.locator('#dkReview')).toBeHidden();
  // En una hoja, B la cierra.
  await page.locator('#view-deutsch [data-dk="settings"]').click();
  await expect(page.locator('#dkSheet')).toBeVisible();
  await tap(B);
  await expect(page.locator('#dkSheet')).toBeHidden();
  expect(errors).toEqual([]);
});

test('order the sentence: shuffled words from your examples, placed by mouse, keyboard or gamepad, with hint and «Mi orden también vale»', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.addInitScript(() => {
    window.__spoken = [];
    const fake = { speak: u => window.__spoken.push(u.text), cancel() {}, getVoices: () => [], addEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => fake });
    window.SpeechSynthesisUtterance = function(text) { this.text = text; };
    const pad = { id: 'Xbox test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad;
    navigator.getGamepads = () => [pad];
    Document.prototype.hasFocus = () => true;
  });
  await prepare(page);
  await importPack(page, { schema: 'german-study-pack.v1', metadata: { title: 'Clase 5' }, cards: [
    { type: 'es_de', front: 'aun así', back: 'trotzdem', example: 'Ich bin müde. Trotzdem lerne ich.', examples: ['Trotzdem gehe ich heute ins Kino. | Aun así hoy voy al cine.', 'Bis bald! | ¡Hasta pronto!'] },
  ], exercises: [] });
  await page.locator('#view-deutsch [data-dk="order"]').click();
  const sheet = page.locator('#dkSheet');
  await expect(sheet.locator('#dkSheetTitle')).toHaveText('Ordenar la frase');
  await expect(sheet.locator('.dk-ord-es')).toHaveText('Aun así hoy voy al cine.');
  const pool = sheet.locator('.dk-ord-pool .dk-ord-chip');
  // La primera palabra sale en minúscula (no delata el principio) y nada suena todavía.
  await expect(pool).toHaveCount(6);
  expect((await pool.allTextContents()).sort()).toEqual(['Kino', 'gehe', 'heute', 'ich', 'ins', 'trotzdem']);
  expect(await page.evaluate(() => window.__spoken.length)).toBe(0);
  await expect(sheet.locator('[data-dk="order-check"]')).toBeDisabled();
  const line = sheet.locator('.dk-ord-line .dk-ord-chip');
  // Ratón: tocar coloca; tocar una colocada la devuelve.
  await pool.filter({ hasText: 'trotzdem' }).click();
  await pool.filter({ hasText: /^ich$/ }).click();
  await expect(line).toHaveText(['trotzdem', 'ich']);
  await line.nth(1).click();
  await expect(line).toHaveText(['trotzdem']);
  // Teclado: las primeras letras colocan la palabra; «i» es ambigua (ich / ins) y se marca.
  await page.keyboard.press('g');
  await expect(line).toHaveText(['trotzdem', 'gehe']);
  await page.keyboard.press('i');
  await expect(sheet.locator('.dk-ord-chip.is-match')).toHaveCount(2);
  await page.keyboard.press('c');
  await expect(line).toHaveText(['trotzdem', 'gehe', 'ich']);
  await page.keyboard.press('i'); await page.keyboard.press('n');
  await expect(line).toHaveText(['trotzdem', 'gehe', 'ich', 'ins']);
  // ⌫ quita la última; la pista conserva el principio correcto y pone la siguiente.
  await page.keyboard.press('Backspace');
  await sheet.locator('[data-dk="order-hint"]').click();
  await expect(line).toHaveText(['trotzdem', 'gehe', 'ich', 'heute']);
  await page.keyboard.press('k'); await page.keyboard.press('i');
  await expect(line).toHaveText(['trotzdem', 'gehe', 'ich', 'heute', 'Kino', 'ins']);
  await expect(sheet.locator('.dk-ord-end')).toHaveText('.');
  await page.keyboard.press('Enter');
  await expect(sheet.locator('.dk-listen-verdict')).toContainText('Casi');
  await expect(sheet.locator('.dk-w.is-order')).toHaveCount(1);
  await expect(sheet.locator('.dk-ord-de')).toContainText('Trotzdem gehe ich heute ins Kino.');
  await expect.poll(() => page.evaluate(() => window.__spoken.at(-1))).toBe('Trotzdem gehe ich heute ins Kino.');
  // «Mi orden también vale» lo guarda en la tarjeta.
  await sheet.locator('[data-dk="order-accept"]').click();
  await expect(sheet.locator('.dk-listen-verdict')).toContainText('Bien');
  expect(await page.evaluate(() => db.deutschCards.cards.find(c => c.back === 'trotzdem').acceptOrder)).toBe('Trotzdem gehe ich heute ins Kino. | trotzdem gehe ich heute Kino ins');
  await expect(sheet.locator('[data-dk="order-next"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(line).toHaveCount(0);
  // Mando: la cruceta mueve el foco por las palabras, A coloca, LB quita, X pista, Y vacía.
  const tap = async i => {
    await page.evaluate(i => { window.__pad.buttons[i] = { pressed: true, value: 1 }; }, i);
    await page.waitForTimeout(80);
    await page.evaluate(i => { window.__pad.buttons[i] = { pressed: false, value: 0 }; }, i);
    await page.waitForTimeout(80);
  };
  await page.evaluate(() => window.dispatchEvent(new Event('gamepadconnected')));
  const A = 0, B = 1, X = 2, Y = 3, LB = 4, RIGHT = 15;
  await pool.first().focus();
  const second = await pool.nth(1).textContent();
  await tap(RIGHT);
  await tap(A);
  await expect(line).toHaveText([second]);
  // El foco se queda en el mismo hueco (la palabra que ahora ocupa ese sitio).
  await expect(pool.nth(1)).toBeFocused();
  await tap(LB);
  await expect(line).toHaveCount(0);
  for (let i = 0; i < 6; i++) await tap(X);
  await expect(line).toHaveText(['trotzdem', 'gehe', 'ich', 'heute', 'ins', 'Kino']);
  await expect(sheet.locator('[data-dk="order-check"]')).toBeFocused();
  await tap(A);
  await expect(sheet.locator('.dk-listen-verdict')).toContainText('Bien');
  await tap(Y);
  await expect(line).toHaveCount(0);
  await tap(X);
  await tap(Y);
  await expect(line).toHaveCount(0);
  await tap(B);
  await expect(sheet).toBeHidden();
  await expect.poll(() => page.evaluate(() => db.germanStudy.sessions.filter(s => s.mode === 'order' && s.endedAt).length)).toBe(1);
  expect(errors).toEqual([]);
});

test('article and case: gaps in your sentences, the reason for each, by mouse, keyboard or gamepad', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.addInitScript(() => {
    window.__spoken = [];
    const fake = { speak: u => window.__spoken.push(u.text), cancel() {}, getVoices: () => [], addEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => fake });
    window.SpeechSynthesisUtterance = function(text) { this.text = text; };
    const pad = { id: 'Xbox test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad;
    navigator.getGamepads = () => [pad];
    Document.prototype.hasFocus = () => true;
  });
  await prepare(page);
  await importPack(page, { schema: 'german-study-pack.v1', metadata: { title: 'Clase 5' }, cards: [
    { type: 'es_de', front: 'la mesa', back: 'der Tisch', example: 'Der Tisch ist neu.', examples: ['Ich lege das Handy auf den Tisch. | Pongo el móvil en la mesa.'] },
  ], exercises: [] });
  await page.locator('#view-deutsch [data-dk="cases"]').click();
  const sheet = page.locator('#dkSheet');
  await expect(sheet.locator('#dkSheetTitle')).toHaveText('El artículo y el caso');
  await expect(sheet.locator('.dk-ord-es')).toHaveText('Pongo el móvil en la mesa.');
  await expect(sheet.locator('.dk-case-gap.is-active')).toHaveCount(1);
  await expect(sheet.locator('.dk-case-gap.is-todo')).toHaveCount(1);
  const opts = sheet.locator('.dk-case-opt');
  await expect(opts).toHaveCount(6);
  // Ratón: das bien.
  await opts.filter({ hasText: /^das/ }).click();
  await expect(sheet.locator('.dk-case-gap.is-ok')).toHaveText('das');
  // Teclado: 5 = dem (mal); se ve la buena y el porqué.
  await page.keyboard.press('5');
  await expect(sheet.locator('.dk-case-gap.is-wrong')).toContainText('den');
  await expect(sheet.locator('.dk-case-why li.is-wrong')).toContainText('auf + acusativo: ¿adónde?');
  await expect(sheet.locator('.dk-case-why li.is-wrong')).toContainText('lege (legen)');
  await expect(sheet.locator('.dk-case-why li.is-wrong small')).toHaveText('(no dem)');
  await expect.poll(() => page.evaluate(() => window.__spoken.at(-1))).toBe('Ich lege das Handy auf den Tisch.');
  await expect(sheet.locator('[data-dk="case-next"]')).toBeFocused();
  await page.keyboard.press('Enter');
  // Mando: cruceta + A eligen; Y deja la frase para más tarde; View cierra.
  const tap = async i => {
    await page.evaluate(i => { window.__pad.buttons[i] = { pressed: true, value: 1 }; }, i);
    await page.waitForTimeout(80);
    await page.evaluate(i => { window.__pad.buttons[i] = { pressed: false, value: 0 }; }, i);
    await page.waitForTimeout(80);
  };
  await page.evaluate(() => window.dispatchEvent(new Event('gamepadconnected')));
  const A = 0, Y = 3, VIEW = 8, RIGHT = 15;
  await expect(opts.first()).toBeFocused();
  await tap(RIGHT); await tap(RIGHT);
  await tap(A);
  await expect(sheet.locator('.dk-case-gap.is-ok')).toHaveText('das');
  await page.keyboard.press('4');
  await expect(sheet.locator('[data-dk="case-again"]')).toBeVisible();
  await tap(Y);
  await expect(sheet.locator('.dk-case-gap.is-active')).toHaveCount(1);
  await tap(VIEW);
  await expect(sheet).toBeHidden();
  await expect.poll(() => page.evaluate(() => db.germanStudy.sessions.filter(s => s.mode === 'cases' && s.endedAt).length)).toBe(1);
  expect(errors).toEqual([]);
});
