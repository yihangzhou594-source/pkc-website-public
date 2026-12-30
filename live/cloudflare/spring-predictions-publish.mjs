import {readRecord} from './data-api.mjs';
import {listSettledMatches} from '../lib/season-insights.mjs';

const endpoint='https://oa.pkc.example.invalid/api/predictions/live';
const identifier=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const validId=value=>typeof value==='string'&&identifier.test(value);
const validMatchKey=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(value);
const positive=value=>Number.isSafeInteger(value)&&value>0;
const outcome=(state,status=200)=>({state,status});
const unexpectedRedirect=response=>response.redirected||(response.status>=300&&response.status<400);

function canonicalTime(value){
 if(typeof value!=='string')return false;
 const milliseconds=Date.parse(value);
 return Number.isFinite(milliseconds)&&new Date(milliseconds).toISOString()===value;
}

function matchingGame(game,matchKey,left,right){
 return game.matchKey===matchKey&&
  ((String(game.ourId)===left&&String(game.oppId)===right)||
   (String(game.ourId)===right&&String(game.oppId)===left));
}

function verifiedFinal(result,games,{match_key,left_id,right_id,best_of}){
 if(result?.status!=='final'||result.bestOf!==best_of||result.teamIds?.length!==2||
    !result.teamIds.includes(left_id)||!result.teamIds.includes(right_id))return null;
 const winners=new Map();
 for(const game of games){
  if(game.matchKey!==match_key||!['win','lose'].includes(game.result))continue;
  if(!validId(String(game.id??''))||!matchingGame(game,match_key,left_id,right_id))return null;
  const id=String(game.id);
  const side=String(game[game.result==='win'?'ourId':'oppId']);
  if(winners.has(id)&&winners.get(id)!==side)return null;
  winners.set(id,side);
 }
 const left=[...winners.values()].filter(side=>side===left_id).length;
 const right=winners.size-left;
 const target=(best_of+1)/2;
 const winner=left===target&&right<target?left_id:right===target&&left<target?right_id:null;
 // Manual adjudication without corroborating recorded games stays for OA review.
 if(!winner||winner!==result.winnerTeamId||
    left!==result.score?.[result.teamIds.indexOf(left_id)]||
    right!==result.score?.[result.teamIds.indexOf(right_id)])return null;
 return {left,right};
}

export async function publishSpringPredictionChart(env,{seriesId,gameId,index,skipInterim=false},{
 read=name=>readRecord(env,name),
 post=(url,init)=>fetch(url,init),
 scheduleResult=listSettledMatches,
}={}){
 if(env.PKC_PREDICTIONS_LIVE_ENABLED!=='1')return outcome('disabled');
 const key=env.PKC_PREDICTIONS_LIVE_KEY;
 if(typeof key!=='string'||!hex.test(key))return outcome('unavailable',503);
 if(!validId(seriesId)||!validId(gameId))return outcome('unknown_game',404);
 const chart=index?.charts?.find(row=>row.name==='overview')?.png;
 if(index?.manifestVersion!==2||index.source!=='r2'||!positive(index.revision)||
    typeof chart?.sha256!=='string'||!hex.test(chart.sha256)||!canonicalTime(index.publishedAt))return outcome('no_chart',409);
 const send=(path,body)=>post(endpoint+path,{
  method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),
  headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify(body),
 });
 try{
  const games=(await read('matches')).data?.games?.[seriesId];
  const sameId=Array.isArray(games)?games.filter(game=>String(game?.id)===gameId):[];
  const game=sameId.length===1?sameId[0]:null;
  if(!game||!validMatchKey(game.matchKey))return outcome('unknown_game',404);
  const lookup=await send('/lookup',{series_id:seriesId,match_key:game.matchKey});
  if(unexpectedRedirect(lookup)){await lookup.body?.cancel();return outcome('unavailable',503);}
  if(lookup.status===404)return outcome('unmapped');
  if(!lookup.ok)return outcome('unavailable',503);
  const mapping=await lookup.json();
  const {season,match_id,match_version,release_revision,series_id,match_key,left_id,right_id,best_of}=mapping??{};
  if(season!=='2027-spring'||typeof match_id!=='string'||!uuid.test(match_id)||
     !positive(match_version)||!positive(release_revision)||series_id!==seriesId||
     match_key!==game.matchKey||!validId(left_id)||!validId(right_id)||
     left_id===right_id||![3,5,7].includes(best_of)||
     !matchingGame(game,match_key,left_id,right_id))return outcome('mapping_conflict',409);
  const [bracket,library]=await Promise.all([read('bracket'),read('library')]);
  const series=library?.data?.series?.find(row=>String(row?.id)===seriesId);
  const results=series?scheduleResult(bracket?.data?.[seriesId]||{},games,series)
   .filter(row=>row.matchKey===match_key):[];
  const final=['win','lose'].includes(game.result)&&results.length===1?verifiedFinal(results[0],games,mapping):null;
  if(!final&&skipInterim)return outcome('awaiting_final');
  const result=await send('',{
   season,match_id,match_version,release_revision,series_id,match_key,left_id,right_id,
   game_id:gameId,chart_revision:index.revision,chart_hash:chart.sha256,chart_published_at:index.publishedAt,final,
  });
  if(unexpectedRedirect(result)){await result.body?.cancel();return outcome('unavailable',503);}
  if(result.status===409||result.status===404)return outcome('mapping_conflict',409);
  if(!result.ok)return outcome('unavailable',503);
  const receipt=await result.json();
  if(receipt?.received!==true||typeof receipt.settled!=='boolean'||final&&!receipt.settled)return outcome('unavailable',503);
  if(['pending','accepted','rejected','superseded'].includes(receipt?.correction))return outcome('correction_'+receipt.correction);
  return outcome(final?'delivered':'awaiting_final');
 }catch{
  return outcome('unavailable',503);
 }
}
