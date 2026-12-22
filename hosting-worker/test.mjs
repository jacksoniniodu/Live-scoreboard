import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {handle} from './worker.mjs';

test('create, score, retry, reject conflicts and isolate token writes',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(new URL('./drizzle/0000_courtside.sql',import.meta.url),'utf8'));
  db.exec(fs.readFileSync(new URL('./drizzle/0001_game_phase.sql',import.meta.url),'utf8'));
  const DB={
    prepare(sql){
      const stmt=db.prepare(sql);
      const wrap=(args)=>({
        bind:(...params)=>wrap(params), first:async()=>stmt.get(...args),
        run:async()=>({meta:stmt.run(...args)}),
        execute:()=>stmt.columns().length?{results:stmt.all(...args)}:{meta:stmt.run(...args)}
      });
      return wrap([]);
    },
    async batch(statements){
      db.exec('BEGIN');
      try {const rows=statements.map(s=>s.execute());db.exec('COMMIT');return rows;}
      catch(e){db.exec('ROLLBACK');throw e;}
    }
  };
  const call=(path,data,token)=>handle(new Request('https://test.invalid'+path,{
    method:data?'POST':'GET',headers:{'content-type':'application/json','authorization':'Bearer '+(token||'')},
    body:data?JSON.stringify(data):undefined
  }),{DB},{});
  const create=await call('/api/games',{home:'Owls',away:'Blackbirds'});
  assert.equal(create.status,201);
  const {id, token}=await create.json(),route='/api/games/'+id;
  const event={id:'test-1',team:'home',points:3};
  assert.equal((await call(route+'/events',event,'x'.repeat(64))).status,403);
  assert.equal((await call(route+'/events',{...event,points:4},token)).status,400);
  const first=await (await call(route+'/events',event,token)).json();
  assert.equal(first.homeScore,3);
  assert.deepEqual(await (await call(route+'/events',event,token)).json(),first);
  assert.equal((await call(route+'/events',{...event,points:2},token)).status,409);
  const snapshot=await (await call(route)).json();
  assert.equal(snapshot.token,undefined);
  assert.equal(snapshot.revision,1);
  assert.equal((await call(route+'/live')).status,426);

  const finish={revision:1,final:true};
  assert.equal((await call(route+'/phase',finish,'a'.repeat(64))).status,403);
  assert.equal((await call(route+'/phase',{...finish,revision:0},token)).status,409);
  const final=await (await call(route+'/phase',finish,token)).json();
  assert.equal(final.final,true);
  assert.equal(final.revision,2);
  assert.equal((await call(route+'/phase',finish,token)).status,409);
  assert.deepEqual(await (await call(route+'/phase',{revision:2,final:true},token)).json(),final);
  assert.deepEqual(await (await call(route)).json(),final);
  assert.deepEqual(await (await call(route+'/events',event,token)).json(),final);
  assert.equal((await call(route+'/events',{...event,id:'2'},token)).status,409);
  assert.equal((await (await call(route+'/phase',{revision:2,final:false},token)).json()).final,false);
  assert.equal((await (await call(route+'/events',{...event,id:'2'},token)).json()).homeScore,6);
});
