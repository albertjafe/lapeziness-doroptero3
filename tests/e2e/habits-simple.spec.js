import { test, expect, devices } from '@playwright/test';

test.use({ ...devices['iPhone 13'], defaultBrowserType: undefined });

const pad = n => String(n).padStart(2, '0');
const key = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return key(d); };

async function boot(page) {
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  const data = {
    competitionPlanningSeedVersion: 999, obras: [], eventos: [], sessionPlants: [], sesiones: [], forestPlants: [], registro: [],
    habitosSimples: [
      { id: 'hs_bano', title: 'Sin móvil en el baño', since: ago(40), legacy: 'old_bano', order: 1, archivedAt: 0 },
      { id: 'hs_cama', title: 'Sin móvil en la cama', since: ago(30), legacy: '', order: 2, archivedAt: 0 },
      { id: 'hs_detox', title: 'Desintoxicación por la mañana', since: ago(20), legacy: '', order: 3, archivedAt: 0 },
    ],
    // Un reto antiguo (en curso y con una recaída hace 3 días): ya no sale como trofeo ni como reto.
    habitChallenges: [{ id: 'old_bano', title: 'No coger el móvil en el baño', mode: 'avoid', durationDays: 21, startDate: ago(10), logs: { [ago(3)]: { status: 'failed' } } }],
  };
  await page.addInitScript(d => { if (!localStorage.getItem('alberto_piano_v2')) localStorage.setItem('alberto_piano_v2', JSON.stringify(d)); }, data);
  await page.goto('/');
  await page.waitForFunction(() => window.MobileV2 && window.HabitsSimple && typeof showView === 'function');
  await page.waitForSelector('#splashScreen.gone', { state: 'attached', timeout: 15000 });
  await page.evaluate(() => { try { closeModal('modalCloudSync'); } catch (e) {} showView('session'); });
}

test('Hábitos sencillos: «Fallé hoy» en Hoy, cuadrícula de días y editar', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await boot(page);
  const card = page.locator('#mv2Hoy .hs-card');
  await expect(card.locator('.hs-row')).toHaveCount(3);
  await expect(card).not.toContainText(/día \d+ de|racha|reglamento/i);
  const bano = card.locator('.hs-row', { hasText: 'baño' }).locator('.hs-today');
  await expect(bano).toHaveAttribute('aria-pressed', 'false');
  await bano.click();
  await expect(card.locator('.hs-row', { hasText: 'baño' }).locator('.hs-today')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => db.habitFallos.map(r => [r.habitId, r.fail]))).toEqual([['hs_bano', true]]);
  await page.locator('#undoToast button', { hasText: 'Deshacer' }).click();
  await expect(card.locator('.hs-row', { hasText: 'baño' }).locator('.hs-today')).toHaveAttribute('aria-pressed', 'false');

  // La página: una cuadrícula por hábito; la recaída antigua sale en rojo.
  await card.getByRole('button', { name: 'Ver días ›' }).click();
  await expect(page.locator('#view-habitos')).toHaveClass(/active/);
  const banoGrid = page.locator('.hs-habit[data-habit="hs_bano"]');
  const old = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 3); return HabitsSimple.dayKey(d); });
  await expect(banoGrid.locator(`[data-day="${old}"]`)).toHaveClass(/is-fail/);
  const yesterday = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return HabitsSimple.dayKey(d); });
  const cama = page.locator('.hs-habit[data-habit="hs_cama"]');
  await expect(cama.locator(`[data-day="${yesterday}"]`)).toHaveClass(/is-ok/);
  await cama.locator(`[data-day="${yesterday}"]`).click();
  await expect(cama.locator(`[data-day="${yesterday}"]`)).toHaveClass(/is-fail/);
  await expect(page.locator('#view-habitos')).not.toContainText(/Normas|Colección|Reabrir|Mantenimiento/);
  expect(await page.locator('#view-habitos').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  // Editar: cambiar el nombre, añadir y quitar (con Deshacer).
  await page.getByRole('button', { name: 'Editar' }).click();
  await page.locator('.hs-habit[data-habit="hs_detox"] .hs-title-input').fill('Mañanas sin pantallas');
  await page.locator('.hs-habit[data-habit="hs_detox"] .hs-title-input').press('Enter');
  await page.locator('.hs-add input').fill('Leer antes de dormir');
  await page.locator('.hs-add button').click();
  await page.locator('.hs-habit', { has: page.locator('input[value="Leer antes de dormir"]') }).getByRole('button', { name: 'Quitar' }).click();
  await expect(page.locator('.hs-habit')).toHaveCount(3);
  await page.getByRole('button', { name: 'Hecho' }).click();
  await expect(page.locator('.hs-habit[data-habit="hs_detox"] h3')).toHaveText('Mañanas sin pantallas');
  expect(await page.evaluate(() => db.habitosSimples.length)).toBe(4);

  // Sin trofeos ni retos en el cronómetro.
  await page.evaluate(() => showView('cronometro'));
  await expect(page.locator('.crono-habit-trophy')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('alberto_piano_v2') || '{}').habitFallos || []).length)).toBe(2);
  expect(errors).toEqual([]);
});
