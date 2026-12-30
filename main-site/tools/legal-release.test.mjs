import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pages,aliases} from '../tools/pkc-public-html-worker.mjs';
const source=name=>readFileSync(new URL('../site/'+name,import.meta.url),'utf8');
test('approved public legal pages are real anonymous routes and not review drafts',()=>{
 for(const name of ['privacy','terms']){
  assert.equal(pages['/'+name],name+'.html');assert.equal(aliases['/'+name+'.html'],'/'+name);
  const html=source(name+'.html');assert(!/審閱草案|尚未生效|Draft for review|To be confirmed before publication|審閱備註|noindex/i.test(html));
  assert.match(html,/2026-12-29/);assert.match(html,/CONTACT_PLACEHOLDER/);
 }
 const privacy=source('privacy.html');assert.match(privacy,/openid、email 和 profile/);assert.match(privacy,/Gmail 或 Google Drive/);
 assert.match(privacy,/人工核验|人工核驗/);assert.match(privacy,/not.*AI\/OCR/i);assert.match(privacy,/不能完成报名/);assert.match(privacy,/查閱、更正/);
 assert(!/DeepSeek|Gemini/.test(privacy));
 const registration=source('season2027/my-registration.js');assert(!/cardPicsTitle:[^\n]*(待审|pending versions)|cardPicsIntro:[^\n]*(待审|draft notice)/.test(registration));
 assert.match(registration,/核验人员人工查阅/);assert.match(registration,/manual review/);
 const guidance=source('season2027/registration-wizard.js');
 assert.match(registration,/const registrationOpen=\(\)=>registrationIntakeOpen\(season,application\)/);
 assert.match(guidance,/PICS_VERSION='pics-20261229',CARD_VERSION='card-manual-20261229'/);
 assert.match(guidance,/application\?\.real_intake===true&&consentCurrent\(application\)/);
 assert(!/pics-2027-v2|card-2027-v2/.test(registration));
});
