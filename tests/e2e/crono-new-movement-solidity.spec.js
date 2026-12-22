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
test('cronómetro: un movimiento nuevo del catálogo empieza en 1 %',async({page})=>{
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
  await expect(page.locator('#cronoTargetSolidityValue')).toHaveText('1% · Iniciada');
  await expect(page.locator('#cronoTargetSolidityPrevious')).toContainText('Primera valoración');
});

test('una obra nueva se guarda en 1 %, también «Ya la tocaba» y sus movimientos añadidos',async({page})=>{
  await boot(page);
  const sols=await page.evaluate(()=>{
    const add=(tipo,name)=>{
      showView('obras');openAddObra();
      selectModalTipo(document.querySelector('#modalTipoSelector .origen-btn[data-tipo="'+tipo+'"]'),tipo);
      document.getElementById('newObraName').value=name;
      document.getElementById('newObraComposer').value='Prueba';
      addObra();
      return db.obras[db.obras.length-1];
    };
    const nueva=add('obra','Pieza inventada A'),conocida=add('recuperacion','Pieza inventada B');
    recordSessionSolidez(conocida.id,null,70);
    addMovimiento(conocida.id);
    return {nueva:nueva.sol,vista:SolidityModel.currentWorkScore(nueva),conocida:SolidityModel.scoreFromObservation(conocida),mov:conocida.movimientos[0].sol};
  });
  expect(sols).toEqual({nueva:1,vista:1,conocida:70,mov:1});
});

test('una medida real de 10 % o menos no se multiplica por diez',async({page})=>{
  await boot(page);
  const read=await page.evaluate(()=>{
    db.obras.push({id:'t1',name:'T',composer:'P',sol:1,solHistory:[]});
    const o=findObra('t1'),target={entity:o,movId:null,obraId:'t1'},out=[];
    [10,3,1].forEach(v=>{
      recordSessionSolidez('t1',null,v);
      out.push([cronoLatestSolidityValue(target),paseTargetPreviousPct('t1',null),hechoCurrentSolidezValue(o,false),estimateSolActual(o).val,obraMapSolPercent(o)]);
    });
    recordSolHistory('t1',8,'pase-solo',new Date(Date.now()+1000).toISOString());
    out.push([cronoLatestSolidityValue(target)]);
    // Escala antigua, sin inputVal: 8 sigue siendo 80 %.
    out.push([hechoCurrentSolidezValue({solHistory:[{date:'2026-04-21T10:00:00Z',val:8}]},false)]);
    return out;
  });
  expect(read).toEqual([[10,10,10,10,10],[3,3,3,3,3],[1,1,1,1,1],[8],[80]]);
});

test('el concierto de Mozart nuevo pasa a 1 % una sola vez, sin nube',async({page})=>{
  const at=Date.parse('2026-12-20T10:00:00Z'),id='o'+at;
  await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({status:200,contentType:'application/javascript',body:'/* Offline test account */'}));
  await page.addInitScript(({id})=>{
    if(!localStorage.getItem('alberto_piano_v2')) localStorage.setItem('alberto_piano_v2',JSON.stringify({obras:[
      {id,name:'Piano Concerto No. 14',composer:'W. A. Mozart',tipo:'obra',sol:1,solHistory:[],notes:'',movimientos:[{id:'m1',name:'I',sol:1,solHistory:[{id:'a',date:'2026-12-20T12:00:00Z',val:10,inputVal:10,context:'observacion-libre'}]},{id:'m2',name:'II',sol:1,solHistory:[]}]},
      {id:'o1700000000000',name:'Sonata K. 576',composer:'W. A. Mozart',tipo:'obra',sol:70,solHistory:[{date:'2026-10-01T10:00:00Z',val:70,inputVal:70}]}
    ],eventos:[],sesiones:[],sessionPlants:[],forestPlants:[],registro:[],competitionPlanningSeedVersion:999,cronoTasks:[]}));
  },{id});
  await page.goto('/');
  await page.waitForFunction(id=>window.SolidityModel&&findObra(id)&&findObra(id).solReset20261222,id);
  const state=()=>page.evaluate(id=>{const o=findObra(id);return {
    obra:SolidityModel.currentWorkScore(o),
    movs:o.movimientos.map(m=>cronoLatestSolidityValue({entity:m,movId:m.id,obraId:id})),
    entradas:o.movimientos.map(m=>m.solHistory.length),
    sonata:SolidityModel.currentWorkScore(findObra('o1700000000000'))};},id);
  expect(await state()).toEqual({obra:1,movs:[1,1],entradas:[2,1],sonata:70});
  await page.evaluate(id=>recordSessionSolidez(id,'m1',35),id);
  await page.reload();
  await page.waitForFunction(id=>window.SolidityModel&&findObra(id)&&findObra(id).solReset20261222,id);
  expect(await page.evaluate(id=>{SolidityReset.run();const m=findMovimiento(id,'m1');return [cronoLatestSolidityValue({entity:m,movId:'m1',obraId:id}),m.solHistory.length];},id)).toEqual([35,3]);
});
