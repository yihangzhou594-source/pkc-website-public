(() => {
  const office='https://oa.pkc.example.invalid/';
  function entry(english, hero=false) {
    const link=document.createElement('a');
    link.href=hero?'/season2027/my-registration':office;
    if(!hero){link.target='_blank';link.rel='noopener noreferrer';}
    link.className=hero?'button primary pkc-registration-hero':'pkc-oa-entry';
    if(hero)link.dataset.pkcRegistrationEntry='hero';else link.dataset.pkcOaEntry='header';
    link.textContent=hero?(english?'Register':'前往报名'):(english?'Event Workbench':'赛事工作台');
    return link;
  }
  function update() {
    if(document.querySelector('header.site-header:not(.pkc-static-header)')&&!document.documentElement.dataset.pkcReactReady)return;
    const english=document.documentElement.lang.startsWith('en');
    const actions=document.querySelector('header .header-actions');
    if(actions){
      const existing=actions.querySelector('[data-pkc-oa-entry="header"],a.pkc-oa-entry[href="https://oa.pkc.example.invalid/"]');
      if(existing){if(!existing.dataset.pkcOaEntry)existing.dataset.pkcOaEntry='header';}
      else actions.prepend(entry(english));
    }
    const hero=document.querySelector('.hero-actions');
    if(location.pathname==='/'&&hero&&!hero.querySelector('[data-pkc-registration-entry="hero"]'))hero.prepend(entry(english,true));
    for(const link of document.querySelectorAll('[data-pkc-oa-entry]')){
      if(link.href===office){link.target='_blank';link.rel='noopener noreferrer';}
      const label=english?'Event Workbench':'赛事工作台';
      if(link.textContent!==label) link.textContent=label;
    }
    for(const link of document.querySelectorAll('[data-pkc-registration-entry="hero"]')){const label=english?'Register':'前往报名';if(link.textContent!==label)link.textContent=label;}
    // Keep a clear direct OA entry without adding an unavailable Rallly action.
    for(const a of document.querySelectorAll('nav a[href="https://oa.pkc.example.invalid"],nav a[href="https://oa.pkc.example.invalid/"],.mobile-nav a[href="https://oa.pkc.example.invalid"],.mobile-nav a[href="https://oa.pkc.example.invalid/"]')){
      const label=english?'Event Workbench':'赛事工作台';
      a.target='_blank';a.rel='noopener noreferrer';
      if(a.textContent!==label)a.textContent=label;
    }
  }
  const sheet=document.createElement('link');sheet.rel='stylesheet';sheet.href='/oa-entry.css';document.head.append(sheet);
  update();
  let queued=false;
  new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;update()})}})
    .observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['lang']});
  addEventListener('popstate',update);
  document.addEventListener('pkc:react-ready',update);
})();