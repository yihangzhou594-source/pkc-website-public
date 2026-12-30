import {one,stmt} from './common.mjs';
import {retireWithdrawnCards} from './card-withdrawals.mjs';
import {cardService} from './student-cards.mjs';

// For an authorised scheduled binding. Intake can be disabled independently
// while existing queued deletions continue. Avoid reporting object keys.
export async function runCardMaintenance(env,clock=()=>new Date().toISOString()){
 const card=cardService({env,clock,maintenanceOnly:true});
 const prior=await one(env.DB,'SELECT cursor,errors FROM oa_card_purge_checkpoint WHERE singleton=1');
 let due,sweep,withdrawalErrors=0;
 // Withdrawal authority failure never postpones already due erasure.
 try{await retireWithdrawnCards(env,clock);}catch{withdrawalErrors=1;}
 try{
  due=await card.cleanup();
  sweep=await card.sweep(prior?.cursor||undefined);
 }catch(error){
  await stmt(env.DB,`INSERT INTO oa_card_purge_checkpoint VALUES(1,NULL,?,1)
    ON CONFLICT(singleton) DO UPDATE SET last_attempt=excluded.last_attempt,errors=errors+1`,clock()).run();
  throw error;
 }
 const errors=due.failed+sweep.failed+withdrawalErrors;
 await stmt(env.DB,`INSERT INTO oa_card_purge_checkpoint VALUES(1,?,?,?)
  ON CONFLICT(singleton) DO UPDATE SET cursor=excluded.cursor,last_attempt=excluded.last_attempt,errors=errors+excluded.errors`,
  sweep.cursor,clock(),errors).run();
 return {removed:due.removed+sweep.removed,errors,paginationPending:!!sweep.cursor||due.more};
}

