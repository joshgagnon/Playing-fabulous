import { z } from 'zod';
import { joinBody, submitBody, saveBody } from './validation';
const ref = (name:string) => ({$ref:'#/components/schemas/'+name});
const json = (schema:object) => ({'application/json':{schema}});
const response = (description:string,schema:object) => ({description,content:json(schema)});
const obj = (properties:Record<string,object>,required=Object.keys(properties)) => ({type:'object',properties,required});
const str={type:'string'}, int={type:'integer'}, bool={type:'boolean'};
const arr=(items:object)=>({type:'array',items});
const game={name:'gameId',in:'path',required:true,schema:{type:'string',pattern:'^[a-z0-9][a-z0-9-]{0,47}$'}};
const board={...game,name:'boardId'};
const slot={name:'slot',in:'path',required:true,schema:{type:'integer',minimum:0,maximum:4}};
const limit={name:'limit',in:'query',required:false,schema:{type:'integer',minimum:1,maximum:100,default:20}};
const errorResponses=Object.fromEntries([400,401,403,404,409,413,415,422,429,500,503].map(code=>[code,response('Error',ref('Error'))]));
function op(summary:string, schema:object, params:object[]=[], body?:object, status=200, publicRoute=false) {
  return {summary,security:publicRoute?[]:[{bearerAuth:[]}],parameters:params,
    ...(body?{requestBody:{required:true,content:json(body)}}:{}),
    responses:{...errorResponses,[status]:{...response('Success',schema),...(!publicRoute?{headers:{'X-Session-Expires-At':{description:'Current session expiration (Unix milliseconds)',schema:int}}}:{})}}};
}
const player=obj({playerId:str,displayName:str});
const best=obj({score:int,achievedAt:int});
const saveMeta={slot:int,version:int,updatedAt:int};
export const openapi={
  openapi:'3.1.0',info:{title:'Playing Fabulous',version:'0.2.0',description:'Engine-agnostic guest and permanent accounts, personal-best leaderboards and private cloud saves. Timestamps are Unix milliseconds.'},
  components:{securitySchemes:{bearerAuth:{type:'http',scheme:'bearer'}},schemas:{
    Error:obj({error:obj({code:str,message:str})}),
    Join:z.toJSONSchema(joinBody),Submit:z.toJSONSchema(submitBody),Save:JSON.parse(JSON.stringify(z.toJSONSchema(saveBody)).replaceAll('#/$defs/','#/components/schemas/Save/$defs/')),
  }},
  paths:{
    '/health':{get:op('Liveness',obj({status:str}),[],undefined,200,true)},
    '/v1/auth/guest':{post:op('Create guest session',obj({token:str,tokenType:str,expiresIn:int}),[],undefined,201,true)},
    '/v1/auth/device/start':{post:op('Begin browser device sign-in',obj({deviceCode:str,userCode:str,verificationUri:str,verificationUriComplete:str,expiresIn:int,interval:int}),[],undefined,201,true)},
    '/v1/auth/device/poll':{post:{...op('Poll device sign-in at returned interval',obj({status:{type:'string',const:'approved'},token:str,tokenType:str,expiresIn:int}),[],obj({deviceCode:str}),200,true),responses:{...errorResponses,200:response('Approved',obj({status:str,token:str,tokenType:str,expiresIn:int})),202:response('Pending',obj({status:str})),429:response('Slow down or rate limited',{oneOf:[obj({status:str}),ref('Error')]})}}},
    '/v1/auth/account':{get:op('Read own account status',obj({isGuest:bool,email:{type:['string','null']},emailVerified:bool}))},
    '/v1/auth/link-guest':{post:op('Transfer distinct guest account after proving both sessions',obj({linked:bool}),[],obj({guestToken:str}))},
    '/v1/auth/logout':{post:op('Revoke current session',obj({success:bool}))},
    '/v1/games':{get:op('List enabled games',obj({games:arr(obj({id:str,name:str}))}))},
    '/v1/games/{gameId}/player':{
      put:op('Join game or update game-local display name',player,[game],ref('Join')),
      get:op('Get own game player',player,[game]),
    },
    '/v1/games/{gameId}/leaderboards':{get:op('List leaderboards',obj({leaderboards:arr(obj({id:str,name:str,direction:{type:'string',enum:['asc','desc']},minScore:int,maxScore:int,minDurationMs:int,cadence:{type:'string',enum:['none','daily']}}))}),[game])},
    '/v1/games/{gameId}/leaderboards/{boardId}':{get:op('Get top personal bests. For a daily board use {template}-YYYY-MM-DD',obj({entries:arr(obj({playerId:str,displayName:str,score:int,achievedAt:int,rank:int}))}),[game,board,limit])},
    '/v1/games/{gameId}/leaderboards/{boardId}/sessions':{post:op('Start one-use scoring session',obj({sessionId:str,expiresAt:int}),[game,board],undefined,201)},
    '/v1/games/{gameId}/leaderboards/{boardId}/scores':{post:op('Submit score',obj({accepted:bool,best}),[game,board],ref('Submit'))},
    '/v1/games/{gameId}/saves/{slot}':{
      get:op('Read own save',obj({...saveMeta,data:{}}),[game,slot]),
      put:op('Create or update own save using expectedVersion',obj(saveMeta),[game,slot],ref('Save')),
    },
  },
};
