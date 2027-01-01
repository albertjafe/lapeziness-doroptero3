import { test, expect } from '@playwright/test';

// 1-1-2027 (v589): índice de la obra bajo «Iniciar» y «a la primera, en frío».
const data = {
  obras: [{ id: 'w', name: 'Sonata', composer: 'C', tipo: 'obra', sol: 50, solHistory: [], movimientos: [{ id: 'm1', name: 'I', sol: 50, solHistory: [] }] }],
  eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [], dailyJournalEntries: [], journalSections: [],
  passageTracker: { version: 3, passages: [], observations: [] },
};
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

async function boot(page) {
  await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline */' }));
  await page.addInitScript(d => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('alberto_piano_v2', JSON.stringify(d));
    localStorage.setItem('alberto_sync_v1', JSON.stringify({ localRevision: 0, dirtyRevision: 0, lastSyncedRevision: 0 }));
  }, data);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await ready(page);
}
async function ready(page) {
  await page.waitForFunction(() => typeof cronoHydrate === 'function' && window.SessionPassages && window.PassageIndex);
  await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 15000 });
  await page.evaluate(async () => {
    try { closeModal('modalCloudSync'); } catch (e) {}
    await cronoHydrate();
    showView('cronometro');
    window.cronoMaybeBlockUrgentTasks = () => false;
    if (crono.state === 'idle') { document.getElementById('cronoObraSelect').value = 'mov::w::m1'; cronoUpdateStartBtn(); }
  });
}

for (const device of [{ name: 'iphone', ua: IPHONE, viewport: { width: 390, height: 844 } }, { name: 'ipad', ua: IPAD, viewport: { width: 1024, height: 1366 } }]) {
  test.describe(device.name, () => {
    test.use({ viewport: device.viewport, userAgent: device.ua, hasTouch: true });
    test('sections, passages, time per passage and the cold mark', async ({ page }) => {
      await boot(page);
      const index = page.locator('#passageIndex');
      await expect(index).toBeVisible();
      await expect(page.locator('#cronoPianoGoalIdle')).toBeHidden();
      await index.getByRole('button', { name: 'Forma sonata' }).click();
      await expect(index.locator('.pi-sec-head .pi-name')).toHaveText(['Exposición', 'Desarrollo', 'Reexposición', 'Coda']);

      // Varios pasajes seguidos sin que el campo se rehaga (teclado del iPhone).
      await index.getByRole('button', { name: 'Añadir un pasaje en Exposición' }).click();
      const field = index.locator('.pi-form .pi-input');
      await expect(field).toBeFocused();
      await field.evaluate(el => { window.__field = el; });
      await index.getByRole('button', { name: 'Difícil', exact: true }).click();
      await expect(index.locator('.pi-form')).toContainText('0 de 3');
      await page.screenshot({ path: `test-results/passage-index-${device.name}-form.png` });
      await field.fill('Octavas'); await field.press('Enter');
      await expect(field).toBeFocused();
      await field.fill('Terceras'); await field.press('Enter');
      expect(await field.evaluate(el => el === window.__field)).toBe(true);
      await index.getByRole('button', { name: 'Listo' }).click();
      await expect(index.locator('.pi-row .pi-name')).toHaveText(['Octavas', 'Terceras']);

      // En frío: sí, deshacer, no.
      await index.getByRole('button', { name: 'Terceras: ha salido a la primera, en frío' }).click();
      await index.getByRole('button', { name: /Terceras: ✓ en frío/ }).click();
      await index.getByRole('button', { name: 'Terceras: en frío no ha salido' }).click();
      await expect(index.locator('.pi-row').nth(1)).toContainText('hoy no');
      expect(await page.evaluate(() => db.passageLog.map(r => [r.kind, r.ok, !!r.undone]))).toEqual([['cold', true, true], ['cold', false, false]]);

      await index.getByRole('button', { name: 'Octavas', exact: true }).click();
      await index.getByRole('button', { name: 'Terceras', exact: true }).click();
      await index.scrollIntoViewIfNeeded();
      await page.waitForTimeout(2300); // se va el aviso
      await page.screenshot({ path: `test-results/passage-index-${device.name}-idle.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

      await page.evaluate(() => cronoStart());
      const now = page.locator('#passageNow');
      await expect(now.locator('.pi-name.is-on')).toHaveText('● Octavas');
      await page.evaluate(() => { crono.startTs = Date.now() - 15 * 60000; cronoSaveState(); });
      await now.getByRole('button', { name: 'Octavas: ya sale perfecto' }).click();
      await expect(now).toContainText('✓ tras 15 min');
      await now.getByRole('button', { name: 'Terceras', exact: true }).click();
      await page.evaluate(() => { crono.startTs -= 10 * 60000; cronoSaveState(); });
      await now.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/passage-index-${device.name}-run.png` });

      // iPadOS cierra la app a media sesión: el reparto sigue.
      await page.evaluate(() => localStorage.removeItem('cronoPassageRun_v1'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await ready(page);
      await expect(now.locator('.pi-name.is-on')).toHaveText('● Terceras');

      await page.evaluate(() => cronoFinish(crono.runId));
      const secs = await page.evaluate(() => Object.fromEntries(db.passageLog.filter(r => r.kind === 'study').map(r => [decodeURIComponent(r.passageId).split('\u0000').pop(), Math.round(r.secs / 60)])));
      expect(secs).toEqual({ octavas: 15, terceras: 10 });
      await page.locator('#modalHechoDatos').getByRole('button', { name: 'Hecho', exact: true }).click();

      await page.evaluate(() => { document.getElementById('cronoObraSelect').value = 'mov::w::m1'; cronoUpdateStartBtn(); });
      await index.getByRole('button', { name: /^Octavas: .*Ver evolución/ }).click();
      const detail = page.locator('#modalPassageDetail');
      await expect(detail).toContainText('salió tras 15 min');
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/passage-index-${device.name}-detail.png` });
      await detail.locator('[data-field="name"]').fill('Octavas lam');
      await detail.getByRole('button', { name: 'Cerrar' }).click();
      await expect(index.locator('.pi-row .pi-name').first()).toContainText('Octavas lam');
    });
  });
}
