// Initialise the original document immediately; the specialist reference is a separate read.
const root=document.documentElement;

const directory=document.querySelector('#rules-directory');
const article=document.querySelector('#rules-body');
const index=directory?.querySelector('.rules-index');
const input=document.querySelector('#rules-search');
const results=document.querySelector('#rules-results');
const status=document.querySelector('#rules-search-status');

if(directory&&article&&index&&input&&results&&status){
 const language=window.pkcLanguage;
 const mobile=matchMedia('(max-width:760px)');
 const links=new Map([...index.querySelectorAll('a')].map(link=>[decodeURIComponent(link.hash.slice(1)),link]));
 const anchors=[...article.querySelectorAll('[data-rule-anchor]')];
 const segments=[...article.querySelectorAll('h2,h3,p,th,td')];
 // No partial or stale translation: only translate the exact Chinese source
 // in the reviewed reference. A later season must supply its own text map.
 const sources=segments.map(el=>[el.tagName.toLowerCase(),el.id,el.textContent]);
 let reference=[],complete=false,referenceState='pending';
 const matchesReference=rows=>Array.isArray(rows)&&sources.length===rows.length&&sources.every(([tag,id,source],i)=>{
  const row=rows[i];
  return row&&row[0]===tag&&row[1]===id&&row[2]===source&&typeof row[3]==='string'&&row[3].trim();
 });
 const original=segments.map(el=>[...el.childNodes]);
 const linkOriginal=new Map([...links].map(([id,el])=>[id,el.textContent]));
 const title=document.title;
 const description=document.querySelector('meta[name="description"]');
 const descZh=description?.content;
 let lang='zh',applied=false,renderedLang=null,pendingPosition=null;
 const t=(zh,en)=>lang==='en'?en:zh;
 const text=(selector,zh,en)=>{const node=document.querySelector(selector);if(node)node.textContent=t(zh,en);};
 const label=(selector,attribute,zh,en)=>{const node=document.querySelector(selector);if(node)node.setAttribute(attribute,t(zh,en));};
 const note=document.createElement('p');
 note.className='rules-reference-note status';
 note.hidden=true;note.lang='en';
 note.setAttribute('role','note');
 note.textContent='English reference translation only. The original Chinese rules and amendment notice remain authoritative. The Organising Committee has approved this Spring 2027 revision and the 30 December 2026 awards and SaiBao rank amendment. Its effective time is the time specified in the official notice. The PDF links open the original Chinese documents.';
 article.parentElement.before(note);
 const tables=[];
 for(const item of article.children){
  if(item.tagName==='TABLE'){
   const frame=document.createElement('div');frame.className='rule-table';
   frame.tabIndex=0;frame.setAttribute('role','region');
   tables.push(frame);item.before(frame);frame.append(item);
  }
 }
 // Preserve both languages in the search index, including table text and
 // unnumbered continuation paragraphs. Display only the current language.
 const searchGroups=new Map();
 let group;
 for(const [i,el] of segments.entries()){
  if(el.hasAttribute('data-rule-anchor')){group=el.id;searchGroups.set(group,[]);}
  if(group)searchGroups.get(group).push(i);
 }
 function search(){
  const query=input.value.trim().toLocaleLowerCase();
  results.replaceChildren();index.hidden=!!query;results.hidden=!query;status.hidden=!query;
  if(!query)return;
  const matches=anchors.filter(anchor=>searchGroups.get(anchor.id)?.some(i=>{
   const row=complete?reference[i]:null;
   return ((row?row[2]+' '+row[3]:segments[i].textContent)||'').toLocaleLowerCase().includes(query);
  }));
  status.textContent=matches.length?t(matches.length+' 项匹配'+(matches.length>40?'，显示前 40 项':''),matches.length+' matches'+(matches.length>40?'; first 40 shown':'')):t('没有匹配的条文。','No matching provisions.');
  for(const anchor of matches.slice(0,40)){
   const row=document.createElement('li'),a=document.createElement('a'),text=anchor.textContent.trim();
   a.href='#'+anchor.id;a.textContent=text.length>86?text.slice(0,86)+'…':text;
   row.append(a);results.append(row);
  }
 }
 function translateChrome(){
  document.documentElement.lang=t('zh-HK','en');
  document.title=t(title,'Competition Rules | Pokfulam King’s Cup');
  if(description)description.content=t(descZh,'Spring 2027 competition rules, amendment notice of 26 December 2026 and awards and SaiBao rank amendment of 30 December 2026 (English reference translation).');
  text('.page-mast h1','赛事规程','Competition Rules');
  text('.page-mast p:last-child','2027 春季赛修订版 · 2026 年 12 月 28 日 · 2026 年 12 月 30 日奖项及赛宝段位修订','Spring 2027 revision · 28 December 2026 · Awards and SaiBao rank amendment 30 December 2026');
  const draft=document.querySelector('main > .status');
  if(draft){
   draft.querySelector('strong').textContent=t('组委会已审定 · 正式发布','Committee approved · Official publication');
   for(const child of draft.childNodes)if(child.nodeType===Node.TEXT_NODE&&child.textContent.trim())child.textContent=t(' 生效时点以官网及官方赛事群正式公告载明的时间为准。',' The effective time is as specified in the official notice on the website and tournament group.');
  }
  text('#saibao-current-rank','本届王者赛宝报名提示：荣耀黄金V及以上即可报名，以赛宝当前设置及系统判定为准；官网报名不设段位门槛。第2.1.4条已同步修订。','Current SaiBao registration: Gold V or above, subject to the event settings and system verification. Website eligibility has no rank threshold. Clause 2.1.4 has been updated accordingly.');
  text('.rules-actions a[href$="competition-rules.pdf"]','规程 PDF','Rules PDF (Chinese original)');
  text('.rules-actions a[href$="rules-amendments.pdf"]','修正公告 PDF','Amendment PDF (Chinese original)');
  text('#rules-directory summary','规程目录','Contents');
  text('label[for="rules-search"]','按条号或关键词查找','Find by clause number or keyword');
  label('#rules-search','placeholder','例如 3.1.4 或 改期','e.g. 3.1.4 or rescheduling');
  label('.rules-sidebar','aria-label','规程目录','Rules contents');
  label('#rules-body','aria-label','规程及修正公告正文','Competition rules and amendment notice');
  label('header nav','aria-label','主导航','Main navigation');
  label('header [data-pkc-menu-toggle]','aria-label','导航菜单','Navigation menu');
  for(const frame of tables)frame.setAttribute('aria-label',t('可横向滚动的规程表格','Rules table, scroll horizontally'));
  text('.rules-top a','返回顶部 ↑','Back to top ↑');
  text('footer.wrap','香港大学王者荣耀社 · 薄扶林王者杯组委会','Honor of Kings Society, HKU · Pokfulam King’s Cup Organising Committee');
 }
 const visual=document.querySelector('.rules-loading-visual');
 const loadingStatus=document.querySelector('.rules-loading-status');
 const linkToLanguage=(selector,next)=>{const link=document.querySelector(selector);if(link){const url=new URL(location.href);url.searchParams.set('lang',next);link.href=url.href;}};
 linkToLanguage('[data-rules-retry]','en');linkToLanguage('[data-rules-original]','zh');
 document.querySelector('[data-rules-retry]')?.addEventListener('click',event=>{if(event.currentTarget.href===location.href){event.preventDefault();location.reload();}});
 function loading(state){
  if(state){root.dataset.rulesLoading=state;visual?.setAttribute('aria-busy',String(state==='pending'));}
  else{delete root.dataset.rulesLoading;visual?.setAttribute('aria-busy','false');}
  if(loadingStatus)loadingStatus.textContent=state==='pending'?'Loading the English reference translation…':'';
 }
 function readerPosition(){
  let position=null;
  if(applied&&scrollY>0&&!root.hasAttribute('data-rules-loading')){
   for(const anchor of anchors){const y=anchor.getBoundingClientRect().top;if(y>110)break;position={anchor,y};}
  }
  return position;
 }
 function apply(next){
  next=next==='en'?'en':'zh';
  if(next==='en'&&!complete){
   pendingPosition=pendingPosition||readerPosition();
   lang=next;translateChrome();note.hidden=true;loading(referenceState);
   return;
  }
  if(applied&&next===renderedLang&&!root.hasAttribute('data-rules-loading'))return;
  const first=!applied;
  // Keep the reader at the same provision when English text changes height,
  // including a language switch made before the reference was available.
  const position=pendingPosition||readerPosition();pendingPosition=null;
  lang=next;applied=true;renderedLang=next;
  translateChrome();
  const english=lang==='en';
  note.hidden=lang!=='en';

  article.lang=english?'en':'zh-HK';
  for(const [i,el] of segments.entries()){
   if(!english){if(el.childNodes.length!==original[i].length||[...el.childNodes].some((child,j)=>child!==original[i][j]))el.replaceChildren(...original[i]);continue;}
   const value=reference[i][3];
   // The amendment paragraphs have a bold original/revised label. Keep this
   // emphasis without interpreting translation data as HTML.
   if(original[i][0]?.nodeName==='STRONG'){
    const split=value.indexOf(':');
    if(split>0){const bold=document.createElement('strong');bold.textContent=value.slice(0,split+1);el.replaceChildren(bold,document.createTextNode(value.slice(split+1)));continue;}
   }
   el.textContent=value;
  }
  index.lang=english?'en':'zh-HK';
  for(const [id,link] of links){
   const target=document.getElementById(id);
   link.textContent=english&&target?target.textContent:linkOriginal.get(id);
  }
  loading(null);search();highlight();
  if(position)scrollBy(0,position.anchor.getBoundingClientRect().top-position.y);
  else if(first&&location.hash){
   let id=location.hash.slice(1);try{id=decodeURIComponent(id);}catch{/* malformed fragment */}const target=document.getElementById(id);
   if(target)requestAnimationFrame(()=>target.scrollIntoView({block:'start'}));
  }
 }
 if(mobile.matches)directory.open=false;
 directory.addEventListener('click',event=>{
  if(!mobile.matches||!event.target.closest('a[href^="#"]'))return;
  directory.open=false;
 });
 input.addEventListener('input',search);
 let active,queued=false;
 function highlight(){
  queued=false;
  let next=anchors[0];
  for(const anchor of anchors){
   if(anchor.getBoundingClientRect().top>92)break;
   if(links.has(anchor.id))next=anchor;
  }
  const current=links.get(next?.id);
  if(current!==active){active?.removeAttribute('aria-current');current?.setAttribute('aria-current','location');active=current;}
 }
 addEventListener('scroll',()=>{if(!queued){queued=true;requestAnimationFrame(highlight);}},{passive:true});
 addEventListener('hashchange',()=>requestAnimationFrame(highlight));
 document.addEventListener('pkc:language',event=>apply(event.detail.language));
 const selected=()=>language?.get()||(/^en/i.test(root.lang)?'en':'zh');
 apply(selected());
 root.dataset.rulesModuleStarted='';
 // A failed/mismatched reference is never silently replaced by Chinese in an
 // English-selected view. Reload is explicit; it preserves language and clause.
 let deadline;
 const timeout=new Promise(resolve=>{deadline=setTimeout(()=>resolve(null),10000);});
 Promise.race([import('./rules-en.js').then(module=>module.default).catch(()=>null),timeout]).then(rows=>{
  clearTimeout(deadline);
  complete=matchesReference(rows);reference=complete?rows:[];referenceState=complete?'ready':'error';
  if(selected()==='en')apply('en');
  else if(complete)search();
 });
}
