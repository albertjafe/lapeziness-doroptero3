import { test, expect } from '@playwright/test';

for (const [mode, width, motion] of [['light', 1366, 'no-preference'], ['dark', 1024, 'reduce']]) {
  test('Hoy · ' + mode + ' · apertura y actualizaciones parciales', async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 768 });
    await page.emulateMedia({ colorScheme: mode, reducedMotion: motion });
    await page.route('https://**', route => route.abort());
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0' });
      localStorage.setItem('alberto_piano_v2', JSON.stringify({
        competitionPlanningSeedVersion: 999,
        obras: [{ id: 'b', name: 'Partita', composer: 'Bach', movimientos: [] }],
        eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: []
      }));
    });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveClass(/desktop-launch/);
    await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 2000 });
    await expect(page.locator('.splash-piano')).toHaveCSS('animation-name', 'none');
    if (motion === 'reduce') await expect(page.locator('.splash-inner')).toHaveCSS('animation-name', 'none');
    await page.evaluate(() => { closeModal('modalCloudSync'); showView('session'); });
    await expect(page.locator('.desktop-nav-mark')).toHaveAttribute('src', 'icon.svg');
    await expect(page.locator('#mv2Hoy .mv2-date')).toBeVisible();
    await expect(page.locator('#mv2Hoy .mv2-tile')).toHaveCount(5);
    const layout = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('#mv2Hoy .mv2-tile')];
      const rects = tiles.map(t => t.getBoundingClientRect());
      return {
        aligned: rects.every(r => r.top === rects[0].top),
        fits: rects.every(r => r.left >= 0 && r.right <= innerWidth + 1),
        scroll: document.documentElement.scrollWidth - innerWidth
      };
    });
    expect(layout.aligned).toBe(true);
    expect(layout.fits).toBe(true);
    expect(layout.scroll).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('hoy-' + mode + '.png'), fullPage: true });
    const stable = await page.evaluate(() => {
      const bar = document.getElementById('mv2DayBar');
      const link = document.querySelector('#mv2Hoy .mv2-tile');
      link.focus();
      MobileV2.renderHoy({ done: 95, projection: null });
      return bar === document.getElementById('mv2DayBar') && document.activeElement === link &&
        document.querySelector('#mv2Hoy .mv2-ring').textContent.includes('1 h 35 min');
    });
    expect(stable).toBe(true);
    const add = page.locator('#mv2Hoy .mv2-add');
    await add.click();
    await expect(page.locator('#mv2AddSheet .mv2-sheet-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(add).toBeFocused();
    await page.locator('#mv2Hoy .mv2-aulas-head').click();
    await expect(page.locator('body')).toHaveAttribute('data-view', 'aulas');
  });
}
