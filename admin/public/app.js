'use strict';
const content=document.querySelector('#content'),modal=document.querySelector('#modal'),modalInner=document.querySelector('#modal-inner'),toast=document.querySelector('#toast');
const state={page:'overview',game:null,board:null,player:null,q:''};
let revision=0,toastTimer;
const fmt=new Intl.NumberFormat(),dt=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const time=x=>x?dt.format(new Date(x)):'—';
const count=x=>x>10000?'10,000+':fmt.format(x);
function el(tag,attrs={},...children){
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs)){
    if(k==='class')node.className=v;else if(k==='text')node.textContent=v;else if(k==='on')node.addEventListener('click',v);else if(v!==undefined)node.setAttribute(k,v);
  }
  for(const c of children.flat(Infinity))if(c!==null&&c!==undefined)node.append(c instanceof Node?c:document.createTextNode(String(c)));
  return node;
}
function flash(message,bad=false){toast.textContent=message;toast.classList.toggle('bad',bad);toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.hidden=true,5000)}
function btn(label,fn,type='',compact=false){return el('button',{class:'btn '+type+(compact?' compact':''),type:'button',on:()=>Promise.resolve().then(fn).catch(e=>flash(e.message,true))},label)}
function link(label,fn){return el('button',{type:'button',class:'linkbtn',on:()=>Promise.resolve().then(fn).catch(e=>flash(e.message,true))},label)}
async function api(path,{method='GET',body}={}){
  let r;try{r=await fetch('/api'+path,{method,credentials:'same-origin',redirect:'error',headers:body!==undefined?{'Content-Type':'application/json','X-Admin-Request':'1'}:{},body:body!==undefined?JSON.stringify(body):undefined})}catch{throw new Error('Connection or Access session expired. Reload to sign in again.')}
  let json;try{json=await r.json()}catch{throw new Error('Unexpected response. Reload to sign in again.')}
  if(!r.ok)throw new Error(json.error?.message||'Request failed ('+r.status+')');
  return json;
}
const e=encodeURIComponent;
function path(g='/'){return '/games/'+e(state.game)+g}
function go(page,{game=null,board=null,player=null,q=''}={}){Object.assign(state,{page,game,board,player,q});render()}
function heading(title,subtitle,action){return el('div',{class:'heading'},el('div',{},el('h1',{},title),el('p',{class:'sub'},subtitle)),action)}
function panel(title,body,action){return el('section',{class:'panel'},el('div',{class:'panel-head'},el('h2',{},title),action),body)}
function metric(label,value){return el('div',{class:'metric'},el('span',{},label),el('strong',{},count(value)))}
function table(headers,rows,empty='Nothing here yet.'){if(!rows.length)return el('div',{class:'empty'},empty);return el('div',{class:'table-wrap'},el('table',{},el('thead',{},el('tr',{},headers.map(h=>el('th',{scope:'col'},h)))),el('tbody',{},rows.map(row=>el('tr',{},row.map(c=>el('td',{},c)))))))}
function status(on){return el('span',{class:'pill '+(on?'on':'off')},on?'Enabled':'Disabled')}
function actions(...children){return el('div',{class:'actions'},children)}
function field(label,input){return el('label',{class:'field'},el('span',{},label),input)}
function input(name,value='',type='text',attrs={}){return el('input',{name,value,type,...attrs})}
function select(name,options,value){const s=el('select',{name},options.map(x=>el('option',{value:x[0]},x[1])));s.value=String(value??'');return s}
function showForm(title,fields,onSubmit,notice){
  const errors=el('div',{class:'error'});errors.hidden=true;
  const submit=el('button',{class:'btn primary',type:'submit'},'Save');
  const f=el('form',{class:'form-stack'},notice?el('div',{class:'notice'},notice):null,fields,errors,el('div',{class:'form-actions'},btn('Cancel',()=>modal.close()),submit));
  f.addEventListener('submit',async ev=>{ev.preventDefault();submit.disabled=true;errors.hidden=true;try{await onSubmit(new FormData(f));modal.close();flash('Saved');await render()}catch(err){errors.textContent=err.message;errors.hidden=false}finally{submit.disabled=false}});
  modalInner.replaceChildren(el('div',{class:'modal-head'},el('h2',{},title),btn('Close',()=>modal.close(),' ',true)),f);
  modal.showModal();
}
function confirmAction(title,message,action){
  const errorBox=el('div',{class:'error'});errorBox.hidden=true;
  const yes=btn('Confirm',async()=>{yes.disabled=true;try{await action();modal.close();flash('Action completed');await render()}catch(err){errorBox.textContent=err.message;errorBox.hidden=false}finally{yes.disabled=false}},'danger');
  modalInner.replaceChildren(el('div',{class:'modal-head'},el('h2',{},title)),el('p',{class:'sub'},message),errorBox,el('div',{class:'form-actions'},btn('Cancel',()=>modal.close()),yes));
  modal.showModal();
}
function gameForm(game){
  const isNew=!game;
  showForm(isNew?'Create game':'Edit game',[
    isNew?field('Game ID (lowercase URL slug)',input('id','','text',{required:'',pattern:'[a-z0-9][a-z0-9\\-]{0,47}',maxlength:'48'})):null,
    field('Game name',input('name',game?.name??'','text',{required:'',maxlength:'80'})),
    field('Availability',select('enabled',[['true','Enabled'],['false','Disabled']],String(game?!!game.enabled:true))),
  ],async f=>{const body={name:String(f.get('name')),enabled:f.get('enabled')==='true'};await api(isNew?'/games':'/games/'+e(game.id),{method:isNew?'POST':'PUT',body:isNew?{id:String(f.get('id')),...body}:body})},'Disabled games are inaccessible via the public API. Existing player data is retained.');
}
function boardForm(board){
  const isNew=!board;
  showForm(isNew?'Create leaderboard':'Edit leaderboard',[
    isNew?field('Leaderboard ID',input('id','','text',{required:'',pattern:'[a-z0-9][a-z0-9\\-]{0,47}',maxlength:'48'})):null,
    field('Name',input('name',board?.name??'','text',{required:'',maxlength:'80'})),
    field('Ranking',select('direction',[['desc','Higher score wins'],['asc','Lower score wins']],board?.direction??'desc')),
    el('div',{class:'form-row'},field('Minimum score',input('minScore',board?.minScore??0,'number',{required:'',step:'1'})),field('Maximum score',input('maxScore',board?.maxScore??1000000,'number',{required:'',step:'1'}))),
    field('Minimum run duration (ms)',input('minDurationMs',board?.minDurationMs??0,'number',{required:'',min:'0',max:'1799999',step:'1'}))
  ],async f=>{const body={name:String(f.get('name')),direction:String(f.get('direction')),minScore:Number(f.get('minScore')),maxScore:Number(f.get('maxScore')),minDurationMs:Number(f.get('minDurationMs'))};await api(path('/boards'+(isNew?'':'/'+e(board.id))),{method:isNew?'POST':'PUT',body:isNew?{id:String(f.get('id')),...body}:body})},isNew?null:'Scoring rules cannot change after scoring activity. Rename the board or create a new ID for a new mode or season.');
}
async function gameList(){
  const {games}=await api('/games');return games;
}
function gamesTable(games){return table(['Game','ID','Status','Actions'],games.map(g=>[link(g.name,()=>go('games',{game:g.id})),el('span',{class:'mono'},g.id),status(g.enabled),actions(btn('Manage',()=>go('games',{game:g.id}),'',true),btn('Edit',()=>gameForm(g),'',true))]),'No games registered. Create your first game.')}
async function overview(){
  const {games,counts}=await api('/overview');
  return [heading('Overview','Manage your games and monitor player activity.',btn('New game',()=>gameForm(),'primary')),
    el('div',{class:'cards'},metric('Games',counts.games),metric('Game memberships',counts.memberships),metric('Personal bests',counts.bestScores),metric('Cloud saves',counts.saves)),
    el('div',{class:'activity'},metric('New memberships · 24h',counts.newMembers24h),metric('Score runs started · 24h',counts.runs24h)),
    panel('Games',gamesTable(games),link('Manage games',()=>go('games'))),
    panel('Infrastructure usage',el('div',{class:'panel-body'},el('p',{class:'sub'},'For actual HTTP request volume, errors, CPU consumption and D1 usage, use Cloudflare’s own metrics. Counts above are capped at 10,000+ and reflect database activity, not total API requests.'),el('p',{class:'sub'},el('a',{href:'https://dash.cloudflare.com/',target:'_blank',rel:'noopener noreferrer'},'Open Cloudflare dashboard ↗'))))];
}
async function gamesPage(){
  const games=await gameList();if(!state.game)return [heading('Games & leaderboards','Create and configure your games.',btn('New game',()=>gameForm(),'primary')),panel('Registered games',gamesTable(games))];
  const game=games.find(g=>g.id===state.game);if(!game)return [heading('Game not found','Select a registered game.',btn('Back',()=>go('games')))];
  const {boards}=await api(path('/boards'));
  const crumb=el('div',{class:'breadcrumb'},link('Games',()=>go('games')),' / ',game.name);
  if(state.board){
    const board=boards.find(b=>b.id===state.board);if(!board)throw new Error('Leaderboard not found.');
    const {entries}=await api(path('/boards/'+e(board.id)+'/scores'));
    return [crumb,el('div',{class:'breadcrumb'},link('Leaderboards',()=>go('games',{game:game.id})),' / ',board.name),heading(board.name,game.name+' · '+(board.direction==='asc'?'Lower score wins':'Higher score wins'),btn('Edit rules',()=>boardForm(board))),
      panel('Top personal bests',table(['Rank','Player','Score','Achieved','Actions'],entries.map((r,i)=>[i+1,link(r.displayName,()=>go('players',{game:game.id,player:r.playerId})),fmt.format(r.score),time(r.achievedAt),btn('Remove',()=>confirmAction('Remove personal best?','This removes the current entry, but the player can submit another score in a new run.',()=>api(path('/boards/'+e(board.id)+'/scores/'+e(r.playerId)+'/remove'),{method:'POST',body:{confirm:true}})),'danger',true)])))];
  }
  return [crumb,heading(game.name,'Game ID: '+game.id,actions(status(game.enabled),btn('Edit game',()=>gameForm(game)),btn('New leaderboard',()=>boardForm(),'primary'))),panel('Leaderboards',table(['Name','Ranking','Score range','Minimum run','Actions'],boards.map(b=>[link(b.name,()=>go('games',{game:game.id,board:b.id})),b.direction==='desc'?'Highest':'Lowest',fmt.format(b.minScore)+' – '+fmt.format(b.maxScore),fmt.format(b.minDurationMs)+' ms',actions(btn('Scores',()=>go('games',{game:game.id,board:b.id}),'',true),btn('Edit',()=>boardForm(b),'',true))]),'No leaderboards yet.'),link('View players',()=>go('players',{game:game.id})))];
}
async function inspectSave(game,player,slot){
  const {data,version}=await api('/games/'+e(game)+'/players/'+e(player)+'/saves/'+slot+'/inspect',{method:'POST',body:{confirm:true}});
  modalInner.replaceChildren(el('div',{class:'modal-head'},el('h2',{},'Save slot '+slot+' · v'+version),btn('Close',()=>modal.close())),el('p',{class:'sub'},'Read-only inspection. This action is recorded in the audit log.'),el('pre',{},JSON.stringify(data,null,2)));
  modal.showModal();
}
async function playersPage(){
  const games=await gameList();if(!games.length)return [heading('Players','Create a game before managing players.'),btn('Create game',()=>gameForm(),'primary')];
  if(!state.game||!games.some(g=>g.id===state.game))state.game=games[0].id;
  const game=games.find(g=>g.id===state.game);
  if(state.player){
    const p=state.player,{player,saves,scores}=await api(path('/players/'+e(p)));
    return [el('div',{class:'breadcrumb'},link('Players',()=>go('players',{game:game.id})),' / ',game.name),heading(player.displayName,'Player '+player.playerId,actions(btn('Rename',()=>showForm('Rename player',[field('Display name',input('displayName',player.displayName,'text',{required:'',maxlength:'32'}))],f=>api(path('/players/'+e(p)+'/name'),{method:'PUT',body:{displayName:String(f.get('displayName'))}}),'Players can change their own name again.')),btn('Revoke sessions',()=>confirmAction('Revoke all player sessions?','This signs the account out of ALL games. Guest-only accounts cannot recover their progress after revocation. Use only for a justified security or moderation reason.',()=>api(path('/players/'+e(p)+'/revoke'),{method:'POST',body:{confirm:true}})),'danger'))),
      panel('Cloud saves',table(['Slot','Version','Size','Last updated','Action'],saves.map(s=>[s.slot,s.version,fmt.format(s.bytes)+' B',time(s.updatedAt),btn('Inspect JSON',()=>inspectSave(game.id,p,s.slot),'',true)]),'No cloud saves.')),
      panel('Personal bests',table(['Leaderboard','Score','Achieved'],scores.map(s=>[link(s.boardId,()=>go('games',{game:game.id,board:s.boardId})),fmt.format(s.score),time(s.achievedAt)]),'No personal bests.'))];
  }
  const {players}=await api(path('/players')+'?q='+e(state.q));
  const chooser=select('game',games.map(g=>[g.id,g.name]),game.id);chooser.addEventListener('change',()=>go('players',{game:chooser.value}));
  const search=input('q',state.q,'search',{placeholder:'Display name or exact public ID',maxlength:'80'});
  const form=el('form',{class:'toolbar'},field('Game',chooser),el('div',{class:'search'},field('Search players',search)),el('button',{class:'btn primary',type:'submit'},'Search'));form.addEventListener('submit',ev=>{ev.preventDefault();go('players',{game:game.id,q:search.value})});
  return [heading('Players','Find profiles, review saves and moderate scores.'),form,panel('Matching players',table(['Display name','Public player ID','Joined','Action'],players.map(p=>[link(p.displayName,()=>go('players',{game:game.id,player:p.playerId})),el('span',{class:'mono'},p.playerId),time(p.createdAt),btn('View',()=>go('players',{game:game.id,player:p.playerId}),'',true)]),'No matching players.'),el('span',{class:'muted small'},'Up to 50 results'))];
}
async function auditPage(){const {entries}=await api('/audit');return [heading('Audit log','Recent operator actions and explicit save inspections.'),panel('Latest 100 events',table(['Time','Actor','Action','Target'],entries.map(r=>[time(r.createdAt),r.actor,el('span',{class:'mono'},r.action),el('span',{class:'mono'},r.target)]),'No operator actions recorded.'))]}
async function render(){
  const id=++revision;
  document.querySelectorAll('[data-page]').forEach(b=>{const active=b.dataset.page===state.page;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
  content.setAttribute('aria-busy','true');content.replaceChildren(el('p',{class:'muted'},'Loading…'));
  try{const children=await ({overview,games:gamesPage,players:playersPage,audit:auditPage}[state.page])();if(id===revision)content.replaceChildren(...children)}catch(err){if(id===revision)content.replaceChildren(el('div',{class:'error'},err.message),btn('Retry',render))}
  finally{if(id===revision)content.removeAttribute('aria-busy')}
}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.page)));
api('/me').then(r=>{document.querySelector('#identity').textContent=r.email;render()}).catch(err=>{document.querySelector('#identity').textContent='Unavailable';content.replaceChildren(el('div',{class:'error'},err.message),btn('Reload',()=>location.reload()))});
