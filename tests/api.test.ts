/// <reference types="@cloudflare/vitest-plugin/types" />
import { env, SELF, applyD1Migrations } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../src/types';
import worker from '../src/index';

const bindings=env as unknown as Env & {TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1]};
const limiter={limit:async()=>({success:true})};
// Real Workers runtime and D1; deterministic limiter stubs for most tests.
const testEnv={...bindings, DB:bindings.DB, BETTER_AUTH_SECRET:bindings.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL:bindings.BETTER_AUTH_URL,WEB_ORIGINS:bindings.WEB_ORIGINS,AUTH_LIMIT:limiter,API_LIMIT:limiter,WRITE_LIMIT:limiter};
async function call(path:string,method='GET',token?:string,body?:unknown,overrides:Partial<Env>={}) {
  return worker.fetch(new Request('http://localhost:8787'+path,{
    method, headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},
    ...(body!==undefined?{body:JSON.stringify(body)}:{}),
  }),{...testEnv,...overrides});
}
const root='/v1/games/demo', board=root+'/leaderboards/high-score';
async function guest() {
  const r=await call('/v1/auth/guest','POST');
  expect(r.status).toBe(201);
  expect(r.headers.get('set-cookie')).toBeNull();
  return (await r.json() as {token:string}).token;
}
async function join(token:string,path=root) {
  expect((await call(path+'/player','PUT',token,{displayName:'Player'})).status).toBe(200);
}
async function start(token:string,path=board) {
  const r=await call(path+'/sessions','POST',token);
  expect(r.status).toBe(201);
  return (await r.json() as {sessionId:string}).sessionId;
}
beforeAll(async()=>{
  await applyD1Migrations(bindings.DB,bindings.TEST_MIGRATIONS);
  await bindings.DB.batch([
    bindings.DB.prepare("INSERT INTO game(id,name) VALUES('demo','Demo'),('demo-two','Second'),('disabled','Disabled')"),
    bindings.DB.prepare("UPDATE game SET enabled=0 WHERE id='disabled'"),
    bindings.DB.prepare("INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms) VALUES ('demo','high-score','High','desc',0,100,0),('demo','speedrun','Fast','asc',1,100,0),('demo-two','high-score','High','desc',0,100,0),('demo','slow','Slow','desc',0,100,60000)"),
    bindings.DB.prepare("INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,cadence) VALUES('demo','daily','Daily','asc',1,100,'daily')")
  ]);
});
describe('Playing Fabulous API',()=>{
  it('serves liveness and OpenAPI through the configured Worker',async()=>{
    expect((await SELF.fetch('http://localhost:8787/health')).status).toBe(200);
    const spec=await (await call('/openapi.json')).json() as {openapi:string;paths:object};
    expect(spec.openapi).toBe('3.1.0'); expect(Object.keys(spec.paths).length).toBe(14);
  });
  it('issues signed guest tokens, rejects missing/forged/raw tokens and revokes logout',async()=>{
    const token=await guest();
    expect((await call('/v1/games')).status).toBe(401);
    expect((await call('/v1/games','GET',token)).status).toBe(200);
    expect((await call('/v1/games','GET',token+'x')).status).toBe(401);
    expect((await call('/v1/games','GET',token.split('.')[0])).status).toBe(401);
    expect((await call('/v1/auth/logout','POST',token)).status).toBe(200);
    expect((await call('/v1/games','GET',token)).status).toBe(401);
  });
  it('extends an active guest session and keeps the same signed token',async()=>{
    const token=await guest(), now=Date.now();
    const raw=decodeURIComponent(token).split('.')[0];
    await bindings.DB.prepare('UPDATE session SET expires_at=? WHERE token=?').bind(now+3600000,raw).run();
    const r=await call('/v1/games','GET',token);
    expect(r.status).toBe(200);
    expect(Number(r.headers.get('X-Session-Expires-At'))).toBeGreaterThan(now+29*86400000);
    expect((await call('/v1/games','GET',token)).status).toBe(200);
  });
  it('supports allowed browser CORS and blocks unapproved origins and cookie-only auth',async()=>{
    const token=await guest();
    const options=await worker.fetch(new Request('http://localhost:8787/v1/games',{method:'OPTIONS',headers:{Origin:'https://game.example','Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization'}}),testEnv);
    expect(options.status).toBe(204);
    expect(options.headers.get('Access-Control-Allow-Origin')).toBe('https://game.example');
    const bad=await worker.fetch(new Request('http://localhost:8787/v1/games',{headers:{Origin:'https://evil.example',Authorization:'Bearer '+token}}),testEnv);
    expect(bad.status).toBe(403);
    const cookie=await worker.fetch(new Request('http://localhost:8787/v1/games',{headers:{Cookie:'better-auth.session_token='+token}}),testEnv);
    expect(cookie.status).toBe(401);
  });
  it('uses actual configured rate limiter and D1 in Worker entry point',async()=>{
    const guest=await SELF.fetch('http://localhost:8787/v1/auth/guest',{method:'POST'});
    expect(guest.status).toBe(201);
    const token=(await guest.json() as {token:string}).token;
    expect((await SELF.fetch('http://localhost:8787/v1/games',{headers:{Authorization:'Bearer '+token}})).status).toBe(200);
  });
  it('requires membership, rejects disabled games and keeps identities per game',async()=>{
    const a=await guest(), b=await guest();
    expect((await call(root+'/player','GET',a)).status).toBe(403);
    await join(a);
    expect((await call(root+'/player','GET',b)).status).toBe(403);
    expect((await call('/v1/games/disabled/player','PUT',a,{displayName:'X'})).status).toBe(404);
    await join(a,'/v1/games/demo-two');
    const first=await (await call(root+'/player','GET',a)).json() as {playerId:string};
    const second=await (await call('/v1/games/demo-two/player','GET',a)).json() as {playerId:string};
    expect(first.playerId).not.toBe(second.playerId);
  });
  it('atomically consumes sessions and keeps only personal bests',async()=>{
    const a=await guest(); await join(a);
    const id=await start(a);
    const replies=await Promise.all([call(board+'/scores','POST',a,{sessionId:id,score:60}),call(board+'/scores','POST',a,{sessionId:id,score:60})]);
    expect(replies.map(r=>r.status).sort()).toEqual([200,409]);
    const worse=await start(a);
    const r=await call(board+'/scores','POST',a,{sessionId:worse,score:30});
    expect((await r.json() as {best:{score:number}}).best.score).toBe(60);
    const better=await start(a);
    expect((await call(board+'/scores','POST',a,{sessionId:better,score:80})).status).toBe(200);
    const entries=await (await call(board,'GET',a)).json() as {entries:{score:number;rank:number}[]};
    expect(entries.entries[0]).toMatchObject({score:80,rank:1});
    const speed=root+'/leaderboards/speedrun';
    for(const score of [40,20,60]) {
      const sessionId=await start(a,speed);
      expect((await call(speed+'/scores','POST',a,{sessionId,score})).status).toBe(200);
    }
    const fast=await (await call(speed,'GET',a)).json() as {entries:{score:number}[]};
    expect(fast.entries[0].score).toBe(20);
  });
  it('rejects foreign, cross-game, expired, premature and out-of-range submissions',async()=>{
    const a=await guest(),b=await guest(); await join(a);await join(b);await join(a,'/v1/games/demo-two');
    const id=await start(a);
    expect((await call(board+'/scores','POST',b,{sessionId:id,score:50})).status).toBe(409);
    expect((await call('/v1/games/demo-two/leaderboards/high-score/scores','POST',a,{sessionId:id,score:50})).status).toBe(409);
    expect((await call(board+'/scores','POST',a,{sessionId:id,score:101})).status).toBe(422);
    await bindings.DB.prepare('UPDATE score_session SET expires_at=0 WHERE id=?').bind(id).run();
    expect((await call(board+'/scores','POST',a,{sessionId:id,score:50})).status).toBe(409);
    const slow=root+'/leaderboards/slow', early=await start(a,slow);
    expect((await call(slow+'/scores','POST',a,{sessionId:early,score:50})).status).toBe(409);
  });
  it('creates dated daily boards from a template and closes old ones',async()=>{
    const a=await guest(); await join(a);
    const day=(n:number)=>new Date(Date.now()+n*86400000).toISOString().slice(0,10), at=(d:string)=>root+'/leaderboards/daily-'+d;
    expect(await (await call(at(day(0)),'GET',a)).json()).toEqual({entries:[]});
    for(const n of [-1,0,1]) {
      const sessionId=await start(a,at(day(n)));
      expect((await call(at(day(n))+'/scores','POST',a,{sessionId,score:7+n})).status).toBe(200);
    }
    const today=await (await call(at(day(0)),'GET',a)).json() as {entries:{score:number}[]};
    expect(today.entries.map(e=>e.score)).toEqual([7]);
    for(const d of [day(3),day(-3),'2026-02-31','2026-99-99']) expect((await call(at(d)+'/sessions','POST',a)).status).toBe(404);
    expect((await call(root+'/leaderboards/high-score-'+day(0),'GET',a)).status).toBe(404);
    expect((await call(root+'/leaderboards/daily/sessions','POST',a)).status).toBe(409);
    // A day that was played stays readable but takes no new sessions.
    await bindings.DB.prepare("INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,parent_id) VALUES('demo','daily-2020-01-01','Old','asc',1,100,'daily')").run();
    expect((await call(at('2020-01-01'),'GET',a)).status).toBe(200);
    expect((await call(at('2020-01-01')+'/sessions','POST',a)).status).toBe(409);
    const list=await (await call(root+'/leaderboards','GET',a)).json() as {leaderboards:{id:string;cadence:string}[]};
    expect(list.leaderboards.map(b=>b.id)).toEqual(['daily','high-score','slow','speedrun']);
    expect(list.leaderboards[0].cadence).toBe('daily');
  });
  it('isolates saves by player and game and enforces optimistic concurrency and size',async()=>{
    const a=await guest(),b=await guest(); await join(a);await join(b);await join(a,'/v1/games/demo-two');
    const path=root+'/saves/0';
    expect((await call(path,'GET',a)).status).toBe(404);
    expect((await call(path,'PUT',a,{expectedVersion:0,data:{level:2}})).status).toBe(200);
    expect((await call(path,'GET',b)).status).toBe(404);
    expect((await call('/v1/games/demo-two/saves/0','GET',a)).status).toBe(404);
    const responses=await Promise.all([call(path,'PUT',a,{expectedVersion:1,data:3}),call(path,'PUT',a,{expectedVersion:1,data:4})]);
    expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await call(path,'PUT',a,{expectedVersion:2,data:'é'.repeat(20000)})).status).toBe(413);
    expect((await call(root+'/saves/5','PUT',a,{expectedVersion:0,data:{}})).status).toBe(400);
    expect((await call(path,'GET',a)).status).toBe(200);
  });
  it('rejects expired auth sessions and excessively nested JSON',async()=>{
    const a=await guest(); await join(a);
    let data:unknown=1;
    for(let i=0;i<45;i++) data={data};
    expect((await call(root+'/saves/0','PUT',a,{expectedVersion:0,data})).status).toBe(400);
    await bindings.DB.prepare('UPDATE session SET expires_at=0 WHERE token=?').bind(decodeURIComponent(a).split('.')[0]).run();
    expect((await call('/v1/games','GET',a)).status).toBe(401);
  });
  it('enforces strict payload validation and rate limits',async()=>{
    const a=await guest();
    expect((await call(root+'/player','PUT',a,{displayName:'Player',userId:'spoof'})).status).toBe(400);
    const denied={limit:async()=>({success:false})};
    expect((await call('/v1/auth/guest','POST',undefined,undefined,{AUTH_LIMIT:denied})).status).toBe(429);
    expect((await call(root+'/player','PUT',a,{displayName:'X'},{WRITE_LIMIT:denied})).status).toBe(429);
    expect((await call('/v1/games','GET',a,undefined,{API_LIMIT:denied})).status).toBe(429);
  });
});
