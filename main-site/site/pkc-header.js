(() => {
 const prefix={
  '/season2027/registration':'register','/season2027/my-registration':'register','/season2027/rules':'rules','/season2027/schedule':'schedule',
  '/season2027/predictions':'predictions','/season2027/data':'data','/season2027/history':'history','/season2027/autumn-2026':'history','/season2027/oa':'office','/documents':'office'
 };
 function shopLanguage(){
  if(window.pkcLanguage)return window.pkcLanguage.get();
  const html=document.documentElement;
  // The page's resolved language wins over stale preference, notably ?lang=zh.
  if(html.hasAttribute('data-pkc-bilingual')||document.querySelector('#shopLangToggle,#lang-toggle'))return /^en/i.test(html.lang||'')?'en':'zh';
  if(/^en/i.test(html.lang||''))return 'en';
  try{if(localStorage.getItem('hoks-language')==='en')return 'en';}catch{}
  return 'zh';
 }
 function ensureShopLinks(header){
  const desktop=header.querySelector(':scope > nav');
  if(desktop&&!desktop.querySelector('a[href="/points-shop.html"]')){
   const link=document.createElement('a');link.href='/points-shop.html';link.dataset.pkcShopLink='desktop';
   desktop.insertBefore(link,desktop.querySelector('a[href="/history"]'));
  }
  const mobileLinks=header.querySelector('[data-pkc-mobile-links]');
  if(mobileLinks&&!mobileLinks.querySelector('a[href="/points-shop.html"]')){
   const link=document.createElement('a');link.href='/points-shop.html';link.dataset.pkcShopLink='mobile';
   mobileLinks.insertBefore(link,mobileLinks.querySelector('a[href="/history"]'));
  }
 }
 function labelShopLinks(){
  const en=shopLanguage()==='en',label=en?'Points Shop':'积分商城';
  for(const link of document.querySelectorAll('a[data-pkc-shop-link],header.site-header a[href="/points-shop.html"]')){
   if(!link.closest('.pkc-static-header')&&!link.hasAttribute('data-pkc-shop-link'))continue;
   if(link.textContent!==label)link.textContent=label;
   if(link.getAttribute('aria-label')!==label)link.setAttribute('aria-label',label);
  }
 }
 function section(value){
  const url=new URL(value,location.origin);
  if(url.origin==='https://oa.pkc.example.invalid')return 'office';
  if(url.origin!==location.origin)return '';
  const name=url.pathname.replace(/\.html$/,'').replace(/\/+$/,'')||'/';
  if(name==='/')return 'home';
  return prefix[name]||name.split('/')[1];
 }
 function ensureSkipLink(header){
  let link=header.querySelector(':scope > [data-pkc-skip-link]');
  const main=document.querySelector('main');
  if(!main||main.closest('[hidden],[inert]')||document.querySelectorAll('main').length!==1){link?.remove();return;}
  if(!main.id){
   let id='pkc-main-content',n=1;
   while(document.getElementById(id))id='pkc-main-content-'+n++;
   main.id=id;
  }
  if(document.getElementById(main.id)!==main||[...document.querySelectorAll('[id]')].filter(el=>el.id===main.id).length!==1){link?.remove();return;}
  if(!main.hasAttribute('tabindex'))main.tabIndex=-1;
  if(!link){link=document.createElement('a');link.dataset.pkcSkipLink='1';link.className='pkc-skip-link';header.prepend(link);}
  const href='#'+encodeURIComponent(main.id),label=shopLanguage()==='en'?'Skip to main content':'跳至正文';
  if(link.getAttribute('href')!==href)link.setAttribute('href',href);
  if(link.textContent!==label)link.textContent=label;
 }
 function sync(){
  const current=section(location.href);
  for(const header of document.querySelectorAll('header.site-header')){
   if(!header.classList.contains('pkc-static-header')&&!document.documentElement.dataset.pkcReactReady)continue;
   ensureShopLinks(header);ensureSkipLink(header);
   if(header.classList.contains('pkc-static-header')&&window.pkcLanguage){
    const headerLang=window.pkcLanguage.get()==='en'?'en':'zh-HK';if(header.lang!==headerLang)header.lang=headerLang;
    window.pkcLanguage.localize(header,'nav a,nav button,.header-actions a,.mobile-nav a');
    for(const control of header.querySelectorAll('[data-pkc-static-locale]')){const en=window.pkcLanguage.get()==='en',url=new URL(location.href);url.searchParams.set('lang',en?'zh':'en');const href=url.pathname+url.search+url.hash,name=en?'切换为中文':'Switch to English';if(control.getAttribute('href')!==href)control.setAttribute('href',href);const parts=control.querySelectorAll('span');if(parts.length===2){parts[0].classList.toggle('active',!en);parts[1].classList.toggle('active',en);}if(control.getAttribute('aria-label')!==name)control.setAttribute('aria-label',name);}
   }
   for(const link of header.querySelectorAll('nav a, .mobile-nav a, .header-actions a')){
    const active=!link.hasAttribute('data-pkc-static-locale')&&section(link.href)===current&&link.href;
    if(active)link.setAttribute('aria-current','page');
    else if(link.hasAttribute('aria-current'))link.removeAttribute('aria-current');
   }
   const group=header.querySelector('.nav-dropdown');
   group?.classList.toggle('pkc-current-group',Boolean(group.querySelector('[aria-current="page"]')));
   header.querySelector('.mobile-nav')?.classList.toggle('pkc-section-active',!['','home','login','office'].includes(current));
  }
  labelShopLinks();
 }
 function close(menu,restore=false){
  const button=menu.querySelector('button');
  menu.classList.remove('open');button.setAttribute('aria-expanded','false');
  menu.querySelector('[data-pkc-mobile-links]').hidden=true;
  if(restore)button.focus();
 }
 // A same-document keyboard skip is not a route transition. Handle it
 // before route interceptors, keeping URL history and ordinary links intact.
 addEventListener('click',event=>{
  if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  const link=event.target instanceof Element?event.target.closest('[data-pkc-skip-link]'):null;
  if(!link)return;
  const main=document.querySelector('main');
  if(!main||main.closest('[hidden],[inert]')||link.getAttribute('href')!=='#'+encodeURIComponent(main.id)||document.getElementById(main.id)!==main)return;
  event.preventDefault();event.stopPropagation();
  for(const menu of document.querySelectorAll('[data-pkc-static-menu].open'))close(menu);
  main.focus({preventScroll:true});
  const header=link.closest('header');
  window.scrollTo({top:Math.max(0,scrollY+main.getBoundingClientRect().top-(header?.getBoundingClientRect().height||0)),behavior:'instant'});
 },true);
 addEventListener('click',event=>{
  const target=event.target;
  if(!(target instanceof Element))return;
  const switcher=target.closest('[data-pkc-static-locale]');
  if(switcher){
   if(!window.pkcSeasonLanguage&&window.pkcLanguage){event.preventDefault();window.pkcLanguage.set(window.pkcLanguage.get()==='en'?'zh':'en');sync();}
   return;
  }
  for(const menu of document.querySelectorAll('[data-pkc-static-menu]')){
   const button=target.closest('[data-pkc-menu-toggle]');
   if(button&&menu.contains(button)){
    if(button.getAttribute('aria-expanded')==='true')close(menu,true);
    else{
     menu.querySelector('[data-pkc-mobile-links]').hidden=false;
     button.setAttribute('aria-expanded','true');menu.classList.add('open');
    }
   }else if(!menu.contains(target)||target.closest('a'))close(menu);
  }
 });
 addEventListener('keydown',event=>{
  if(event.key==='Escape')for(const menu of document.querySelectorAll('[data-pkc-static-menu].open'))close(menu,true);
 });
 let queued=false;
 function schedule(){if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;sync();});}}
 new MutationObserver(schedule).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['lang']});
 addEventListener('storage',schedule);
 document.addEventListener('pkc-language-change',sync);
 document.addEventListener('pkc:language',sync);
 document.addEventListener('pkc:react-ready',sync);
 addEventListener('popstate',schedule);
 addEventListener('pageshow',schedule);
 schedule();
})();


