import {test,expect} from '@playwright/test';
import Doc from '../../document-sync-core.js';

// 25-12-2026: con localStorage lleno, «Recuperar datos» fallaba con
// «Setting the value of 'piano_auth_v1' exceeded the quota». SDK y cuota reales;
// solo se simula el servidor.
test('entrar en la cuenta con el almacenamiento lleno: une lo local, lo sube y la sesión dura',async({page})=>{
  test.setTimeout(120000);
  const now=Date.now(),day=86400000;
  const user={id:'00000000-0000-4000-8000-000000000001',email:'sync@example.test',aud:'authenticated',role:'authenticated'};
  const expires=Math.floor(now/1000)+3600;
  const jwt='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({sub:user.id,exp:expires,role:'authenticated'})).toString('base64url')+'.test-signature';
  const plant=(id,daysAgo)=>({id,runId:id,mins:40,startedAt:new Date(now-daysAgo*day-3600000).toISOString(),endedAt:new Date(now-daysAgo*day-1200000).toISOString()});
  const doc=(plants,extra={})=>({obras:[{id:'o1',name:'Obra',movimientos:[]}],sesiones:[],forestPlants:[],registro:[],eventos:[],sessionPlants:plants,...extra});
  let row={id:user.id,data:doc([plant('nube',9)]),updated_at:new Date(now-day).toISOString()},writes=0,logins=0;
  await page.route('https://fexfeekifzgszluemihs.supabase.co/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    const send=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
    if(url.pathname==='/auth/v1/token'){logins++;return send({access_token:jwt,refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,expires_at:expires,user});}
    if(url.pathname==='/auth/v1/user')return send(user);
    if(url.pathname==='/rest/v1/user_data'){
      if(req.method()==='GET')return send([url.searchParams.get('select')==='updated_at'?{updated_at:row.updated_at}:structuredClone(row)]);
      if(req.method()==='PATCH'){
        if(url.searchParams.get('updated_at')!=='eq.'+row.updated_at)return send([]);
        const incoming=req.postDataJSON();
        row={...row,data:Doc.mergeRemote(row.data,incoming.data),updated_at:new Date(now+(++writes)*1000).toISOString()};
        return send([{updated_at:row.updated_at,rev:row.data._localRevision}]);
      }
    }
    return send([]);
  });
  // Copia vieja en localStorage y copia de emergencia más reciente en IndexedDB.
  await page.route('**/sembrar',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.goto('/sembrar');
  await page.evaluate(async({stale,rescue})=>{
    localStorage.setItem('alberto_piano_v2',JSON.stringify(stale));
    await new Promise((resolve,reject)=>{
      const open=indexedDB.open('piano_snapshot_rescue_v1',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('snapshots',{keyPath:'id'});
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{const tx=open.result.transaction('snapshots','readwrite');
        tx.objectStore('snapshots').put({id:'latest',data:rescue,savedAt:rescue._savedAt,revision:9});
        tx.oncomplete=()=>{open.result.close();resolve();};tx.onerror=()=>reject(tx.error);};
    });
    // Llenar hasta el último carácter.
    let fill='';
    for(let size=4*1024*1024;size>=1;size=Math.floor(size/2)){
      for(;;){try{localStorage.setItem('relleno',fill+'x'.repeat(size));fill+='x'.repeat(size);}catch(_){break;}}
    }
  },{stale:doc([plant('vieja',8)],{_localRevision:5,_savedAt:new Date(now-8*day).toISOString()}),
     rescue:doc([plant('vieja',8),plant('solo-aqui',2)],{_localRevision:9,_savedAt:new Date(now-2*day).toISOString()})});
  await page.goto('/');
  await page.waitForFunction(()=>db.sessionPlants?.some(p=>p.id==='solo-aqui'));
  await page.evaluate(()=>openModal('modalCloudSync'));
  await page.fill('#cloudEmail',user.email);await page.fill('#cloudPass','test-password');
  await page.click('#cloudSyncBtn');
  await expect(page.locator('#modalCloudSync')).not.toHaveClass(/visible/,{timeout:20000});
  const ids=list=>[...new Set(list.map(p=>p.id))].sort();
  await expect.poll(()=>ids(row.data.sessionPlants),{timeout:30000}).toEqual(['nube','solo-aqui','vieja']);
  await expect.poll(()=>page.evaluate(()=>SyncCore.isDirty(_readSyncMeta())),{timeout:20000}).toBe(false);
  expect(await page.evaluate(()=>localStorage.getItem('relleno').length)).toBeGreaterThan(1000000);
  // Al reabrir sigue dentro, sin volver a pedir la contraseña, y no falta nada.
  await page.evaluate(()=>LocalSaveResilience.flush());
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>_cloudSyncConnected&&_lastCloudSnapshot?.updatedAt),{timeout:20000}).toBe(row.updated_at);
  expect(ids(await page.evaluate(()=>db.sessionPlants))).toEqual(['nube','solo-aqui','vieja']);
  expect(logins).toBe(1);
  // Cerrar sesión la borra también del respaldo.
  await page.evaluate(()=>getSB().auth.signOut());
  expect(await page.evaluate(()=>_authStorage.getItem('piano_auth_v1'))).toBeNull();
});
