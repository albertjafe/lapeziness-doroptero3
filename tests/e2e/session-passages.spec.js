import { test, expect } from '@playwright/test';

// 28-11-2026: pasajes elegidos antes de plantar, valorados al terminar y
// guardados en el diario.
const work = {
  id: 'w', name: 'Sonata', composer: 'C', tipo: 'obra', sol: 50, solHistory: [],
  movimientos: [{ id: 'm1', name: 'I', sol: 50, solHistory: [] }, { id: 'm2', name: 'II', sol: 50, solHistory: [] }],
};
const data = {
  obras: [work], eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [],
  estadoEventos: [], impulsoEventos: [], malestarEventos: [], deporteEventos: [], suenoEventos: [], triggerEventos: [],
  tiempoDisponibleEventos: [], dailyJournalEntries: [],
  passageTracker: { version: 3, passages: [{ id: 'oct', obraId: 'w', movId: 'm1', name: 'Octavas', difficulty: 8, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }], observations: [] },
  journalSections: [],
};

// Como en el iPhone: así se ve la disposición de móvil.
test.use({
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});

test('pick passages, plant, rate them and find the note in the diary', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline */' }));
  await page.addInitScript(d => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('alberto_piano_v2', JSON.stringify(d));
    localStorage.setItem('alberto_sync_v1', JSON.stringify({ localRevision: 0, dirtyRevision: 0, lastSyncedRevision: 0 }));
  }, data);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof cronoHydrate === 'function' && window.SessionPassages);
  await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 15000 });
  await page.evaluate(async () => {
    try { closeModal('modalCloudSync'); } catch (e) {}
    await cronoHydrate();
    showView('cronometro');
    const select = document.getElementById('cronoObraSelect');
    select.value = 'mov::w::m1';
    cronoUpdateStartBtn();
  });

  const row = page.locator('#cronoPassagePick');
  await expect(row).toBeVisible();
  await expect(row.locator('.sp-chip[data-sp-id]')).toHaveText(['Octavas']);

  // Uno de la lista y otro nuevo, sin salir del cronómetro.
  await row.getByRole('button', { name: 'Octavas' }).click();
  await row.getByRole('button', { name: 'Añadir un pasaje' }).click();
  await row.locator('.sp-new-input').fill('Coda');
  await row.locator('.sp-new-input').press('Enter');
  await expect(row.locator('.sp-chip.is-on')).toHaveText(['✓ Coda', '✓ Octavas']);
  await page.screenshot({ path: 'test-results/session-passages-pick.png' });

  await page.evaluate(async () => {
    window.cronoMaybeBlockUrgentTasks = () => false;
    cronoSetTimerPreset(30);
    await cronoStart();
  });
  await expect(row).toBeHidden();
  await page.evaluate(() => { crono.startTs = Date.now() - 31 * 60000; cronoSaveState(); });

  const section = page.locator('#hechoSessionPassages');
  await expect(section).toBeVisible({ timeout: 8000 });
  await expect(section.locator('.sp-hecho-name')).toHaveText(['Coda', 'Octavas']);
  await section.locator('.sp-hecho-row').nth(1).getByRole('button', { name: 'Bien' }).click();
  await section.locator('.sp-hecho-row').nth(0).getByRole('button', { name: 'Regular' }).click();
  await section.locator('.sp-note').nth(0).fill('falta el final');
  await section.screenshot({ path: 'test-results/session-passages-hecho.png' });
  await page.locator('#modalHechoDatos').getByRole('button', { name: 'Hecho', exact: true }).click();

  const saved = await page.evaluate(() => {
    const e = db.dailyJournalEntries.find(x => x.source === 'crono-passages');
    const plant = db.sessionPlants[db.sessionPlants.length - 1];
    return e && { text: e.text, ref: e.ref, plantRef: 'p:' + plant.id, ratings: e.ratings, obs: db.passageTracker.observations.filter(o => o.source === 'session-passages-v1').map(o => o.score) };
  });
  expect(saved).toEqual({ text: '[[Coda]]\nRegular: falta el final\n[[Octavas]]\nBien', ref: saved.plantRef, plantRef: saved.plantRef, ratings: expect.objectContaining({ oct: 'bien' }), obs: [85] });

  // En el diario sale bajo su bloque de estudio.
  await page.evaluate(() => showView('diario'));
  const diary = page.locator('#view-diario');
  await expect(diary).toContainText('Regular: falta el final');
  await expect(diary.locator('.dia-section-heading')).toContainText(['Coda', 'Octavas']);

  // La próxima vez vienen ya marcados.
  await page.evaluate(() => { showView('cronometro'); window.SessionPassages.render(); });
  await expect(row.locator('.sp-chip.is-on')).toHaveText(['✓ Coda', '✓ Octavas']);
});

