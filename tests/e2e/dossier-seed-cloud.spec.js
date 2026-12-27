import {test,expect} from '@playwright/test';
import Doc from '../../document-sync-core.js';

// 27-12-2026: un aparato que arranca con una copia vieja volvía a cargar el
// dosier de octubre y lo subía por encima de la ficha actualizada en la nube.
const EDIT='2026-12-26T15:30:36.647Z';
const now=Date.now();
const user={id:'00000000-0000-4000-8000-000000000001',email:'sync@example.test',aud:'authenticated',role:'authenticated'};
const expires=Math.floor(now/1000)+3600;
const jwt='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({sub:user.id,exp:expires,role:'authenticated'})).toString('base64url')+'.test-signature';
const session={access_token:jwt,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,expires_at:expires,user};
const record=(id,extra)=>{
  const r={id,ficha:JSON.stringify({id,nombre:'Actualizada 2027',...extra}),origen:'actualización',importado:EDIT,interes:'si',...(extra||{})};
  return {...r,updatedAt:EDIT,_fieldClock:Object.fromEntries(Object.keys(r).map(k=>[k,EDIT]))};
};
const doc=extra=>({obras:[{id:'o1',name:'Obra',movimientos:[]}],sesiones:[],forestPlants:[],registro:[],eventos:[],sessionPlants:[],competitionPlanningSeedVersion:1,...extra});

async function cloud(page,readDelay){
  const state={writes:0,reads:0,row:{id:user.id,updated_at:new Date(now-86400000).toISOString(),data:doc({
    oportunidades:{fichas:[record('encuentro-santander-2027',{tipo:'festival'})],contactos:[],seedVersion:'2026-10-03'},
    concursosDosier:{concursos:[record('hummel-2027')],seedVersion:'2026-10-02'}})}};
  await page.route('https://fexfeekifzgszluemihs.supabase.co/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    const send=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
    if(url.pathname==='/auth/v1/token')return send(session);
    if(url.pathname==='/auth/v1/user')return send(user);
    if(url.pathname==='/rest/v1/user_data'){
      if(req.method()==='GET'){
        await new Promise(resolve=>setTimeout(resolve,readDelay));state.reads++;
        return send([url.searchParams.get('select')==='updated_at'?{updated_at:state.row.updated_at}:structuredClone(state.row)]);
      }
      if(req.method()==='PATCH'){
        if(url.searchParams.get('updated_at')!=='eq.'+state.row.updated_at)return send([]);
        state.row={...state.row,data:Doc.mergeRemote(state.row.data,req.postDataJSON().data),updated_at:new Date(now+(++state.writes)*1000).toISOString()};
        return send([{updated_at:state.row.updated_at,rev:state.row.data._localRevision}]);
      }
    }
    return send([]);
  });
  return state;
}
const kept=state=>[state.row.data.oportunidades.fichas.find(r=>r.id==='encuentro-santander-2027'),state.row.data.concursosDosier.concursos.find(r=>r.id==='hummel-2027')]
  .map(r=>[JSON.parse(r.ficha).nombre,r.interes]);
const BOTH=[['Actualizada 2027','si'],['Actualizada 2027','si']];

test('con sesión y copia local vieja, el dosier inicial espera a la nube y no pisa las fichas',async({page})=>{
  test.setTimeout(60000);
  const state=await cloud(page,2500);
  await page.addInitScript(({stale,session})=>{
    if(localStorage.getItem('sembrado'))return;
    localStorage.setItem('sembrado','1');
    localStorage.setItem('alberto_piano_v2',JSON.stringify(stale));
    localStorage.setItem('piano_auth_v1',JSON.stringify(session));
  },{stale:doc(),session});
  await page.goto('/');
  await page.waitForFunction(()=>window.__studyCloudHydrated&&!SyncCore.isDirty(_readSyncMeta()),null,{timeout:40000});
  await page.waitForTimeout(1500);
  await page.evaluate(()=>forceCloudResync());
  expect(kept(state)).toEqual(BOTH);
  expect(state.row.data.oportunidades.fichas).toHaveLength(1);
});

test('sin sesión se carga el dosier, y al entrar en la cuenta gana lo de la nube',async({page})=>{
  test.setTimeout(60000);
  const state=await cloud(page,0);
  await page.addInitScript(stale=>{ if(!localStorage.getItem('alberto_piano_v2'))localStorage.setItem('alberto_piano_v2',JSON.stringify(stale)); },doc());
  await page.goto('/');
  await page.waitForFunction(()=>db.oportunidades?.fichas.length>5&&db.concursosDosier?.concursos.length>5,null,{timeout:20000});
  await page.evaluate(()=>openModal('modalCloudSync'));
  await page.fill('#cloudEmail',user.email);await page.fill('#cloudPass','test-password');
  await page.click('#cloudSyncBtn');
  await expect.poll(()=>state.writes,{timeout:20000}).toBeGreaterThan(0);
  await expect.poll(()=>page.evaluate(()=>SyncCore.isDirty(_readSyncMeta())),{timeout:30000}).toBe(false);
  expect(kept(state)).toEqual(BOTH);
  const local=await page.evaluate(()=>JSON.parse(db.oportunidades.fichas.find(r=>r.id==='encuentro-santander-2027').ficha).nombre);
  expect(local).toBe('Actualizada 2027');
});
