import {test,expect} from '@playwright/test';

async function boot(page){
  await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({status:200,contentType:'application/javascript',body:'/* Offline test account */'}));
  await page.addInitScript(()=>{
    if(!localStorage.getItem('alberto_piano_v2')) localStorage.setItem('alberto_piano_v2',JSON.stringify({obras:[],eventos:[],sesiones:[],sessionPlants:[],forestPlants:[],registro:[],competitionPlanningSeedVersion:999,cronoTasks:[]}));
  });
  await page.goto('/');
  await page.waitForFunction(()=>window.WorkDifficultyModel&&document.getElementById('workcatResults'));
  const recovery=page.locator('#modalCloudSync');
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button',{name:'Empezar de cero'}).click();
  await expect(recovery).not.toBeVisible();
}

// Un movimiento recién creado por el catálogo lleva sol: 1 (sin medir). La píldora
// del cronómetro lo multiplicaba dos veces y empezaba en 100 %.
test('cronómetro: un movimiento nuevo del catálogo empieza en la referencia 50 %, no en 100 %',async({page})=>{
  await page.setViewportSize({width:1024,height:1366});
  await boot(page);
  await page.evaluate(()=>{showView('obras');openAddObra();});
  await page.locator('#newObraName').fill('daphnis');
  await page.locator('#workcatResults .workcat-item[data-i="0"]').click();
  await page.locator('#modalAddObra .modal-btn.primary').click();
  const value=await page.evaluate(()=>{
    const o=db.obras[db.obras.length-1];
    const m=o.movimientos.find(x=>/Danse/.test(x.name));
    showView('cronometro');
    const sel=document.getElementById('cronoObraSelect');
    const opt=document.createElement('option');opt.value='mov::'+o.id+'::'+m.id;sel.appendChild(opt);sel.value=opt.value;
    renderCronoTargetSolidity();
    return {sol:m.sol,latest:cronoLatestSolidityValue(cronoSolidityTarget())};
  });
  expect(value).toEqual({sol:1,latest:null});
  await expect(page.locator('#cronoTargetSolidityValue')).toContainText('50%');
  await expect(page.locator('#cronoTargetSolidityPrevious')).toContainText('Primera valoración');
});
