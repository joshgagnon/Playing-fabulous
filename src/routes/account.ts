import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import { makeAuth, DEVICE_CLIENT, signDeviceSession } from '../auth';
import { ApiError, json, parse } from '../errors';
import { googleEnabled, magicEnabled } from '../mail';
import type { AppEnv, Env } from '../types';
import { DEVICE_HTML, DEVICE_CSS, DEVICE_JS } from '../device-ui';

type C=Context<AppEnv>;
const code=z.string().trim().toUpperCase().regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/);
const pollBody=z.object({deviceCode:z.string().regex(/^[a-zA-Z0-9]{64}$/)}).strict();
const codeBody=z.object({userCode:code}).strict();
const emailBody=z.object({userCode:code,email:z.string().trim().email().max(254).transform(s=>s.toLowerCase())}).strict();
const linkBody=z.object({guestToken:z.string().min(32).max(2048).regex(/^[^\s,]+$/)}).strict();
const GRANT='urn:ietf:params:oauth:grant-type:device_code';
const base=(env:Env)=>new URL(env.BETTER_AUTH_URL).origin;
const ip=(c:C)=>c.req.header('CF-Connecting-IP')??'local';
async function rate(c:C,key:string) {
  if(!(await c.env.AUTH_LIMIT.limit({key})).success)throw new ApiError(429,'rate_limited','Try again later.');
}
const callback=(c:C,userCode:string)=>base(c.env)+'/device?user_code='+encodeURIComponent(userCode);
function internal(c:C,path:string,body?:unknown,headers?:HeadersInit){
  const h=new Headers(headers);
  if(body!==undefined)h.set('Content-Type','application/json');
  return makeAuth(c.env).handler(new Request(new URL('/api/auth'+path,base(c.env)),{
    method:body===undefined?'GET':'POST',headers:h,body:body===undefined?undefined:JSON.stringify(body)
  }));
}
function browserHeaders(c:C) {
  const h=new Headers();
  const cookie=c.req.header('Cookie');if(cookie)h.set('Cookie',cookie);
  h.set('Origin',base(c.env));return h;
}
function sanitizedBrowser(response:Response) {
  const h=new Headers(response.headers);
  // Retain Better Auth session/state cookies; do not return native bearer tokens.
  h.delete('set-auth-token');h.delete('access-control-expose-headers');
  h.set('Cache-Control','no-store');h.set('Referrer-Policy','no-referrer');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers:h});
}
async function browserSession(c:C) {
  const s=await makeAuth(c.env).api.getSession({headers:browserHeaders(c)});
  if(!s || s.user.isAnonymous || !s.user.emailVerified)throw new ApiError(401,'sign_in_required','Sign in to a permanent account first.');
  return s;
}
async function requirePendingCode(c:C,userCode:string) {
  const row=await c.env.DB.prepare('SELECT 1 FROM device_code WHERE user_code=? AND client_id=? AND status=\'pending\' AND expires_at>?').bind(userCode,DEVICE_CLIENT,Date.now()).first();
  if(!row)throw new ApiError(409,'invalid_code','The code is invalid, expired or unavailable.');
}
function callbackRequest(c:C){
  const headers=new Headers(c.req.raw.headers);headers.delete('Authorization');
  return new Request(c.req.raw,{headers});
}
async function hashEmail(email:string) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
export const publicAccount=new Hono<AppEnv>();
publicAccount.post('/device/start',async c=>{
  if(!googleEnabled(c.env)&&!magicEnabled(c.env))throw new ApiError(503,'sign_in_unavailable','Permanent sign-in is not configured.');
  await rate(c,'device-start:'+ip(c));
  const r=await internal(c,'/device/code',{client_id:DEVICE_CLIENT});
  if(!r.ok)throw new ApiError(503,'device_unavailable','Unable to start device sign-in.');
  const body=await r.json() as {device_code:string;user_code:string;verification_uri:string;verification_uri_complete:string;expires_in:number;interval:number};
  return c.json({deviceCode:body.device_code,userCode:body.user_code,verificationUri:body.verification_uri,verificationUriComplete:body.verification_uri_complete,expiresIn:body.expires_in,interval:body.interval},201);
});
publicAccount.post('/device/poll',async c=>{
  const {deviceCode}=await json(c,pollBody);
  const r=await internal(c,'/device/token',{device_code:deviceCode,grant_type:GRANT,client_id:DEVICE_CLIENT});
  const body=await r.json() as {error?:string;access_token?:string;expires_in?:number};
  if(!r.ok){
    const error=body.error;
    if(error==='authorization_pending')return c.json({status:'pending'},202);
    if(error==='slow_down'){c.header('Retry-After','5');return c.json({status:'slow_down'},429);}
    if(error==='expired_token'||error==='invalid_grant'||error==='access_denied')throw new ApiError(409,error,'Device sign-in expired, denied or already redeemed. Start again.');
    if(error==='invalid_request')throw new ApiError(400,'invalid_device_code','Device code invalid or redeemed.');
    throw new ApiError(503,'device_unavailable','Device sign-in unavailable.');
  }
  if(!body.access_token)throw new ApiError(503,'device_unavailable','Missing device session.');
  const token=await signDeviceSession(body.access_token,c.env.BETTER_AUTH_SECRET);
  const s=await makeAuth(c.env).api.getSession({headers:new Headers({Authorization:'Bearer '+token})});
  if(!s||s.user.isAnonymous||!s.user.emailVerified) {
    await c.env.DB.prepare('DELETE FROM session WHERE token=?').bind(body.access_token).run();
    throw new ApiError(401,'invalid_account','Only verified permanent accounts can sign in.');
  }
  return c.json({status:'approved',token,tokenType:'Bearer',expiresIn:body.expires_in});
});

