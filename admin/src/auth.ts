import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface Env {
  DB:D1Database;
  ASSETS:Fetcher;
  ADMIN_ORIGIN:string;
  TEAM_DOMAIN:string;
  POLICY_AUD:string;
  ADMIN_EMAILS:string;
}
export interface Identity { email:string }
export class AdminError extends Error {
  constructor(public status:400|401|403|404|409|413|415|503, public code:string, message:string) { super(message); }
}
export type KeyResolver=JWTVerifyGetKey;
const jwksCache=new Map<string,KeyResolver>();
function config(env:Env) {
  const issuer=env.TEAM_DOMAIN;
  const emails=(env.ADMIN_EMAILS??'').split(',').map(x=>x.trim().toLowerCase()).filter(x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer??'') || issuer.includes('replace-me') ||
    !/^[a-f0-9]{64}$/i.test(env.POLICY_AUD??'') || !emails.length ||
    !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(env.ADMIN_ORIGIN??''))
    throw new AdminError(503,'not_configured','Administration is not configured.');
  return {issuer,emails};
}
export async function verifyIdentity(request:Request,env:Env,testResolver?:KeyResolver):Promise<Identity> {
  const {issuer,emails}=config(env);
  const token=request.headers.get('Cf-Access-Jwt-Assertion');
  if(!token || token.length>16384) throw new AdminError(401,'unauthenticated','Cloudflare Access authentication required.');
  let resolver=testResolver??jwksCache.get(issuer);
  if(!resolver) {
    resolver=createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'),{timeoutDuration:5000,cooldownDuration:30000});
    jwksCache.set(issuer,resolver);
  }
  try {
    const {payload}=await jwtVerify(token,resolver,{
      issuer,audience:env.POLICY_AUD,algorithms:['RS256'],requiredClaims:['exp','iat','sub','email'],
      clockTolerance:5,
    });
    const email=typeof payload.email==='string'?payload.email.toLowerCase():'';
    if(!emails.includes(email)) throw new AdminError(403,'forbidden','This account is not an allowed administrator.');
    return {email};
  } catch(err) {
    if(err instanceof AdminError) throw err;
    throw new AdminError(401,'invalid_token','Cloudflare Access assertion could not be verified.');
  }
}
