// Canonical source: main-site/site/pkc-language.js. Synchronized byte-for-byte
// to independent OA and Live release roots by ci/sync-language.mjs.
// Preference only: never reads or writes session, identity, or auth cookies.
(() => {
 'use strict';
 if(window.pkcLanguage)return;
 const KEY='pkc-language-preference',LEGACY='hoks-language',AUTO='pkc-language-auto',COOKIE='pkc_lang';
 const valid=value=>value==='zh'||value==='en';
 const host=location.hostname.toLowerCase();
 const shared=host==='pkc.example.invalid'||host.endsWith('.pkc.example.invalid');
 const read=key=>{try{return localStorage.getItem(key)}catch{return null}};
 const write=(key,value)=>{try{localStorage.setItem(key,value)}catch{/* privacy settings */}};
 const cookie=()=>{try{
  // Exact name match. Never inspect any other cookie value.
  return document.cookie.split(';').map(part=>part.trim()).find(part=>part.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
 }catch{return null}};
 function browserChoice(){
  for(const locale of navigator.languages?.length?navigator.languages:[navigator.language]){
   if(/^zh(?:-|$)/i.test(locale||''))return 'zh';
   if(/^en(?:-|$)/i.test(locale||''))return 'en';
  }
  return 'en';
 }
 function preference(){const remote=cookie(),local=read(KEY);return valid(remote)?remote:valid(local)?local:null;}
 function save(lang){
  write(KEY,lang);write(LEGACY,lang);
  try{document.cookie=COOKIE+'='+lang+'; Path=/; Max-Age=31536000; '+(shared?'Domain=pkc.example.invalid; ':'')+'SameSite=Lax'+(location.protocol==='https:'?'; Secure':'');}catch{/* local fallback */}
 }
 const explicit=new URLSearchParams(location.search).get('lang');
 const old=read(LEGACY),auto=read(AUTO);
 let knownPreference=preference(),queryPinned=valid(explicit);
 let lang=queryPinned?explicit:knownPreference||(valid(old)&&old!==auto?old:browserChoice());
 // A shared link may choose its view language without overriding the saved choice.
 if(!queryPinned){if(!knownPreference&&valid(old)&&old!==auto){save(lang);knownPreference=lang;}else{write(LEGACY,lang);if(!knownPreference)write(AUTO,lang);}}
 function apply(next,persist=false){
  if(!valid(next))return false;
  if(persist){queryPinned=false;save(next);knownPreference=next;}else write(LEGACY,next);
  // Rewrite an existing explicit language selector only, preserving OAuth state, hash and other parameters.
  try{const url=new URL(location.href);if(valid(url.searchParams.get('lang'))&&url.searchParams.get('lang')!==next){url.searchParams.set('lang',next);history.replaceState(history.state,'',url);}}catch{/* no history in restricted previews */}
  if(next===lang)return true;
  lang=next;
  document.dispatchEvent(new CustomEvent('pkc:language',{detail:{language:lang}}));
  return true;
 }
 function refresh(){const next=preference();if(queryPinned&&next===knownPreference)return;if(next){queryPinned=false;knownPreference=next;apply(next);}}
 window.addEventListener('focus',refresh);
 window.addEventListener('pageshow',refresh);
 window.addEventListener('storage',event=>{if(event.key===KEY||event.key===null)refresh();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});

 // Reviewed fixed interface strings only. Longer, parameterized or specialist
 // text uses explicit t() keys in the page. This is not machine translation.
 // Do not include competitor/team names, uploaded data, free-text notes, or
 // official rules here. Those values remain untouched by the UI adapter.
 const ui=Object.freeze({
  '薄扶林王者杯':'Pokfulam King’s Cup','香港大学王者荣耀社':'Honor of Kings Society, HKU',
  '社团简介':'About','报名窗口':'Registration','赛程和赛事规程':'Schedule & Rules','赛程和赛事规则':'Schedule & Rules','赛程':'Schedule',
  '赛事规程':'Rules','赛事规则':'Rules','赛事竞猜':'Predictions','赛事数据':'Statistics','往届赛况':'Past Seasons','积分商城':'Points Shop',
  'UID 登录':'Sign in with UID','账号中心':'Account','赛事工作台':'Event Workbench','主导航':'Main navigation','导航菜单':'Navigation menu',
  '返回官网':'Main website','返回薄扶林王者杯官网':'Return to the Pokfulam King’s Cup website','赛事官网':'Tournament website','官方网站':'Official website','赛事 OA':'Event OA','赛事工作台 · POKFULAM KING’S CUP':'Event Workbench · POKFULAM KING’S CUP',
  '跳到主要内容':'Skip to main content','收起侧栏导航':'Collapse sidebar','展开侧栏导航':'Expand sidebar','工作台导航':'Workbench navigation','工作台侧栏':'Workbench sidebar','工作台':'Workbench',
  '赛事设置':'Event Settings','主站赛程':'Public Schedule','赛程管理':'Schedule Management','比赛安排':'Match Schedule','资格审核':'Eligibility Review','文书中心':'Document Centre','比赛约时':'Match Availability','竞猜管理':'Predictions Management','积分商城管理':'Points Shop Management','赛事现场':'Match Operations','裁决准备':'Adjudication Preparation','内部报告':'Internal Reports','账号与队伍':'Accounts & Teams','赛事管理':'Event Management','我的队伍':'My Team','切换至我的队伍':'Switch to My Team','切换至赛事管理':'Switch to Event Management','切换至我的队伍（当前：赛事管理）':'Switch to My Team (currently Event Management)','切换至赛事管理（当前：我的队伍）':'Switch to Event Management (currently My Team)',
  "首次管理员激活：一次性邀请码（选填）":"First-time administrator: one-time invitation code (optional)","首次受邀管理员在此填写邀请码，并与上方 UID 和密码一起登录。已激活管理员及报名成功的队长、队员留空。":"First-time administrators: enter your invitation code here and sign in with your UID and password. Already activated admins and registered players can leave it blank.","旧工作台密钥登录":"Legacy workbench key sign-in","仅限已拥有独立工作台登录密钥的主席或管理员；首次管理员邀请码不能填在这里。":"Only for chairs or administrators who already have a separate workbench key. Do not enter a first-time invitation code here.","已激活管理员或报名成功选手可快捷进入；首次激活请填写下方官网账号和邀请码。":"Quick entry is for activated administrators and registered players. For first-time activation use your website credentials and code below.","尚未确认本届报名成功，或管理员邀请码无效。首次激活请在官网账号登录表单填写邀请码。":"Registration not confirmed or invitation code invalid. For first-time activation enter your code in the website-account sign-in form.",'主席':'Chair','管理员':'Administrator','队长':'Captain','队员':'Player','退出登录':'Sign out','登录':'Sign in','注册':'Register','邮箱':'Email','密码':'Password','确认密码':'Confirm password','显示密码':'Show password','隐藏密码':'Hide password','登录工作台':'Sign in to workbench','官网账号登录':'Sign in with website account','仅限已获组委会授权的账号登录。':'Sign in is restricted to accounts authorized by the organizing committee.','官网 UID':'Website UID','官网密码':'Website password','请输入在薄扶林王者杯官网注册的 10 位 UID。':'Enter the 10-digit UID registered on the tournament website.','使用已登录的官网账号':'Continue with your signed-in website account','关联官网账号':'Link website account','忘记密码？':'Forgot password?','管理员邀请码（如有）':'Administrator invitation code (if applicable)','仅受主席邀请的管理员填写。报名成功的队长、队员不必填写。':'Only invited administrators need a code. Registered captains and players do not.','一次性管理员邀请码':'One-time administrator invitation code','主席或管理员密钥登录':'Chair or administrator key sign-in','已有工作台密钥的主席或管理员可在这里登录。':'Chairs and administrators with a workbench key may sign in here.','独立密钥登录':'Independent key sign-in','已有组委会发放的独立登录密钥？此方式仍可使用。':'Already have a workbench key issued by the committee? You may still use it.','登录密钥':'Sign-in key','首次获邀？兑换一次性邀请码':'First invitation? Redeem a one-time code','邀请码完成兑换后会生成独立登录密钥，请立即妥善保存。':'A sign-in key is generated after redemption. Save it safely immediately.','兑换邀请码':'Redeem invitation','一次性邀请码':'One-time invitation code','仅限初始部署：主席初始化':'Initial setup only: Chair initialization','只有持有组委会初始化密钥的主席可操作。已初始化后不能重复创建主席。':'Only the chair holding the setup key may initialize the workbench. This cannot be repeated.','主席初始化':'Chair initialization','工作台昵称':'Workbench nickname','请使用工作昵称，不填写身份证、学生证或真实姓名。':'Use a working nickname, not an identity number, student card number or real name.','主席初始化密钥':'Chair setup key','初始化主席账号':'Initialize chair account','本届成功报名的队长、队员直接登录，无需邀请码。管理员使用主席发放的邀请码首次登录。':'Registered captains and players can sign in without an invitation. Administrators need a chair-issued invitation on their first sign-in.','已关联主站账号后直接登录。首次使用 OA 请先兑换组委会邀请码，再关联官网账号。':'Sign in directly after linking your website account. New OA users must first redeem a committee invitation and then link the account.',
  '正在读取登录状态…':'Checking sign-in status…','官网登录暂时无法使用，请稍后重试。':'Website sign-in is temporarily unavailable. Please try again later.','重试加载官网登录':'Retry website sign-in','登录状态已失效，请重新登录。':'Your session has expired. Sign in again.','请重新登录。':'Sign in again.','操作失败，请稍后重试。':'The operation failed. Please try again later.','填写内容不符合要求，请检查后重试。':'Check your entries and try again.','当前账号无权执行此操作，或该功能暂未开放。':'Your account cannot perform this operation, or this feature is not open yet.','该项目不存在或无法查看。':'This item does not exist or cannot be viewed.','记录已被修改或操作不符合当前状态，请刷新后重新核对。':'The record changed or the operation is not valid in the current state. Refresh and check again.','请求过于频繁，请稍后重试。':'Too many requests. Try again later.','工作台暂时无法处理此请求，请稍后重试。':'The workbench cannot process this request right now. Try again later.','暂时无法连接工作台，请检查网络后重试。':'Cannot connect to the workbench. Check your network and retry.','服务器返回异常，请刷新后重试。':'Unexpected server response. Refresh and retry.','请检查此项填写内容。':'Check this field.','暂时无法读取工作台，请稍后再登录。':'The workbench is temporarily unavailable. Sign in later.','已退出登录。':'Signed out.',
  '暂无记录。':'No records yet.','待定':'To be announced','时间待核对':'Time needs checking','未填写':'Not entered','未设置':'Not set','待处理':'Pending','已通过':'Approved','已退回':'Returned','开启':'Enable','关闭':'Close','取消':'Cancel','确认':'Confirm','保存':'Save','提交':'Submit','刷新':'Refresh','更新':'Update','添加':'Add','编辑':'Edit','删除':'Delete','返回':'Back','重试':'Retry','下载':'Download','搜索':'Search','复制':'Copy','日期':'Date','时间':'Time','状态':'Status','名称':'Name','操作':'Actions','原因':'Reason','备注':'Notes','必填':'Required','选填':'Optional','请选择':'Select an option','全部':'All','是':'Yes','否':'No','暂无数据':'No data','正在加载…':'Loading…','加载中…':'Loading…','保存成功':'Saved','提交成功':'Submitted','草稿':'Draft','已提交':'Submitted','独立复核中':'Independent review in progress','待独立复核':'Awaiting independent review','已复核':'Reviewed','已批准':'Approved','已发送':'Sent','已知悉':'Acknowledged','已结束':'Closed','已取消':'Cancelled','编辑草稿':'Edit draft','提交文书':'Submit document','指定独立复核员':'Assign independent reviewer','复核通过':'Accept review','退回复核':'Return review','主席批准':'Chair approval','发送文书':'Send document','确认知悉':'Acknowledge',
  '比赛约时 · 可赛时间':'Match Availability','可赛时间收集':'Availability collection','小组赛':'Group stage','淘汰赛':'Knockout stage','比赛轮次与形式':'Match round and format','拟定开赛时间':'Proposed start time','比赛地点或方式':'Venue or format','原开赛时间':'Original start time','建议开赛时间':'Proposed start time','改期申请':'Rescheduling request','弃权申请':'Forfeit request','申诉申请':'Appeal request','队长变更申请':'Captain change request','退赛申请':'Withdrawal request','赛务报告':'Match report',
  '赛程安排通知':'Schedule notice','赛事通知':'Event notice','赛前确认':'Pre-match confirmation','赛前签到记录':'Pre-match check-in','违规告知单':'Violation notice','值班记录':'Duty record','请填写香港时间（UTC+08:00）。':'Enter Hong Kong time (UTC+08:00).',
  '直播工作台':'Live Workbench','PKC Cloud · 邮箱登录与注册':'PKC Cloud · Email sign-in and registration','账号操作':'Account actions','直播工作人员请使用获授权的邮箱。办理赛事申请或签收文书，请前往赛事 OA。':'Live staff must use an authorized email address. Use Event OA for tournament applications and document acknowledgments.','赛事服务':'Tournament services','导播侧栏':'Director sidebar','赛事工作台主导航':'Event workbench main navigation','回到工作台':'Back to workbench','概览':'Overview','当前工作、OBS 源与赛事状态':'Current work, OBS sources and event status','本地服务':'Local service','连接中':'Connecting','未配对':'Not paired','等待连接':'Waiting for connection','手机对局录入':'Mobile game entry','连接导播电脑':'Connect to director computer','临时口令':'Temporary passcode','设备名称':'Device name','连接':'Connect','例如：导播 iPhone':'e.g. Director iPhone','输入电脑工作台显示的 6 位临时口令。云端模式可通过公网访问；局域网模式需与电脑处于同一网络。':'Enter the six-digit temporary passcode shown on the workbench. Cloud mode is accessible online; local mode requires the same network.','选择目标局次':'Select target game','只能写入当前系列赛已排好双方的淘汰赛场次':'Only scheduled knockout games with both teams assigned can be edited.','赛程场次':'Scheduled match','正在读取英雄胜率':'Loading hero win rates','正在读取英雄胜率…':'Loading hero win rates…','英雄胜率':'Hero Win Rates','导出 PNG':'Export PNG','英雄数据筛选与录入':'Hero data filters and entry','按阶段筛选':'Filter by stage','按组别筛选':'Filter by group','按队伍筛选':'Filter by team','按最少出场次数筛选':'Filter by minimum appearances','全部英雄':'All heroes','已汇总系列赛':'Series aggregated','完整赛季仪表盘':'Season Dashboard','当前系列赛、官方赛果与有效对局统一口径':'Current series, official results and valid games in one view','打包下载全部 6 张':'Download all 6 images','复制文字摘要':'Copy summary','系列赛':'Series','阶段':'Stage','全部阶段':'All stages','对比左队':'Compare left team','对比右队':'Compare right team','刷新仪表盘':'Refresh dashboard','正在读取赛季数据…':'Loading season data…','赛前宣传图':'Pre-match Poster','比赛信息':'Match information','赛事':'Event','赛制':'Format','副标题':'Subtitle','底部':'Footer','解说席（可填 1 至 3 人）':'Commentators (1–3)','如：胜者晋级八强':'e.g. Winner advances to quarterfinals','如：直播间 / 观赛群':'e.g. Stream / audience group','解说 1':'Commentator 1','解说 2':'Commentator 2','解说 3':'Commentator 3',
  '总览':'Overview','导播':'Director','导播台':'Director Console','BP 操作台':'Pick/Ban Console','宣传轮播':'Spotlight','数据与赛果':'Data & Results','对局数据':'Game Data','赛季仪表盘':'Season Dashboard','淘汰赛赛程':'Knockout Schedule','资料':'Resources','队伍库':'Teams','英雄图':'Hero Images','内容与输出':'Content & Export','宣传图':'Poster','多局与导出':'Multi-game & Export','说明':'Help','小局详情':'Game Details','背景音乐':'Background Music','曲目':'Track','播放':'Play','播放进度':'Playback progress','音乐音量':'Volume','音乐输出':'Audio output','创建账号':'Create account','注册失败':'Registration failed','登录失败':'Sign-in failed','无法连接服务器，请稍后重试':'Cannot connect to the server. Try again later.','验证邮件已发送，请前往邮箱完成验证后登录。':'Verification email sent. Confirm your email before signing in.','查看档案':'View archive',"赛事事务":"Tournament Operations","文书与裁决":"Documents & Adjudication","设置与权限":"Settings & Access","当前身份":"Active identity","账号":"Account","退出并同步官网":"Sign out of both sites","官网账号已关联":"Website account linked","从这里开始":"Start here","最近更新的文书":"Recently updated documents","比赛列表":"Matches","新增场次":"Create match","编辑排期":"Edit schedule","发布赛程":"Publish Schedule","基本信息":"Basic information","场次编号":"Match code","轮次":"Round","赛事阶段":"Tournament stage","对阵队伍 A":"Team A","对阵队伍 B":"Team B","开赛日期与时间（香港时间）":"Match start date and time (Hong Kong time)","裁判（必填）":"Referee (required)","导播（选填）":"Director (optional)","解说（选填）":"Commentator (optional)","排期已保存。":"Schedule saved.","参赛队伍":"Participating teams","队伍名称":"Team name","队伍已登记。":"Team registered.","尚无队伍。":"No teams yet.","邀请管理员":"Invite administrator","权限":"Access","所属队伍":"Team","邀请记录":"Invitations","暂无邀请码记录。":"No invitations yet.","已兑换":"Redeemed","撤销邀请":"Revoke invitation","人员与权限":"People & Access","已启用":"Enabled","调整权限":"Change access","撤销管理员身份":"Revoke administrator role","账号设置":"Account Settings","权限已更新。":"Access updated.","暂无可查看的文书。":"No accessible documents.","文书":"Documents","文书列表":"Documents","新建文书":"New document","搜索文书":"Search documents","输入标题或文书类型":"Enter title or document type","编辑文书草稿":"Edit document draft","填写文书":"Complete document","文书类型":"Document type","关联比赛":"Related match","关联队伍":"Related team","标题":"Title","文书专用字段":"Document fields","摘要与请求事项":"Summary and request","补充说明（选填）":"Additional notes (optional)","关联记录编号（选填）":"Related reference (optional)","草稿已保存，尚未正式流转。":"Draft saved. Formal processing has not begun.","正在加载文书…":"Loading document…","文书详情":"Document details","返回文书列表":"Back to documents","文书内容":"Document content","下一步办理":"Next action","值班记录仅供内部审批和留档。":"Duty records are for internal approval and recordkeeping only.","知悉记录":"Acknowledgments","暂无知悉记录。":"No acknowledgments yet.","本人":"You","办理记录":"Activity history","暂无办理记录。":"No activity yet.","系统":"System","请核对当前文书与版本":"Check the current document and version","独立复核员":"Independent reviewer","退回原因":"Return reason","操作已记录。":"Action recorded.","暂无可办理或查看的已发布场次。":"No accessible published matches.","查看本场记录":"View match record","正在加载本场记录…":"Loading match record…","返回比赛列表":"Back to matches","刷新本场":"Refresh match","已归档的旧场次记录":"Archived match records","本场名单尚未锁定":"Lineup not locked","暂无名单":"No lineup","现场阶段":"Current phase","本场记录已暂停办理":"Match record processing suspended","授权、赛程或名册发生变化。无法继续提交操作，请联系组委会核对。":"Access, schedule or roster changed. Contact the committee before continuing.","赛前准备":"Pre-match Preparation","锁定名册与上场名单":"Lock roster and lineup","参赛选手":"Participants","当前账号没有可显示的名册明细。":"No roster details are available to this account.","比赛过程":"Match Progress","当前小局":"Current game","暂停次数超限待核对":"Pause limit exceeded; review needed","内部比赛记录已完成。":"Internal match record completed.","已记录小局":"Recorded games","当前可办理":"Available actions","请核对本次记录":"Verify this record","选手公开昵称":"Public player nickname","参赛资格核验结论":"Eligibility conclusion","身份核验结论":"Identity verification conclusion","本小局获胜队伍":"Game winner","归档与重新核验原因":"Archive and re-check reason","暂停类别":"Pause type","比赛房间记录":"Game room record","逐项核验与宣读":"Verify and read each item","队伍":"Team","选择五位上场选手":"Select five starters","中断类别":"Interruption type","现场记录已保存。":"Match record saved.","暂无可查看的已发布比赛。":"No accessible published matches.","查看裁决准备":"View adjudication preparation","记录新事项":"Record an item","本场内部处理记录":"Internal match processing record","暂无授权范围内的弃权或判罚记录。":"No forfeit or adjudication records within your access.","关闭学生证收集及删除":"Close student-card collection and delete files","重新读取删除状态":"Refresh deletion status","赛事结束后使用此操作。关闭后不能恢复本届证件的上传和查看，系统会清理已收集的学生证照片。":"Use after the tournament ends. Closure cannot be reversed for this season; uploaded student-card images will be deleted.","我确认赛事已结束，立即关闭证件收集及查看，并启动删除。":"I confirm the event has ended; close card uploads and viewing and begin deletion.","关闭并启动删除":"Close and begin deletion","已保存。":"Saved.","2027 春季赛":"2027 Spring Tournament","正式报名已开放。":"Registration is open.","正式报名已关闭。":"Registration is closed.","截止（香港时间）":"Deadline (Hong Kong time)","成功报名队伍上限":"Maximum registered teams","公开公告":"Public announcement","开启正式报名":"Open registration","资格核验尚未接通，暂不能开报。":"Eligibility review is not connected yet; registration cannot open.","主站展示已发布场次":"Display published matches on the main site","显示待审定规程预览":"Display draft rules preview","归档本届赛事":"Archive this season","我已核对本次设置及官网显示内容":"I have checked these settings and the public website display","保存设置":"Save settings","暂无可发布的本届场次。":"No matches available to publish.","暂无可填写或管理的场次。":"No matches available to respond to or manage.","当前版本已在主站展示。":"This version is visible on the main site.","已发布当前版本，主站展示尚未开启。":"Published version is not visible on the main site yet.","当前版本尚未发布。":"This version has not been published.","我确认公开本场时间和岗位昵称":"I confirm publication of the match time and staff nicknames","我确认从主站撤回本场":"I confirm withdrawal of this match from the main site","发布场次":"Publish match","撤回场次":"Withdraw match","收集中":"Collecting","已提前结束":"Closed early","已到截止时间":"Deadline passed","人数仅为已反馈选手选择该时段的人数，未反馈不代表不可赛。约时结果不会自动确定赛程。":"Counts show responses for each time. No response does not mean unavailable. The poll does not automatically determine the schedule.","候选时间（香港时间）":"Candidate time (Hong Kong time)","未反馈":"No response","确认结束本轮收集（保留已有反馈）":"Confirm closing this round (keep existing responses)","结束收集":"Close poll","发布正式赛程也会结束收集。":"Publishing the official schedule also closes the poll.","反馈截止（香港时间）":"Response deadline (Hong Kong time)","候选时段（香港时间）":"Candidate time (Hong Kong time)","添加候选时段":"Add candidate time","确认发起新一轮收集（上一轮反馈留存）":"Confirm starting a new round (previous responses are retained)","发起新一轮":"Start new round","发起收集":"Start poll","已反馈，可在截止前修改。":"Responded. You may change your response before the deadline.","尚未反馈。":"No response yet.","可选择多个时段。全部留空并保存，表示这些时段均不可赛。":"Select all times you can attend. Saving with none selected means you are unavailable for every time.","保存可赛时间":"Save availability","2027 春季资格审核":"2027 Spring Eligibility Review","请退出登录后使用「官网账号登录」重新进入工作台，再打开本页。":"Sign out, then sign in again using your website account and reopen this page.","刷新预注册队列":"Refresh preregistration queue","正在读取预注册队列…":"Loading preregistration queue…","当前没有待审核的预注册申请。":"No preregistration applications await review.","未命名申请":"Unnamed application","核验决定":"Review decision","身份核验备注（2–150 字；真实模式批准时以证件回传结果为准）":"Identity verification note (2–150 Chinese characters; live approval requires the card result)","记录核验决定":"Record review decision","刷新证件队列":"Refresh card queue","上一页":"Previous","下一页":"Next","正在读取证件队列…":"Loading student-card queue…","当前没有可核验的私有证件。":"No private cards available for review.","状态：":"Status:","查阅当前版本证件":"View current card version","已查阅的私有证件预览":"Private card preview already viewed","证件核验通过":"Approve student card","请选择退回原因":"Select a reason for return","退回补充":"Return for correction","刷新核验员":"Refresh reviewers","尚无已关联官网账号的管理员。":"No administrators have linked website accounts yet.","撤销核验权限":"Revoke review access","授予核验权限":"Grant review access","已授权":"Authorized","未授权":"Not authorized",
  '当前状态':'Current status','比赛结果':'Match result','战队':'Team','选手':'Player','比分':'Score','比赛时间':'Match time','香港时间':'Hong Kong time',
 });
 const formatDate=(value,options={dateStyle:'medium',timeStyle:'short'})=>{
  const date=new Date(value);return Number.isFinite(date.getTime())?new Intl.DateTimeFormat(lang==='en'?'en-HK':'zh-HK',{...options,timeZone:'Asia/Hong_Kong'}).format(date):'';
 };
 const t=(zh,en=ui[zh])=>lang==='en'?(en??zh):zh;
 // Opt-in adapter for legacy controls with stable text. Updates existing text
 // nodes and attributes only: never innerHTML, input values, data or focus.
 const defaultSelector='h1,h2,h3,h4,button,label,legend,summary,th,nav a,nav span,.skip,.brand strong,.brand b,.brand span,.return-main,.workspace-name,.side-brand-copy strong,.side-brand-copy small,.intro p,.banner strong,.banner p,.help,.empty,.error-msg,.nav-label,.identity-note,.status,[role=status],[role=alert],.pill,.password-reset,.button,.wk-brand b,.wk-brand span,.wk-top-title p,.workspacebar span,.wk-context-label,.wk-nav button,.wk-nav a,.wk-nav span,.wk-cap,.wk-rail-foot span,.sub,[data-pkc-ui]';
 const exclusion='script,style,textarea,input,select,option,code,pre,canvas,[contenteditable],[data-no-i18n],[data-user-content],[data-pkc-language-toggle],[data-pkc-bound]';
 const texts=new WeakMap(),attrs=new WeakMap(),bound=new WeakMap();
 function bindText(el,render){bound.set(el,render);el.dataset.pkcBound='';const value=String(render());if(el.textContent!==value)el.textContent=value;return el;}
 function repaintBound(root){for(const el of root.querySelectorAll('[data-pkc-bound]')){const render=bound.get(el);if(render){const text=String(render());if(el.textContent!==text)el.textContent=text;}}}
 function rendered(value){
  const trimmed=value.trim();return Object.hasOwn(ui,trimmed)?value.replace(trimmed,t(trimmed)):value;
 }
 function updateText(node,selector){
  const parent=node.parentElement;
  if(!parent||parent.closest(exclusion)||!parent.closest(selector))return;
  const previous=texts.get(node);
  const source=previous&&node.data===previous.output?previous.source:node.data;
  const output=rendered(source);
  if(source!==output||previous){texts.set(node,{source,output});if(node.data!==output)node.data=output;}
 }
 function updateAttrs(el){
  if(el.closest('[data-no-i18n],[data-user-content],[data-pkc-language-toggle]'))return;
  const cache=attrs.get(el)||{};
  for(const name of ['aria-label','title','placeholder']){
   const value=el.getAttribute(name);if(value===null)continue;
   const prev=cache[name],source=prev&&value===prev.output?prev.source:value,output=rendered(source);
   if(source!==output||prev){cache[name]={source,output};if(value!==output)el.setAttribute(name,output);}
  }
  attrs.set(el,cache);
 }
 function localize(root,selector=defaultSelector){
  if(root.nodeType===3)return updateText(root,selector);
  if(root.nodeType!==1&&root.nodeType!==9)return;
  const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  while(walk.nextNode())updateText(walk.currentNode,selector);
  if(root.nodeType===1)updateAttrs(root);
  for(const el of root.querySelectorAll('[aria-label],[title],[placeholder]'))updateAttrs(el);
 }
 function install({root=document.body,selector=defaultSelector,titleZh=document.title,titleEn=ui[titleZh]||titleZh,control=null,documentLanguage=true}={}){
  if(!root)return;
  const controls=control?(Array.isArray(control)?control:[control]):[];
  const repaint=()=>{
   if(documentLanguage){document.documentElement.lang=lang==='en'?'en':'zh-HK';document.title=t(titleZh,titleEn);}
   for(const button of controls){button.textContent=lang==='en'?'中文':'EN';button.setAttribute('aria-label',lang==='en'?'切换为中文':'Switch to English');button.setAttribute('aria-pressed',String(lang==='en'));}
   repaintBound(root);localize(root,selector);
  };
  for(const button of controls)button.addEventListener('click',()=>apply(lang==='en'?'zh':'en',true));
  document.addEventListener('pkc:language',repaint);
  const observer=new MutationObserver(records=>{
   for(const entry of records){
    if(entry.type==='attributes'){updateAttrs(entry.target);continue;}
    if(entry.type==='characterData'){updateText(entry.target,selector);continue;}
    for(const node of entry.addedNodes)localize(node,selector);
   }
  });
  observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-label','title','placeholder']});
  repaint();
  return ()=>{observer.disconnect();document.removeEventListener('pkc:language',repaint);};
 }
 window.pkcLanguage=Object.freeze({get:()=>lang,set:next=>apply(next,true),refresh,t,formatDate,bindText,localize,install});
 document.addEventListener('DOMContentLoaded',()=>{const root=document.documentElement;if(root.hasAttribute('data-pkc-language-interface'))install({control:[...document.querySelectorAll('[data-pkc-language-toggle]')],titleEn:root.dataset.pkcTitleEn||document.title});});
})();
