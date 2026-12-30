// Shared ZH/EN state for the static 2027 season pages. Uses the same
// localStorage key as the main site header so registration, schedule, account
// centre and "my registration" stay in one language.
(() => {
 const KEY='hoks-language',shared=window.pkcLanguage;
 const html=document.documentElement;
 if(!html.hasAttribute('data-pkc-bilingual'))return;
 const normalise=value=>value==='en'?'en':'zh';
 const query=new URLSearchParams(location.search).get('lang');
 let stored=null;
 try{stored=localStorage.getItem(KEY);}catch{/* storage is optional */}
 let lang=shared?.get()||normalise((query==='en'||query==='zh'?query:null)||stored||(html.lang.toLowerCase().startsWith('en')?'en':'zh'));
 const titleZh=document.title;
 const titleEn=html.dataset.enTitle||titleZh;

 function translate(){
  html.lang=lang==='en'?'en':'zh-HK';
  document.title=lang==='en'?titleEn:titleZh;
  for(const el of document.querySelectorAll('[data-en]')){
   if(!el.hasAttribute('data-zh-original'))el.dataset.zhOriginal=el.dataset.zh||el.textContent;
   el.textContent=lang==='en'?el.dataset.en:el.dataset.zhOriginal;
  }
  for(const el of document.querySelectorAll('[data-en-aria-label]')){
   if(!el.hasAttribute('data-zh-aria'))el.dataset.zhAria=el.getAttribute('aria-label')||'';
   el.setAttribute('aria-label',lang==='en'?el.dataset.enAriaLabel:el.dataset.zhAria);
  }
  for(const button of document.querySelectorAll('[data-language-toggle]')){
   button.textContent=lang==='en'?'中文':'English';
   button.setAttribute('aria-pressed',String(lang==='en'));
  }
  for(const link of document.querySelectorAll('a[data-pkc-static-locale]')){
   link.setAttribute('href','?lang='+(lang==='en'?'zh':'en'));
   const parts=link.querySelectorAll('span');if(parts.length===2){parts[0].classList.toggle('active',lang!=='en');parts[1].classList.toggle('active',lang==='en');}
   link.setAttribute('aria-label',lang==='en'?'Switch to Chinese':'Switch to English');
  }
  document.dispatchEvent(new CustomEvent('pkc-language-change',{detail:{language:lang}}));
 }
 function apply(next,{persist=true}={}){
  lang=normalise(next);
  if(persist){if(shared)shared.set(lang);else try{localStorage.setItem(KEY,lang);}catch{/* preference is optional */}}
  try{
   const url=new URL(location.href);
   if(lang==='en')url.searchParams.set('lang','en');else url.searchParams.delete('lang');
   history.replaceState(null,'',url);
  }catch{/* history may be unavailable in embedded previews */}
  translate();
 }
 document.addEventListener('click',event=>{
  const target=event.target instanceof Element?event.target:null;
  const control=target?.closest('[data-language-toggle], a[data-pkc-static-locale]');
  if(!control)return;
  if(control.matches('a[data-pkc-static-locale]')){
   event.preventDefault();event.stopPropagation();
  }
  apply(lang==='en'?'zh':'en');
 },true);
 document.addEventListener('pkc:language',event=>{if(event.detail.language!==lang)apply(event.detail.language,{persist:false});});
 window.addEventListener('storage',event=>{
  if(!shared&&event.key===KEY&&(event.newValue==='en'||event.newValue==='zh'))apply(event.newValue,{persist:false});
 });
 window.pkcSeasonLanguage={
  get:()=>lang,
  set:value=>apply(value),
  translate,
  t:(zh,en)=>lang==='en'?en:zh
 };
 translate();
})();