// 29-12-2026: con bastantes pasajes «＋ Nuevo» quedaba fuera de la pantalla y
// cada uno obligaba a volver a abrir el campo.
test('iPhone: several passages in a row without losing the button or the field', async ({ page }) => {
  const many = JSON.parse(JSON.stringify(data));
  many.passageTracker.passages = Array.from({ length: 10 }, (_, i) => ({ id: 'p' + i, obraId: 'w', movId: 'm1', name: 'pasaje largo ' + i, difficulty: 5, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }));
  await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline */' }));
  await page.addInitScript(d => {
    localStorage.setItem('alberto_piano_v2', JSON.stringify(d));
    localStorage.setItem('alberto_sync_v1', JSON.stringify({ localRevision: 0, dirtyRevision: 0, lastSyncedRevision: 0 }));
  }, many);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof cronoHydrate === 'function' && window.SessionPassages && window.PassageTracker);
  await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 15000 });
  await page.evaluate(async () => {
    try { closeModal('modalCloudSync'); } catch (e) {}
    await cronoHydrate();
    showView('cronometro');
    document.getElementById('cronoObraSelect').value = 'mov::w::m1';
    cronoUpdateStartBtn();
    window.cronoMaybeBlockUrgentTasks = () => false;
  });

  const addSeveral = async (row, names, last) => {
    const add = row.getByRole('button', { name: 'Añadir un pasaje' });
    await expect(add).toBeInViewport({ ratio: 1 });
    await add.click();
    const field = row.locator('.sp-new-input');
    await expect(field).toBeFocused();
    await field.evaluate(el => { window.__field = el; });
    for (const name of names) {
      await page.keyboard.type(name);
      await page.keyboard.press('Enter');
      await expect(row.locator('.sp-chip.is-on', { hasText: name })).toBeInViewport();
      await expect(field).toHaveValue('');
      // El mismo campo y con el foco: el teclado del iPhone no se cierra.
      expect(await page.evaluate(() => document.activeElement === window.__field)).toBe(true);
    }
    await page.keyboard.type(last);
    await row.getByRole('button', { name: 'Listo' }).click();
    await expect(field).toHaveCount(0);
    await expect(row.locator('.sp-chip.is-on', { hasText: last })).toHaveCount(1);
    await expect(add).toBeInViewport({ ratio: 1 });
  };
  await addSeveral(page.locator('#cronoPassagePick'), ['zeta uno', 'alfa dos'], 'media tres');
  await page.evaluate(() => cronoStart());
  await addSeveral(page.locator('#cronoPassageLive'), ['zeta cuatro', 'alfa cinco'], 'media seis');
  expect(await page.evaluate(() => db.journalSections.map(s => s.name))).toEqual(['zeta uno', 'alfa dos', 'media tres', 'zeta cuatro', 'alfa cinco', 'media seis']);

  // Panel de abajo: «＋ Añadir» se queda en la cabecera al bajar por la lista.
  await page.evaluate(() => cronoSetRunDrawerTab('pasajes'));
  const panel = page.locator('#cronoPassageTracker');
  await panel.locator('.crono-passage-row').last().scrollIntoViewIfNeeded();
  await expect(panel.locator('.crono-passage-add')).toBeInViewport({ ratio: 1 });
  await panel.locator('.crono-passage-add').click();
  await page.locator('#passageEditorName').fill('octavas');
  await page.locator('#passageEditorAnother').click();
  await expect(page.locator('#passageEditorName')).toHaveValue('');
  await expect(page.locator('#passageEditorName')).toBeFocused();
  await page.locator('#passageEditorName').fill('terceras');
  await page.screenshot({ path: 'test-results/passage-editor-another.png' });
  await page.locator('#passageEditorSave').click();
  await expect(page.locator('#modalPassageEditor')).not.toHaveClass(/visible/);
  await expect(panel.locator('.crono-passage-row')).toHaveCount(12);
});

