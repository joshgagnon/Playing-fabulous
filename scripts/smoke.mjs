// Local smoke test; never targets remote URLs without an explicit code change.
const base = 'http://localhost:8787';
let token;
async function request(path, method='GET', data) {
  const response=await fetch(base+path,{method,headers:{
    ...(token?{Authorization:'Bearer '+token}:{}),
    ...(data!==undefined?{'Content-Type':'application/json'}:{})
  },...(data!==undefined?{body:JSON.stringify(data)}:{})});
  if(!response.ok) throw new Error(method+' '+path+' failed: HTTP '+response.status);
  return response.json();
}
await request('/health');
token=(await request('/v1/auth/guest','POST')).token;
const game='/v1/games/demo',board=game+'/leaderboards/high-score';
await request(game+'/player','PUT',{displayName:'Smoke '+crypto.randomUUID().slice(0,8)});
const {sessionId}=await request(board+'/sessions','POST');
await request(board+'/scores','POST',{sessionId,score:4200});
const entries=await request(board);
await request(game+'/saves/0','PUT',{expectedVersion:0,data:{level:2}});
const save=await request(game+'/saves/0');
if(save.version!==1 || save.data.level!==2 || !entries.entries.some(e=>e.score===4200)) throw new Error('Unexpected response');
await request('/v1/auth/logout','POST');
console.log('Smoke test passed: guest, score, leaderboard, save and logout.');
