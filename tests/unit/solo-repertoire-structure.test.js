import {describe,it,expect} from 'vitest';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const Core=require('../../work-structure-catalog.js');
const Solo=require('../../solo-repertoire-structure.js');
Solo.install(Core);

function count(composer,name){
  const match=Core.matchWorkStructure({composer,name});
  return match&&match.movements.length;
}

describe('standard solo repertoire movement coverage',()=>{
  it('covers representative formal works across the piano catalogue',()=>{
    expect(count('Ludwig van Beethoven','Piano Sonata No. 19 in G minor, Op. 49 No. 1')).toBe(2);
    expect(count('Wolfgang Amadeus Mozart','Piano Sonata No. 11 in A major, K. 331')).toBe(3);
    expect(count('Joseph Haydn','Piano Sonata in G major, Hob. XVI:40')).toBe(2);
    expect(count('Johannes Brahms','Piano Sonata No. 3 in F minor, Op. 5')).toBe(5);
    expect(count('Franz Schubert','Piano Sonata in B-flat major, D 960')).toBe(4);
    expect(count('Sergei Prokofiev','Piano Sonata No. 6 in A major, Op. 82')).toBe(4);
    expect(count('Alexander Scriabin','Piano Sonata No. 4 in F-sharp major, Op. 30')).toBe(2);
    expect(count('Pyotr Ilyich Tchaikovsky','Grand Sonata in G major, Op. 37')).toBe(4);
  });

  it('keeps genuinely single-movement sonatas unsplit',()=>{
    expect(count('Sergei Prokofiev','Piano Sonata No. 1 in F minor, Op. 1')).toBe(null);
    expect(count('Sergei Prokofiev','Piano Sonata No. 3 in A minor, Op. 28')).toBe(null);
    expect(count('Alexander Scriabin','Piano Sonata No. 5, Op. 53')).toBe(null);
  });

  it('adds Bach suite and WTC subdivisions with meaningful names',()=>{
    expect(count('Johann Sebastian Bach','Well-Tempered Clavier II: Prelude and Fugue No. 24, BWV 893')).toBe(2);
    const partita=Core.matchWorkStructure({composer:'Johann Sebastian Bach',name:'Partita No. 3 in A minor, BWV 827'});
    expect(partita.movements).toHaveLength(7);
    expect(partita.movements[0].name).toContain('Fantasia');
    expect(partita.movements[6].name).toContain('Gigue');
  });

  it('preserves the exact Ravel Sonatine names from the curated core',()=>{
    const ravel=Core.matchWorkStructure({composer:'Maurice Ravel',name:'Sonatine, M.40'});
    expect(ravel.movements.map(m=>m.name)).toEqual(['I. Modéré','II. Mouvement de menuet','III. Animé']);
  });

  it('creates the correct count without overwriting a personalised structure',()=>{
    const fresh=Core.completeWorkStructure({composer:'Brahms',name:'Piano Sonata No. 3, Op. 5',movimientos:[]});
    expect(fresh.changed).toBe(true);
    expect(fresh.work.movimientos).toHaveLength(5);
    const custom={composer:'Brahms',name:'Piano Sonata No. 3, Op. 5',movimientos:[{id:'a',name:'Bloque A'},{id:'b',name:'Bloque B'}]};
    const result=Core.completeWorkStructure(custom);
    expect(result.changed).toBe(false);
    expect(result.work.movimientos).toEqual(custom.movimientos);
  });
});

describe('Mozart piano concertos',()=>{
  const Catalog=require('../../work-catalog.js');
  const works=Catalog.getCatalog();
  it('lists the 27 numbered concertos with an approximate duration',()=>{
    const concertos=works.filter(w=>w.composer==='Wolfgang Amadeus Mozart'&&/Concerto.*No\. \d+$/.test(w.title)&&!/J\. C\. Bach/.test(w.title));
    expect(concertos).toHaveLength(27);
    concertos.forEach(w=>expect(w.duration).toBeGreaterThan(0));
    expect(Catalog.searchWorks(works,'mozart 466',1)[0].catalog).toBe('K. 466');
    expect(Catalog.searchWorks(works,'jeunehomme',1)[0].catalog).toBe('K. 271');
  });
  it('matches each concerto to its own movements, never No. 2 for No. 20',()=>{
    const m=Core.matchWorkStructure({composer:'Wolfgang Amadeus Mozart',name:'Piano Concerto No. 20 in D minor, K. 466'});
    expect(m.title).toBe('Piano Concerto No. 20');
    expect(m.movements.map(x=>x.name)).toEqual(['I. Allegro','II. Romance','III. Rondo. Allegro assai']);
    expect(Core.matchWorkStructure({composer:'Mozart',name:'Concierto para piano n.º 23 en la mayor, K. 488'}).title).toBe('Piano Concerto No. 23');
  });
  it('does not give concerto movements to a sonata or chamber work',()=>{
    expect(Core.matchWorkStructure({composer:'Mozart',name:'Piano Sonata No. 6 in D major, K. 284'}).title).toBe('Piano Sonata No. 6');
    const quartet=Core.matchWorkStructure({composer:'Wolfgang Amadeus Mozart',name:'Cuarteto con piano n.º 1 en sol menor, K. 478'});
    expect(quartet&&/Concerto/.test(quartet.title)).toBeFalsy();
  });
});

describe('Ravel Daphnis et Chloé (arr. Maltempo)',()=>{
  const Catalog=require('../../work-catalog.js');
  const Difficulty=require('../../work-difficulty-model.js');
  it('is found, has its three sections and a difficulty estimate',()=>{
    const works=Catalog.getCatalog();
    const hit=Catalog.searchWorks(works,'dafnis y cloe',1)[0];
    expect(hit.title).toContain('Maltempo');
    expect(hit.duration).toBeGreaterThan(0);
    const name=Catalog.displayTitle(hit);
    expect(Core.matchWorkStructure({composer:hit.composer,name}).movements.map(m=>m.name)).toEqual(['I. Lever du jour','II. Pantomime','III. Danse générale']);
    expect(Difficulty.resolve({composer:hit.composer,name}).score).toBe(9.4);
  });
});
