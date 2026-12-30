import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../site/season2027/'+name,import.meta.url),'utf8');
test('registration and schedule show the same bilingual clause 3.6.8 explanation without inventing times',()=>{
 const notice=html=>html.match(/<p data-first-week-notice data-en="([^\"]+)">([^<]+)<\/p>/)?.slice(1);
 const registration=notice(read('registration.html')), schedule=notice(read('schedule.html'));
 assert.ok(registration); assert.deepEqual(registration,schedule);
 const [en,zh]=registration;
 assert.match(en,/after teams submit their shared availability/);
 assert.match(en,/specific publication date is not yet known/);
 assert.match(en,/target start date remains 25 January/);
 assert.match(en,/before the registration deadline \(noon on 24 January, Hong Kong time\)/);
 assert.match(en,/second competition week.*midnight at the start of 28 January.*Hong Kong time/); assert.match(en,/from the third week.*at least two weeks in advance/);
 assert.match(en,/not be disadvantaged on the basis of unpublished/);
 assert.match(zh,/各队提交共同可赛时间并完成核对后/);
 assert.match(zh,/具体补发日期暂未确定/);
 assert.match(zh,/报名截止（1 月 24 日中午 12:00，香港时间）前提交首周/);
 assert.match(zh,/第二比赛周.*1 月 28 日零时.*香港时间/); assert.match(zh,/第三周起.*至少提前两周/);
 assert.match(zh,/1 月 25 日开赛目标不变/);
 assert.match(zh,/不得|不以未公布/);
 assert.doesNotMatch(en,/already (?:published|announced)|\d{1,2}:\d{2}/i);
 assert.match(read('registration.html'),/1 月 24 日/);
 assert.match(read('registration.html'),/香港时间中午 12:00 报名截止/);
 assert.match(read('rules.html'),/3\.6\.8　未按第 3\.6\.1 条发布的，组委会应书面说明原因、补发时间及对首周比赛的影响/);
});
test('public notice refresh and shared weekly views acknowledge the approved deadline exception',()=>{
 for(const path of ['event-status.js','weekly-availability.js']){
  const text=read(path);assert.match(text,/获确认的例外以各周实际截止为准/);assert.match(text,/approved exceptions follow the displayed weekly deadlines/);assert.doesNotMatch(text,/后续比赛的全队可赛时间须至少提前两周提交/);
 }
 const oa=readFileSync(new URL('../../office/services/office-d1/public/event.js',import.meta.url),'utf8');assert.match(oa,/获确认的例外以各周实际截止为准/);assert.match(oa,/approved exceptions follow the displayed weekly deadlines/);
});