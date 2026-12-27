/// <reference types="@cloudflare/vitest-plugin/types" />
import { env, applyD1Migrations } from 'cloudflare:test';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/types';
import worker from '../src/index';
const raw=env as unknown as Env & {TEST_MIGRATIONS:Parameters<typeof applyD1Migrations>[1]};
const base='https://playing-fabulous.example';
const limiter={limit:async()=>({success:true})};
const bindings:Env={DB:raw.DB,BETTER_AUTH_SECRET:raw.BETTER_AUTH_SECRET,BETTER_AUTH_URL:base,GOOGLE_CLIENT_ID:'test-client.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'test-google-secret',RESEND_API_KEY:'test-resend-key',MAGIC_LINK_FROM:'Playing Fabulous <auth@example.com>',AUTH_LIMIT:limiter,API_LIMIT:limiter,WRITE_LIMIT:limiter};
const sent=new Map<string,string>();
beforeAll(async()=>{
  await applyD1Migrations(raw.DB,raw.TEST_MIGRATIONS);
  await raw.DB.batch([
    raw.DB.prepare("INSERT INTO game(id,name) VALUES('demo','Demo'),('other','Other')"),
    raw.DB.prepare("INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms) VALUES('demo','high','High','desc',0,100,0)")
  ]);
  vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
    if(url!=='https://api.resend.com/emails')throw new Error('Unexpected outbound fetch to '+new URL(url).hostname);
    const body=JSON.parse(String(init?.body));const link=body.text.match(/https:\/\/[^\s]+/)[0];
    sent.set(body.to[0],link);
    return Response.json({id:'mock-message'});
  });
});
afterAll(()=>vi.restoreAllMocks());
async function req(path:string,{method='GET',body,token,cookie,origin,extra={},overrides={}}:{method?:string;body?:unknown;token?:string;cookie?:string;origin?:string;extra?:Record<string,string>;overrides?:Partial<Env>}={}){
  return worker.fetch(new Request(new URL(path,base),{method,headers:{
    ...(token?{Authorization:'Bearer '+token}:{}),...(cookie?{Cookie:cookie}:{}),...(origin?{Origin:origin}:{}),
    ...(body!==undefined?{'Content-Type':'application/json'}:{}),...extra
  },...(body===undefined?{}:{body:JSON.stringify(body)})}),{...bindings,...overrides});
}
async function guest(){const r=await req('/v1/auth/guest',{method:'POST'});expect(r.status).toBe(201);return (await r.json() as {token:string}).token;}
async function device(){const r=await req('/v1/auth/device/start',{method:'POST'});expect(r.status).toBe(201);return await r.json() as {deviceCode:string;userCode:string;interval:number;verificationUri:string};}
const browser=(route:string,body:unknown,cookie?:string)=>req('/auth/browser/'+route,{method:'POST',body,cookie,origin:base,extra:{'X-PF-Browser':'1'}});
async function magic(email:string,userCode:string){
  const r=await browser('magic',{email,userCode});expect(r.status).toBe(200);
  const link=sent.get(email)!;expect(link).toContain('/api/auth/magic-link/verify');
  const result=await req(link);expect(result.status).toBe(302);
  const cookies=result.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  expect(cookies).toContain('session_token');expect(result.headers.get('set-auth-token')).toBeNull();
  return {cookie:cookies,link};
}
async function permanent(email:string){
  const d=await device();
  const {cookie}=await magic(email,d.userCode);
  const verify=await browser('verify',{userCode:d.userCode},cookie);expect(verify.status).toBe(200);
  const approve=await browser('decision',{userCode:d.userCode,approve:true},cookie);expect(approve.status).toBe(200);
  const poll=await req('/v1/auth/device/poll',{method:'POST',body:{deviceCode:d.deviceCode}});expect(poll.status).toBe(200);
  return (await poll.json() as {token:string}).token;
}
describe('permanent accounts over HTTPS',()=>{
  it('fails closed when providers are absent, keeps guest flow running',async()=>{
    expect((await req('/v1/auth/device/start',{method:'POST',overrides:{GOOGLE_CLIENT_ID:undefined,RESEND_API_KEY:undefined}})).status).toBe(503);
    expect(await guest()).toContain('.');
    expect((await req('/device')).status).toBe(200);
    expect((await req('/api/auth/sign-in/anonymous',{method:'POST'})).status).toBe(404);
  });
  it('rejects cross-origin browser changes and arbitrary auth endpoints',async()=>{
    const d=await device();
    expect((await req('/auth/browser/magic',{method:'POST',body:{userCode:d.userCode,email:'me@example.com'},origin:'https://bad.example',extra:{'X-PF-Browser':'1'}})).status).toBe(403);
    expect((await req('/auth/browser/magic',{method:'POST',body:{userCode:d.userCode,email:'me@example.com'},origin:base})).status).toBe(403);
    expect((await browser('decision',{userCode:d.userCode,approve:true})).status).toBe(401);
    expect((await req('/api/auth/device/code',{method:'POST',body:{client_id:'playing-fabulous-game',user_id:'victim'}})).status).toBe(404);
  });
  it('starts Google OAuth with real Better Auth state and fixed callback',async()=>{
    const d=await device();
    const r=await browser('google',{userCode:d.userCode});
    expect(r.status).toBe(200);
    const j=await r.json() as {url:string};
    const url=new URL(j.url);
    expect(url.hostname).toBe('accounts.google.com');expect(url.searchParams.get('redirect_uri')).toBe(base+'/api/auth/callback/google');
    expect(url.searchParams.get('state')).toBeTruthy();
  });
  it('completes a real magic-link/device flow; rejects replay, early polling and approval by a different account',async()=>{
    const d=await device();
    expect(d.verificationUri).toBe(base+'/device');
    const pending=await req('/v1/auth/device/poll',{method:'POST',body:{deviceCode:d.deviceCode}});
    expect(pending.status).toBe(202);
    expect((await req('/v1/auth/device/poll',{method:'POST',body:{deviceCode:d.deviceCode}})).status).toBe(429);
    const {cookie,link}=await magic('one@example.com',d.userCode);
    const replay=await req(link);
    expect(replay.headers.get('location')).toContain('error=');
    expect((await browser('verify',{userCode:d.userCode},cookie)).status).toBe(200);
    const second=await magic('two@example.com',(await device()).userCode);
    expect((await browser('decision',{userCode:d.userCode,approve:true},second.cookie)).status).toBe(409);
    expect((await browser('decision',{userCode:d.userCode,approve:true},cookie)).status).toBe(200);
    // Simulate the polling interval elapsing, without sleeping or changing runtime time.
    await raw.DB.prepare('UPDATE device_code SET last_polled_at=0 WHERE device_code=?').bind(d.deviceCode).run();
    const r=await req('/v1/auth/device/poll',{method:'POST',body:{deviceCode:d.deviceCode}});
    expect(r.status).toBe(200);
    const {token}=await r.json() as {token:string};
    expect(token).toContain('.');
    expect((await req('/v1/auth/account',{token})).status).toBe(200);
    expect(await (await req('/v1/auth/account',{token})).json()).toEqual({isGuest:false,email:'one@example.com',emailVerified:true});
    expect((await req('/v1/games',{token:token.split('.')[0]})).status).toBe(401);
    expect((await req('/v1/auth/device/poll',{method:'POST',body:{deviceCode:d.deviceCode}})).ok).toBe(false);
  });
  it('transfers an original guest account atomically with public ID, score, and save intact',async()=>{
    const g=await guest(),p=await permanent('merge@example.com');
    const profile=await req('/v1/games/demo/player',{method:'PUT',token:g,body:{displayName:'Guest one'}});
    const id=(await profile.json() as {playerId:string}).playerId;
    const path='/v1/games/demo/leaderboards/high';
    const session=await (await req(path+'/sessions',{method:'POST',token:g})).json() as {sessionId:string};
    expect((await req(path+'/scores',{method:'POST',token:g,body:{sessionId:session.sessionId,score:50}})).status).toBe(200);
    expect((await req('/v1/games/demo/saves/0',{method:'PUT',token:g,body:{expectedVersion:0,data:{level:3}}})).status).toBe(200);
    const linked=await req('/v1/auth/link-guest',{method:'POST',token:p,body:{guestToken:g}});
    expect(linked.status).toBe(200);
    expect((await req('/v1/games/demo/player',{token:g})).status).toBe(401);
    expect(await (await req('/v1/games/demo/player',{token:p})).json()).toEqual({playerId:id,displayName:'Guest one'});
    expect(await (await req('/v1/games/demo/saves/0',{token:p})).json()).toMatchObject({version:1,data:{level:3}});
    const scores=await (await req(path,{token:p})).json() as {entries:{score:number;playerId:string}[]};
    expect(scores.entries).toContainEqual(expect.objectContaining({score:50,playerId:id}));
  });
  it('refuses overlapping memberships without deleting either token or save',async()=>{
    const g=await guest(),p=await permanent('conflict@example.com');
    for(const token of [g,p])expect((await req('/v1/games/demo/player',{method:'PUT',token,body:{displayName:'Player'}})).status).toBe(200);
    expect((await req('/v1/games/demo/saves/0',{method:'PUT',token:g,body:{expectedVersion:0,data:{level:1}}})).status).toBe(200);
    expect((await req('/v1/games/demo/saves/0',{method:'PUT',token:p,body:{expectedVersion:0,data:{level:2}}})).status).toBe(200);
    expect((await req('/v1/auth/link-guest',{method:'POST',token:p,body:{guestToken:g}})).status).toBe(409);
    expect(await (await req('/v1/games/demo/saves/0',{token:g})).json()).toMatchObject({data:{level:1}});
    expect(await (await req('/v1/games/demo/saves/0',{token:p})).json()).toMatchObject({data:{level:2}});
  });
});
