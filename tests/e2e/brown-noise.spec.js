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

// 20-12-2026: al pulsar «Escuchar» el ruido baja mientras habla la voz y
// vuelve después con un fundido (como el móvil con la música).
test('brown noise: ducks while the German voice speaks and fades back', async ({ page }) => {
  await page.addInitScript(() => {
    // Voz simulada: «habla» 700 ms.
    const synth = {
      speaking: false, pending: false, _t: null,
      getVoices: () => [], addEventListener() {},
      cancel() { clearTimeout(this._t); this.speaking = false; },
      speak(u) { this.speaking = true; this._t = setTimeout(() => { this.speaking = false; u.onend && u.onend(); }, 700); },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  });
  await prepare(page);
  await page.evaluate(() => { BrownNoise.setVolume(60); BrownNoise.start(); });
  await page.waitForFunction(() => BrownNoise.level() > 0.17);
  const full = await page.evaluate(() => BrownNoise.level());

  await page.evaluate(() => GermanStudy._debug.speak('Ich gehe nach Hause.'));
  expect(await page.evaluate(() => BrownNoise.isDucked())).toBe(true);
  await page.waitForTimeout(400);
  const low = await page.evaluate(() => BrownNoise.level());
  expect(low).toBeLessThan(full * 0.3);
  expect(low).toBeGreaterThan(0); // se sigue oyendo

  // Termina la voz: vuelve al volumen elegido.
  await page.waitForFunction(() => !BrownNoise.isDucked(), null, { timeout: 4000 });
  await page.waitForFunction(f => BrownNoise.level() > f * 0.95, full, { timeout: 4000 });

  // Si la frase se corta (cerrar la hoja), también vuelve.
  await page.evaluate(() => { GermanStudy._debug.speak('Noch einmal.'); setTimeout(() => speechSynthesis.cancel(), 500); });
  await page.waitForFunction(() => !BrownNoise.isDucked(), null, { timeout: 4000 });
  await page.evaluate(() => BrownNoise.stop());
});