// Same-site handoff starts only from a signed-in visitor's deliberate OA navigation.
(() => {
 const oa='https://oa.pkc.example.invalid',main='https://pkc.example.invalid';
 const storageKey='sb-example-project-auth-token';
 if(location.origin!==main)return;
 function localSession(){
  try{
   const raw=localStorage.getItem(storageKey);
   if(raw===null)return {state:'signed-out'};
   const session=JSON.parse(raw);
   // A local navigation hint only; OA exchange verifies the renewed token server-side.
   const valid=typeof session?.access_token==='string'&&session.access_token&&typeof session.user?.id==='string'&&session.user.is_anonymous!==true&&
    ((Number.isFinite(session.expires_at)&&session.expires_at>Date.now()/1000)||(typeof session.refresh_token==='string'&&session.refresh_token.length>0));
   return valid?{state:'signed-in',id:session.user.id}:{state:'unknown'};
  }catch{return {state:'unknown'};}
 }
 let last=localSession();
 async function syncLogout(){
  const current=localSession(),previous=last;
  if(previous.state!=='signed-in'||current.state!=='signed-out'){
   if(current.state!=='unknown')last=current;
   return;
  }
  last=current;
  const retry=()=>{if(last===current&&localSession().state==='signed-out')last=previous;};
  try{
   const accountProof=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('pkc-main-logout|'+previous.id))),x=>x.toString(16).padStart(2,'0')).join('');
   const response=await fetch(oa+'/api/auth/main/bridge/logout',{
    method:'POST',credentials:'include',redirect:'error',keepalive:true,
    headers:{'Content-Type':'application/json'},body:JSON.stringify({accountProof})
   });
   if(!response.ok&&![400,404,409].includes(response.status))retry();
  }catch{retry();}
 }
 addEventListener('storage',event=>{if(event.key===storageKey||event.key===null)syncLogout();});
 addEventListener('pageshow',syncLogout);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncLogout();});
 setInterval(()=>{if(!document.hidden)syncLogout();},10000);
 document.addEventListener('click',event=>{
  if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||localSession().state!=='signed-in')return;
  const link=event.target instanceof Element?event.target.closest('a[href]'):null;
  if(!link||link.target&&link.target!=='_self'&&link.target!=='_blank')return;
  const url=new URL(link.href);
  if(url.origin!==oa||url.pathname!=='/'||url.search||url.hash)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if(link.target==='_blank')window.open(oa+'/oa-bridge/start','_blank','noopener');
  else location.assign(oa+'/oa-bridge/start');
 },true);
})();