export const protectedAccount=new Hono<AppEnv>();
protectedAccount.get('/account',async c=>{
  const u=await c.env.DB.prepare('SELECT is_anonymous AS isAnonymous,email_verified AS emailVerified,email FROM "user" WHERE id=?').bind(c.get('userId')).first<{isAnonymous:number|null;emailVerified:number;email:string}>();
  if(!u)throw new ApiError(401,'unauthorized','Account unavailable.');
  return c.json({isGuest:Boolean(u.isAnonymous),email:u.isAnonymous?null:u.email,emailVerified:Boolean(u.emailVerified)});
});
protectedAccount.post('/link-guest',async c=>{
  const {guestToken}=await json(c,linkBody), auth=makeAuth(c.env);
  const guest=await auth.api.getSession({headers:new Headers({Authorization:'Bearer '+guestToken})});
  if(!guest||!guest.user.isAnonymous||guest.user.id===c.get('userId'))throw new ApiError(401,'invalid_guest','A separate valid guest session is required.');
  const permanent=await c.env.DB.prepare('SELECT 1 FROM "user" WHERE id=? AND COALESCE(is_anonymous,0)=0 AND email_verified=1').bind(c.get('userId')).first();
  if(!permanent)throw new ApiError(403,'permanent_account_required','Sign in to a verified permanent account first.');
  try {
    await c.env.DB.prepare('INSERT INTO guest_account_link(guest_user_id,permanent_user_id,linked_at) VALUES(?,?,?)')
      .bind(guest.user.id,c.get('userId'),Date.now()).run();
  }catch(err){
    if(String(err).includes('overlapping_membership'))throw new ApiError(409,'guest_link_conflict','Both accounts have progress in at least one game. Nothing was changed. Keep both tokens.');
    if(String(err).includes('invalid_guest_link')||String(err).includes('UNIQUE constraint failed'))throw new ApiError(409,'guest_link_invalid','Guest was already linked or is unavailable.');
    throw err;
  }
  return c.json({linked:true});
});

