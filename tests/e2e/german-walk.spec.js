import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { test, expect } from '@playwright/test';

// 31-12-2026: «Escuchar paseando». Voces de mentira (tonos) cifradas como las de verdad;
// los botones de los cascos se pulsan a través de Media Session.
const KEY = 'cd'.repeat(32), DAY = 86400000;
const tone = Buffer.from(/TONE_OK = '([^']+)'/.exec(fs.readFileSync('deutsch-walk.js', 'utf8'))[1], 'base64');
const nameFor = c => createHash('sha256').update([KEY, c.front, c.back, c.example].join('\x1f')).digest('hex').slice(0, 24);
function bin() {
  const clip = Buffer.concat([tone, tone]);
  const head = Buffer.from(JSON.stringify({ v: 1, es: clip.length, de: clip.length, ex: clip.length })), n = Buffer.alloc(4);
  n.writeUInt32LE(head.length);
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', Buffer.from(KEY, 'hex'), iv);
  return Buffer.concat([iv, c.update(Buffer.concat([n, head, clip, clip, clip])), c.final(), c.getAuthTag()]);
}
const cards = Array.from({ length: 12 }, (_, i) => ({ id: 'c' + i, deckId: 'd', front: 'palabra ' + i, back: 'das Wort ' + i, example: 'Satz ' + i + '.', createdAt: 1 }));

async function open(page, settings = { audioKey: KEY, walkThink: '3' }) {
  const now = Date.now();
  // c0 y c1 tocan hoy; c2 no tiene voz grabada; el resto, ya vistas y sin vencer.
  const reviews = cards.flatMap((c, i) => i < 2 ? [{ id: 'r' + i, c: c.id, t: now - (9 - i) * DAY, g: 4 }] : [{ id: 'r' + i, c: c.id, t: now - DAY, g: 4 }]);
  const data = { obras: [], eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [], deutschCards: { version: 1, decks: [{ id: 'd', name: 'Clase' }], cards, reviews, settings } };
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.route('**/audio/aleman/*.bin', r => r.fulfill({ body: bin() }));
  await page.route('**/audio/aleman/index.json*', r => r.fulfill({ json: { v: 1, files: cards.filter((c, i) => i !== 2).map(nameFor) } }));
  await page.addInitScript(d => {
    localStorage.setItem('alberto_piano_v2', JSON.stringify(d));
    window.__ms = {};
    const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (k, f) => { window.__ms[k] = f; try { set(k, f); } catch (e) {} };
    const A = window.Audio; window.Audio = function() { return (window.__audio = new A()); };
  }, data);
  await page.goto('/');
  await page.waitForFunction(() => window.GermanStudy && window.UpdateSafety && window.DeutschWalk);
  // La ventana de entrar en la cuenta se abre con retraso (más en una máquina lenta) y taparía el botón.
  await page.addStyleTag({ content: '#modalCloudSync { display: none !important; }' });
  await page.evaluate(() => showView('deutsch'));
  await page.locator('[data-dk="walk"]').click();
}
const press = (page, k) => page.evaluate(k => window.__ms[k](), k);
const reviews = page => page.evaluate(() => db.deutschCards.reviews.slice(12).map(r => r.c + ':' + r.g));
const front = page => page.locator('.dk-walk-card .dk-q');
const back = page => page.locator('.dk-walk-card .dk-a');

test('walking: it goes on by itself, and the headphone buttons reveal and grade', async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-dk="walk-start"]')).toHaveText('Empezar');
  await page.locator('[data-dk="walk-start"]').click();
  await expect(front(page)).toHaveText('palabra 0');
  await expect(back(page)).toHaveCount(0);
  // Siguiente mientras piensas = oír la respuesta; otra vez = me la sabía.
  await page.waitForFunction(() => window.__audio.currentTime > 0.5);
  await press(page, 'nexttrack');
  await expect(back(page)).toHaveText('das Wort 0');
  expect(await reviews(page)).toEqual([]);
  await press(page, 'nexttrack');
  await expect(front(page)).toHaveText('palabra 1');
  expect(await reviews(page)).toEqual(['c0:3']);
  // Anterior = no me la sabía: la dice y vuelve 4 tarjetas después.
  await page.waitForTimeout(1200);
  await press(page, 'previoustrack');
  await expect(back(page)).toHaveText('das Wort 1');
  expect(await reviews(page)).toEqual(['c0:3', 'c1:1']);
  // Sin tocar nada: termina la tarjeta y pasa sola a la siguiente, sin apuntar.
  await expect(front(page)).not.toHaveText('palabra 1', { timeout: 12000 });
  await expect(back(page)).toHaveText(/das Wort/, { timeout: 8000 });
  expect(await reviews(page)).toHaveLength(2);
  // Tres más (aún no tocan: «me la sabía» no se apunta) y vuelve la fallada.
  for (let i = 0; i < 4; i++) {
    const was = await front(page).textContent();
    if (!(await back(page).count())) { await page.waitForTimeout(1200); await press(page, 'nexttrack'); }
    await press(page, 'nexttrack');
    await expect(front(page)).not.toHaveText(was);
  }
  await expect(front(page)).toHaveText('palabra 1');
  expect(await reviews(page)).toEqual(['c0:3', 'c1:1']);
  // Nunca sale la que no tiene voz, y al cerrar se para y queda guardado.
  await press(page, 'pause');
  await expect(page.locator('[data-dk="walk-toggle"]')).toHaveText('Seguir');
  await page.locator('#dkSheet [data-dk="sheet-close"]').click();
  expect(await page.evaluate(() => window.__audio.paused && window.__ms.nexttrack === null)).toBe(true);
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem('alberto_piano_v2')).germanStudy.sessions);
  expect(s).toHaveLength(1);
  expect(s[0]).toMatchObject({ mode: 'walk', status: 'finished' });
  expect(s[0].segments[0].seconds).toBeGreaterThan(5);
});

test('walking: «hasta que pulse» waits, time counts with the screen off, and without key it says so', async ({ page }) => {
  await open(page, { audioKey: KEY, walkThink: 'wait' });
  await page.locator('[data-dk="walk-start"]').click();
  await page.waitForFunction(() => window.__audio.currentTime > 0.5);
  // Casi al final del silencio vuelve a su principio: no revela sola.
  await page.evaluate(() => { window.__audio.currentTime = 20.6; });
  await page.waitForFunction(() => window.__audio.currentTime < 10);
  await expect(back(page)).toHaveCount(0);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  const secs = () => page.evaluate(() => db.germanStudy.sessions[0].segments.reduce((n, x) => n + x.seconds, 0));
  const a = await secs();
  await page.waitForTimeout(2200);
  expect(await secs()).toBeGreaterThan(a + 1);
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await page.locator('#dkSheet [data-dk="sheet-close"]').click();
  await page.evaluate(() => { delete db.deutschCards.settings.audioKey; });
  await page.locator('[data-dk="walk"]').click();
  await expect(page.locator('#dkSheet .dk-error')).toContainText('clave');
});
