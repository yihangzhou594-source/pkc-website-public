import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const source=await readFile(new URL('../assets/pkc-core.js',import.meta.url),'utf8');
const app=await readFile(new URL('../assets/pkc-app.js',import.meta.url),'utf8');
const start=source.indexOf('let DB = {'),end=source.indexOf('let HEROES',start);assert(start>=0&&end>start);
const db=runInNewContext(source.slice(start,end)+'\nDB');assert.equal(db.prefs.footer,'薄扶林王者杯 · 赛事数据');
// Same actual assignment used by persisted preference loading; never replace a
// custom historical or current footer automatically, including explicit blank.
const merge=app.match(/if \(pf\) Object\.assign\(DB\.prefs, pf\);/);assert(merge);
for(const footer of ['Synthetic custom footer','', 'Existing historical title']){runInNewContext(merge[0],{DB:db,pf:{footer}});assert.equal(db.prefs.footer,footer);}
console.log('Neutral default chart footer and preserved custom/blank preferences passed');