export const browserAccount=new Hono<AppEnv>();
browserAccount.use('*',async(c,next)=>{
  if(!['/device','/device.css','/device.js'].includes(c.req.path)&&!c.req.path.startsWith('/auth/browser/')&&!c.req.path.startsWith('/api/auth/'))return next();
  c.header('Cache-Control','no-store');c.header('Referrer-Policy','no-referrer');c.header('X-Content-Type-Options','nosniff');
  c.header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  c.header('X-Frame-Options','DENY');
  await next();
});
browserAccount.get('/device',c=>c.html(DEVICE_HTML));
browserAccount.get('/device.css',c=>c.body(DEVICE_CSS,200,{'Content-Type':'text/css; charset=utf-8'}));
browserAccount.get('/device.js',c=>c.body(DEVICE_JS,200,{'Content-Type':'application/javascript; charset=utf-8'}));
browserAccount.use('/auth/browser/*',bodyLimit({maxSize:8192,onError:()=>{throw new ApiError(413,'body_too_large','Request too large.')}}));
browserAccount.use('/auth/browser/*',async(c,next)=>{
  if(c.req.method==='POST'&&(c.req.header('Origin')!==base(c.env)||c.req.header('X-PF-Browser')!=='1'))throw new ApiError(403,'csrf','Request origin not allowed.');
  if(!(await c.env.API_LIMIT.limit({key:'browser:'+ip(c)})).success)throw new ApiError(429,'rate_limited','Try again later.');
  await next();
});
browserAccount.get('/auth/browser/session',async c=>{
  const session=await makeAuth(c.env).api.getSession({headers:browserHeaders(c)});
  return c.json({google:googleEnabled(c.env),magicLink:magicEnabled(c.env),signedIn:Boolean(session&&!session.user.isAnonymous&&session.user.emailVerified),email:session&&!session.user.isAnonymous&&session.user.emailVerified?session.user.email:null});
});
browserAccount.post('/auth/browser/google',async c=>{
  if(!googleEnabled(c.env))throw new ApiError(503,'sign_in_unavailable','Google sign-in is not configured.');
  await rate(c,'browser-google:'+ip(c));
  const {userCode}=await json(c,codeBody);
  await requirePendingCode(c,userCode);
  const r=await internal(c,'/sign-in/social',{provider:'google',callbackURL:callback(c,userCode),errorCallbackURL:callback(c,userCode),disableRedirect:true},browserHeaders(c));
  return sanitizedBrowser(r);
});
browserAccount.post('/auth/browser/magic',async c=>{
  if(!magicEnabled(c.env))throw new ApiError(503,'sign_in_unavailable','Email sign-in is not configured.');
  await rate(c,'browser-magic:'+ip(c));
  const {userCode,email}=await json(c,emailBody);
  await requirePendingCode(c,userCode);
  await rate(c,'magic-email:'+await hashEmail(email));
  // Do not let the magic link plug-in auto-upgrade an anonymous address.
  const existing=await c.env.DB.prepare('SELECT is_anonymous FROM "user" WHERE email=?').bind(email).first<{is_anonymous:number}>();
  if(existing?.is_anonymous)return c.json({sent:true});
  const r=await internal(c,'/sign-in/magic-link',{email,callbackURL:callback(c,userCode),errorCallbackURL:callback(c,userCode)},browserHeaders(c));
  if(!r.ok)throw new ApiError(503,'email_unavailable','Email sign-in unavailable. Try again later.');
  return c.json({sent:true});
});
// Only these two Better Auth callbacks are mounted; no generic auth handler.
browserAccount.get('/api/auth/callback/google',async c=>{
  if(!googleEnabled(c.env))throw new ApiError(503,'sign_in_unavailable','Google sign-in is not configured.');
  return sanitizedBrowser(await makeAuth(c.env).handler(callbackRequest(c)));
});
browserAccount.get('/api/auth/magic-link/verify',async c=>{
  if(!magicEnabled(c.env))throw new ApiError(503,'sign_in_unavailable','Email sign-in is not configured.');
  const url=new URL(c.req.url);
  // Better Auth also validates trusted origins; additionally require our exact portal callback.
  for(const key of ['callbackURL','errorCallbackURL','newUserCallbackURL']){
    const value=url.searchParams.get(key);
    if(value){
      let dest:URL;try{dest=new URL(value,base(c.env));}catch{throw new ApiError(400,'invalid_callback','Invalid sign-in destination.');}
      if(dest.origin!==base(c.env)||dest.pathname!=='/device'||!code.safeParse(dest.searchParams.get('user_code')).success)throw new ApiError(400,'invalid_callback','Invalid sign-in destination.');
    }
  }
  if(!url.searchParams.get('callbackURL'))throw new ApiError(400,'invalid_callback','Missing sign-in destination.');
  return sanitizedBrowser(await makeAuth(c.env).handler(callbackRequest(c)));
});
browserAccount.post('/auth/browser/verify',async c=>{
  await browserSession(c);
  const {userCode}=await json(c,codeBody);
  await rate(c,'verify-code:'+ip(c));
  const r=await internal(c,'/device?user_code='+encodeURIComponent(userCode),undefined,browserHeaders(c));
  const b=await r.json() as {status?:string;client_id?:string};
  if(!r.ok||b.status!=='pending'||b.client_id!==DEVICE_CLIENT)throw new ApiError(409,'invalid_code','The code is invalid, expired or unavailable.');
  return c.json({verified:true});
});
browserAccount.post('/auth/browser/decision',async c=>{
  await browserSession(c);
  const {userCode,approve}=await json(c,z.object({userCode:code,approve:z.boolean()}).strict());
  await rate(c,'approve-code:'+ip(c));
  const r=await internal(c,approve?'/device/approve':'/device/deny',{userCode},browserHeaders(c));
  if(!r.ok)throw new ApiError(409,'invalid_code','Unable to authorize this device.');
  return c.json({approved:approve});
});
browserAccount.post('/auth/browser/logout',async c=>{
  return sanitizedBrowser(await internal(c,'/sign-out',{},browserHeaders(c)));
});
