import {test,expect} from '@playwright/test';

async function boot(page){
  await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({status:200,contentType:'application/javascript',body:'/* Offline test account */'}));
  await page.addInitScript(()=>{
    if(!localStorage.getItem('alberto_piano_v2')) localStorage.setItem('alberto_piano_v2',JSON.stringify({obras:[],eventos:[],sesiones:[],sessionPlants:[],forestPlants:[],registro:[],competitionPlanningSeedVersion:999,cronoTasks:[]}));
  });
  await page.goto('/');
  await page.waitForFunction(()=>window.WorkDifficultyModel && window.AddObraDifficulty && window.WorkCatalog!==undefined || document.getElementById('workcatResults'));
  const recovery=page.locator('#modalCloudSync');
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button',{name:'Empezar de cero'}).click();
  await expect(recovery).not.toBeVisible();
}

test('añadir obra: cada obra del catálogo trae su dificultad estimada y moverla la guarda como tuya',async({page})=>{
  await page.setViewportSize({width:1024,height:1366});
  await boot(page);
  await page.waitForFunction(()=>window.WorkDifficultyModel&&document.getElementById('workcatResults'));
  await page.evaluate(()=>{showView('obras');openAddObra();});
  const box=page.locator('#addObraDif');
  await expect(box).toHaveAttribute('data-state','empty');
  await expect(page.locator('#newObraDificultadVal')).toHaveText('–');

  await page.locator('#newObraName').fill('Mozart 449');
  await page.locator('#workcatResults .workcat-item[data-i="0"]').click();
  await expect(page.locator('#newObraName')).toHaveValue(/K\. 449/);
  await expect(box).toHaveAttribute('data-state','estimate');
  await expect(page.locator('#newObraDificultadVal')).toHaveText('6,8');
  await expect(page.locator('#newObraDifSource')).toContainText('Estimación por repertorio');
  await page.screenshot({path:'test-results/add-obra-difficulty.png'});

  // Otra obra: la estimación cambia (no se queda en el mismo número).
  await page.locator('#newObraName').fill('Waldstein');
  await page.locator('#workcatResults .workcat-item[data-i="0"]').click();
  await expect(page.locator('#newObraDificultadVal')).toHaveText('8,6');

  // Moverla = tu valoración, con opción de volver a la estimación.
  await page.locator('#newObraDificultad').fill('9.1');
  await expect(box).toHaveAttribute('data-state','manual');
  await expect(page.locator('#newObraDificultadVal')).toHaveText('9,1');
  await expect(page.locator('#newObraDifReset')).toBeVisible();
  await page.locator('#newObraDifReset').click();
  await expect(page.locator('#newObraDificultadVal')).toHaveText('8,6');
  await page.locator('#newObraDificultad').fill('9.1');
  await page.locator('#modalAddObra .modal-btn.primary').click();
  const saved=await page.evaluate(()=>{const o=db.obras[db.obras.length-1];return {d:o.dificultad,f:o.dificultadFuente};});
  expect(saved).toEqual({d:9.1,f:'manual'});

  // Al abrir de nuevo empieza vacío y una obra sin valorar guarda su estimación.
  await page.evaluate(()=>openAddObra());
  await expect(page.locator('#newObraDificultadVal')).toHaveText('–');
  await page.locator('#newObraName').fill('Nocturno en mi menor');
  await page.locator('#newObraComposer').fill('Alguien');
  await expect(page.locator('#newObraDificultadVal')).toHaveText('6,2');
  await page.locator('#modalAddObra .modal-btn.primary').click();
  const est=await page.evaluate(()=>{const o=db.obras[db.obras.length-1];return {d:o.dificultad,f:o.dificultadFuente};});
  expect(est).toEqual({d:6.2,f:'genre-rule'});
});
