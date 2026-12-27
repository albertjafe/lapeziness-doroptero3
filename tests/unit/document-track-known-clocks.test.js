import {it,expect} from 'vitest';
import Doc from '../../document-sync-core.js';
const NOW='2026-12-27T10:36:17.244Z',OLD='2026-10-03T00:00:00.000Z',EDIT='2026-12-26T15:30:36.647Z';
const ficha=(text,clock)=>({id:'santander',ficha:text,_fieldClock:{id:clock,ficha:clock}});

it('un registro que no estaba en la copia base conserva sus relojes',()=>{
  const next=Doc.track({fichas:[ficha('octubre',OLD)]},{},NOW);
  expect(next.fichas[0]).toEqual(ficha('octubre',OLD));
  const cloud={fichas:[ficha('2027',EDIT)]};
  expect(Doc.mergeRemote(cloud,next).fichas[0].ficha).toBe('2027');
});
it('un registro nuevo sin relojes y un campo sin reloj sí reciben la hora actual',()=>{
  expect(Doc.track({fichas:[{id:'a',ficha:'x'}]},{},NOW).fichas[0]._fieldClock).toEqual({id:NOW,ficha:NOW});
  const mixed=Doc.track({fichas:[{...ficha('x',OLD),interes:'si'}]},{},NOW).fichas[0];
  expect(mixed._fieldClock).toEqual({id:OLD,ficha:OLD,interes:NOW});
  expect(mixed.updatedAt).toBe(NOW);
});
it('editar un registro ya conocido sigue poniendo la hora de la edición',()=>{
  const base={fichas:[ficha('octubre',OLD)]};
  const next=Doc.track({fichas:[{...ficha('mi cambio',OLD)}]},base,NOW).fichas[0];
  expect(next._fieldClock).toEqual({id:OLD,ficha:NOW});
});
