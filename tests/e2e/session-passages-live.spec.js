import { test, expect } from '@playwright/test';

// 1-12-2026: pasajes y notas durante la sesión (sin haberlos elegido antes),
// pasajes añadidos al terminar, y el pase preparado sobrevive a una recarga.
const work = {
  id: 'w', name: 'Sonata', composer: 'C', tipo: 'obra', sol: 50, solHistory: [],
  movimientos: [{ id: 'm1', name: 'I', sol: 50, solHistory: [] }],
};
const data = {
  obras: [work], eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [],
  estadoEventos: [], impulsoEventos: [], malestarEventos: [], deporteEventos: [], suenoEventos: [], triggerEventos: [],
  tiempoDisponibleEventos: [], dailyJournalEntries: [],
  passageTracker: { version: 3, passages: [
    { id: 'oct', obraId: 'w', movId: 'm1', name: 'Octavas', difficulty: 8, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' },
    { id: 'tri', obraId: 'w', movId: 'm1', name: 'Trinos', difficulty: 5, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' },
  ], observations: [] },
  journalSections: [],
};

test.use({
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});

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
  await page.waitForFunction(() => typeof cronoHydrate === 'function' && window.SessionPassages);
  await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 15000 });
  await page.evaluate(async () => {
    try { closeModal('modalCloudSync'); } catch (e) {}
    await cronoHydrate();
    showView('cronometro');
  });
}

async function plant(page) {
  await page.evaluate(async () => {
    const select = document.getElementById('cronoObraSelect');
    select.value = 'mov::w::m1';
    cronoUpdateStartBtn();
    window.cronoMaybeBlockUrgentTasks = () => false;
    await cronoStart();
  });
}

test('add passages and a tempo note while the crono runs, and one more at the end', async ({ page }) => {
  await boot(page);
  await plant(page);
  const live = page.locator('#cronoPassageLive');
  await expect(live).toBeVisible();
  await expect(live.locator('.sp-chip.is-on')).toHaveCount(0);

  // Tocar un pasaje lo añade; tocarlo otra vez abre su nota.
  await live.getByRole('button', { name: 'Octavas' }).click();
  await live.getByRole('button', { name: 'Nota de Octavas' }).click();
  await page.evaluate(() => metronomeSetBpm(126));
  await live.locator('.sp-live-input').fill('sale limpio');
  await live.getByRole('button', { name: 'Añadir el tempo del metrónomo' }).click();
  await expect(live.locator('.sp-live-input')).toHaveValue('sale limpio ♩=126');
  await live.locator('.sp-live-input').press('Enter');
  await expect(live.getByRole('button', { name: 'Nota de Octavas' })).toContainText('✎');

  // Uno nuevo, sin parar el cronómetro.
  await live.getByRole('button', { name: 'Añadir un pasaje' }).click();
  await live.locator('.sp-new-input').fill('Coda');
  await live.locator('.sp-new-input').press('Enter');
  await expect(live.locator('.sp-chip.is-on')).toHaveText(['✓ Octavas ✎', '✓ Coda']);
  await page.screenshot({ path: 'test-results/session-passages-live.png' });

  await page.evaluate(() => { crono.startTs = Date.now() - 31 * 60000; cronoSaveState(); cronoFinish(crono.runId); });
  const section = page.locator('#hechoSessionPassages');
  await expect(section).toBeVisible({ timeout: 8000 });
  await expect(section.locator('.sp-hecho-name')).toHaveText(['Octavas', 'Coda']);
  await expect(section.locator('.sp-note').nth(0)).toHaveValue('sale limpio ♩=126');
  // Al terminar aún se puede añadir otro.
  await section.getByRole('button', { name: 'Añadir Trinos' }).click();
  await expect(section.locator('.sp-hecho-name')).toHaveText(['Octavas', 'Coda', 'Trinos']);
  await section.locator('.sp-hecho-row').nth(0).getByRole('button', { name: 'Bien' }).click();
  await section.locator('.sp-note').nth(2).fill('lentos');
  await page.locator('#modalHechoDatos').getByRole('button', { name: 'Hecho', exact: true }).click();

  const saved = await page.evaluate(() => {
    const e = db.dailyJournalEntries.find(x => x.source === 'crono-passages');
    return e && { text: e.text, obs: db.passageTracker.observations.map(o => [o.passageName, o.score, o.bpm]) };
  });
  expect(saved).toEqual({ text: '[[Octavas]]\nBien: sale limpio ♩=126\n[[Coda]]\n[[Trinos]]\nlentos', obs: [['Octavas', 85, 126]] });
});

test('a short session still saves its passages in the diary', async ({ page }) => {
  await boot(page);
  await plant(page);
  const live = page.locator('#cronoPassageLive');
  await live.getByRole('button', { name: 'Trinos' }).click();
  await page.evaluate(() => { crono.startTs = Date.now() - 3 * 60000; cronoSaveState(); cronoFinish(crono.runId); });
  await expect.poll(() => page.evaluate(() => (db.dailyJournalEntries.find(x => x.source === 'crono-passages') || {}).text)).toBe('[[Trinos]]');
});

test('a pase prepared before planting survives a reload and is asked at the end', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    document.getElementById('cronoObraSelect').value = 'mov::w::m1';
    cronoUpdateStartBtn();
    window.SessionPassages.openPasePlanner();
  });
  await page.locator('#cronoPaseContinueBtn').click();
  await expect(page.locator('#cronoPassagePick .sp-pase.is-on')).toBeVisible();
  await plant(page);
  await expect(page.locator('#cronoPassageLive .sp-pase.is-on')).toContainText('✓');

  // En el iPhone la app se recarga al volver a ella.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready(page);
  await expect(page.locator('#cronoPassageLive .sp-pase.is-on')).toContainText('✓');
  await page.evaluate(() => { crono.startTs = Date.now() - 31 * 60000; cronoSaveState(); cronoFinish(crono.runId); });
  await expect(page.locator('#cronoPaseModalTitle')).toHaveText('¿Cómo ha salido el pase?');
});

