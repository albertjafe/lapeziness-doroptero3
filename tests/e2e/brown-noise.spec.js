import { test, expect } from '@playwright/test';

// 18-12-2026: ruido marrón de fondo en Alemán y en la ficha de Alemán de Hoy.
// Interruptor + volumen, independiente del repaso y de la sesión de alemán.
const fixture = { obras: [{ id: 'piano', name: 'Bach', movimientos: [] }], eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [] };

async function prepare(page) {
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline test */' }));
  await page.addInitScript(d => { if (!localStorage.getItem('bn_test_seed')) { localStorage.setItem('alberto_piano_v2', JSON.stringify(d)); localStorage.setItem('bn_test_seed', '1'); } }, fixture);
  await page.goto('/');
  await page.waitForFunction(() => window.GermanStudy && window.BrownNoise);
  await page.evaluate(() => { try { closeModal('modalCloudSync'); } catch (e) {} });
}

test('brown noise: one switch and a volume, in German and in Today, shared state', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => showView('deutsch'));
  const ctl = page.locator('#view-deutsch .bn-deutsch');
  await expect(ctl).toBeVisible();
  const toggle = ctl.getByRole('button', { name: 'Ruido marrón' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => BrownNoise.isOn())).toBe(true);
  // Nada de sesión de alemán: el ruido no pone en marcha el taxímetro.
  expect(await page.evaluate(() => (db.germanStudy?.sessions || []).length)).toBe(0);

  await ctl.locator('.bn-vol').fill('70');
  expect(await page.evaluate(() => BrownNoise.volume())).toBe(70);
  expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).vol, 'alberto_brown_noise_v1')).toBe(70);

  // Sigue encendido al ir a Hoy, y allí se ve igual.
  await page.evaluate(() => showView('session'));
  const hoy = page.locator('#mv2Hoy .bn-hoy');
  await expect(hoy).toBeVisible();
  await expect(hoy.getByRole('button', { name: 'Ruido marrón' })).toHaveAttribute('aria-pressed', 'true');
  await expect(hoy.locator('.bn-vol')).toHaveValue('70');

  await hoy.getByRole('button', { name: 'Ruido marrón' }).click();
  expect(await page.evaluate(() => BrownNoise.isOn())).toBe(false);
  await expect(hoy.getByRole('button', { name: 'Ruido marrón' })).toHaveAttribute('aria-pressed', 'false');
});
