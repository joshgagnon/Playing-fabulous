/// <reference types="@cloudflare/vitest-plugin/types" />
import { env, SELF, applyD1Migrations } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createWorker } from '../src/index';
import type { Env } from '../src/auth';
const raw=env as unknown as Env & {TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1]};
const config:Env={DB:raw.DB,ASSETS:raw.ASSETS,ADMIN_ORIGIN:'https://admin.example',TEAM_DOMAIN:'https://test-team.cloudflareaccess.com',POLICY_AUD:'a'.repeat(64),ADMIN_EMAILS:'admin@example.com'};
let worker:ReturnType<typeof createWorker>, token:string;
const a='6f36c9a0-6c18-4c9b-b7a0-39cf6d1d1131', b='6f36c9a0-6c18-4c9b-b7a0-39cf6d1d1132';
const key=await generateKeyPair('RS256',{extractable:true});
async function sign(email='admin@example.com',opts:{audience?:string;issuer?:string;expires?:number;nbf?:number}={}){
  const now=Math.floor(Date.now()/1000);
  return new SignJWT({email}).setProtectedHeader({alg:'RS256',kid:'test-key'}).setSubject('test-id')
    .setIssuer(opts.issuer??config.TEAM_DOMAIN).setAudience(opts.audience??config.POLICY_AUD)
    .setIssuedAt().setNotBefore(opts.nbf??now-1).setExpirationTime(opts.expires??now+300).sign(key.privateKey);
}
function request(path:string,{method='GET',body,auth=token,origin=config.ADMIN_ORIGIN,csrf='1',overrides={}}:{method?:string;body?:unknown;auth?:string;origin?:string;csrf?:string;overrides?:Partial<Env>}={}){
  return worker.fetch(new Request(config.ADMIN_ORIGIN+path,{method,headers:{
    ...(auth?{'Cf-Access-Jwt-Assertion':auth}:{}),'Origin':origin,'X-Admin-Request':csrf,
    ...(body!==undefined?{'Content-Type':'application/json'}:{})
  },...(body===undefined?{}:{body:JSON.stringify(body)})}),{...config,...overrides});
}
beforeAll(async()=>{
  const jwk=await exportJWK(key.publicKey);
  worker=createWorker(createLocalJWKSet({keys:[{...jwk,kid:'test-key',alg:'RS256'}]}));
  token=await sign();
  await applyD1Migrations(raw.DB,raw.TEST_MIGRATIONS);
  const now=Date.now();
  await raw.DB.batch([
    raw.DB.prepare("INSERT INTO user(id,name,email,email_verified,created_at,updated_at,is_anonymous) VALUES('u1','Alice','a@example.invalid',0,?,?,1),('u2','Bob','b@example.invalid',0,?,?,1)").bind(now,now,now,now),
    raw.DB.prepare("INSERT INTO session(id,expires_at,token,created_at,updated_at,user_id) VALUES('s1',?,'sensitive-token-1',?,?,'u1'),('s2',?,'sensitive-token-2',?,?,'u2')").bind(now+100000,now,now,now+100000,now,now),
    raw.DB.prepare("INSERT INTO game(id,name) VALUES('demo','Demo'),('other','Other')"),
    raw.DB.prepare("INSERT INTO game_player(game_id,user_id,public_id,display_name,created_at) VALUES('demo','u1',?,'Alice',?),('other','u2',?,'Bob',?)").bind(a,now,b,now),
    raw.DB.prepare("INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms) VALUES('demo','high','High','desc',0,10000,0),('other','high','High','desc',0,10000,0)"),
    raw.DB.prepare("INSERT INTO best_score(game_id,board_id,user_id,score,achieved_at) VALUES('demo','high','u1',42,?),('other','high','u2',50,?)").bind(now,now),
    raw.DB.prepare("INSERT INTO game_save(game_id,user_id,slot,data,version,updated_at) VALUES('demo','u1',0,'{\"level\":3}',1,?),('other','u2',0,'{\"level\":4}',1,?)").bind(now,now),
  ]);
});
describe('admin security and API',()=>{
  it('fails closed on missing config, missing token, forged token and untrusted identity headers',async()=>{
    // The committed config is filled in, so an anonymous request is refused rather than reported as unconfigured.
    expect((await SELF.fetch('https://admin.example/api/me')).status).toBe(401);
    expect((await request('/api/me',{auth:''})).status).toBe(401);
    expect((await request('/api/me',{auth:token+'a'})).status).toBe(401);
    expect((await request('/api/me',{overrides:{POLICY_AUD:'REPLACE_ME'}})).status).toBe(503);
    expect((await request('/api/me',{auth:await sign('other@example.com')})).status).toBe(403);
  });
  it('validates audience, issuer, expiration and not-before',async()=>{
    const now=Math.floor(Date.now()/1000);
    for(const opts of [{audience:'b'.repeat(64)},{issuer:'https://wrong.cloudflareaccess.com'},{expires:now-100},{nbf:now+100}]){
      expect((await request('/api/me',{auth:await sign('admin@example.com',opts)})).status).toBe(401);
    }
  });
  it('returns authorized identity and private security headers; gates assets as well',async()=>{
    const r=await request('/api/me');
    expect(r.status).toBe(200);expect(await r.json()).toEqual({email:'admin@example.com'});
    expect(r.headers.get('Cache-Control')).toContain('no-store');
    expect(r.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect((await request('/app.js',{auth:''})).status).toBe(401);
    const asset=await request('/app.js');
    expect(asset.status).toBe(200);expect((await asset.text()).includes('async function api')).toBe(true);
  });
  it('rejects cross-origin or missing anti-CSRF header and invalid input',async()=>{
    const body={id:'new',name:'New',enabled:true};
    expect((await request('/api/games',{method:'POST',body,origin:'https://evil.example'})).status).toBe(403);
    expect((await request('/api/games',{method:'POST',body,csrf:''})).status).toBe(403);
    expect((await request('/api/games',{method:'POST',body:{...body,id:'bad id'}})).status).toBe(400);
  });
  it('creates games, edits availability and prevents duplicate IDs',async()=>{
    const body={id:'new',name:'New game',enabled:true};
    expect((await request('/api/games',{method:'POST',body})).status).toBe(201);
    expect((await request('/api/games',{method:'POST',body})).status).toBe(409);
    expect((await request('/api/games/new',{method:'PUT',body:{name:'Renamed',enabled:false}})).status).toBe(200);
    const row=await raw.DB.prepare("SELECT name,enabled FROM game WHERE id='new'").first();
    expect(row).toEqual({name:'Renamed',enabled:0});
  });
  it('creates boards, permits renaming, prevents changing live scoring rules',async()=>{
    const body={id:'speed',name:'Speed',direction:'asc',minScore:1,maxScore:60000,minDurationMs:0};
    expect((await request('/api/games/new/boards',{method:'POST',body})).status).toBe(201);
    const same={name:'New name',direction:'desc',minScore:0,maxScore:10000,minDurationMs:0};
    expect((await request('/api/games/demo/boards/high',{method:'PUT',body:same})).status).toBe(200);
    expect((await request('/api/games/demo/boards/high',{method:'PUT',body:{...same,direction:'asc'}})).status).toBe(409);
  });
  it('queries player details without credentials, isolates reads and safe search',async()=>{
    const r=await request('/api/games/demo/players?q=Alice');
    const j=await r.json() as {players:{playerId:string}[]};
    expect(j.players.map(x=>x.playerId)).toEqual([a]);
    expect((await request('/api/games/demo/players/'+b)).status).toBe(404);
    const detail=await request('/api/games/demo/players/'+a);
    const text=await detail.text();
    expect(text).not.toContain('sensitive-token');expect(text).not.toContain('a@example.invalid');expect(text).not.toContain('"level"');
    expect((await request('/api/games/demo/players?q='+encodeURIComponent("' OR 1=1 --"))).status).toBe(200);
  });
  it('inspects save explicitly, refuses cross-game target and records audit',async()=>{
    const inspect=(p:string)=>request('/api/games/demo/players/'+p+'/saves/0/inspect',{method:'POST',body:{confirm:true}});
    expect((await inspect(b)).status).toBe(404);
    const r=await inspect(a);expect(r.status).toBe(200);expect(await r.json()).toMatchObject({data:{level:3}});
    const log=await request('/api/audit');expect(await log.text()).toContain('save.inspect');
  });
  it('removes only scoped score, renames and revokes sessions without touching another account',async()=>{
    const remove=(p:string)=>request('/api/games/demo/boards/high/scores/'+p+'/remove',{method:'POST',body:{confirm:true}});
    expect((await remove(b)).status).toBe(404);
    expect((await remove(a)).status).toBe(200);
    expect(await raw.DB.prepare("SELECT score FROM best_score WHERE game_id='other'").first()).toEqual({score:50});
    expect((await request('/api/games/demo/players/'+a+'/name',{method:'PUT',body:{displayName:'New Alice'}})).status).toBe(200);
    expect((await request('/api/games/demo/players/'+a+'/revoke',{method:'POST',body:{confirm:true}})).status).toBe(200);
    expect(await raw.DB.prepare("SELECT id FROM session WHERE id='s1'").first()).toBeNull();
    expect(await raw.DB.prepare("SELECT id FROM session WHERE id='s2'").first()).toEqual({id:'s2'});
    const log=await (await request('/api/audit')).text();expect(log).toContain('player.revoke_all_sessions');expect(log).toContain('admin@example.com');expect(log).not.toContain('sensitive-token');
  });
  it('serves overview counts',async()=>{
    const r=await request('/api/overview'); expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({counts:{memberships:2,games:3,saves:2}});
  });
});
