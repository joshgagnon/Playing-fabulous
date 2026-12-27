export const DEVICE_HTML=String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Playing Fabulous — Sign in</title><link rel="stylesheet" href="/device.css"><script src="/device.js" defer></script></head>
<body><main class="card"><header><span class="mark">PF</span><div><strong>Playing Fabulous</strong><p>Player sign-in</p></div></header>
<h1>Connect your game</h1><p class="intro">Enter the code shown in the game you want to sign into.</p>
<label for="code">Game code</label><input id="code" maxlength="10" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="10-character code">
<p id="hint" class="hint">Only approve a device you have in your possession. Never use a code sent to you by someone else.</p>
<div id="signed-out" hidden>
<button id="google" class="google" hidden>Continue with Google</button>
<form id="magic" hidden><label for="email">Email address</label><input id="email" type="email" maxlength="254" autocomplete="email" required><button class="primary" type="submit">Email me a sign-in link</button></form>
</div>
<div id="signed-in" hidden><p class="account" id="account"></p><button id="verify" class="primary">Review device</button><button id="logout" class="secondary">Use a different account</button></div>
<div id="approve" hidden><div class="review"><b>Playing Fabulous game access</b><p>Grants your device access to your player account, scores and cloud saves.</p><p>Confirm this code matches your game:</p><strong id="review-code"></strong></div><button id="allow" class="primary">Approve device</button><button id="deny" class="secondary">Deny</button></div>
<p id="message" role="status" aria-live="polite">Checking sign-in…</p>
</main></body></html>`;
export const DEVICE_CSS=String.raw`
:root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#edf0f3;color:#202a37}*{box-sizing:border-box}body{min-height:100dvh;margin:0;display:grid;place-items:center;padding:20px}.card{background:#fff;border:1px solid #dde2e7;border-radius:17px;padding:30px;width:min(100%,450px);box-shadow:0 14px 50px #202a3710}header{display:flex;gap:12px;align-items:center;margin-bottom:30px}header strong{font-size:16px}header p{font-size:12px;color:#697585;margin:4px 0 0}.mark{display:grid;place-items:center;font-weight:800;background:#ed8e54;color:#172434;border-radius:11px;width:43px;height:43px}h1{font-size:27px;letter-spacing:-.8px;margin:0 0 8px}.intro,.hint,.account{color:#657184;line-height:1.55;font-size:14px}.intro{margin:0 0 20px}.hint{font-size:12px;margin:8px 0 18px}label{display:block;font-size:13px;font-weight:650;margin:12px 0 7px}input{display:block;width:100%;padding:12px;border:1px solid #cbd4de;border-radius:8px;font:inherit;color:#202a37}#code{text-transform:uppercase;letter-spacing:2px;font-family:ui-monospace,monospace;font-weight:700}button{display:block;width:100%;border:1px solid #d8dfe5;border-radius:8px;padding:12px;margin-top:11px;font:inherit;font-weight:650;color:#263547;background:white;cursor:pointer}button:hover{background:#f3f5f7}.primary{background:#b9552b;color:white;border-color:#b9552b}.primary:hover{background:#9b4524}.secondary{color:#48566b}.google{color:#202a37}.review{border:1px solid #d6e0ea;background:#f6f8fa;padding:16px;border-radius:9px;font-size:14px;line-height:1.5}.review p{color:#657184}.review strong{display:block;letter-spacing:2px;font-family:ui-monospace,monospace;font-size:19px}#message{white-space:pre-wrap;color:#576476;line-height:1.5;font-size:13px;min-height:18px;margin:18px 0 0}#message.error{color:#a33131}[hidden]{display:none!important}button:disabled{opacity:.6;cursor:wait}input:focus-visible,button:focus-visible{outline:3px solid #ed8e54;outline-offset:2px}@media(max-width:480px){.card{padding:22px}}`;
export const DEVICE_JS=String.raw`
'use strict';
const by=id=>document.getElementById(id), msg=by('message'), field=by('code');
const initial=new URLSearchParams(location.search);field.value=initial.get('user_code')||'';
let verifiedCode=null,busy=false;
function message(s,error=false){msg.textContent=s;msg.classList.toggle('error',error)}
function userCode(){const value=field.value.trim().toUpperCase();if(!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/.test(value))throw Error('Enter the 10-character code displayed in your game.');return value}
async function api(name,body){
 const r=await fetch('/auth/browser/'+name,{credentials:'same-origin',method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json','X-PF-Browser':'1'},...(body===undefined?{}:{body:JSON.stringify(body)})});
 let j;try{j=await r.json()}catch{throw Error('Sign-in service unavailable. Try again.')}
 if(!r.ok)throw Error(j.error?.message||'Sign-in failed. Please try again.');
 return j;
}
async function run(fn){if(busy)return;busy=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn()}catch(e){message(e.message,true)}finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false)}}
function on(id,fn){by(id).addEventListener('click',()=>run(fn))}
async function refresh(){
 const s=await api('session');
 by('signed-out').hidden=s.signedIn;by('signed-in').hidden=!s.signedIn;by('approve').hidden=true;
 by('google').hidden=!s.google;by('magic').hidden=!s.magicLink;by('account').textContent=s.email?'Signed in as '+s.email:'';
 message(!s.signedIn&&!s.google&&!s.magicLink?'Permanent sign-in is not configured yet.':initial.has('error')?'Sign-in failed or expired. Please try again.':'',initial.has('error'));
}
on('google',async()=>{const r=await api('google',{userCode:userCode()});if(!r.url)throw Error('Missing Google sign-in URL.');const dest=new URL(r.url);if(dest.protocol!=='https:'||dest.hostname!=='accounts.google.com')throw Error('Unexpected Google sign-in destination.');location.assign(dest.href)});
by('magic').addEventListener('submit',ev=>{ev.preventDefault();run(async()=>{await api('magic',{userCode:userCode(),email:by('email').value});message('If the address can receive sign-in mail, a link will arrive shortly. Open it, then review the device.');})});
on('verify',async()=>{verifiedCode=userCode();await api('verify',{userCode:verifiedCode});field.readOnly=true;by('review-code').textContent=verifiedCode;by('signed-in').hidden=true;by('approve').hidden=false;message('Check that the code matches the one on your game.');});
on('logout',async()=>{await api('logout',{});field.readOnly=false;verifiedCode=null;await refresh()});
async function decide(approve){if(!verifiedCode)throw Error('Review the device first.');await api('decision',{userCode:verifiedCode,approve});by('approve').hidden=true;by('signed-in').hidden=true;by('signed-out').hidden=true;message(approve?'Device approved. Return to your game.':'Device denied. You can close this window.');}
on('allow',()=>decide(true));on('deny',()=>decide(false));
refresh().catch(e=>message(e.message,true));
`;
