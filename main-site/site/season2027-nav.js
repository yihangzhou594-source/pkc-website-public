(() => {
 const routes={
  '/register':'/season2027/my-registration','/register.html':'/season2027/my-registration',
  '/schedule':'/season2027/schedule','/schedule.html':'/season2027/schedule',
  '/rules':'/season2027/rules','/rules.html':'/season2027/rules',
  '/history':'/season2027/history','/history.html':'/season2027/history',
  '/season2027/data':'/data','/season2027/predictions':'/predictions',
  '/documents':'https://oa.pkc.example.invalid','/documents.html':'https://oa.pkc.example.invalid'
 };
 const fullDocument=new Set(['/predictions','/data','/login','/season2027/predictions','/season2027/data','/season2027/registration','/season2027/schedule','/season2027/rules','/season2027/history','/season2027/my-registration','/points-shop.html']);
 function destination(url){
  if(url.origin!==location.origin||!Object.hasOwn(routes,url.pathname))return null;
  const target=new URL(routes[url.pathname],location.origin);
  if(target.origin===location.origin){target.hash=url.hash;target.search=url.search;}
  return target.href;
 }
 function rewrite(){
  if(document.querySelector('header.site-header:not(.pkc-static-header)')&&!document.documentElement.dataset.pkcReactReady)return;
  const redirect=destination(new URL(location.href));
  if(redirect){location.replace(redirect);return;}
  for(const link of document.querySelectorAll('a[href]')){
   let url;
   try{url=new URL(link.href,location.origin);}catch{continue;}
   const target=destination(url);
   if(!target)continue;
   if((url.pathname==='/rules'||url.pathname==='/rules.html')&&link.textContent.trim()==='赛事规则'){
    const text=[...link.childNodes].find(child=>child.nodeType===Node.TEXT_NODE&&child.textContent.trim()==='赛事规则');
    if(text)text.textContent='赛事规程';
   }
   link.href=target;
   if(new URL(target).origin==='https://oa.pkc.example.invalid'){link.target='_blank';link.rel='noopener noreferrer';}
   link.dataset.pkcSeasonRoute='1';
  }
 }
 document.addEventListener('click',event=>{
  const link=event.target?.closest?.('a[href]');
  if(!link||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  const url=new URL(link.href,location.origin);
  if(link.target&&link.target!=='_self'||link.hasAttribute('download'))return;
  const target=link.dataset.pkcSeasonRoute==='1'?link.href:destination(url)||
   (url.origin===location.origin&&fullDocument.has(url.pathname)?url.href:null);
  if(!target)return;
  // Legacy document entry before the asynchronous rewrite: let its anchor open a new tab.
  if(new URL(target).origin==='https://oa.pkc.example.invalid'){link.href=target;link.target='_blank';link.rel='noopener noreferrer';return;}
  event.preventDefault();event.stopImmediatePropagation();location.assign(target);
 },true);
 let scheduled=false;
 new MutationObserver(()=>{
  if(scheduled)return;
  scheduled=true;
  requestAnimationFrame(()=>{scheduled=false;rewrite();});
 }).observe(document.documentElement,{subtree:true,childList:true});
 addEventListener('popstate',rewrite);
 document.addEventListener('pkc:react-ready',rewrite);
 addEventListener('DOMContentLoaded',rewrite);
 rewrite();
})();

