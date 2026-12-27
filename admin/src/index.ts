import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { AdminError, verifyIdentity, type Env, type Identity, type KeyResolver } from './auth';

type AppEnv={Bindings:Env & {verifiedActor:string};Variables:{actor:string}};
const slug=z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
const label=z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}<>]+$/u);
const playerLabel=label.max(32);
const uuid=z.string().uuid();
const score=z.number().int().min(-1e12).max(1e12);
const gameBody=z.object({id:slug,name:label,enabled:z.boolean()}).strict();
const gameUpdate=gameBody.omit({id:true});
const boardBody=z.object({id:slug,name:label,direction:z.enum(['asc','desc']),minScore:score,maxScore:score,minDurationMs:z.number().int().min(0).max(1799999)}).strict().refine(x=>x.minScore<=x.maxScore,'Minimum must not exceed maximum.');
const boardUpdate=z.object({name:label,direction:z.enum(['asc','desc']),minScore:score,maxScore:score,minDurationMs:z.number().int().min(0).max(1799999)}).strict().refine(x=>x.minScore<=x.maxScore,'Minimum must not exceed maximum.');
const renameBody=z.object({displayName:playerLabel}).strict();
const confirmBody=z.object({confirm:z.literal(true)}).strict();
function parse<T>(schema:z.ZodType<T>,v:unknown):T {
  const result=schema.safeParse(v); if(!result.success) throw new AdminError(400,'invalid_request','Invalid input: '+(result.error.issues[0]?.message??'validation failed'));
  return result.data;
}
function missing(message:string):never {throw new AdminError(404,'not_found',message);}
async function readJson<T>(c: any,schema:z.ZodType<T>):Promise<T> {
  if(!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type')??'')) throw new AdminError(415,'unsupported_media_type','Use application/json.');
  let v;try{v=await c.req.json()}catch{throw new AdminError(400,'invalid_json','Invalid JSON.')}
  return parse(schema,v);
}
const query=async(db:D1Database,sql:string,...args:unknown[]) => (await db.prepare(sql).bind(...args).all<Record<string,unknown>>()).results;
const one=async(db:D1Database,sql:string,...args:unknown[]) => db.prepare(sql).bind(...args).first<Record<string,unknown>>();
function audit(db:D1Database,actor:string,action:string,target:string) {
  return db.prepare('INSERT INTO admin_audit(id,actor,action,target,created_at) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),actor,action,target,Date.now());
}
async function mutate(db:D1Database,statement:D1PreparedStatement,actor:string,action:string,target:string) {
  const [result]=await db.batch([statement,audit(db,actor,action,target)]);
  return result.meta.changes??0;
}
function safeHeaders(response:Response) {
  const h=new Headers(response.headers);
  h.set('Cache-Control','private, no-store, max-age=0');
  h.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  h.set('X-Content-Type-Options','nosniff');
  h.set('X-Frame-Options','DENY');
  h.set('Referrer-Policy','no-referrer');
  h.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers:h});
}
function error(err:unknown) {
  if(err instanceof AdminError) return Response.json({error:{code:err.code,message:err.message}},{status:err.status});
  // Don't dump SQL values, credentials, JWTs or player saves into logs.
  console.error('Admin request failed',err instanceof Error?err.name:'UnknownError');
  return Response.json({error:{code:'internal_error',message:'Request failed. Check migration and bindings.'}},{status:500});
}
export function createWorker(testResolver?:KeyResolver) {
  const app=new Hono<AppEnv>();
  app.onError(err=>error(err));
  app.notFound(()=>Response.json({error:{code:'not_found',message:'Route not found.'}},{status:404}));
  app.use('/api/*',async(c,next)=>{c.set('actor',c.env.verifiedActor);await next();});
  app.use('/api/*',bodyLimit({maxSize:8192,onError:()=>{throw new AdminError(413,'too_large','Request body exceeds limit.')}}));
  app.use('/api/*',async(c,next)=>{
    if(!['GET','HEAD'].includes(c.req.method)) {
      if(c.req.header('Origin')!==c.env.ADMIN_ORIGIN || c.req.header('X-Admin-Request')!=='1') throw new AdminError(403,'csrf','Request origin not allowed.');
    }
    await next();
  });
  app.get('/api/me',c=>c.json({email:c.get('actor')}));
  app.get('/api/overview',async c=>{
    const db=c.env.DB, since=Date.now()-86400000;
    const counts=await db.batch([
      db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM game LIMIT 10001)'),
      db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM game_player LIMIT 10001)'),
      db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM best_score LIMIT 10001)'),
      db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM game_save LIMIT 10001)'),
      db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM game_player WHERE created_at>=? LIMIT 10001)').bind(since),
      db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM score_session WHERE created_at>=? LIMIT 10001)').bind(since),
    ]);
    const values=counts.map(r=>Number((r.results[0] as {n:number}).n));
    const games=await query(db,'SELECT id,name,enabled FROM game ORDER BY name,id LIMIT 100');
    return c.json({games,counts:{games:values[0],memberships:values[1],bestScores:values[2],saves:values[3],newMembers24h:values[4],runs24h:values[5]},cap:10000});
  });
  app.get('/api/games',async c=>c.json({games:await query(c.env.DB,'SELECT id,name,enabled FROM game ORDER BY name,id LIMIT 100')}));
  app.post('/api/games',async c=>{
    const b=await readJson(c,gameBody), db=c.env.DB;
    const changes=await mutate(db,db.prepare('INSERT INTO game(id,name,enabled) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(b.id,b.name,Number(b.enabled)),c.get('actor'),'game.create',b.id);
    if(!changes)throw new AdminError(409,'exists','Game ID already exists.');
    return c.json({ok:true},201);
  });
  app.put('/api/games/:gameId',async c=>{
    const id=parse(slug,c.req.param('gameId')), b=await readJson(c,gameUpdate), db=c.env.DB;
    if(!await mutate(db,db.prepare('UPDATE game SET name=?,enabled=? WHERE id=?').bind(b.name,Number(b.enabled),id),c.get('actor'),'game.update',id))missing('Game not found.');
    return c.json({ok:true});
  });
  app.get('/api/games/:gameId/boards',async c=>{
    const id=parse(slug,c.req.param('gameId'));
    return c.json({boards:await query(c.env.DB,'SELECT id,name,direction,min_score AS minScore,max_score AS maxScore,min_duration_ms AS minDurationMs FROM leaderboard WHERE game_id=? ORDER BY parent_id IS NOT NULL, CASE WHEN parent_id IS NULL THEN id END, substr(id,-10) DESC, id LIMIT 100',id)});
  });
  app.post('/api/games/:gameId/boards',async c=>{
    const id=parse(slug,c.req.param('gameId')), b=await readJson(c,boardBody), db=c.env.DB;
    if(!await one(db,'SELECT 1 FROM game WHERE id=?',id))missing('Game not found.');
    if(!await mutate(db,db.prepare('INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(id,b.id,b.name,b.direction,b.minScore,b.maxScore,b.minDurationMs),c.get('actor'),'leaderboard.create',id+'/'+b.id))throw new AdminError(409,'exists','Leaderboard ID already exists.');
    return c.json({ok:true},201);
  });
  app.put('/api/games/:gameId/boards/:boardId',async c=>{
    const g=parse(slug,c.req.param('gameId')),id=parse(slug,c.req.param('boardId')), b=await readJson(c,boardUpdate),db=c.env.DB;
    if(!await one(db,'SELECT 1 FROM leaderboard WHERE game_id=? AND id=?',g,id))missing('Leaderboard not found.');
    const changed=await mutate(db,db.prepare(`UPDATE leaderboard SET name=?,direction=?,min_score=?,max_score=?,min_duration_ms=? WHERE game_id=? AND id=?
    AND ((direction=? AND min_score=? AND max_score=? AND min_duration_ms=?) OR
    (NOT EXISTS(SELECT 1 FROM score_session WHERE game_id=? AND board_id=?) AND NOT EXISTS(SELECT 1 FROM best_score WHERE game_id=? AND board_id=?)))`)
      .bind(b.name,b.direction,b.minScore,b.maxScore,b.minDurationMs,g,id,b.direction,b.minScore,b.maxScore,b.minDurationMs,g,id,g,id),c.get('actor'),'leaderboard.update',g+'/'+id);
    if(!changed)throw new AdminError(409,'board_in_use','This board has scoring activity. You can rename it or create a new board with different rules.');
    return c.json({ok:true});
  });
  app.get('/api/games/:gameId/boards/:boardId/scores',async c=>{
    const g=parse(slug,c.req.param('gameId')),b=parse(slug,c.req.param('boardId')),db=c.env.DB;
    const board=await one(db,'SELECT direction FROM leaderboard WHERE game_id=? AND id=?',g,b);if(!board)missing('Leaderboard not found.');
    const order=board.direction==='asc'?'ASC':'DESC';
    const rows=await query(db,`SELECT p.public_id AS playerId,p.display_name AS displayName,s.score,s.achieved_at AS achievedAt FROM best_score s JOIN game_player p ON p.game_id=s.game_id AND p.user_id=s.user_id WHERE s.game_id=? AND s.board_id=? ORDER BY s.score ${order},s.achieved_at ASC,s.user_id ASC LIMIT 100`,g,b);
    return c.json({entries:rows});
  });
  app.post('/api/games/:gameId/boards/:boardId/scores/:playerId/remove',async c=>{
    const g=parse(slug,c.req.param('gameId')),b=parse(slug,c.req.param('boardId')),p=parse(uuid,c.req.param('playerId')),db=c.env.DB;
    await readJson(c,confirmBody);
    if(!await mutate(db,db.prepare('DELETE FROM best_score WHERE game_id=? AND board_id=? AND user_id=(SELECT user_id FROM game_player WHERE game_id=? AND public_id=?)').bind(g,b,g,p),c.get('actor'),'score.remove',g+'/'+b+'/'+p))missing('Score not found.');
    return c.json({ok:true});
  });
  app.get('/api/games/:gameId/players',async c=>{
    const g=parse(slug,c.req.param('gameId')),q=parse(z.string().trim().max(80),c.req.query('q')??''),db=c.env.DB;
    const rows=await query(db,'SELECT public_id AS playerId,display_name AS displayName,created_at AS createdAt FROM game_player WHERE game_id=? AND (?=\'\' OR instr(lower(display_name),lower(?))>0 OR public_id=?) ORDER BY created_at DESC,public_id ASC LIMIT 50',g,q,q,q);
    return c.json({players:rows});
  });
  app.get('/api/games/:gameId/players/:playerId',async c=>{
    const g=parse(slug,c.req.param('gameId')),p=parse(uuid,c.req.param('playerId')),db=c.env.DB;
    const player=await one(db,'SELECT public_id AS playerId,display_name AS displayName,created_at AS createdAt FROM game_player WHERE game_id=? AND public_id=?',g,p);if(!player)missing('Player not found.');
    const saves=await query(db,'SELECT slot,version,updated_at AS updatedAt,length(CAST(data AS BLOB)) AS bytes FROM game_save WHERE game_id=? AND user_id=(SELECT user_id FROM game_player WHERE game_id=? AND public_id=?) ORDER BY slot',g,g,p);
    const scores=await query(db,'SELECT board_id AS boardId,score,achieved_at AS achievedAt FROM best_score WHERE game_id=? AND user_id=(SELECT user_id FROM game_player WHERE game_id=? AND public_id=?) ORDER BY board_id LIMIT 100',g,g,p);
    return c.json({player,saves,scores});
  });
  app.put('/api/games/:gameId/players/:playerId/name',async c=>{
    const g=parse(slug,c.req.param('gameId')),p=parse(uuid,c.req.param('playerId')),db=c.env.DB,b=await readJson(c,renameBody);
    if(!await mutate(db,db.prepare('UPDATE game_player SET display_name=? WHERE game_id=? AND public_id=?').bind(b.displayName,g,p),c.get('actor'),'player.rename',g+'/'+p))missing('Player not found.');
    return c.json({ok:true});
  });
  app.post('/api/games/:gameId/players/:playerId/revoke',async c=>{
    const g=parse(slug,c.req.param('gameId')),p=parse(uuid,c.req.param('playerId')),db=c.env.DB;
    await readJson(c,confirmBody);
    if(!await one(db,'SELECT 1 FROM game_player WHERE game_id=? AND public_id=?',g,p))missing('Player not found.');
    const count=await mutate(db,db.prepare('DELETE FROM session WHERE user_id=(SELECT user_id FROM game_player WHERE game_id=? AND public_id=?)').bind(g,p),c.get('actor'),'player.revoke_all_sessions',g+'/'+p);
    return c.json({ok:true,revoked:count});
  });
  app.post('/api/games/:gameId/players/:playerId/saves/:slot/inspect',async c=>{
    const g=parse(slug,c.req.param('gameId')),p=parse(uuid,c.req.param('playerId')),slot=parse(z.string().regex(/^[0-4]$/),c.req.param('slot')),db=c.env.DB;
    await readJson(c,confirmBody);
    const save=await one(db,'SELECT data,version,updated_at AS updatedAt FROM game_save WHERE game_id=? AND user_id=(SELECT user_id FROM game_player WHERE game_id=? AND public_id=?) AND slot=?',g,g,p,Number(slot));
    if(!save)missing('Save not found.');
    await audit(db,c.get('actor'),'save.inspect',g+'/'+p+'/'+slot).run();
    return c.json({slot:Number(slot),version:save.version,updatedAt:save.updatedAt,data:JSON.parse(String(save.data))});
  });
  app.get('/api/audit',async c=>c.json({entries:await query(c.env.DB,'SELECT actor,action,target,created_at AS createdAt FROM admin_audit ORDER BY created_at DESC,id DESC LIMIT 100')}));
  return {
    async fetch(request:Request,env:Env,ctx?:ExecutionContext) {
      try {
        // Production always verifies real Access JWT. Injected key resolver exists only on test-created Worker.
        const identity:Identity=await verifyIdentity(request,env,testResolver);
        const path=new URL(request.url).pathname;
        if(path.startsWith('/api/')) {
          const response=await app.fetch(request,{...env,verifiedActor:identity.email},ctx);
          return safeHeaders(response);
        }
        if(!['GET','HEAD'].includes(request.method))throw new AdminError(404,'not_found','Not found.');
        if(!['/','/index.html','/app.css','/app.js'].includes(path))throw new AdminError(404,'not_found','Not found.');
        return safeHeaders(await env.ASSETS.fetch(request));
      }catch(err){return safeHeaders(error(err));}
    }
  };
}
// No test resolver or local-auth bypass on the deployed Worker.
export default createWorker();