// Warm common and route-specific static assets on navigation intent only.
// The browser still performs a normal document navigation (or React's own
// navigation for a supported route). No HTML, API, cookie or account cache.
(() => {
 const root='/season2027/';
 const registrationAssets=[root+'style.css',root+'my-registration.css',root+'my-registration.js',root+'vendor/supabase-2.112.0.js'];
 const statisticsAssets=[root+'style.css',root+'predictions.css',root+'predictions.js',root+'official-standings.js'];
 const assets={
  '/': ['/_next/static/chunks/0kzfny-dwz~9x.js'],
  '/register':registrationAssets,
  '/season2027/my-registration':registrationAssets,
  '/login':['/account-center-ui.css','/_next/static/chunks/0kzfny-dwz~9x.js',root+'vendor/supabase-2.112.0.js'],
  '/season2027/registration':[root+'bilingual.js',root+'style.css',root+'event-status.js'],
  '/schedule':[root+'bilingual.js',root+'style.css',root+'event-status.js'],
  '/season2027/schedule':[root+'bilingual.js',root+'style.css',root+'event-status.js'],
  '/rules':[root+'style.css',root+'rules.css',root+'rules.js'],
  '/season2027/rules':[root+'style.css',root+'rules.css',root+'rules.js'],
  '/predictions':[root+'style.css',root+'predictions.css',root+'predictions.js'],
  '/season2027/predictions':[root+'style.css',root+'predictions.css',root+'predictions.js'],
  '/data':statisticsAssets,
  '/season2027/data':statisticsAssets,
  '/history':[root+'style.css',root+'bilingual.js'],
  '/season2027/history':[root+'style.css',root+'bilingual.js'],
  '/points-shop.html':['/points-shop.css','/points-shop.js']
 };
 const seen=new Set();
 function warm(event){
  if(navigator.connection?.saveData||/^(slow-)?2g$/.test(navigator.connection?.effectiveType||''))return;
  const link=event.target instanceof Element?event.target.closest('header.site-header a[href],a[data-pkc-registration-entry="hero"][href]'):null;
  if(!link||link.target==='_blank'||link.hasAttribute('download'))return;
  const url=new URL(link.href,location.origin);
  if(url.origin!==location.origin||url.search||url.hash||url.pathname===location.pathname||!Object.hasOwn(assets,url.pathname))return;
  for(const href of assets[url.pathname]){
   if(seen.has(href)||document.querySelector('script[src="'+href+'"],link[href="'+href+'"]'))continue;
   seen.add(href);
   const prefetch=document.createElement('link');prefetch.rel='prefetch';prefetch.href=href;prefetch.fetchPriority='low';
   document.head.append(prefetch);
  }
 }
 document.addEventListener('pointerover',warm,{passive:true});
 document.addEventListener('focusin',warm);
})();

