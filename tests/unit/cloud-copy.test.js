import {describe,it,expect} from 'vitest';
import {cloudAppHarness} from '../fixtures/cloud-app-harness.js';
import {createRequire} from 'node:module';
const Doc=createRequire(import.meta.url)('../../document-sync-core.js');
const LIGHT='updated_at,rev:data->_localRevision';
const initial={_localRevision:100,obras:[{id:'w',name:'Sonata'}],sessionPlants:[],cronoTasks:[]};

// Como PostgREST: devuelve solo lo que se pide y cuenta las bajadas completas.
function cloud(options={}){
  const s={row:{id:'u',updated_at:'v1',data:structuredClone(initial)},version:1,full:0,probes:0,light:0,writes:0,conflicts:0,reject:false};
  const query=async({operation,value,expected,selection})=>{
    await Promise.resolve();
    if(operation==='read'){
      if(selection==='updated_at'){s.probes++;return {data:{updated_at:s.row.updated_at}};}
      s.full++;return {data:structuredClone(s.row)};
    }
    if(s.reject&&selection===LIGHT)return {error:{code:'PGRST100',message:'failed to parse select'}};
    if(expected!==s.row.updated_at){s.conflicts++;return {data:null};}
    let data=Doc.mergeRemote(s.row.data,value.data);
    if(options.alter)data=options.alter(data,s);
    data._localRevision=Math.max((s.row.data._localRevision||0)+1,data._localRevision||0);
    s.row={id:'u',data,updated_at:'v'+(++s.version)};s.writes++;
    if(selection===LIGHT){s.light++;return {data:{updated_at:s.row.updated_at,rev:options.rev?options.rev(data,s):data._localRevision}};}
    s.full++;return {data:structuredClone(s.row)};
  };
  return {s,device:()=>cloudAppHarness(initial,initial,{query})};
}
const study=(ctx,id,mins=30)=>{ctx.db.sessionPlants.push({id,mins,startedAt:'2026-12-17T08:00:00Z'});ctx.saveLocalNow();};
const ids=list=>list.map(x=>x.id).sort();

describe('última copia de la nube: no se vuelve a bajar lo que ya se tiene',()=>{
  it('varios guardados seguidos cuestan una sola bajada completa',async()=>{
    const {s,device}=cloud(),ctx=device().boot();
    await ctx.loadFromCloud();expect(s.full).toBe(1);
    for(let i=0;i<10;i++){study(ctx,'s'+i);expect(await ctx.syncPendingCloudChanges()).toBe(true);}
    expect(s.full).toBe(1);expect(s.light).toBe(10);
    expect(s.row.data.sessionPlants).toHaveLength(10);
    expect(ctx.SyncCore.isDirty(ctx._readSyncMeta())).toBe(false);
    await ctx.loadFromCloud();expect(s.full).toBe(1); // sesión renovada
    expect(Doc.sameContent(JSON.parse(ctx._cloudCopy.json),s.row.data)).toBe(true);
  });
  it('un cambio de otro dispositivo se baja, también si llega entre la lectura y la subida',async()=>{
    const {s,device}=cloud(),a=device().boot(),b=device().boot();
    await a.loadFromCloud();await b.loadFromCloud();
    study(a,'a1');await a.syncPendingCloudChanges();
    study(b,'b1');await b.syncPendingCloudChanges();
    study(a,'a2');study(b,'b2');
    await Promise.all([a.syncPendingCloudChanges(),b.syncPendingCloudChanges()]);
    expect(s.conflicts).toBeGreaterThan(0);
    await a.requestCloudRefresh();await b.requestCloudRefresh();
    const all=['a1','a2','b1','b2'];
    for(const list of [s.row.data.sessionPlants,a.db.sessionPlants,b.db.sessionPlants])expect(ids(list)).toEqual(all);
  });
  it('editar o borrar después de subir se vuelve a subir: la copia no comparte objetos con la app',async()=>{
    const {s,device}=cloud(),ctx=device().boot();await ctx.loadFromCloud();
    study(ctx,'x',30);study(ctx,'y',10);await ctx.syncPendingCloudChanges();
    ctx.db.sessionPlants.find(p=>p.id==='x').mins=55;ctx.db.sessionPlants=ctx.db.sessionPlants.filter(p=>p.id!=='y');
    ctx.saveLocalNow();await ctx.syncPendingCloudChanges();
    expect(s.row.data.sessionPlants).toMatchObject([{id:'x',mins:55}]);expect(s.full).toBe(1);
  });
  it('una revisión que no coincide no se da por confirmada: se relee y no se pierde nada',async()=>{
    let wrong=true;
    const {s,device}=cloud({rev:data=>wrong?(wrong=false,data._localRevision-1):data._localRevision}),ctx=device().boot();
    await ctx.loadFromCloud();study(ctx,'x');
    expect(await ctx.syncPendingCloudChanges()).toBe(true);
    expect(s.full).toBe(2);expect(ids(s.row.data.sessionPlants)).toEqual(['x']);
  });
  it('si la API no admite la respuesta corta, usa la completa de siempre',async()=>{
    const {s,device}=cloud(),ctx=device().boot();s.reject=true;
    await ctx.loadFromCloud();study(ctx,'x');
    expect(await ctx.syncPendingCloudChanges()).toBe(true);
    expect(s.light).toBe(0);expect(ids(s.row.data.sessionPlants)).toEqual(['x']);
    expect(ctx.SyncCore.isDirty(ctx._readSyncMeta())).toBe(false);
  });
  it('a las 12 horas hace una bajada real y repone lo que el servidor no guardó',async()=>{
    let drop=true;
    const {s,device}=cloud({alter:data=>{if(drop){drop=false;return {...data,sessionPlants:[]};}return data;}}),ctx=device().boot();
    await ctx.loadFromCloud();study(ctx,'x');await ctx.syncPendingCloudChanges();
    expect(s.row.data.sessionPlants).toHaveLength(0);expect(ctx.db.sessionPlants).toHaveLength(1);
    ctx._cloudCopy.verifiedAt-=13*3600e3;
    await ctx.loadFromCloud();await ctx.syncPendingCloudChanges();
    expect(ids(s.row.data.sessionPlants)).toEqual(['x']);
  });
  it('la copia de otra cuenta o dañada no se usa',async()=>{
    const {s,device}=cloud(),ctx=device().boot();
    ctx._cloudCopyLoaded=true;ctx._cloudCopy={userId:'otra',updatedAt:'v1',verifiedAt:Date.now(),json:'{"sessionPlants":[{"id":"ajena"}]}'};
    await ctx.loadFromCloud();expect(s.full).toBe(1);expect(ctx.db.sessionPlants).toHaveLength(0);
    ctx._cloudCopy={...ctx._cloudCopy,json:'{roto'};
    await ctx.loadFromCloud();expect(s.full).toBe(2);
  });
  it('dos lecturas a la vez comparten una bajada',async()=>{
    const {s,device}=cloud(),ctx=device().boot(),sb=ctx.getSB();
    await Promise.all([ctx._readCloudRow(sb,'u'),ctx._readCloudRow(sb,'u')]);expect(s.full).toBe(1);
  });
});
