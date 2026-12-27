import type { Env } from './types';
export function magicEnabled(env:Env) {return Boolean(env.RESEND_API_KEY && env.MAGIC_LINK_FROM);}
export function googleEnabled(env:Env) {return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);}
export async function sendMagicLink(env:Env,email:string,url:string) {
  if(!magicEnabled(env))throw new Error('Email sign-in unavailable.');
  // Fixed provider URL, secrets never sent to the browser or logged.
  const res=await fetch('https://api.resend.com/emails',{
    method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({from:env.MAGIC_LINK_FROM,to:[email],subject:'Sign in to Playing Fabulous',
      text:'Open this link to sign into Playing Fabulous (expires in 10 minutes):\n\n'+url+'\n\nOnly approve a game device you control. If you did not request this email, ignore it.'}),
    signal:AbortSignal.timeout(10000),
  });
  if(!res.ok)throw new Error('Magic link delivery failed.');
}