test('a pase can be added once the crono is running', async ({ page }) => {
  await boot(page);
  await plant(page);
  await page.locator('#cronoPassageLive').getByRole('button', { name: 'Apuntar un pase en esta sesión' }).click();
  await page.locator('#cronoPaseContinueBtn').click();
  await expect(page.locator('#cronoPassageLive .sp-pase.is-on')).toContainText('Pase · Solo ✓');
  await page.evaluate(() => { crono.startTs = Date.now() - 31 * 60000; cronoSaveState(); cronoFinish(crono.runId); });
  await expect(page.locator('#cronoPaseModalTitle')).toHaveText('¿Cómo ha salido el pase?');
});

// v547: la nota final va al diario debajo de los pasajes (sin repetirse), no
// pasa a la sesión siguiente, y «Sesión completada» dice que el pase se guardó.
test('final note goes under the passages, does not leak, and the saved pase is shown', async ({ page }) => {
  await boot(page);
  await plant(page);
  const live = page.locator('#cronoPassageLive');
  await live.getByRole('button', { name: 'Octavas' }).click();
  await live.getByRole('button', { name: 'Apuntar un pase en esta sesión' }).click();
  await page.locator('#cronoPaseContinueBtn').click();
  await expect(page.locator('.crono-run-drawer-tab', { hasText: 'Pase +' })).toHaveCount(0);
  await page.evaluate(() => { crono.startTs = Date.now() - 31 * 60000; cronoSaveState(); cronoFinish(crono.runId); });
  await expect(page.locator('#cronoPaseModalTitle')).toHaveText('¿Cómo ha salido el pase?');
  await page.evaluate(() => {
    const dur = document.querySelector('#modalCronoPaseRapido input[type=number]');
    dur.value = 5; dur.dispatchEvent(new Event('input', { bubbles: true })); dur.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('#modalCronoPaseRapido').getByRole('button', { name: 'Guardar pases' }).click();
  const section = page.locator('#hechoSessionPassages');
  await expect(page.locator('#hechoSessionPase')).toContainText('Pase guardado · Solo', { timeout: 8000 });
  await expect(page.locator('#hechoPassOccurredSection')).toBeHidden();
  await expect(page.locator('#modalHechoDatos .hecho-note-section .hecho-field-label')).toContainText('debajo de los pasajes');
  await section.locator('.sp-note').nth(0).fill('a ♩=100');
  await page.locator('#hechoNota').fill('La mano izquierda va mejor.');
  await page.locator('#modalHechoDatos').getByRole('button', { name: 'Hecho', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (db.dailyJournalEntries.find(x => x.source === 'crono-passages') || {}).text))
    .toBe('[[Octavas]]\na ♩=100\nLa mano izquierda va mejor.');
  const notes = await page.evaluate(() => {
    const n = new Date(), p = x => String(x).padStart(2, '0');
    const d = Diario.day(db, n.getFullYear() + '-' + p(n.getMonth() + 1) + '-' + p(n.getDate()));
    return d.items.filter(i => i.kind === 'study').flatMap(i => i.cronoNotes.map(n => n.text));
  });
  expect(notes).not.toContain('La mano izquierda va mejor.');

  // Sesión siguiente: nada de lo escrito antes vuelve a salir.
  await plant(page);
  await live.getByRole('button', { name: 'Trinos' }).click();
  await page.evaluate(() => { crono.startTs = Date.now() - 31 * 60000; cronoSaveState(); cronoFinish(crono.runId); });
  await expect(section).toBeVisible({ timeout: 8000 });
  await expect(page.locator('#hechoSessionPase')).toBeHidden();
  const values = await section.locator('.sp-note').evaluateAll(els => els.map(e => e.value));
  expect(values.every(v => !v.includes('♩=100'))).toBe(true);
});

// v547: cronómetro minimalista. Taxímetro opcional y solidez como raya + cifra.
test('the taxímetro can be hidden and solidity is a bare line with its number', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { document.getElementById('cronoObraSelect').value = 'mov::w::m1'; cronoUpdateStartBtn(); renderCronoTargetSolidity(); });
  // v589: oculto por defecto; se puede volver a encender en Ajustes.
  await expect(page.locator('#cronoPianoGoalIdle')).toBeHidden();
  await page.evaluate(() => openSettings());
  await page.locator('#taximetroToggleBtn').click();
  await expect(page.locator('#taximetroToggleBtn')).toHaveAttribute('aria-checked', 'true');
  await page.evaluate(() => showView('cronometro'));
  await expect(page.locator('#cronoPianoGoalIdle')).toBeVisible();
  await page.evaluate(() => CronoMinimal.toggleTaximetro());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready(page);
  await expect(page.locator('#cronoPianoGoalIdle')).toBeHidden();

  await page.evaluate(() => { document.getElementById('cronoObraSelect').value = 'mov::w::m1'; cronoUpdateStartBtn(); renderCronoTargetSolidity(); });
  const card = page.locator('#cronoTargetSolidity');
  await expect(card).toBeVisible();
  await expect(page.locator('#cronoTargetSolidityTitle')).toBeHidden();
  await expect(card.locator('.sm-num')).toHaveText('50');
  await page.locator('#cronoTargetSoliditySlider').evaluate(el => { el.value = 80; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(card.locator('.sm-num')).not.toHaveText('50');
});
