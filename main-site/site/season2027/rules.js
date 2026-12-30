const reference=await import('./rules-en.js').then(module=>module.default).catch(()=>[]);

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
 const complete=segments.length===reference.length&&segments.every((el,i)=>{
  const row=reference[i];
  return row&&row[0]===el.tagName.toLowerCase()&&row[1]===el.id&&row[2]===el.textContent&&typeof row[3]==='string'&&row[3].trim();
 });
 const original=segments.map(el=>[...el.childNodes]);
 const linkOriginal=new Map([...links].map(([id,el])=>[id,el.textContent]));
 const title=document.title;
 const description=document.querySelector('meta[name="description"]');
 const descZh=description?.content;
 let lang='zh',applied=false;
 const t=(zh,en)=>lang==='en'?en:zh;
 const text=(selector,zh,en)=>{const node=document.querySelector(selector);if(node)node.textContent=t(zh,en);};
 const label=(selector,attribute,zh,en)=>{const node=document.querySelector(selector);if(node)node.setAttribute(attribute,t(zh,en));};
 const note=document.createElement('p');
 note.className='rules-reference-note status';
 note.hidden=true;note.lang='en';
 note.setAttribute('role','note');
 note.textContent='English reference translation only. The original Chinese rules and amendment notice remain authoritative. The Organising Committee has approved this Spring 2027 revision. Its effective time is the time specified in the official notice. The PDF links open the original Chinese documents.';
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
  if(description)description.content=t(descZh,'Spring 2027 competition rules and amendment notice of 26 December 2026 (English reference translation).');
  text('.page-mast h1','赛事规程','Competition Rules');
  text('.page-mast p:last-child','2027 春季赛修订版 · 2026 年 12 月 28 日','Spring 2027 revision · 28 December 2026');
  const draft=document.querySelector('main > .status');
  if(draft){
   draft.querySelector('strong').textContent=t('组委会已审定 · 正式发布','Committee approved · Official publication');
   for(const child of draft.childNodes)if(child.nodeType===Node.TEXT_NODE&&child.textContent.trim())child.textContent=t(' 生效时点以官网及官方赛事群正式公告载明的时间为准。',' The effective time is as specified in the official notice on the website and tournament group.');
  }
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
 function apply(next){
  if(applied&&next===lang)return;
  const first=!applied;
  let position=null;
  // Keep the reader at the same provision when English text changes height.
  if(!first&&scrollY>0){
   for(const anchor of anchors){const y=anchor.getBoundingClientRect().top;if(y>110)break;position={anchor,y};}
  }
  lang=next==='en'?'en':'zh';applied=true;
  translateChrome();
  const english=lang==='en'&&complete;
  note.hidden=lang!=='en';
  note.textContent=complete?'English reference translation only. The original Chinese rules and amendment notice remain authoritative. The Organising Committee has approved this Spring 2027 revision. Its effective time is the time specified in the official notice. The PDF links open the original Chinese documents.':'English reference translation is unavailable for this revision. The original Chinese document is shown unchanged; please consult the official Chinese PDF.';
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
  search();highlight();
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
 apply(language?.get()||(/^en/i.test(document.documentElement.lang)?'en':'zh'));
}
