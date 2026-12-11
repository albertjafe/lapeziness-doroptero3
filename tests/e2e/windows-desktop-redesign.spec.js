import { test, expect } from '@playwright/test';

const fixture = {
  obras: [{ id: 'obra_1', name: 'Concierto n.º 3', composer: 'Rachmaninov', tipo: 'obra', movimientos: [], sol: 62, solHistory: [] }],
  eventos: [], sesiones: [], registro: [], sessionPlants: [], forestPlants: [], cronoTasks: [], weeklyPlans: [],
  estadoEventos: [], impulsoEventos: [], malestarEventos: [], deporteEventos: [], suenoEventos: [], triggerEventos: [],
  tiempoDisponibleEventos: [], dailyJournalEntries: [],
};

async function prepare(page, design = 'v2') {
  await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: '/* Supabase bloqueado en la prueba de escritorio */',
  }));
  await page.addInitScript(data => {
    localStorage.setItem('alberto_piano_v2', JSON.stringify(data.fixture));
    localStorage.setItem('alberto_mobile_design', data.design);
    localStorage.setItem('alberto_sync_v1', JSON.stringify({ localRevision: 0, dirtyRevision: 0, lastSyncedRevision: 0 }));
  }, { fixture, design });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.showView === 'function');
  // Timer tests backdate startTs right after cronoStart, which defers until hydration.
  await page.waitForFunction(()=>typeof cronoHydrate==='function');await page.evaluate(()=>cronoHydrate());
  await page.evaluate(() => {
    const splash = document.getElementById('splashScreen');
    if (splash) splash.style.display = 'none';
    showView('session');
  });
}

test('uses the approved compact Windows shell at desktop widths (Hoy clásico)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page, 'classic');

  const layout = await page.evaluate(() => {
    const rect = selector => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, width: box.width, height: box.height };
    };
    return {
      windows: document.documentElement.classList.contains('platform-windows'),
      rail: rect('body > .nav-bottom'),
      headerFont: parseFloat(getComputedStyle(document.getElementById('headerTitle')).fontSize),
      plan: rect('.desktop-plan-heading'),
      side: rect('.desktop-today-side'),
      summaryColumns: getComputedStyle(document.getElementById('sessionResumenCard')).gridTemplateColumns.split(' ').filter(Boolean).length,
      // Profesor y Calendario salieron de la barra (nov 2026).
      retiredInRail: document.querySelectorAll('.nav-btn[data-view="profesor"], .nav-btn[data-view="calendario"]').length,
      fits: document.documentElement.scrollWidth <= innerWidth + 1,
    };
  });

  expect(layout.windows).toBe(true);
  expect(layout.rail.width).toBeGreaterThanOrEqual(210);
  expect(layout.rail.height).toBeGreaterThanOrEqual(899);
  // v440: cabecera compacta de una línea (título 19 px, barra de 60 px).
  expect(layout.headerFont).toBeGreaterThanOrEqual(17);
  expect(layout.headerFont).toBeLessThanOrEqual(22);
  expect(layout.summaryColumns).toBe(5);
  expect(layout.side.left).toBeGreaterThan(layout.plan.right);
  expect(layout.retiredInRail).toBe(0);
  expect(layout.fits).toBe(true);

  await page.setViewportSize({ width: 1024, height: 900 });
  const compact = await page.evaluate(() => ({
    railWidth: document.querySelector('body > .nav-bottom').getBoundingClientRect().width,
    sideVisible: document.querySelector('.desktop-today-side').getBoundingClientRect().height > 0,
    fits: document.documentElement.scrollWidth <= innerWidth + 1,
  }));
  expect(compact.railWidth).toBeGreaterThanOrEqual(180);
  expect(compact.sideVisible).toBe(true);
  expect(compact.fits).toBe(true);
});

