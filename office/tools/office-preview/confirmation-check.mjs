import assert from "node:assert/strict";
import {createDatabase,rpc,match,accounts,teams} from "./database.mjs";
import {setup,rehearse,users} from "./operations.mjs";
const db=await createDatabase();
try{
 await setup(db);await rehearse(db);
 const state=(await rpc(db,users[0].id,"ops:view",{match}));const p={match,version:state.version,data:{side:"A"}};
 for(const confirmed of [undefined,false,"true",1])await assert.rejects(rpc(db,users[2].id,"ops:sign",{...p,confirmed}),/勾选/);
 await rpc(db,users[2].id,"ops:sign",{...p,confirmed:true});
 const d=await rpc(db,accounts[2].id,"create",{kind:"appeal",title:"演练申诉",match_id:match,team_id:teams[0],body:{申诉类别:"其他",事实:"测试",请求:"核对"}});
 for(const confirmed of [undefined,false,"true"])await assert.rejects(rpc(db,accounts[2].id,"sign",{...d,confirmed}),/勾选/);
 await rpc(db,accounts[2].id,"sign",{...d,confirmed:true});
 const body={'事件及事实':'模拟赛后争议','适用条款':'8.5.5','累计档位':'首次','处置对象及执行起止':'甲队，送达即生效','执行方式':'仅书面决定'};
 const violation=await rpc(db,accounts[1].id,'create',{title:'书面告知',kind:'violation',match_id:match,team_id:teams[0],body});
 await rpc(db,accounts[1].id,'sign',{...violation,confirmed:true});await rpc(db,accounts[1].id,'send',violation);
 await assert.rejects(rpc(db,accounts[1].id,'discipline:handle',violation),/勾选/);
 await rpc(db,accounts[1].id,'discipline:handle',{...violation,confirmed:true});
 const signed=await rpc(db,accounts[1].id,'discipline:view',violation);
 assert.equal(signed.records[0].notation,'本人已阅读并确认');
 console.log("PASS raw RPC rejects missing/false/string/numeric confirmation; authenticated explicit checkbox succeeds");
}finally{await db.close()}
