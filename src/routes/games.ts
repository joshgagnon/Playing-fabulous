import { Hono } from 'hono';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { game, gamePlayer, leaderboard } from '../db/schema';
import { ApiError, json, parse } from '../errors';
import { identifier, joinBody, submitBody, limitSchema, slotSchema, saveBody, saveText, MAX_SAVE_BYTES } from '../validation';
import type { AppEnv } from '../types';

const router = new Hono<AppEnv>();
router.get('/', async c => {
  const games = await drizzle(c.env.DB).select({id:game.id,name:game.name}).from(game).where(eq(game.enabled,true)).orderBy(game.id).limit(100);
  return c.json({games});
});
router.use('/:gameId/*', async (c,next) => {
  const id = parse(identifier,c.req.param('gameId'));
  const exists = await drizzle(c.env.DB).select({id:game.id}).from(game).where(and(eq(game.id,id),eq(game.enabled,true))).get();
  if (!exists) throw new ApiError(404,'game_not_found','Game not found.');
  await next();
});
router.put('/:gameId/player', async c => {
  const gameId = c.req.param('gameId');
  const userId = c.get('userId');
  const {displayName} = await json(c,joinBody);
  const player = await drizzle(c.env.DB).insert(gamePlayer).values({gameId,userId,displayName,publicId:crypto.randomUUID(),createdAt:Date.now()})
    .onConflictDoUpdate({target:[gamePlayer.gameId,gamePlayer.userId],set:{displayName}})
    .returning({playerId:gamePlayer.publicId,displayName:gamePlayer.displayName}).get();
  return c.json(player);
});
router.use('/:gameId/*', async (c,next) => {
  const member = await c.env.DB.prepare('SELECT 1 FROM game_player WHERE game_id=? AND user_id=?').bind(c.req.param('gameId'),c.get('userId')).first();
  if (!member) throw new ApiError(403,'not_joined','Join this game first.');
  await next();
});
router.get('/:gameId/player', async c => {
  const player = await drizzle(c.env.DB).select({playerId:gamePlayer.publicId,displayName:gamePlayer.displayName}).from(gamePlayer).where(and(eq(gamePlayer.gameId,c.req.param('gameId')),eq(gamePlayer.userId,c.get('userId')))).get();
  return c.json(player);
});
router.get('/:gameId/leaderboards', async c => {
  const boards = await drizzle(c.env.DB).select({id:leaderboard.id,name:leaderboard.name,direction:leaderboard.direction,minScore:leaderboard.minScore,maxScore:leaderboard.maxScore,minDurationMs:leaderboard.minDurationMs,cadence:leaderboard.cadence}).from(leaderboard).where(and(eq(leaderboard.gameId,c.req.param('gameId')),isNull(leaderboard.parentId))).orderBy(leaderboard.id).limit(100);
  return c.json({leaderboards:boards});
});
router.use('/:gameId/leaderboards/:boardId/*', async (c,next) => {
  parse(identifier,c.req.param('boardId')); await next();
});
// Players use their local date, which is always within one day of the UTC date.
function openDate(date:string) {
  const day=Date.parse(date+'T00:00:00Z'), today=Math.floor(Date.now()/86400000)*86400000;
  return Math.abs(day-today)<=86400000; // false for NaN, so impossible dates are rejected
}
async function board(db:D1Database, gameId:string, boardId:string) {
  const find = (id:string) => drizzle(db).select().from(leaderboard).where(and(eq(leaderboard.gameId,gameId),eq(leaderboard.id,id))).get();
  let b = await find(boardId);
  const [,template,date] = /^(.+)-(\d{4}-\d{2}-\d{2})$/.exec(boardId) ?? [];
  if (!b && template && openDate(date)) {
    // Creates at most one row per open date and template. Rules are copied, so later template edits leave past days alone.
    await db.prepare(`INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms,parent_id)
      SELECT game_id,?,name||' '||?,direction,min_score,max_score,min_duration_ms,id FROM leaderboard
      WHERE game_id=? AND id=? AND cadence='daily' ON CONFLICT DO NOTHING`).bind(boardId,date,gameId,template).run();
    b = await find(boardId);
  }
  if (!b) throw new ApiError(404,'leaderboard_not_found','Leaderboard not found.');
  return b;
}
router.get('/:gameId/leaderboards/:boardId', async c => {
  const {gameId,boardId} = c.req.param();
  const b = await board(c.env.DB, gameId,parse(identifier,boardId));
  const limit = parse(limitSchema,c.req.query('limit') ?? '20');
  // Direction is selected only from a server-controlled enum; user values are bound.
  const direction = b.direction === 'asc' ? 'ASC' : 'DESC';
  const {results} = await c.env.DB.prepare(`SELECT p.public_id AS playerId,p.display_name AS displayName,s.score,s.achieved_at AS achievedAt
    FROM best_score s JOIN game_player p ON p.game_id=s.game_id AND p.user_id=s.user_id
    WHERE s.game_id=? AND s.board_id=? ORDER BY s.score ${direction},s.achieved_at ASC,s.user_id ASC LIMIT ?`)
    .bind(gameId,boardId,limit).all<{playerId:string;displayName:string;score:number;achievedAt:number}>();
  return c.json({entries:results.map((r,i)=>({...r,rank:i+1}))});
});
router.post('/:gameId/leaderboards/:boardId/sessions', async c => {
  const {gameId,boardId} = c.req.param();
  const b=await board(c.env.DB,gameId,boardId);
  if (b.cadence==='daily') throw new ApiError(409,'daily_board','Use the dated board, such as '+boardId+'-YYYY-MM-DD.');
  if (b.parentId && !openDate(boardId.slice(-10))) throw new ApiError(409,'board_closed','This daily board has closed.');
  const id=crypto.randomUUID(), now=Date.now(), expiresAt=now+30*60*1000;
  await c.env.DB.prepare('INSERT INTO score_session(id,game_id,board_id,user_id,created_at,expires_at) VALUES(?,?,?,?,?,?)')
    .bind(id,gameId,boardId,c.get('userId'),now,expiresAt).run();
  return c.json({sessionId:id,expiresAt},201);
});
router.post('/:gameId/leaderboards/:boardId/scores', async c => {
  const {gameId,boardId}=c.req.param(), userId=c.get('userId');
  const {sessionId,score}=await json(c,submitBody);
  const b=await board(c.env.DB,gameId,boardId);
  if (score<b.minScore || score>b.maxScore) throw new ApiError(422,'score_out_of_range','Score is outside configured bounds.');
  const now=Date.now();
  // Single guarded statement; trigger updates personal best atomically with session consumption.
  const change=await c.env.DB.prepare(`UPDATE score_session SET score=?,submitted_at=?
    WHERE id=? AND game_id=? AND board_id=? AND user_id=? AND submitted_at IS NULL AND expires_at>?
    AND EXISTS(SELECT 1 FROM leaderboard l JOIN game g ON g.id=l.game_id
      WHERE l.game_id=score_session.game_id AND l.id=score_session.board_id AND g.enabled=1
      AND ? BETWEEN l.min_score AND l.max_score AND ?-score_session.created_at>=l.min_duration_ms)`)
    .bind(score,now,sessionId,gameId,boardId,userId,now,score,now).run();
  if (!change.meta.changes) throw new ApiError(409,'invalid_score_session','Session expired, already used, not owned, or minimum duration not met.');
  const best=await c.env.DB.prepare('SELECT score, achieved_at AS achievedAt FROM best_score WHERE game_id=? AND board_id=? AND user_id=?')
    .bind(gameId,boardId,userId).first<{score:number;achievedAt:number}>();
  return c.json({accepted:true,best});
});
router.get('/:gameId/saves/:slot', async c => {
  const slot=parse(slotSchema,c.req.param('slot'));
  const row=await c.env.DB.prepare('SELECT data,version,updated_at AS updatedAt FROM game_save WHERE game_id=? AND user_id=? AND slot=?')
    .bind(c.req.param('gameId'),c.get('userId'),slot).first<{data:string;version:number;updatedAt:number}>();
  if (!row) throw new ApiError(404,'save_not_found','No save in this slot.');
  return c.json({slot,version:row.version,updatedAt:row.updatedAt,data:JSON.parse(row.data)});
});
router.put('/:gameId/saves/:slot', async c => {
  const slot=parse(slotSchema,c.req.param('slot'));
  const {expectedVersion,data}=await json(c,saveBody);
  const value=saveText(data);
  if (new TextEncoder().encode(value).length>MAX_SAVE_BYTES) throw new ApiError(413,'save_too_large','Save must be at most 32 KiB.');
  const gameId=c.req.param('gameId'), userId=c.get('userId'), now=Date.now();
  const statement=expectedVersion===0
    ? c.env.DB.prepare('INSERT INTO game_save(game_id,user_id,slot,data,version,updated_at) VALUES(?,?,?,?,1,?) ON CONFLICT DO NOTHING').bind(gameId,userId,slot,value,now)
    : c.env.DB.prepare('UPDATE game_save SET data=?,version=version+1,updated_at=? WHERE game_id=? AND user_id=? AND slot=? AND version=?').bind(value,now,gameId,userId,slot,expectedVersion);
  const result=await statement.run();
  if (!result.meta.changes) throw new ApiError(409,'save_conflict','Save version has changed; fetch the latest save.');
  return c.json({slot,version:expectedVersion+1,updatedAt:now});
});
export default router;
