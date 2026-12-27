import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous, bearer, deviceAuthorization, magicLink } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './db/schema';
import type { Env } from './types';
import { googleEnabled, magicEnabled, sendMagicLink } from './mail';

export const origins = (env: Env) => (env.WEB_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
export const DEVICE_CLIENT='playing-fabulous-game';
export function makeAuth(env: Env) {
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32 || env.BETTER_AUTH_SECRET.startsWith('REPLACE_')) {
    throw new Error('BETTER_AUTH_SECRET missing or invalid');
  }
  const base = new URL(env.BETTER_AUTH_URL);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost','127.0.0.1'].includes(base.hostname))) {
    throw new Error('BETTER_AUTH_URL must use HTTPS outside localhost');
  }
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: base.origin,
    database: drizzleAdapter(drizzle(env.DB, { schema }), { provider: 'sqlite', schema }),
    trustedOrigins: origins(env),
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: false }, // Cloudflare rate limit bindings, enforced before auth.
    account: { encryptOAuthTokens: true },
    socialProviders: googleEnabled(env)?{google:{clientId:env.GOOGLE_CLIENT_ID!,clientSecret:env.GOOGLE_CLIENT_SECRET!,disableImplicitSignUp:false}}:{},
    // Built-in auto-link/delete is not used for games with cloud saves.
    // We explicitly transfer ownership only after proving both sessions.
    plugins: [
      anonymous({disableDeleteAnonymousUser:true,emailDomainName:"anonymous.invalid"}), bearer({ requireSignature: true }),
      deviceAuthorization({verificationUri:base.origin+'/device',expiresIn:'10m',interval:'5s',deviceCodeLength:64,userCodeLength:10,validateClient:id=>id===DEVICE_CLIENT}),
      magicLink({expiresIn:600,storeToken:'hashed',sendMagicLink:async({email,url})=>{
        if(!magicEnabled(env))throw new Error('Email sign-in not configured.');
        await sendMagicLink(env,email,url);
      }}),
    ],
  });
}

// Device Authorization returns a raw, server-created session token (unlike the
// bearer plugin's signed cookie format). Sign only an authenticated plugin
// response, never an arbitrary token supplied by a caller.
export async function signDeviceSession(raw:string,secret:string) {
  if(!/^[a-zA-Z0-9_-]{16,256}$/.test(raw))throw new Error('Unexpected session token format');
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(raw)));
  return encodeURIComponent(raw+'.'+btoa(String.fromCharCode(...sig)));
}
