import { test, expect, devices } from '@playwright/test';

test.use({ ...devices['iPhone 13'], defaultBrowserType: undefined });

async function boot(page) {
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  const data = { competitionPlanningSeedVersion: 999, obras: [], eventos: [], sessionPlants: [], sesiones: [], forestPlants: [], registro: [] };
  await page.addInitScript(d => { if (!localStorage.getItem('alberto_piano_v2')) localStorage.setItem('alberto_piano_v2', JSON.stringify(d)); }, data);
  await page.goto('/');
  await page.waitForFunction(() => window.MobileV2 && window.Caprichos && typeof showView === 'function');
  await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 15000 });
  await page.evaluate(() => { try { closeModal('modalCloudSync'); } catch (e) {} showView('session'); });
}

test('Caprichos: apuntar desde Hoy, ver el balance del mes, cambiar y borrar con deshacer', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await boot(page);
  // En Hoy solo está el acceso: ningún total.
  const tile = page.locator('#mv2Hoy .mv2-tile', { hasText: 'Caprichos' });
  await expect(tile).toBeVisible();
  await expect(page.locator('#mv2Hoy')).not.toContainText('€');
  await tile.click();
  const modal = page.locator('#modalCaprichos');
  await expect(modal).toHaveClass(/visible/);
  await expect(modal).toContainText('Aún no hay nada apuntado');
  await modal.locator('#capAmount').fill('12,50');
  await modal.locator('#capText').fill('Libro de Murakami');
  await modal.getByRole('button', { name: 'Apuntar' }).click();
  await expect(page.locator('#undoToastMsg')).toHaveText('Capricho apuntado · 12,50 €');
  await expect(modal.locator('.cap-total strong')).toHaveText('12,50 €');
  // Un regalo de ayer.
  await modal.locator('#capAmount').fill('30');
  await modal.locator('#capText').fill('Flores');
  await modal.getByRole('radio', { name: 'Regalo' }).click();
  await modal.getByRole('radio', { name: 'Ayer' }).click();
  await modal.getByRole('button', { name: 'Apuntar' }).click();
  const yesterday = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 7) === new Date().toISOString().slice(0, 7); });
  if (yesterday) {
    await expect(modal.locator('.cap-total strong')).toHaveText('42,50 €');
    await expect(modal.locator('.cap-split')).toContainText('Regalos 30 €');
  }
  expect(await page.evaluate(() => db.caprichos.map(c => [c.kind, c.cents, c.text]))).toEqual([['capricho', 1250, 'Libro de Murakami'], ['regalo', 3000, 'Flores']]);
  // Cambiar el importe tocando la fila.
  await modal.locator('.cap-list button', { hasText: 'Libro de Murakami' }).click();
  await expect(modal.locator('#capAmount')).toHaveValue('12,50');
  await modal.locator('#capAmount').fill('15');
  await modal.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(modal.locator('.cap-list')).toContainText('15 €');
  // Borrar y deshacer: el registro nunca desaparece de la lista.
  await modal.locator('.cap-list button', { hasText: 'Libro de Murakami' }).click();
  await modal.getByRole('button', { name: 'Borrar' }).click();
  await expect(modal.locator('.cap-list')).not.toContainText('Libro de Murakami');
  await page.locator('#undoToast button', { hasText: 'Deshacer' }).click();
  await expect(modal.locator('.cap-list')).toContainText('Libro de Murakami');
  expect(await page.evaluate(() => db.caprichos.length)).toBe(2);
  await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('alberto_piano_v2') || '{}').caprichos || []).length)).toBe(2);
  // También desde «＋ Añadir».
  await modal.locator('.cap-close').click();
  await page.locator('#mv2Hoy .mv2-add').click();
  await page.locator('#mv2AddSheet .mv2-sheet-item', { hasText: 'Capricho o regalo' }).click();
  await expect(modal).toHaveClass(/visible/);
  await expect(modal.locator('#capAmount')).toBeFocused();
  expect(errors).toEqual([]);
});
