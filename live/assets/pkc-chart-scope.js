/* Render-only projection for six post-match slides. Shared by classic browser
   scripts, Cloudflare Worker and local OBS playback. No source records changed. */
(function(root){
  const own=(o,k)=>o!=null&&Object.prototype.hasOwnProperty.call(o,k);
  const scalar=v=>v===null||['string','number','boolean'].includes(typeof v);
  const fields=(o,keys)=>Object.fromEntries(keys.filter(k=>own(o,k)&&scalar(o[k])).map(k=>[k,o[k]]));
  const playerKeys=['name','hero','spell','k','d','a','cs','gpm','gold','goldShare','rating','tankRaw','dmgPct','tankPct','kp','dmgPerGold','dmgWan'];
  const metricKeys=playerKeys.filter(k=>!['name','hero','spell'].includes(k));
  const gameKeys=['id','label','matchKey','ourId','oppId','ourScore','oppScore','result','date','duration','dmgBlue','dmgRed'];
  const game=g=>({...fields(g,gameKeys),rows:Array.isArray(g?.rows)?g.rows.map(r=>({...fields(r,['pos','posOpp']),our:fields(r?.our,playerKeys),opp:fields(r?.opp,playerKeys)})):[]});
  const referenceGame=(g,index)=>({id:'__chart_reference_'+index,...fields(g,['duration','dmgBlue','dmgRed']),rows:Array.isArray(g?.rows)?g.rows.map(r=>({...fields(r,['pos','posOpp']),our:fields(r?.our,metricKeys),opp:fields(r?.opp,metricKeys)})):[]});
  const positions=['上单','打野','中路','发育路','游走'];
  const axes=['dmgPct','gpm','rating','tankPerDeath','participations','kp','tankPct','dpm','dmgPerGold','d'];
  function references(value){
    if(!value||typeof value!=='object')return undefined;
    return Object.fromEntries(positions.filter(pos=>own(value,pos)).map(pos=>{
      const ref=value[pos];
      return [pos,ref?.values?{values:fields(ref.values,axes),counts:fields(ref.counts,axes)}:fields(ref,axes)];
    }));
  }
  function projectChartItem(item){
    if(!item||typeof item!=='object')return null;
    const result=fields(item,['kind','idx','label','seriesId','matchKey','matchLabel','gameLabel']);
    if(!['card','overview'].includes(item.kind)||!item.game||typeof item.game!=='object')return result;
    result.game=game(item.game);
    const ref=references(item.laneReferences);if(ref!==undefined)result.laneReferences=ref;
    if(Array.isArray(item.series)&&item.series.length){
      const current=item.series.find(s=>s?.id===item.seriesId)||item.series[0];
      const ids=new Set([item.game.ourId,item.game.oppId]);
      const teams=(Array.isArray(current?.teams)?current.teams:[]).filter(t=>ids.has(t?.id)).map(t=>fields(t,['id','name','color']));
      // Current six-slide snapshots already include aggregate lane references.
      // Older snapshots may lack those; retain only prior anonymous numeric
      // reference rows, so the existing renderer can derive the same maxima.
      const rawGames=Array.isArray(current?.games)?current.games:[];
      const index=rawGames.findIndex(v=>v?.id===item.game.id);
      const prior=ref===undefined?(index<0?rawGames:rawGames.slice(0,index)).map(referenceGame):[];
      result.series=[{...fields(current,['id','name']),teams,games:[...prior,result.game],current:prior.length}];
    }
    if(item.prefs&&typeof item.prefs==='object')result.prefs=fields(item.prefs,['theme','chartStyle','heroLift','footer','values','showSummonerSpells']);
    if(item.heroPick&&typeof item.heroPick==='object'){
      const names=new Set(result.game.rows.flatMap(r=>[r.our.hero,r.opp.hero]).map(v=>String(v||'').replace(/\s+/g,'').trim()).filter(Boolean));
      result.heroPick=Object.fromEntries([...names].filter(k=>own(item.heroPick,k)&&typeof item.heroPick[k]==='string').map(k=>[k,item.heroPick[k]]));
    }
    return result;
  }
  function projectChartPlaylist(value){
    if(!value||typeof value!=='object')return value??null;
    return {...fields(value,['index','intervalMs','running','startedAt']),items:Array.isArray(value.items)?value.items.map(projectChartItem):[]};
  }
  function projectChartPlayback(live){
    if(!live||typeof live!=='object')return live;
    const out={...live};
    if(own(live,'chart'))out.chart=projectChartItem(live.chart);
    if(own(live,'chartPlaylist'))out.chartPlaylist=projectChartPlaylist(live.chartPlaylist);
    return out;
  }
  root.PKCChartScope=Object.freeze({projectChartItem,projectChartPlaylist,projectChartPlayback});
})(globalThis);