// Dic 2026: con «Nuevo», Hoy en el ordenador usa las piezas v2 a dos columnas,
// con Alemán justo bajo las horas y «Estudiar más» cuando ya no toca nada.
test('Hoy en el ordenador: piezas v2 a dos columnas y Alemán a la vista', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page);
  await expect(page.locator('html')).toHaveClass(/mv2-desk/);
  await expect(page.locator('html')).not.toHaveClass(/mv2-on/);
  const hoy = page.locator('#mv2Hoy');
  await expect(hoy).toBeVisible();
  for (const sel of ['#sessionResumenCard', '.desktop-today-side', '.desktop-plan-heading']) await expect(page.locator(sel)).toBeHidden();
  const layout = await page.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    return { main: r('#mv2Hoy .mv2-col-main'), side: r('#mv2Hoy .mv2-col-side'), summary: r('#mv2Hoy .mv2-summary'), german: r('#mv2Hoy .dk-hoy'),
      aulas: r('#mv2Hoy .mv2-aulas'), fits: document.documentElement.scrollWidth <= innerWidth + 1 };
  });
  expect(layout.side.left).toBeGreaterThan(layout.main.right);
  expect(layout.german.top).toBeGreaterThan(layout.summary.bottom - 1);
  expect(layout.german.top).toBeLessThan(layout.aulas.top);
  expect(layout.german.bottom).toBeLessThan(900);
  expect(layout.fits).toBe(true);
  await expect(page.locator('#mv2Hoy .mv2-tile').first()).toHaveCSS('border-top-style', 'solid');
  // Sin tarjetas: la ficha invita a importarlas.
  await expect(page.locator('#mv2Hoy .dk-hoy')).toContainText('Importa tus tarjetas');

  await page.setViewportSize({ width: 1024, height: 800 });
  const compact = await page.evaluate(() => ({
    one: document.querySelector('#mv2Hoy .mv2-col-side').getBoundingClientRect().top > document.querySelector('#mv2Hoy .mv2-col-main').getBoundingClientRect().bottom - 1,
    fits: document.documentElement.scrollWidth <= innerWidth + 1,
  }));
  expect(compact).toEqual({ one: true, fits: true });

  // Cronómetro y demás pantallas siguen con la capa de escritorio.
  await page.evaluate(() => showView('cronometro'));
  await expect(page.locator('#mv2Hoy')).toBeHidden();
});

test('keeps the Windows stopwatch spacious and exposes pause and finish separately', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page);
  await page.evaluate(() => {
    showView('cronometro');
    cronoFillObraSelect();
    const select = document.getElementById('cronoObraSelect');
    select.value = Array.from(select.options).find(option => option.value).value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    cronoUpdateStartBtn();
  });

  const idle = await page.evaluate(() => {
    const main = document.querySelector('.crono-idle-main').getBoundingClientRect();
    const drawer = document.getElementById('cronoIdleDrawer').getBoundingClientRect();
    const ring = document.getElementById('cronoIdleDisplayWrap').getBoundingClientRect();
    return { mainRight: main.right, drawerLeft: drawer.left, ringWidth: ring.width };
  });
  expect(idle.drawerLeft).toBeGreaterThan(idle.mainRight);
  expect(idle.ringWidth).toBeGreaterThanOrEqual(210);

  await page.evaluate(() => {
    cronoStart();
    crono.startTs = Date.now() - 42 * 60 * 1000;
    cronoRender();
  });
  await expect(page.locator('#cronoControls .crono-session-main-btn')).toBeVisible();
  await expect(page.locator('#cronoControls .crono-session-finish-btn')).toBeVisible();
  await expect(page.locator('#cronoControls .crono-session-main-btn')).toHaveAttribute('aria-label', 'Pausar');

  const running = await page.evaluate(() => {
    const stage = document.getElementById('cronoStageRun').getBoundingClientRect();
    const drawer = document.getElementById('cronoRunDrawer').getBoundingClientRect();
    const pause = document.querySelector('#cronoControls .crono-session-main-btn').getBoundingClientRect();
    const finish = document.querySelector('#cronoControls .crono-session-finish-btn').getBoundingClientRect();
    return {
      drawerPastStage: drawer.left > stage.right,
      actionsShareRow: Math.abs(pause.top - finish.top) <= 2,
      fits: document.documentElement.scrollWidth <= innerWidth + 1,
    };
  });
  expect(running.drawerPastStage).toBe(true);
  expect(running.actionsShareRow).toBe(true);
  expect(running.fits).toBe(true);
});