test.describe('iPad', () => {
  test.use({
    viewport: { width: 1024, height: 1366 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  test('the passage row shows under the work', async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline */' }));
    await page.addInitScript(d => {
      localStorage.setItem('alberto_piano_v2', JSON.stringify(d));
      localStorage.setItem('alberto_sync_v1', JSON.stringify({ localRevision: 0, dirtyRevision: 0, lastSyncedRevision: 0 }));
    }, data);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof cronoHydrate === 'function' && window.SessionPassages);
    await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 15000 });
    await page.evaluate(async () => {
      try { closeModal('modalCloudSync'); } catch (e) {}
      await cronoHydrate();
      showView('cronometro');
      document.getElementById('cronoObraSelect').value = 'mov::w::m1';
      cronoUpdateStartBtn();
    });
    // Desde la v589, en el iPad los pasajes se eligen en el índice; arriba queda lo elegido.
    const index = page.locator('#passageIndex');
    await expect(index.getByRole('button', { name: 'Octavas', exact: true })).toBeVisible();
    await expect(index.getByRole('button', { name: '＋ Pasaje' })).toBeVisible();
    const chip = page.locator('#cronoPassagePick .sp-chip', { hasText: 'Octavas' });
    await expect(chip).toBeHidden();
    await index.getByRole('button', { name: 'Octavas', exact: true }).click();
    await expect(chip).toBeVisible();
    await page.screenshot({ path: 'test-results/session-passages-ipad.png' });
  });

  // 28-11-2026: con muchos pasajes la fila se salía de la tarjeta por la derecha.
  test('many passages scroll inside the card instead of spilling out', async ({ page }) => {
    const many = JSON.parse(JSON.stringify(data));
    const names = ['estribillo último', 'flautín reexpo', 'Saltos expo', 'saltos reexpo', 'coda final', 'acordes desarrollo'];
    many.passageTracker.passages = names.map((name, i) => ({ id: 'p' + i, obraId: 'w', movId: 'm1', name, difficulty: 5, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }));
    await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline */' }));
    await page.addInitScript(d => {
      localStorage.setItem('alberto_piano_v2', JSON.stringify(d));
      localStorage.setItem('alberto_sync_v1', JSON.stringify({ localRevision: 0, dirtyRevision: 0, lastSyncedRevision: 0 }));
    }, many);
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof cronoHydrate === 'function' && window.SessionPassages);
    await expect(page.locator('#splashScreen')).toHaveClass(/gone/, { timeout: 15000 });
    await page.evaluate(async () => {
      try { closeModal('modalCloudSync'); } catch (e) {}
      await cronoHydrate();
      showView('cronometro');
      document.getElementById('cronoObraSelect').value = 'mov::w::m1';
      cronoUpdateStartBtn();
    });
    // Todos en el índice y, al elegirlos todos, la fila de arriba sigue dentro de la tarjeta.
    const index = page.locator('#passageIndex');
    for (const name of names) await index.locator('.pi-name', { hasText: name }).click();
    await expect(page.locator('#cronoPassagePick .sp-chip.is-on')).toHaveCount(names.length);
    const chips = page.locator('#cronoPassagePick .sp-chips');
    const box = await page.evaluate(() => {
      const c = document.querySelector('#cronoPassagePick .sp-chips');
      const card = document.getElementById('cronoPassagePick').parentElement.getBoundingClientRect();
      const r = c.getBoundingClientRect(), i = document.getElementById('passageIndex').getBoundingClientRect();
      return { left: r.left, right: r.right, cardLeft: card.left, cardRight: card.right, indexLeft: i.left, indexRight: i.right, scrolls: c.scrollWidth > c.clientWidth, page: document.documentElement.scrollWidth, vw: innerWidth };
    });
    await page.screenshot({ path: 'test-results/session-passages-ipad-many.png' });
    expect(box.right).toBeLessThanOrEqual(box.cardRight + 1);
    expect(box.left).toBeGreaterThanOrEqual(box.cardLeft - 1);
    expect(box.indexRight).toBeLessThanOrEqual(box.vw);
    expect(box.indexLeft).toBeGreaterThanOrEqual(0);
    expect(box.scrolls).toBe(true);
    expect(box.page).toBeLessThanOrEqual(box.vw);
    await chips.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await expect(chips).toHaveClass(/fade-start/);
    await expect(chips).not.toHaveClass(/fade-end/);
  });
});
