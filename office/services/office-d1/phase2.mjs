import {one,internalEnabled} from './common.mjs';
export async function phase2Flags(env){
 // Reading a not-yet-migrated deployment fails safely: no extra feature enabled.
 // Deploy procedure still requires forward migrations before new document module.
 if(!await internalEnabled(env))return {operationsEnabled:false,adjudicationEnabled:false,staffCasesEnabled:false};
 let row;try{row=await one(env.DB,'SELECT operations_enabled,adjudication_enabled,staff_cases_enabled FROM oa_phase2_control WHERE singleton=1');}catch{return {operationsEnabled:false,adjudicationEnabled:false,staffCasesEnabled:false};}
 return {operationsEnabled:String(env.OA_OPERATIONS_ENABLED)==='1'&&row?.operations_enabled===1,adjudicationEnabled:String(env.OA_ADJUDICATION_ENABLED)==='1'&&row?.adjudication_enabled===1,staffCasesEnabled:String(env.OA_STAFF_CASES_ENABLED)==='1'&&row?.staff_cases_enabled===1};
}
