import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { makeAuth, origins } from './auth';
import { ApiError, handleError } from './errors';
import { openapi } from './openapi';
import games from './routes/games';
import {browserAccount,publicAccount,protectedAccount} from './routes/account';
import type { AppEnv, Env, Limiter } from './types';

const app = new Hono<AppEnv>();
app.onError(handleError);
app.notFound(c=>c.json({error:{code:'not_found',message:'Endpoint not found.'}},404));
app.use('*',async(c,next)=>{
  c.header('Cache-Control','no-store');
  c.header('X-Content-Type-Options','nosniff');
  await next();
});
app.use('/v1/*',async(c,next)=>{
  const origin=c.req.header('Origin');
  if (origin && origin!==new URL(c.env.BETTER_AUTH_URL).origin && !origins(c.env).includes(origin)) throw new ApiError(403,'origin_not_allowed','Origin not allowed.');
  return cors({origin: origins(c.env),allowMethods:['GET','POST','PUT','OPTIONS'],allowHeaders:['Authorization','Content-Type'],exposeHeaders:['X-Session-Expires-At','Retry-After'],maxAge:600})(c,next);
});
app.use('/v1/*',bodyLimit({maxSize:200*1024,onError:()=>{throw new ApiError(413,'body_too_large','Request too large.');}}));
async function rate(binding:Limiter,key:string) {
  if (!(await binding.limit({key})).success) throw new ApiError(429,'rate_limited','Try again later.');
}
app.use('/v1/*',async(c,next)=>{
  await rate(c.env.API_LIMIT,c.req.header('CF-Connecting-IP')??'local');
  await next();
});
app.get('/health',c=>c.json({status:'ok'}));
app.get('/openapi.json',c=>c.json(openapi));
app.route('/',browserAccount);
app.route('/v1/auth',publicAccount);
// Only explicitly supported auth operations are exposed. Never mount all Better Auth routes.
app.post('/v1/auth/guest',async c=>{
  await rate(c.env.AUTH_LIMIT,c.req.header('CF-Connecting-IP')??'local');
  const auth=makeAuth(c.env);
  const response=await auth.handler(new Request(new URL('/api/auth/sign-in/anonymous',c.env.BETTER_AUTH_URL), {
    method:'POST',headers:{'Content-Type':'application/json'},body:'{}',
  }));
  const token=response.headers.get('set-auth-token');
  if (!response.ok || !token) throw new ApiError(503,'auth_unavailable','Guest authentication unavailable.');
  return c.json({token,tokenType:'Bearer',expiresIn:2592000},201);
});
app.use('/v1/*',async(c,next)=>{
  const authorization=c.req.header('Authorization');
  if (!authorization || !/^Bearer [^\s,]{1,2048}$/i.test(authorization)) throw new ApiError(401,'unauthorized','A valid bearer token is required.');
  const auth=makeAuth(c.env);
  const session=await auth.api.getSession({headers:new Headers({Authorization:authorization})});
  if (!session) throw new ApiError(401,'unauthorized','Session invalid or expired.');
  c.set('userId',session.user.id);
  c.header('X-Session-Expires-At',String(session.session.expiresAt.getTime()));
  if (c.req.method!=='GET' && c.req.method!=='HEAD') await rate(c.env.WRITE_LIMIT,session.user.id);
  await next();
});
app.post('/v1/auth/logout',async c=>{
  const response=await makeAuth(c.env).handler(new Request(new URL('/api/auth/sign-out',c.env.BETTER_AUTH_URL), {
    method:'POST',headers:{Authorization:c.req.header('Authorization')!,'Content-Type':'application/json'},body:'{}',
  }));
  if (!response.ok) throw new ApiError(503,'auth_unavailable','Unable to revoke session.');
  return c.json({success:true});
});
app.route('/v1/auth',protectedAccount);
app.route('/v1/games',games);
export default {
  fetch:app.fetch,
  // Bounded housekeeping; keep expired runs for one day to support debugging.
  async scheduled(_event:ScheduledController,env:Env,ctx:ExecutionContext) {
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare('DELETE FROM score_session WHERE id IN (SELECT id FROM score_session WHERE expires_at<? LIMIT 500)').bind(Date.now()-86400000),
      env.DB.prepare('DELETE FROM session WHERE id IN (SELECT id FROM session WHERE expires_at<? LIMIT 500)').bind(Date.now()),
      env.DB.prepare('DELETE FROM device_code WHERE id IN (SELECT id FROM device_code WHERE expires_at<? LIMIT 500)').bind(Date.now()),
      env.DB.prepare('DELETE FROM verification WHERE id IN (SELECT id FROM verification WHERE expires_at<? LIMIT 500)').bind(Date.now())
    ]));
  }
};
