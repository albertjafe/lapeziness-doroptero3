import { test, expect } from '@playwright/test';

// Dic 2026 (v561): «Automático» sigue al modo claro/oscuro del sistema (también
// si cambia con la app abierta) y es el valor por defecto; y el sonido de los
// botones se recupera si la salida de audio se pierde (Bluetooth, otro
// altavoz) en lugar de quedarse mudo hasta recargar.

async function open(page, stored) {
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline */' }));
  await page.addInitScript((s) => {
    localStorage.setItem('alberto_piano_v2', JSON.stringify({ obras: [], eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [] }));
    if (s && !sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v));
    }
  }, stored || null);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof refreshTheme === 'function');
}

test('dark mode follows the system by default and live', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  expect(await page.evaluate(() => localStorage.getItem('alberto_theme_mode'))).toBe('auto');
  expect(await theme()).toBe('marmol-night');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(theme).toBe('marmol');
  await page.evaluate(() => setThemeMode('dark'));
  expect(await theme()).toBe('marmol-night');
  await page.evaluate(() => setThemeMode('light'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(100);
  expect(await theme()).toBe('marmol');
});

test('an old «Claro» default moves once to «Automático»; a fixed «Oscuro» stays', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page, { alberto_theme_mode: 'light' });
  expect(await page.evaluate(() => [localStorage.getItem('alberto_theme_mode'), document.documentElement.dataset.theme]))
    .toEqual(['auto', 'marmol-night']);
  // Elegir «Claro» después sí se respeta al recargar.
  await page.evaluate(() => setThemeMode('light'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof refreshTheme === 'function');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('marmol');
});

test('button sounds recover when the audio output stops advancing', async ({ page }) => {
  await open(page);
  await page.mouse.click(5, 300);
  await page.waitForTimeout(2300);
  await page.mouse.click(5, 300);
  await page.evaluate(() => {
    const real = AudioContext.prototype.getOutputTimestamp;
    window.__realOut = real;
    AudioContext.prototype.getOutputTimestamp = function () {
      if (this.__frozen === undefined) this.__frozen = real.call(this).contextTime;
      return { contextTime: this.__frozen, performanceTime: 0 };
    };
  });
  await page.mouse.click(5, 300);
  await page.waitForTimeout(1700);
  await page.mouse.click(5, 300);
  await page.evaluate(() => { AudioContext.prototype.getOutputTimestamp = window.__realOut; });
  const diag = await page.evaluate(() => _audioDiag());
  expect(diag.resets.some(r => r.endsWith('stalled-output'))).toBe(true);
  expect(diag.state).toBe('running');
  // Cambiar de altavoces → el siguiente toque abre la salida nueva.
  await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')));
  await page.mouse.click(5, 300);
  expect((await page.evaluate(() => _audioDiag().resets)).at(-1)).toMatch(/device-change$/);
  // En el ordenador, ocultar la ventana ya no tira el contexto.
  const before = (await page.evaluate(() => _audioDiag().resets)).length;
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.mouse.click(5, 300);
  expect((await page.evaluate(() => _audioDiag().resets)).length).toBe(before);
});