/* Stable, focusable scroll areas for static tables, and preferred reading order for
   the two existing legal texts. No legal paragraphs are rewritten or translated. */
(() => {
 function polish(){
  const main=document.querySelector('main.pkc-season');
  if(!main)return;
  for(const region of main.querySelectorAll('.scroll')){
   if(region.querySelector('table')&&!region.hasAttribute('tabindex'))region.tabIndex=0;
  }
  const zh=main.querySelector('article.pkc-legal-document#traditional');
  const en=main.querySelector('article.pkc-legal-document#english');
  if(!zh||!en||!window.pkcLanguage)return;
  const english=window.pkcLanguage.get()==='en';
  const primary=english?en:zh,secondary=english?zh:en;
  zh.lang='zh-HK';en.lang='en';
  if(primary.nextElementSibling!==secondary)secondary.before(primary);
  const mast=main.querySelector('.page-mast'),title=mast?.querySelector('h1'),subtitle=mast?.querySelector('p[lang]:not(.kicker)');
  if(title&&subtitle){
   if(!title.dataset.legalZh){title.dataset.legalZh=title.textContent;title.dataset.legalEn=subtitle.textContent;}
   title.textContent=english?title.dataset.legalEn:title.dataset.legalZh;
   subtitle.textContent=english?title.dataset.legalZh:title.dataset.legalEn;
   subtitle.lang=english?'zh-HK':'en';
  }
  document.documentElement.lang=english?'en':'zh-HK';
  const control=document.querySelector('header.site-header .language-switch[href="#english"]');
  if(control){
   control.dataset.pkcStaticLocale='';
   control.removeAttribute('lang');
   const labelZh=document.createElement('span'),divider=document.createElement('i'),labelEn=document.createElement('span');
   labelZh.textContent='中';divider.textContent='/';labelEn.textContent='EN';
   control.replaceChildren(labelZh,divider,labelEn);
  }
 }
 document.addEventListener('DOMContentLoaded',polish);
 document.addEventListener('pkc:language',polish);
})();
