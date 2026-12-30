import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { authAction, authenticate } from './auth.mjs';

// Actual SQLite constraints/transactions, with D1's asynchronous statement interface.
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON;');
sqlite.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('./migrations/011-dual-identity.sql',import.meta.url),'utf8'));
const db = {
  prepare(sql) {
    const p=sqlite.prepare(sql);
    return {bind(...args) {
      return {
        first:async()=>p.get(...args)??null,
        all:async()=>({results:p.all(...args)}),
        run:async()=>({meta:{changes:p.run(...args).changes}}),
        execute:()=>({meta:{changes:p.run(...args).changes}})
      };
    }};
  },
  async batch(stmts) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {const r=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return r;}
    catch(e){sqlite.exec('ROLLBACK');throw e;}
  }
};
const env={DB:db,OA_BOOTSTRAP_SECRET:'a'.repeat(64)};
const request=(cookie='')=>new Request('https://oa.example.test/api',{method:'POST',headers:{cookie}});
const actorOf=async r=>authenticate(request(r.cookie.split(';')[0]),env);
const perform=(path,data,actor=null,r=request())=>authAction(path,data,r,env,actor);
const reject=async p=>assert.rejects(p);
await reject(perform('/api/auth/bootstrap',{secret:['a'.repeat(64)],alias:'invalid'}));
const [a,b]=await Promise.allSettled([perform('/api/auth/bootstrap',{secret:env.OA_BOOTSTRAP_SECRET,alias:'chair-A'}),perform('/api/auth/bootstrap',{secret:env.OA_BOOTSTRAP_SECRET,alias:'chair-B'})]);
const fulfilled=[a,b].filter(r=>r.status==='fulfilled');assert.equal(fulfilled.length,1);
const boot=fulfilled[0].value;
assert.match(boot.cookie,/^__Host-pkc_oa=[a-f0-9]{64};/);
assert.match(boot.cookie,/Secure/);assert.match(boot.cookie,/HttpOnly/);assert.match(boot.cookie,/SameSite=Strict/);assert.match(boot.cookie,/Path=\//);
assert.match(boot.body.loginKey,/^[a-f0-9]{64}$/);
const chair=await actorOf(boot);assert.equal(chair.role,'chair');
assert.equal(sqlite.prepare("select count(*) n from people where role='chair'").get().n,1);
await reject(perform('/api/team',{name:'owner@example.test'},chair));
const t=await perform('/api/team',{name:'队伍甲'},chair);
const team=t.body.id;assert.ok(team);
const u=await perform('/api/invite',{alias:'队长A',role:'captain',team_id:team},chair);
assert.match(u.body.token,/^[a-f0-9]{64}$/);assert.ok(u.body.id);
const results=await Promise.allSettled([perform('/api/auth/redeem',{token:u.body.token}),perform('/api/auth/redeem',{token:u.body.token})]);
assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
const redeem=results.find(r=>r.status==='fulfilled').value, cap=await actorOf(redeem);assert.equal(cap.role,'captain');assert.equal(cap.team_id,team);
assert.equal(sqlite.prepare('select count(*) n from people where alias=?').get('队长A').n,1);
const auditBefore=sqlite.prepare('select count(*) n from audit').get().n;
await reject(perform('/api/invite',{alias:'second cap',role:'captain',team_id:team},chair));
assert.equal(sqlite.prepare('select count(*) n from audit').get().n,auditBefore);
await reject(perform('/api/team',{name:'forbidden'},cap));
await reject(perform('/api/person/update',{id:chair.id,version:chair.version,role:'admin',team_id:null,enabled:true},chair));
await reject(perform('/api/person/update',{id:cap.id,version:cap.version+1,role:'member',team_id:team,enabled:true},chair));
assert.equal((await actorOf(redeem)).role,'captain');
const update=await perform('/api/person/update',{id:cap.id,version:cap.version,role:'member',team_id:team,enabled:true},chair);assert.equal(update.body.version,cap.version+1);
await reject(actorOf(redeem)); // old epoch and session denied
await reject(perform('/api/team',{name:'stale forbidden'},cap));
const login=await perform('/api/auth/login',{key:redeem.body.loginKey});const member=await actorOf(login);assert.equal(member.role,'member');
assert.equal('loginKey' in login.body,false);
const revoke=await perform('/api/person/update',{id:member.id,version:member.version,role:'member',team_id:team,enabled:false},chair);assert.ok(revoke.body.id);
await reject(actorOf(login));await reject(perform('/api/auth/login',{key:redeem.body.loginKey}));
const invitation=await perform('/api/invite',{alias:'admin-2',role:'admin',team_id:null},chair);
await perform('/api/invite/revoke',{id:invitation.body.id,version:invitation.body.version},chair);
await reject(perform('/api/auth/redeem',{token:invitation.body.token}));
const expired=await perform('/api/invite',{alias:'expired',role:'admin',team_id:null},chair);sqlite.prepare('update invites set expires_at=? where id=?').run('2000-01-01T00:00:00.000Z',expired.body.id);
await reject(perform('/api/auth/redeem',{token:expired.body.token}));
const logout=await perform('/api/auth/logout',{},chair,request(boot.cookie.split(';')[0]));assert.match(logout.cookie,/Max-Age=0/);await reject(actorOf(boot));
const afterLogout=sqlite.prepare('select count(*) n from audit').get().n;
await reject(perform('/api/team',{name:'stale chairman'},chair));
assert.equal(sqlite.prepare('select count(*) n from audit').get().n,afterLogout);
assert.equal(sqlite.prepare('select count(*) n from teams where name=?').get('stale chairman').n,0);
const newChair=await perform('/api/auth/login',{key:boot.body.loginKey});assert.equal((await actorOf(newChair)).role,'chair');
const dump=JSON.stringify({people:sqlite.prepare('select * from people').all(),sessions:sqlite.prepare('select * from sessions').all(),invites:sqlite.prepare('select * from invites').all(),audit:sqlite.prepare('select * from audit').all()});
for(const raw of [boot.body.loginKey,redeem.body.loginKey,u.body.token,invitation.body.token,boot.cookie.split('=')[1].split(';')[0]])assert.ok(!dump.includes(raw),'Raw token leaked into database');
console.log('auth bootstrap, invite race/revoke/expiry, role epochs, cookie and plaintext leakage checks passed');
