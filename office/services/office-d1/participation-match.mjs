// Current participation is independent of the immutable accepted roster.
// When enabled, missing/stale/unhealthy authority and any pending or terminal
// freeze deny new competitive activity, never erase historical evidence.
import {participationEnabled,participationActiveSql,one} from './common.mjs';
export const teamOpenSql=(env,team)=>participationEnabled(env)?`(${participationActiveSql(team)})`:'1';
export const matchOpenSql=(env,m='m')=>participationEnabled(env)?`(${teamOpenSql(env,m+'.team_a')} AND ${teamOpenSql(env,m+'.team_b')})`:'1';
export const startedSql=(m='m')=>`EXISTS(SELECT 1 FROM oa_match_operations started_op WHERE started_op.match_id=${m}.id AND started_op.match_version=${m}.version AND started_op.retired_at IS NULL AND started_op.started_at IS NOT NULL)`;
export const historicalMatchSql=(env,m='m')=>`(${startedSql(m)} OR EXISTS(SELECT 1 FROM oa_prediction_results prior_score WHERE prior_score.match_id=${m}.id AND prior_score.match_version=${m}.version)${env.OA_OFFICIAL_RESULTS_ENABLED==='1'?` OR EXISTS(SELECT 1 FROM oa_official_results official_score WHERE official_score.match_id=${m}.id AND official_score.match_version=${m}.version)`:''})`;
export async function currentMatchOpen(env,matchId){return !participationEnabled(env)||!!await one(env.DB,`SELECT 1 FROM matches m WHERE m.id=? AND ${matchOpenSql(env)}`,matchId);}
