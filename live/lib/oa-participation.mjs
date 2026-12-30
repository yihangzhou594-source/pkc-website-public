// A status overlay is not a schedule revision. Past records remain readable;
// new contexts/games require the latest unfrozen fixture and healthy timestamp.
export function oaFixtureWritable(schedule,fixture,now=Date.now()){
 if(!fixture||fixture.action!=='publish'||fixture.frozen===true)return false;
 if(!Object.hasOwn(schedule||{},'participation_checked_at'))return true; // legacy deployment before feature activation
 const checked=Date.parse(schedule.participation_checked_at);
 return Number.isFinite(checked)&&checked>=now-10*60000&&checked<=now+60000;
}

// Unknown managed season/schema is not a locally managed tournament. This is
// a deny-only boundary, not future season activation or a new authority source.
export function unsupportedOaManagedSeries(series){
 const source=series?.oaSchedule?.source;
 return typeof source==='string'&&source.startsWith('pkc-oa-live-sync-')&&(series.id!=='2027-spring'||source!=='pkc-oa-live-sync-v1');
}
