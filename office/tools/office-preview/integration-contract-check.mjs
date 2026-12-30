import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {createDatabase,match,fixtureConfirmedRpc as rpc} from './database.mjs'
import {setup,rehearse,users} from './operations.mjs'
import {prepare,manage} from './schedule.mjs'
import {installIntegration,catalog,ingestCandidate,candidateQueue,reviewCandidate} from './integration-contract.mjs'
const db=await createDatabase()
try{
 await setup(db);await prepare(db);await rehearse(db);await installIntegration(db)
 const a=await catalog(db)
 assert.equal(a.matches.length,1)
 assert(!JSON.stringify(a).includes(users[2].id))
 assert(!a.matches[0].lineup)
 assert.equal((await catalog(db)).version,a.version)
 const call=(i,action,p={})=>rpc(db,users[i-1].id,'ops:'+action,{match,...p})
 const view=()=>call(1,'view')
 for(const [i,side] of [[3,'A'],[4,'B']])await call(i,'sign',{version:(await view()).version,data:{side}})
 const b=await catalog(db)
 assert.equal(b.version,a.version+1);assert.equal(b.matches[0].lineup.home.length,5)
 const list=await manage(db,users[0].id,'list'),m=list[1]
 const crew={ref:list[0].crew.ref,production:[],commentary:[]}
 await manage(db,users[0].id,'save',{id:m.id,version:m.version,epoch:m.epoch,snapshot:m.snapshot,at:'2027-01-26T19:00',place:'合成房间',mode:'线上',reason:'测试',crew})
 assert.equal((await catalog(db)).version,b.version)
 const saved=(await manage(db,users[0].id,'list'))[1]
 await manage(db,users[0].id,'publish',{id:m.id,version:saved.version,epoch:saved.epoch})
 const c=await catalog(db)
 assert.equal(c.matches.length,2);assert.equal(c.version,b.version+1)
 if(process.env.PKC_LIVE_INTEGRATION_PATH){
  const live=await import(pathToFileURL(process.env.PKC_LIVE_INTEGRATION_PATH+'/lib/event-catalog.mjs').href)
  const checked=live.validateCatalogPayload(c)
  assert(checked.ok,JSON.stringify(checked.errors))
  const applied=live.applyCatalogSync({library:{series:[]},catalog:c,allowedSeasons:[c.seasonId],actor:'fixture'})
  assert(applied.ok&&applied.applied,JSON.stringify(applied.errors||applied.conflicts))
  const target=applied.library.series[0]
  assert.equal(target.visibility,'internal')
  assert.equal(target.catalogSnapshot.version,c.version)
  assert(!JSON.stringify(live.projectPublicCatalog(target)).includes(users[2].id))
  const again=live.applyCatalogSync({library:applied.library,catalog:c,allowedSeasons:[c.seasonId]})
  assert(again.ok&&again.idempotent)
  const invalid=structuredClone(c);invalid.matches[0].lineup.home[0]=invalid.matches[0].lineup.away[0]
  assert(!live.validateCatalogPayload(invalid).ok)
  const policy=await import(pathToFileURL(process.env.PKC_LIVE_INTEGRATION_PATH+'/lib/publication-policy.mjs').href)
  assert(!policy.evaluateSeriesVisibility(target).isPublic)
  target.visibility='public'; target.publicationState='published'
  const m=c.matches[0],ids=m.teamIds.map(id=>target.catalogMapping.teams[id])
  const games=[1,2,3].map(i=>({id:'g'+i,matchKey:m.matchKey,ourId:ids[0],oppId:ids[1],result:'win',publicationState:'published',recordVersion:i}))
  games.push({id:'draft',matchKey:m.matchKey,ourId:ids[1],oppId:ids[0],result:'win',publicationState:'confirmed'})
  const result=policy.buildCandidateMatches({series:target,games}).find(x=>x.matchId===m.matchId)
  assert(result,JSON.stringify(target.catalogMapping))
  assert.deepEqual(result.score,[3,0]);assert.equal(result.status,'final');assert.equal(result.authoritative,false)
  assert.deepEqual(result.canonicalTeamIds,m.teamIds)
  console.log('PASS actual office catalog -> live series import, stable mapping, published-only candidates and lineup ownership')
 }

 const p={seasonId:c.seasonId,seriesId:c.seriesId,matchId:match,matchKey:c.matches[0].matchKey,recordVersion:1,teamIds:c.matches[0].teamIds,score:[3,1],status:'final',winnerTeamId:c.matches[0].teamIds[0],gameIds:['g1','g2','g3','g4']}
 const before=(await db.query('select * from tournament_matches order by id')).rows
 assert.equal((await ingestCandidate(db,p)).status,'awaiting_referee')
 assert.equal((await ingestCandidate(db,p)).duplicate,true)
 await assert.rejects(ingestCandidate(db,{...p,recordVersion:2,matchKey:'wrong'}))
 await assert.rejects(ingestCandidate(db,{...p,recordVersion:2,teamIds:[...p.teamIds].reverse()}))
 await assert.rejects(ingestCandidate(db,{...p,recordVersion:2,realName:'PRIVATE'}))
 await assert.rejects(candidateQueue(db,users[2].id))
 assert.equal((await candidateQueue(db,users[0].id)).length,1)
 await assert.rejects(reviewCandidate(db,users[1].id,{matchId:match,sourceVersion:1,decision:'reject',reason:'测试',confirmed:true}))
 await assert.rejects(reviewCandidate(db,users[0].id,{matchId:match,sourceVersion:1,decision:'confirm',reason:'测试',confirmed:true}))
 assert.equal((await reviewCandidate(db,users[0].id,{matchId:match,sourceVersion:1,decision:'reject',reason:'待核对',confirmed:true})).officialResultChanged,false)
 assert.equal((await candidateQueue(db,users[0].id))[0].decision,'reject')
 assert.deepEqual((await db.query('select * from tournament_matches order by id')).rows,before)
 const referee=async(action,data={})=>call(15,action,{version:(await view()).version,data})
 await referee('brief',{kind:'无巅峰',room:'线上房间已核对',basis:'无',value:'12345678'})
 await referee('checkin')
 for(const side of ['A','B','A','A']){await referee('start');await referee('finish',{side})}
 const latest={...p,recordVersion:2}
 assert.equal((await ingestCandidate(db,latest)).status,'ready_for_review')
 await assert.rejects(reviewCandidate(db,users[0].id,{matchId:match,sourceVersion:1,decision:'confirm',reason:'旧版',confirmed:true}))
 const accepted=await reviewCandidate(db,users[0].id,{matchId:match,sourceVersion:2,decision:'confirm',reason:'裁判逐局与直播记录一致',confirmed:true})
 assert.equal(accepted.officialResultChanged,false)
 assert.equal((await candidateQueue(db,users[0].id))[0].decision,'confirm')
 assert.deepEqual((await db.query('select * from tournament_matches order by id')).rows,before)
 const retraction={...p,recordVersion:3,status:'pending',score:[2,1],winnerTeamId:null,gameIds:['g1','g2','g3']}
 await ingestCandidate(db,retraction)
 assert.equal((await candidateQueue(db,users[0].id))[0].source_version,3)
 await assert.rejects(reviewCandidate(db,users[0].id,{matchId:match,sourceVersion:3,decision:'confirm',reason:'撤回后未完赛',confirmed:true}))
 await db.query('insert into pkc_documents_private.match_recusals(match_id,actor,reason) values($1,$2,$3)',[match,users[0].id,'本场回避测试'])
 await assert.rejects(candidateQueue(db,users[0].id))
 await assert.rejects(reviewCandidate(db,users[0].id,{matchId:match,sourceVersion:3,decision:'reject',reason:'已经回避',confirmed:true}))
 console.log('PASS match-level positive candidate review, latest version cutoff, retraction invalidates current review, official score remains unchanged')
 console.log('PASS published-only catalog, signed roster, stable IDs, version, draft isolation, candidate deduplication and privacy, no official result writes')
}finally{await db.close()}
