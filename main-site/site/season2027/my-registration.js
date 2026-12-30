import {requestTimeout} from '../request-timeout.js';
import {LEGACY_SCOPE,matchesSeasonScope} from '../season-context.js';
// 2027 Spring registration centre. Season-scoped RPCs only: never reads the
// historical teams, team_members or site_accounts tables as current eligibility.
import {SUPABASE_URL,SUPABASE_KEY} from './supabase-public.js';

import {SESSION_KEY,sessionSnapshot,updateRegistrationChrome} from './main-session.js';
import {createWeeklyAvailability,validateWeeklyResponse,weeklyPhone} from './weekly-availability.js';
import {
 layoutRegistrationWizard,refreshRegistrationWizardProgress,refreshWeeklyLink,verifiedCaptainRoster,receiptTransition,resetRegistrationViews,
 validReceipt,registrationIntakeOpen,consentCurrent,canConfirmAttendance,focusRegistrationSection
} from './registration-wizard.js';
import {readRecruitmentProfile,recruitmentPayload,recruitmentReceipt,validRecruitmentRank,validRecruitmentHeroes} from './recruitment-profile.js';
let activeSession=null,authStatus='unavailable',loadEpoch=0,identityEpoch=0,firstRegistrationEntry=location.pathname==="/season2027/my-registration";
const LANES=['对抗路','打野','中路','发育路','游走'];
const RANKS=['钻石','星耀','王者','荣耀王者','传奇王者'];
const LANE_EN={'对抗路':'Clash Lane','打野':'Jungle','中路':'Mid Lane','发育路':'Farm Lane','游走':'Roam'};
const RANK_EN={'钻石':'Diamond','星耀':'Starshine','王者':'King','荣耀王者':'Glorious King','传奇王者':'Legendary King'};

const TEXT={
 zh:{
  pageKicker:'SPRING 2027 · REGISTRATION',
  pageTitle:'我的 2027 春季赛报名', updateAvailable:'报名状态已有更新。', updateAction:'查看更新', updateConfirm:'页面有尚未保存的填写内容或选中的证件。刷新将读取最新状态，无法继续使用的旧版本内容可能丢失。确认刷新？', updateNext:'你的填写不会被后台查询自动覆盖。',
  pageIntro:'查看本届预注册、组队和正式报名状态。往届记录不计入本届资格。',
  langButton:'English',
  loading:'正在查询报名状态…',
  noscript:'此页面需要启用 JavaScript 才能查看报名状态。',
  seasonName:'2027 春季赛',
  seasonUnavailable:'暂时无法读取 2027 春季赛报名设置，请稍后重试。',
  retry:'重新查询',
  deadlineLabel:'报名截止（香港时间）',
  capacityLabel:'成功报名队伍上限',
  capacityUnit:'支',
  isolationNote:'本页数据来自 2027 春季赛独立名册；历史队伍、旧账号与往届资料不参与本届报名。',
  statusOpen:'正式报名已开放',
  statusClosed:'正式报名尚未开放',
  statusFull:'名额已满',
  statusArchived:'赛事已归档',
  openHint:'报名开放期间可提交预注册、组队、确认时间承诺及由队长提交正式报名。所有时间与名额以服务器为准。',
  closedHint:'报名开关未开启、已截止或名额已满，当前只能登录查看状态，不能提交新的申请、队伍操作或正式报名。',
  signInTitle:'请先登录官网账号',
  signInBody:'登录官网账号后，即可查看你的 2027 春季赛报名状态。',
  signInAction:'前往登录',
  loginExpired:'登录状态已失效，请重新登录。',
  authUnavailable:'暂时无法核对登录状态，请稍后重试。',
  permissionDenied:'当前账号无权进行此操作。',
  appTitle:'预注册与资格审核',
  returnedNotice:'你上一次提交的申请已被退回。请核对资料后重新提交，审核通过后才能进入组队。',
  commitmentTitle:'报名前必读 · 参赛时间承诺',
  commitmentBody:'报名即须为每周最多两场比赛预留时间：1 月 25 日开赛，目标 4 月上旬完赛；2 月 6–14 日春节休赛，Reading Week 和复活节照常安排比赛；比赛由组委会统一排期，如需调期按规程申请。正式提交报名前，每位选手须本人确认上述安排。',
  commitmentLink:'查看规程第 2.1.4 条及第 3.6.5 条',
  requiredNote:'带 * 为必填项。',
  name:'证件英文姓名', uid:'十位学号', uidHelp:'输入正好 10 位数字，保留开头的 0。',
  from:'修业期开始', to:'修业期结束', alias:'中文游戏昵称', englishAlias:'英文昵称（选填）',
  recruitProfileTitle:'招募资料（选填）', recruitProfileCurrentEditScope:'当前可更新巅峰分和参赛宣言；段位及擅长英雄来自你提交的预注册资料。', recruitProfileGameplayScope:'可更新段位、擅长英雄、巅峰分及参赛宣言。段位和英雄仅用于队内联络、符合条件的队长招募及组委会查看，不影响资格核验。', recruitProfileReadOnly:'当前报名状态不允许修改招募资料。', recruitProfileLegacyCorrection:'早期填写的段位或英雄名称包含不再允许的字符（例如尖括号）。这些原始文本仅供核对，请更正后再保存。', recruitProfileNoValue:'未填写', recruitDraftConflict:'当前已保存的资料已变化或需要更正，不能直接覆盖。请先核对已保存版本，必要时复制下面的未保存内容。', recruitSavedPreview:'核对已保存资料', recruitSavedUnavailable:'当前无法核对已保存版本。未保存内容仍在下方，可复制或放弃。', recruitDiscard:'放弃未保存草稿', recruitDiscardConfirm:'仅放弃此页未保存的招募草稿。已提交的预注册及已保存资料不会改变。确定吗？', recruitDiscarded:'已放弃本页未保存的草稿。', recruitProfileHelp:'仅本人、符合条件且尚未成功报名的队长（本人未组队时）及组委会可查看参赛宣言与巅峰分。请勿填写真实姓名、学号、证件号码或其他敏感信息。', peakScore:'巅峰分（选填）', declaration:'参赛宣言（选填）', declarationHelp:'最多200字；不填写不影响参赛资格。', saveRecruitProfile:'保存招募资料', recruitProfileSaved:'招募资料已保存。', recruitDraftUnsaved:'预注册已提交，选填招募资料尚未保存。以下内容在当前页面保留，可重试保存；刷新或离开页面前请先保存或复制。', appliedWithRecruitProfile:'预注册与选填招募资料均已保存，等待核验。', appliedRecruitPending:'预注册已提交，等待核验；选填招募资料未保存，请在下方重试。', invalidRecruitProfile:'巅峰分须为0至9999整数；宣言最多200字，不含尖括号、@、连续8位数字或控制字符。', cancelTitle:'撤回预注册', cancelHelp:'撤回后不再保留本届参赛资格，可在报名开放时重新提交，不影响官网账号及积分。', cancelTeamHelp:'队长须先转让队长或解散队伍，再撤回本人预注册。', cancelLeavesTeam:'你尚未正式报名，撤回预注册时会同时退出当前队伍，并取消相关队伍申请及参赛确认。', cancelConfirmWithTeam:'确定撤回本届预注册并同时退出当前队伍？本届资格、申请版本及参赛确认将失效；不会影响官网账号及积分。', cancelButton:'撤回预注册', cancelConfirm:'确定撤回本届预注册？本届资格将失效、原申请版本不再生效。此操作不影响官网账号及积分。', cancelSuccess:'已撤回本届预注册。', cancelledNotice:'预注册已撤回。如需重新参赛，请在报名开放期间重新提交申请并完成核验。', wechat:'微信号', wechatHelp:'3–32 位字母、数字、下划线或连字符。', rank:'段位（选填，填写当前段位）', rankChoose:'请选择段位', rankHelp:'官网预注册、审核与提交不设段位门槛，也不要求王者赛宝凭证；可留空。填写的内容仅用于招募及队内协作。', rankNoGate:'官网预注册与审核不设段位门槛，无需赛宝凭证。之后在王者赛宝报名须达到钻石及以上。', errRank:'段位说明最多 20 个字符，且不能包含尖括号、@ 或连续 8 位数字。',
  primary:'首选分路', primaryChoose:'请选择首选分路', secondary:'备选分路', secondaryNone:'不选',
  heroesLegend:'擅长英雄（选填，最多 3 个）', heroGroup:'擅长英雄 {n}', heroName:'英雄名称', heroPower:'英雄战力',
  consentPics:'我已阅读并同意当前版本的个人资料收集声明（版本：{version}）。',
  consentCard:'我明确同意：我的学生证资料仅用于本届港大在读资格核验（版本：{version}）。',
  submitApplication:'提交预注册',
  errName:'请输入 2–80 位英文姓名（以字母开头，可含空格、点、撇号或连字符）。',
  errUid:'学号须为正好 10 位数字。', errDates:'修业期开始日期不能晚于结束日期。',
  errAlias:'昵称须为 1–40 个字符，且不能包含 @ 或连续 8 位数字。',
  errWechat:'微信号须为 3–32 位字母、数字、下划线或连字符。',
  errHeroName:'英雄名称须为 1–22 个字符，且不能包含尖括号、@ 或连续 8 位数字。',
  errHeroPower:'英雄战力须为 0–999999 的整数。',
  pendingTitle:'资料审核中', pendingCardApprovedTitle:'证件已核验，资格审核待完成', pendingCardApprovedHint:'本次申请的学生证人工核验已通过。组委会仍需完成参赛资格审核或同步确认；无需重新上传、重新预注册。', pendingQualificationRefresh:'刷新资格审核状态', pendingUploadTitle:'等待上传学生证', pendingUploadHint:'请在下方上传本人当前申请版本的有效学生证。上传成功后进入人工核验，无需重复上传。', pendingUnavailableTitle:'等待状态核对', pendingUnavailableHint:'暂时无法核对当前证件状态。请重新查询，不要重复上传。', pendingReturnedTitle:'证件审核已退回', pendingReturnedHint:'请查阅下方退回原因，并重新提交预注册生成新申请版本。', pendingTaskTitle:'证件提交尚未完成', pendingTaskHint:'请查阅下方上传状态并按提示操作。', pendingBody:'核验人员会核对你的学生身份与游戏资料。审核期间无需重复提交；如需补正，申请会被退回并在此显示。',
  pendingNext:'下一步：审核通过后，本页会显示组队大厅、参赛时间承诺与正式报名入口。',
  errStale:'申请资料已更新，已为你刷新，请重新核对后提交。',
  errInvalid:'填写内容不符合要求，请检查标 * 的项目。',
  errUnavailable:'当前暂不能提交预注册（未开放、已截止或资料版本已变化）。',
  errQualification:'尚未通过资格审核，暂时不能进入组队。',
  errTeam:'队伍状态已变化或操作当前不可用，已为你刷新。', errCancelStale:'申请或队伍版本已变化，正在重新读取当前状态，请核对后再决定是否撤回。', errCancelUnavailable:'当前申请无法撤回，正在重新核对；正式录取或归档后不能自助撤回。', errCancelTeamUnavailable:'队伍身份或队伍状态已变化，正在重新读取；请核对当前队伍身份后再操作。', errRecruitProfileStale:'招募资料版本已变化，正在重新读取。请核对当前资料后再保存。',
  errRecruitment:'招募分路选择无效，请重新选择。',
  errConfirmation:'当前无法确认参赛时间承诺，请刷新状态。',
  errReviewRequired:'队伍名单或时间承诺已变化，请重新核对全部成员后再提交。',
  errRetry:'系统繁忙，本次提交未确认成功；已刷新为服务器最新状态，请核对后重试。',
  errLogin:'登录状态已失效，请重新登录。',
  errNetwork:'网络连接失败，请检查网络后重试。',
  refreshFailed:'请求已收到，但未能刷新最新状态。请先重新查询，不要重复提交。',
  errGeneric:'操作未能完成，请稍后重试。',
  teamTitle:'组队、招募与正式报名',
  createTeamTitle:'创建队伍', teamName:'队伍名称', teamNameHelp:'1–40 个字符，不能包含 @ 或连续 8 位数字。', createTeam:'创建队伍',
  errTeamName:'队伍名称须为 1–40 个字符，且不能包含 @ 或连续 8 位数字。',
  teamsAvailableTitle:'正在招募的队伍', noTeams:'暂无正在招募的队伍。', lanesLabel:'招募分路', contactLabel:'队长微信', requestJoin:'申请加入', joinSending:'正在提交…', joinPending:'已申请 · 待队长审批', joinPendingHint:'申请已送达队长，无需重复提交。', joinChecking:'正在核对申请状态…', joinUncertain:'暂未确认提交结果，请先核对申请状态。', joinRefresh:'核对申请状态', joinBlocked:'目前不能申请加入，请刷新核对报名状态。', joinFailed:'申请未成功：{reason}',
  teamContactsTitle:'队内联络资料', teamContactReminder:'队长请尽快添加队员微信并建立队伍群聊，方便后续联系、约时和训练。', teamContactPrimary:'首选分路', teamContactSecondary:'次选分路', teamContactHeroes:'擅长英雄及战力', teamContactRank:'段位', ownTeamLabel:'我的队伍', roleCaptain:'队长', roleMember:'队员',
  rosterTitle:'队伍名单', rosterSelf:'（我）', confirmedTag:'已确认时间', pendingConfirmTag:'待确认时间',
  rosterCount:'当前 {count} 人；正式报名须 5 名正式队员，至多 1 名替补。',
  rosterMemberHint:'只有队长能看到全队参赛承诺的完成状态；请确认自己的参赛时间承诺。',
  confirmTitle:'参赛时间承诺', termsBinding:'以下为服务器当前版本的承诺原文（中文为准）。',
  confirmCheck:'我已阅读并同意以上参赛时间安排（版本：{version}）。', confirmButton:'确认参赛时间承诺',
  confirmedAt:'你已确认当前版本的参赛时间承诺。', confirmUnavailable:'当前不在可确认时段或尚未通过资格审核。',
  recruitTitle:'招募设置', recruitHelp:'选择开放招募的分路（0–5 个）；队伍满 6 人或锁定后停止招募。', recruitSave:'保存招募分路',
  rosterFullRecruitment:'队伍已满（6人）。如需接纳新队员，请先在成员管理移除一名队员。', rosterUnknownRecruitment:'暂时无法确认名单人数，刷新后再操作招募或接纳。', requestsTitle:'入队申请', noRequests:'暂无待处理的入队申请。', accept:'接纳',
  freeTitle:'可招募选手', filterLabel:'按首选分路筛选', allLanes:'全部', noFreePlayers:'暂无可招募选手。',
  otherTeamsTitle:'其他队伍', noOther:'暂无其他队伍。',
  manageMembersTitle:'成员管理', manageMembersHelp:'正式报名成功前，队长可移除队员或发起队长转让。转让需要对方明确同意，原队长转为普通队员。', removeMember:'移除队员', removeMemberConfirm:'确定移除「{name}」？该队员将恢复未组队状态，原有参赛资格保留；如再次组队，须重新确认参赛承诺。', removeMemberSuccess:'已移除队员。', transferOffer:'转让队长', transferOfferConfirm:'确定向「{name}」发起队长转让？对方接受后，你仍是本队队员，但不再担任队长。', transferOffered:'已发起队长转让，等待对方同意。', transferIncoming:'「{name}」邀请你担任本队队长。接受后，你将负责队伍管理及正式报名，原队长仍是队员。', transferOutgoing:'已向「{name}」发起队长转让，等待对方回应。名单或队伍状态变化时，转让请求可能失效。', transferAccept:'接受转让', transferDecline:'拒绝转让', transferCancel:'取消转让', transferAcceptConfirm:'确定接受队长转让？你将担任队长，原队长仍为本队队员。', transferDeclineConfirm:'确定拒绝本次队长转让？', transferCancelConfirm:'确定取消本次队长转让？', transferAccepted:'已接受队长身份。', transferDeclined:'已拒绝队长转让。', transferCancelled:'已取消队长转让。', transferUnavailable:'该队员目前不能接受队长转让。',
  disbandTitle:'队伍管理', disbandHelp:'正式报名成功前可解散队伍。解散后全员恢复未组队状态，待处理的入队申请将取消，重新组队后须重新确认参赛承诺。', disbandTeam:'解散队伍', disbandConfirm:'确定解散「{name}」？所有队员将恢复未组队状态，待处理申请将取消。此操作无法撤销。', leaveTeam:'退出队伍', leaveConfirm:'确定退出当前队伍吗？退出后需重新加入或创建队伍。',
  submitTitle:'提交正式报名',
  submitHelp:'每队须有 5 名正式队员，至多 1 名替补；所有队员须核验通过并各自确认当前版本的参赛时间承诺。提交成功后名单立即锁定，不得新增、删减、更换或补位。',
  submitCheck:'我确认以上名单为最终名单，并理解提交成功后名单锁定、不得更改。',
  submitButton:'提交正式报名', submitDisabledHint:'需所有队员核验通过并完成时间承诺，且处于报名开放时段，队长才能提交正式报名。',
  closedTeamHint:'报名关闭期间可以查看队伍状态，但不能创建队伍、招募、确认或提交。',
  acceptedTitle:'正式报名成功，名单已锁定', acceptedNote:'提交成功即锁定名单，不得新增、删减、更换或补位。',
  acceptedTeam:'队伍', acceptedSlot:'名额序号', acceptedAt:'录取时间（香港时间）',
  resourcesTitle:'报名资料与规程', publicNotice:'报名须知与赛事文件', publicRules:'竞赛规程', nextTitle:'下一步', nextOA:'进入赛事工作台',
  nextOAHint:'本届正式报名成功且参赛资格有效的队长、队员，或获授权的管理员可登录工作台。未正式录取的选手没有工作台权限。',
  msgApplied:'预注册已提交，等待核验。', msgCreated:'队伍已创建。', msgRequest:'入队申请已送出，等待队长接纳。',
  msgRecruit:'招募分路已保存。', msgAccepted:'已接纳该入队申请。', msgLeft:'已退出队伍。', msgDisbanded:'队伍已解散，全员恢复未组队状态。', msgConfirmed:'参赛时间承诺已确认。',
  msgSubmitted:'正式报名成功，名额序号：{slot}。'
 },
 en:{
  pageKicker:'SPRING 2027 · REGISTRATION',
  pageTitle:'My Spring 2027 Registration', updateAvailable:'Your registration status has changed.', updateAction:'View updates', updateConfirm:'There are unsaved entries or a selected card. Refreshing reads the latest status and may discard entries that cannot be used for the new version. Refresh now?', updateNext:'Background checks will not overwrite your entries.',
  pageIntro:'Track your pre-registration, team and final registration. Previous seasons do not count towards eligibility.',
  langButton:'中文',
  loading:'Loading your registration status…',
  noscript:'JavaScript is required to view your registration status.',
  seasonName:'Spring 2027',
  seasonUnavailable:'Spring 2027 registration settings are temporarily unavailable. Please try again later.',
  retry:'Try again',
  deadlineLabel:'Registration closes (Hong Kong time)',
  capacityLabel:'Maximum accepted teams',
  capacityUnit:'teams',
  isolationNote:'Data on this page comes from the separate Spring 2027 roster. Historical teams, older accounts and past records are not part of this season.',
  statusOpen:'Registration open',
  statusClosed:'Registration not open yet',
  statusFull:'Full',
  statusArchived:'Archived',
  openHint:'While registration is open you can submit pre-registration, form a team, confirm attendance and let the captain submit the final registration. The server decides all times and slots.',
  closedHint:'Registration is not open, has closed or is full. You can sign in to view status only; new applications, team actions and final submissions are disabled.',
  signInTitle:'Sign in with your website account',
  signInBody:'Sign in with your website account to view your Spring 2027 registration status.',
  signInAction:'Go to sign in',
  loginExpired:'Your session has expired. Please sign in again.',
  authUnavailable:'Could not check your sign-in status. Please try again.',
  permissionDenied:'This account cannot perform this action.',
  appTitle:'Pre-registration and eligibility review',
  returnedNotice:'Your previous application was returned. Check your details and submit again; you can only enter the team lobby after approval.',
  commitmentTitle:'Before registering · Attendance commitment',
  commitmentBody:'By registering you reserve time for up to two matches per week: the season starts on 25 January and targets completion in early April; there is a Lunar New Year break from 6–14 February while Reading Week and Easter are match days; the committee schedules all matches and reschedules follow the rules. Every player must personally confirm these arrangements before final registration.',
  commitmentLink:'Read Rules 2.1.4 and 3.6.5',
  requiredNote:'Fields marked * are required.',
  name:'Full English name on student card', uid:'10-digit student number', uidHelp:'Enter exactly 10 digits and keep any leading 0.',
  from:'Study period start', to:'Study period end', alias:'Chinese in-game name', englishAlias:'English in-game name (optional)',
  recruitProfileTitle:'Recruitment profile (optional)', recruitProfileCurrentEditScope:'Peak score and declaration can be updated here. Rank and main heroes come from your submitted pre-registration.', recruitProfileGameplayScope:'Update rank, main heroes, peak score and declaration. Rank and heroes are for current team coordination, eligible captain recruitment and committee review only; they do not affect eligibility.', recruitProfileReadOnly:'Recruitment details cannot be changed at the current registration stage.', recruitProfileLegacyCorrection:'Older rank or hero names include characters no longer allowed, such as angle brackets. Review the displayed text and correct it before saving.', recruitProfileNoValue:'Not provided', recruitDraftConflict:'Saved details changed or need correction. They cannot be overwritten directly. Review the saved version and copy your unsaved entries below if needed.', recruitSavedPreview:'Review saved details', recruitSavedUnavailable:'The saved version is unavailable. Your unsaved entries below can be copied or discarded.', recruitDiscard:'Discard unsaved draft', recruitDiscardConfirm:'Discard only the unsaved recruitment draft on this page? Your pre-registration and previously saved details will not change.', recruitDiscarded:'Unsaved draft discarded.', recruitProfileHelp:'Only you, eligible captains who have not successfully registered (while you are ungrouped), and the Organising Committee may view your declaration and peak score. Do not enter legal names, university IDs, document numbers or other sensitive information.', peakScore:'Peak score (optional)', declaration:'Participation declaration (optional)', declarationHelp:'Up to 200 characters. Leaving it blank does not affect eligibility.', saveRecruitProfile:'Save recruitment profile', recruitProfileSaved:'Recruitment profile saved.', recruitDraftUnsaved:'Pre-registration was submitted, but the optional recruitment profile was not saved. Your entries are retained on this page; retry saving or copy them before refreshing or leaving.', appliedWithRecruitProfile:'Pre-registration and the optional recruitment profile were saved. Awaiting verification.', appliedRecruitPending:'Pre-registration was submitted and awaits verification; the optional recruitment profile was not saved. Retry below.', invalidRecruitProfile:'Peak score must be a whole number from 0 to 9999. Declaration: up to 200 characters, no angle brackets, @, eight consecutive digits or control characters.', cancelTitle:'Withdraw pre-registration', cancelHelp:'Withdrawal invalidates your eligibility for this season. You may reapply while registration is open; your website account and points remain unaffected.', cancelTeamHelp:'Captains must transfer captaincy or disband the team before withdrawing their own pre-registration.', cancelLeavesTeam:'You have not successfully registered. Withdrawing will also remove you from your current team and cancel related join requests and attendance confirmation.', cancelConfirmWithTeam:'Withdraw your pre-registration and leave your current team at the same time? Your current-season eligibility, application version and attendance confirmation will become invalid; your website account and points will remain unaffected.', cancelButton:'Withdraw pre-registration', cancelConfirm:'Withdraw this season’s pre-registration? Your eligibility and previous application version will no longer be valid. Your website account and points remain unaffected.', cancelSuccess:'Pre-registration withdrawn.', cancelledNotice:'Pre-registration has been withdrawn. If you plan to participate, submit a new application and complete verification while registration is open.', wechat:'WeChat ID', wechatHelp:'3–32 letters, digits, underscores or hyphens.', rank:'Current rank (optional)', rankChoose:'Select rank', rankHelp:'The website pre-registration, review and submission have no rank threshold and do not require a Saibao credential; leave blank if you prefer. A rank, if entered, is shown for recruitment and team coordination only.', rankNoGate:'No rank or Saibao proof is required here. Later registration on Saibao requires Diamond or above.', errRank:'Rank note must be at most 20 characters without angle brackets, @ or 8 consecutive digits.',
  primary:'Primary lane', primaryChoose:'Select primary lane', secondary:'Secondary lane', secondaryNone:'None',
  heroesLegend:'Main heroes (optional, up to 3)', heroGroup:'Hero {n}', heroName:'Hero name', heroPower:'Hero power',
  consentPics:'I have read and agree to the current Personal Information Collection Statement (version: {version}).',
  consentCard:'I expressly consent that my student card data is used only to verify current HKU enrolment for this tournament (version: {version}).',
  submitApplication:'Submit pre-registration',
  errName:'Enter a 2–80 character English name starting with a letter (spaces, dots, apostrophes or hyphens allowed).',
  errUid:'Student number must be exactly 10 digits.', errDates:'The study period start cannot be after its end.',
  errAlias:'In-game name must be 1–40 characters without @ or 8 consecutive digits.',
  errWechat:'WeChat ID must be 3–32 letters, digits, underscores or hyphens.',
  errHeroName:'Hero name must be 1–22 characters without angle brackets, @ or 8 consecutive digits.',
  errHeroPower:'Hero power must be a whole number from 0 to 999999.',
  pendingTitle:'Application under review', pendingCardApprovedTitle:'Card verified · Eligibility review pending', pendingCardApprovedHint:'The student card for this application has passed manual verification. The Organising Committee still needs to complete eligibility review or confirm its synchronisation. No new upload or pre-registration is needed.', pendingQualificationRefresh:'Refresh eligibility status', pendingUploadTitle:'Student card upload required', pendingUploadHint:'Upload your own valid student card for the current application below. Once uploaded, wait for manual review without uploading again.', pendingUnavailableTitle:'Waiting for status verification', pendingUnavailableHint:'The current card status cannot be verified. Recheck it rather than upload again.', pendingReturnedTitle:'Student card returned', pendingReturnedHint:'See the reason below and submit a new pre-registration version.', pendingTaskTitle:'Student card submission incomplete', pendingTaskHint:'Check the upload status below and follow the instructions.', pendingBody:'Reviewers check your student status and game details. You do not need to resubmit while waiting; if corrections are needed the application is returned and shown here.',
  pendingNext:'Next: once approved, this page shows the team lobby, attendance commitment and final registration.',
  errStale:'Your application was updated. The page has been refreshed; check the details and submit again.',
  errInvalid:'Some fields are invalid. Check the fields marked *.',
  errUnavailable:'Pre-registration is currently unavailable (not open, closed, or the document versions changed).',
  errQualification:'Eligibility review has not been approved yet, so the team lobby is not available.',
  errTeam:'The team changed or this action is unavailable. The page has been refreshed.', errCancelStale:'The application or team version changed. Refreshing the current status; review it before deciding whether to withdraw.', errCancelUnavailable:'This application cannot currently be withdrawn. Refreshing its status; accepted or archived entries cannot be withdrawn here.', errCancelTeamUnavailable:'Your team membership or team status changed. Refreshing; verify your current team identity before trying again.', errRecruitProfileStale:'The recruitment profile changed. Refreshing it; review the current details before saving again.',
  errRecruitment:'The recruiting lanes are invalid. Please choose again.',
  errConfirmation:'Attendance commitment cannot be confirmed right now. The page has been refreshed.',
  errReviewRequired:'The roster or attendance confirmations changed. Check every member again before submitting.',
  errRetry:'The system is busy and this submission was not confirmed. The page now shows the latest server status; check it and try again.',
  errLogin:'Your session has expired. Please sign in again.',
  errNetwork:'Network request failed. Check your connection and try again.',
  refreshFailed:'The request was received, but the latest status could not be loaded. Check your status before trying again.',
  errGeneric:'The action could not be completed. Please try again later.',
  teamTitle:'Team, recruitment and final registration',
  createTeamTitle:'Create a team', teamName:'Team name', teamNameHelp:'1–40 characters without @ or 8 consecutive digits.', createTeam:'Create team',
  errTeamName:'Team name must be 1–40 characters without @ or 8 consecutive digits.',
  teamsAvailableTitle:'Teams recruiting', noTeams:'No teams are recruiting right now.', lanesLabel:'Recruiting lanes', contactLabel:'Captain WeChat', requestJoin:'Request to join', joinSending:'Submitting…', joinPending:'Requested · Awaiting captain', joinPendingHint:'Your request has been sent to the captain. No need to submit again.', joinChecking:'Checking request status…', joinUncertain:'Submission could not be confirmed. Check request status first.', joinRefresh:'Check request status', joinBlocked:'Joining is not currently available. Refresh to check registration status.', joinFailed:'Request failed: {reason}',
  teamContactsTitle:'Team contact details', teamContactReminder:'Captain: please add your teammates on WeChat and create a team group chat promptly for coordination, scheduling and practice.', teamContactPrimary:'Primary lane', teamContactSecondary:'Secondary lane', teamContactHeroes:'Main heroes and power', teamContactRank:'Rank', ownTeamLabel:'My team', roleCaptain:'Captain', roleMember:'Member',
  rosterTitle:'Team roster', rosterSelf:' (me)', confirmedTag:'Time confirmed', pendingConfirmTag:'Time not confirmed',
  rosterCount:'{count} member(s) now; final registration requires 5 starters and at most 1 substitute.',
  rosterMemberHint:'Only the captain sees the completion status of the entire team; confirm your own attendance commitment.',
  confirmTitle:'Attendance commitment', termsBinding:'The binding text below is the current server version (Chinese prevails).',
  confirmCheck:'I have read and agree to the attendance arrangements above (version: {version}).', confirmButton:'Confirm attendance commitment',
  confirmedAt:'You have confirmed the current attendance commitment.', confirmUnavailable:'Confirmation is currently unavailable or eligibility is not approved.',
  recruitTitle:'Recruitment settings', recruitHelp:'Choose the lanes open for recruitment (0–5). Recruitment stops when the team has 6 members or is locked.', recruitSave:'Save recruiting lanes',
  rosterFullRecruitment:'Your team is full (6 players). Remove a member before accepting a new player.', rosterUnknownRecruitment:'Roster size could not be confirmed. Refresh before updating recruitment or accepting a player.', requestsTitle:'Join requests', noRequests:'No pending join requests.', accept:'Accept',
  freeTitle:'Free players available', filterLabel:'Filter by primary lane', allLanes:'All', noFreePlayers:'No free players match.',
  otherTeamsTitle:'Other teams', noOther:'No other teams yet.',
  manageMembersTitle:'Manage members', manageMembersHelp:'Before registration is accepted, captains may remove a teammate or offer captaincy. The recipient must agree; the former captain remains a regular member.', removeMember:'Remove member', removeMemberConfirm:'Remove {name}? They become ungrouped and keep their eligibility. They must confirm attendance again if they join a team.', removeMemberSuccess:'Member removed.', transferOffer:'Offer captaincy', transferOfferConfirm:'Offer captaincy to {name}? If they accept, you remain on the team as a regular member.', transferOffered:'Captaincy offered. Waiting for the recipient to respond.', transferIncoming:'{name} has invited you to become captain. If you accept, you will manage the team and submit its registration; the former captain remains a member.', transferOutgoing:'Captaincy offered to {name}. Waiting for a response. A change to the team or roster may invalidate the request.', transferAccept:'Accept transfer', transferDecline:'Decline transfer', transferCancel:'Cancel transfer', transferAcceptConfirm:'Accept captaincy? You become captain and the former captain remains a teammate.', transferDeclineConfirm:'Decline this captaincy transfer?', transferCancelConfirm:'Cancel this captaincy transfer?', transferAccepted:'Captaincy accepted.', transferDeclined:'Captaincy transfer declined.', transferCancelled:'Captaincy transfer cancelled.', transferUnavailable:'This teammate cannot accept captaincy at present.',
  disbandTitle:'Team management', disbandHelp:'Before registration is accepted, you may disband your team. All members become ungrouped, pending join requests are cancelled, and attendance must be confirmed again after joining another team.', disbandTeam:'Disband team', disbandConfirm:'Disband {name}? All members will become ungrouped and pending requests will be cancelled. This cannot be undone.', leaveTeam:'Leave team', leaveConfirm:'Leave this team? You will need to join or create a team again.',
  submitTitle:'Submit final registration',
  submitHelp:'Each team needs 5 starters and at most 1 substitute; every member must pass review and personally confirm the current attendance commitment. Once submitted, the roster is locked and cannot be added to, removed, replaced or filled in.',
  submitCheck:'I confirm this roster is final and understand it is locked after submission.',
  submitButton:'Submit final registration', submitDisabledHint:'The captain can submit once every member is approved, has confirmed attendance, and registration is open.',
  closedTeamHint:'While registration is closed you can view team status but cannot create, recruit, confirm or submit.',
  acceptedTitle:'Registration accepted — roster locked', acceptedNote:'Submission locks the roster; no additions, removals, replacements or fill-ins are allowed.',
  acceptedTeam:'Team', acceptedSlot:'Slot', acceptedAt:'Accepted at (Hong Kong time)',
  resourcesTitle:'Registration documents & rules', publicNotice:'Registration notice and event documents', publicRules:'Competition rules', nextTitle:'Next steps', nextOA:'Open the event workbench',
  nextOAHint:'Captains and members with valid eligibility and confirmed official registration, or authorized administrators, can sign in to the workbench. Players not officially accepted do not have player access.',
  msgApplied:'Pre-registration submitted and awaiting review.', msgCreated:'Team created.', msgRequest:'Join request sent; waiting for the captain.',
  msgRecruit:'Recruiting lanes saved.', msgAccepted:'Join request accepted.', msgLeft:'You left the team.', msgDisbanded:'Team disbanded. All members are now ungrouped.', msgConfirmed:'Attendance commitment confirmed.',
  msgSubmitted:'Registration accepted. Slot: {slot}.'
 }
};

const ERROR_KEYS={application_stale:'errStale',application_invalid:'errInvalid',application_unavailable:'errUnavailable',qualification_required:'errQualification',team_unavailable:'errTeam',recruitment_invalid:'errRecruitment',confirmation_unavailable:'errConfirmation',review_required:'errReviewRequired',retry_review:'errRetry',login_required:'errLogin',cancel_stale:'errCancelStale',cancel_unavailable:'errCancelUnavailable',cancel_team_unavailable:'errCancelTeamUnavailable',recruitment_profile_stale:'errRecruitProfileStale'};
const REFRESH_CODES=['application_stale','application_unavailable','team_unavailable','review_required','retry_review','confirmation_unavailable','qualification_required','cancel_stale','cancel_unavailable','cancel_team_unavailable','recruitment_profile_stale'];
const OA_CARD_ORIGIN='https://oa.pkc.example.invalid';
const MAX_CARD_BYTES=2*1024*1024;
const CARD_TEXT={
 zh:{
  cardTitle:'学生证上传（人工核验）',
  cardIntro:'上传本人港大学生证（支持 PNG / JPEG；HEIC 请先转为 JPEG/PNG）。图片会在本机安全压缩并转为 PNG（去除 EXIF），上传后不超过 2 MB；仅由获授权核验人员人工查阅，请填写并自行核对下方英文姓名、10 位学号与在校期限。官网报名与审核不设段位门槛，也不要求王者赛宝凭证；进入王者赛宝报名时另有钻石及以上门槛，属独立的另一阶段。',
  cardDisabled:'当前证件上传功能暂未启用（生产开关关闭或尚未接通）。',
  cardStatusUnavailable:'暂时无法读取学生证核验状态，请重新查询。当前结果未确认，请勿重复上传或重新报名。',
  cardStatusDenied:'学生证核验状态的访问权限或申请版本已变化，请重新查询；不要重复上传。',
  cardStatusChecking:'正在重新查询学生证核验状态…',
  cardLastReady:'上次已确认：本版学生证已上传；当前核验进度暂未同步。',
  cardLastReturned:'上次人工核验已退回（{reason}）；最新状态暂未同步。',
  cardLastApproved:'上次人工核验已通过；最新状态暂未同步。',
  cardUploadConfirmedStatusUnknown:'上传服务已返回成功，但最新核验状态暂未同步。请重新查询，不要重复上传。',
  cardNeedApply:'请先在下方完成并提交预注册；提交后即可在本页最上方上传与当前申请版本对应的学生证。',
  cardReturnedApp:'预注册已退回：请先在下方核对资料并重新提交（生成新的申请版本），再上传与新版本对应的学生证。',
  cardApproved:'预注册已审核通过，无需再次上传学生证。如核验人员要求补证，请按工作人员指引处理。',
  cardReapplyNote:'请先提交补正后的资料，再为新申请上传学生证。',
  cardVersion:'申请版本：{version} · 个人资料声明版本：{pics} · 学生证用途声明版本：{card}',
  cardConsent:'上传前请确认：这是本人的学生证，上传至本次申请供人工核对（申请版本：{version}）。',
  cardFileLabel:'选择/拍摄本人学生证（PNG 或 JPEG）',
  cardFileHelp:'支持单张 PNG/JPEG（手机 HEIC/HEIF 请先改为“兼容性最佳/JPEG”或转存 JPEG/PNG）；本机会压缩并转为不超过 2 MB 的 PNG 且去除 EXIF，不上传外部服务。请确保证件四边完整、文字清晰、避免反光。',
  cardUpload:'上传学生证（申请版本 {version}）',
  cardBusy:'正在处理上传任务，请稍候…',
  cardUploadStoring:'正在上传并核对文件…',
  cardUploaded:'学生证已上传（申请版本 {version}），等待人工核验。',
  cardStatusReady:'已上传当前申请版本（版本 {version}），等待人工核验。', cardPreviewTitle:'本人已上传的学生证', cardPreviewAlt:'当前申请版本已提交的本人学生证预览', cardPreviewLoading:'正在安全读取你已交的证件…', cardPreviewUnavailable:'目前无法显示证件预览，上传记录仍然有效。请重新查询状态，不要重复上传。', cardPreviewPrivate:'仅本人可见。审核完成或资料清除后，原件预览将关闭。', cardPreviewRetry:'重新查询证件状态',
  cardStatusApproved:'人工核验：已通过（申请版本 {version}）。参赛资格尚待确认，无需重新上传。',
  cardStatusReturned:'人工核验：已退回（{reason}）。请重新提交预注册生成新申请版本，再上传与新版本对应的证件。',
  cardStatusRetired:'上一次上传未完成、已失效或未通过文件校验。当前申请版本不能再次预约上传；请重新提交预注册生成新申请版本后重试。',
  cardStatusPendingTask:'上传任务已创建但尚未完成。如页面刷新或超时导致任务失效，当前版本无法再次预约，请重新提交预注册生成新版本后重试。',
  cardReapply:'重新提交预注册（新申请版本）',
  cardRetry:'重试上传',
  cardRetryHint:'上传未确认成功。如服务器尚未处理，可重试本次任务；若重试提示冲突或凭据失效，请按状态提示重新提交预注册生成新版本。',
  cardErrType:'仅支持 PNG 或 JPEG 图片；请选择单张 .png/.jpg/.jpeg 文件。',
  cardErrHeic:'暂不支持 HEIC/HEIF 格式。请在手机相机设置改用“兼容性最佳/JPEG”，或把证件截图/导出为 JPEG 或 PNG 后再选择上传。',
  cardErrSize:'处理后的 PNG 仍超过 2 MB，请降低照片分辨率或裁剪后重试。',
  cardErrSourceTooBig:'所选图片文件过大（超过 30 MB），请重新拍摄或压缩后重试。',
  cardErrDecode:'无法安全解码该图片，请确认为有效 JPEG 或 PNG 后重试。',
  cardConverting:'正在本地压缩并转为 PNG（去除 EXIF 元数据）…',
  cardReady:'图片已在本地处理为 PNG（{kb} KB），未使用外部服务；请核对后上传。',
  cardPicsOpen:'阅读个人资料收集声明（PICS）',
  cardPicsTitle:'个人资料收集声明（版本：{pics} / {card}）',
  cardPicsClose:'关闭',
  cardPicsIntro:'同一份声明涵盖预注册资料及学生证人工核验用途（A/B），首次确认一次即可；上传时需确认是本人证件。队内约时新增用途于首次使用时另行确认。正式报名未开放时不接收真实资料。',
  cardPicsA:'A. 预注册：香港大学王者荣耀社收集参赛所需资料，用于核实参赛资格、联系参赛者、组织队伍和排期、记录与公布赛事结果。请填写与本人学生证一致的英文姓名、10 位港大学号及其他必要资料。真实姓名、学号、学生证及核验记录不公开。核验通过后，微信号及必要招募资料按身份向合资格组队对象展示。在开放招募期间，已完成本届预注册、通过资格核验且所属队伍尚未完成正式报名的有效队长，可查看尚未成队的合资格选手的微信号、游戏昵称、分路及选填的擅长英雄、战力、巅峰分和段位。微信联系方式必须在符合条件的队长招募视图中展示，供赛事组队联系。参赛宣言及巅峰分均由本人自主选填，在资料允许编辑时也可清空；不填不影响报名资格。参赛宣言最多200字，仅为组队招募及理解参赛意愿使用；本人自主填写即知悉该内容仅向本人、上述符合条件的队长及获授权组委会工作人员展示，不向普通访客、其他非队长选手或现有无权人员公开。请勿填写证件号码、健康信息或他人隐私。宣言随当前申请版本保存，旧宣言不会自动转入新申请。尚未完成正式报名的选手可自助取消预注册，系统须二次确认；无队者直接取消，普通未录取队员可在确认后同时离队，队长须先解散队伍或转让队长身份。取消后不再具备本次申请资格、退出招募池及相应组队访问权限；官网账号和永久积分不受影响。满额或截止后未录取者仍可取消；归档后不办理。重新报名须在开放条件允许时重新提交及核验，不自动恢复资格。已正式录取成员须走正式退赛程序。撤回后旧申请版本的学生证原件不再用于资格核验，按该旧申请版本由证件维护任务安排删除、核实删除结果并在失败时重试；实际删除须待维护任务完成。重新报名产生的新申请及新版本证件不受旧版本清理影响，仍须完成本届资格核验。已通过本届资格核验且属于同一队伍的队长与队员，可互相查看游戏昵称、微信号、分路及选填的擅长英雄、战力、段位等必要队内联络资料，仅用于赛事组队、沟通和组织参赛。退队、解散队伍、失去相应资格或者赛季归档后，不再享有相应的队内资料访问权限。其他队伍不享有此项权限；原有合资格招募阶段的有限展示规则不变。真实姓名、港大学号、学生证及核验记录仍不向其他选手公开。禁止将资料用于营销、骚扰或擅自转发。队长应尽快联系队员并建立队伍沟通群。所有拟报名成员仍须独立确认参赛时间承诺。队内约时（Rally）：成员各自提交的可用时段及选填备注仅供本队成员查看，用于队内协调；队长最终选定的队伍时段和另填备注仅向组委会提交，用于赛事排程。个人投票及队内备注不公开，也不向其他队伍展示。请勿在备注填写身份证件号码、健康状况等敏感资料。首次使用队内约时前须单独勾选确认本新增用途（weekly-rally-20261229-v1）；未确认不收集个人可用时段及备注，不影响既有报名资格，也无需重新核验证件。必填资料仅用于上述目的；不提供必填资料将无法完成参赛报名，选填资料可留空。资料由授权赛事工作人员及提供认证、数据库和托管服务的服务商按上述目的处理。可随时通过官方工作微信 CONTACT_PLACEHOLDER 向主席／私隐查询负责人申请查阅或更正。',
  cardPicsB:'B. 学生证上传：仅用于核对港大学生证类型、资料一致性与在校期限是否覆盖比赛期，收集本人有效港大学生证照片及所载英文姓名、10 位学号、在读日期等。录取通知书不能代替学生证；未能核实者可能被要求人工补证，核验完成前不能完成报名。证件图片仅由主席明确授权的核验人员人工查阅并留痕，不公开、不转发、不用于宣传；人工核验时不会提交第三方 AI/OCR。组委会保存的证件赛事结束时停止查阅并启动删除，自动任务核实删除结果并记录；如删除失败则重试。上传前须先明确同意本声明。',
  cardErrLogin:'登录状态已失效，请重新登录后再上传。',
  cardErrNetwork:'网络连接失败；如任务尚未失效可点击重试，否则请重新提交预注册生成新版本。',
  cardErrRate:'操作过于频繁，请稍后再试。',
  cardErrConflict:'当前申请已有证件任务、凭据已失效或版本已变化；已刷新状态。如已失效，请重新提交预注册生成新版本后重试。',
  cardErrInvalid:'图片无效，未能通过服务器校验；请重新提交预注册生成新版本后重试。',
  cardErrForbidden:'证件版本、同意版本或授权当前不可用；请刷新或重新提交预注册后重试。',
  cardErrUnavailable:'证件上传服务暂不可用，请稍后重试。',
  cardErrGeneric:'上传未能完成，请稍后重试。',
  cardReason_manual_checked:'人工核对通过',cardReason_unreadable:'图片不清晰',cardReason_date:'有效期需复核',cardReason_mismatch:'资料不符',cardReason_missing:'需要补充材料'
 },
 en:{
  cardTitle:'Student card upload (manual review)',
  cardIntro:'Upload your own HKU student card (PNG or JPEG; convert HEIC to JPEG/PNG first). The image is safely compressed and converted to PNG locally (EXIF removed) to fit 2 MB, then reviewed manually only by authorised reviewers; please enter and check your English name, 10-digit student number and study period yourself below. Website registration and review have no rank threshold and do not require a Saibao credential; Diamond or above applies separately when registering on Saibao (王者赛宝).',
  cardDisabled:'Student card upload is currently unavailable (the production switch is off or authority is not connected yet).',
  cardStatusUnavailable:'Could not load student card status. Check again. Do not upload or re-register while the current status is unconfirmed.',
  cardStatusDenied:'Card status access or the application version changed. Check again; do not upload another card.',
  cardStatusChecking:'Checking student card status again…',
  cardLastReady:'Last confirmed: the card for this version was uploaded. The latest review status has not refreshed.',
  cardLastReturned:'Last confirmed: manual review returned the card ({reason}). The latest status has not refreshed.',
  cardLastApproved:'Last confirmed: manual review approved the card. The latest status has not refreshed.',
  cardUploadConfirmedStatusUnknown:'The upload service confirmed success, but the current review status has not refreshed. Check again; do not upload another card.',
  cardNeedApply:'Complete and submit the pre-registration below first; after submission you can upload the student card matching the current application version at the top of this page.',
  cardReturnedApp:'Pre-registration was returned: check the details below and submit again to create a new application version, then upload the card matching that new version.',
  cardApproved:'Pre-registration has been approved; no new student card upload is needed. If a reviewer asks for replacement evidence, follow staff instructions.',
  cardReapplyNote:'Submit the corrected form to create a new application version. Then upload the matching student card.',
  cardVersion:'Application version: {version} · PICS version: {pics} · Student card statement version: {card}',
  cardConsent:'Before uploading I confirm this is my own card, submitted for manual verification of application version {version}.',
  cardFileLabel:'Choose or photograph your student card (PNG or JPEG)',
  cardFileHelp:'One PNG/JPEG file (on phones change HEIC/HEIF to “Most Compatible/JPEG” or export as JPEG/PNG). The image is compressed locally to a PNG of at most 2 MB with EXIF removed; nothing is sent to an external service. Keep all corners visible, text sharp and avoid glare.',
  cardUpload:'Upload student card (application version {version})',
  cardBusy:'Processing the upload task, please wait…',
  cardUploadStoring:'Uploading and checking the file…',
  cardUploaded:'Student card uploaded (application version {version}), awaiting manual review.',
  cardStatusReady:'Current application version uploaded (version {version}); awaiting manual review.', cardPreviewTitle:'Your uploaded student card', cardPreviewAlt:'Your submitted student card for the current application', cardPreviewLoading:'Securely loading your submitted card…', cardPreviewUnavailable:'The preview is unavailable. Your upload record remains valid. Recheck its status; do not upload again.', cardPreviewPrivate:'Visible only to you. The preview closes when review or deletion is completed.', cardPreviewRetry:'Recheck card status',
  cardStatusApproved:'Manual card review: approved (application version {version}). Eligibility remains pending; no new upload is needed.',
  cardStatusReturned:'Manual review: returned ({reason}). Submit pre-registration again to create a new application version, then upload the card matching it.',
  cardStatusRetired:'The previous upload was incomplete, expired or failed file validation. This application version cannot reserve another upload; submit pre-registration again to create a new version and retry.',
  cardStatusPendingTask:'An upload task was created but not completed. If it expired after a reload or timeout, this version cannot reserve again; submit pre-registration again for a new version and retry.',
  cardReapply:'Submit pre-registration again (new version)',
  cardRetry:'Retry upload',
  cardRetryHint:'The upload was not confirmed. If the server has not processed it, retry this task; if retry reports a conflict or expired credential, follow the status guidance and submit pre-registration again for a new version.',
  cardErrType:'Only PNG or JPEG images are accepted; choose one .png/.jpg/.jpeg file.',
  cardErrHeic:'HEIC/HEIF is not supported here. Change your phone camera to “Most Compatible/JPEG” or export the card as JPEG or PNG, then choose it again.',
  cardErrSize:'The processed PNG is still over 2 MB; lower the photo resolution or crop it and retry.',
  cardErrSourceTooBig:'The chosen image is too large (over 30 MB); retake or compress it and retry.',
  cardErrDecode:'This image could not be decoded safely; make sure it is a valid JPEG or PNG and retry.',
  cardConverting:'Compressing and converting to PNG locally (removing EXIF metadata)…',
  cardReady:'Processed locally as PNG ({kb} KB) with no external service; check it and upload.',
  cardPicsOpen:'Read the Personal Information Collection Statement (PICS)',
  cardPicsTitle:'Personal Information Collection Statement (versions: {pics} / {card})',
  cardPicsClose:'Close',
  cardPicsIntro:'One notice covers pre-registration and manual student-card review (A/B), with one initial acknowledgement. Card upload requires confirmation that the card is your own. The additional Rally purpose requires separate first-use consent. No real data is accepted while registration is closed.',
  cardPicsA:'A. Pre-registration: Honor of Kings Society, HKU collects the data needed to verify eligibility, contact participants, organise teams and schedules, and record and publish results. Provide the English name matching your own student card, 10-digit HKU number and other required details. Legal names, student numbers, student cards and verification records are not public. After verification, WeChat IDs and necessary recruitment details are shown to eligible team-formation users according to their roles. During the open recruitment period, valid captains who have completed current-season pre-registration, passed eligibility verification and whose team has not completed formal registration may view eligible unteamed players’ WeChat IDs, in-game names, positions and optional preferred heroes, hero power, peak score and rank. WeChat contact details must be shown to these eligible captains for tournament recruitment. Both the participation statement and peak score are voluntary and may be cleared while the application is editable; leaving them blank does not affect eligibility. The participation statement has a maximum of 200 characters, used only for recruitment and communicating participation preferences; by choosing to complete it, you acknowledge that it is visible only to yourself, the eligible captains described above and authorised Committee staff, not to unauthorised players or visitors. Do not enter identity-document numbers, health information or another person’s private information. The statement belongs to the current application version and is not automatically carried forward. Participants who have not completed formal registration may cancel their own application after a second confirmation. Unteamed applicants cancel directly; ordinary unaccepted team members may leave the team and cancel together after confirmation. Captains must first dissolve the team or transfer captaincy. Cancellation ends the application eligibility, removes the player from the recruitment pool and revokes associated team-formation access; the website account and permanent points remain intact. Unaccepted participants may still cancel after capacity is reached or registration closes; this is unavailable after archiving. A later application requires fresh submission and eligibility verification when registration permits. Formally accepted players must use the official withdrawal procedure. After cancellation, the original student-card image for the withdrawn application version is no longer used for eligibility verification. Card-maintenance tasks schedule deletion for that exact old version, verify deletion and retry failures; physical deletion depends on completion of maintenance. A fresh application and its new-version student-card image are unaffected by cleanup of the old version, and still require current-season eligibility review.  Captains and players who have passed the current-season eligibility review and belong to the same team may view one another’s in-game names, WeChat IDs, positions and optional preferred heroes, hero power and ranks, solely for tournament-related team formation, communication and participation. This intra-team access ends when a member leaves the team, the team is dissolved, the relevant eligibility is lost, or the season is archived. Other teams are not entitled to this access; existing limited disclosure to eligible recruitment contacts remains unchanged. Legal names, HKU University IDs, student cards and verification records remain private from other players. Do not use these details for marketing, harassment or unauthorised redistribution. Captains should promptly contact their teammates and set up a team communication group. Every proposed roster member must individually confirm the attendance commitment. Intra-team scheduling (Rally): individual availability and optional notes are visible only to the member’s own team for coordination. The captain’s final selected team times and separate notes are submitted only to the Organising Committee for scheduling. Individual votes and intra-team notes are not made public or shown to other teams. Do not enter sensitive information such as identity-document numbers or health information in notes. Before first use of Rally, separately tick to consent to this additional purpose (weekly-rally-20261229-v1). Without consent, individual availability and notes are not collected; existing registration eligibility remains unaffected, and no new student-card check is required. Required information is used for these purposes; without it, registration cannot be completed. Optional fields may be left blank. Authorised event staff and authentication, database and hosting providers process information for these purposes. Request access or correction from the Chair / privacy contact through official WeChat CONTACT_PLACEHOLDER.',
  cardPicsB:'B. Student card upload: used only to check your HKU card type, matching details and study dates against the event period; collects your own valid HKU student card image and the English name, 10-digit number and study dates shown on it. An admission offer is not a substitute; manual evidence may be requested, and registration cannot be completed before verification. Images are accessed only manually by reviewers expressly authorised by the Chair, with access logged; they are not published, forwarded or used for promotion; manual review does not send data to third-party AI/OCR. At the end of the tournament, access to PKC-held images stops and deletion begins. Automated maintenance verifies and logs deletion and retries failures. Explicit consent to this statement is required before upload.',
  cardErrLogin:'Your session has expired. Sign in again before uploading.',
  cardErrNetwork:'Network request failed. Retry if the task is still valid; otherwise submit pre-registration again for a new version.',
  cardErrRate:'Too many attempts. Please try again later.',
  cardErrConflict:'A card task already exists, the credential expired or the version changed; the status has been refreshed. If the task is no longer valid, submit pre-registration again for a new version.',
  cardErrInvalid:'The image is invalid and failed server validation; submit pre-registration again for a new version and retry.',
  cardErrForbidden:'The card or consent version is currently unavailable; refresh or submit pre-registration again and retry.',
  cardErrUnavailable:'Student card upload is temporarily unavailable. Please try again later.',
  cardErrGeneric:'The upload could not be completed. Please try again later.',
  cardReason_manual_checked:'Manual check passed',cardReason_unreadable:'Image unclear',cardReason_date:'Validity period needs review',cardReason_mismatch:'Details do not match',cardReason_missing:'Additional material needed'
 }
};

let lang='zh',season=null,application=null,lobby=null,review=null,teamContacts=null,loading=true,expired=false,busy=false,seq=0;
let recruitProfile=null,pendingRecruitDraft=null,recruitmentReadContract=null;
let attendanceKnown=false,attendanceIssue=null,attendanceMutationGeneration=0;
let joinFeedback=new Map(),joinDirectoryNotice=null;
let cardPreview=null,cardPreviewEpoch=0,cardPreviewController=null,cardDraft=null;
let silentBaseline=null,checkPending=false,lastCheck=0,updatePending=false,formDirty=false;
let forceReapply=false,cardStatus=null,cardEnabled=true,cardStatusError=false,cardStatusIssue=null,cardStatusChecking=false,cardBusy=false,cardNotice=null,retryUpload=null;
const root=document.querySelector('#registration-center'),statusEl=document.querySelector('#rc-status'),langButton=document.querySelector('#lang-toggle');
const weeklyAvailability=createWeeklyAvailability({rpc,changed:()=>renderWeeklyOnly(),onIdentityError:error=>void handleError(error)});

function t(key,vars){
 let value=TEXT[lang][key]??TEXT.zh[key]??key;
 if(vars)for(const [name,replacement] of Object.entries(vars))value=value.split('{'+name+'}').join(String(replacement));
 return value;
}
function ct(key,vars){
 let value=CARD_TEXT[lang][key]??CARD_TEXT.zh[key]??key;
 if(vars)for(const [name,replacement] of Object.entries(vars))value=value.split('{'+name+'}').join(String(replacement));
 return value;
}
const laneName=value=>lang==='en'?(LANE_EN[value]||value):value;
const rankName=value=>lang==='en'?(RANK_EN[value]||value):value;

function append(node,children){
 for(const child of children.flat(Infinity)){
  if(child==null||child===false||child==='')continue;
  node.append(child instanceof Node?child:document.createTextNode(String(child)));
 }
}
function h(tag,props,...children){
 const node=document.createElement(tag);
 for(const [key,value] of Object.entries(props||{})){
  if(value==null||value===false)continue;
  if(key==='class')node.className=value;
  else if(key==='text')node.textContent=value;
  else if(key==='for')node.htmlFor=value;
  else if(['open','disabled','required','checked','selected','hidden','readOnly'].includes(key))node[key]=Boolean(value);
  else if(key.startsWith('on')&&typeof value==='function')node.addEventListener(key.slice(2),value);
  else if(key==='value')node.value=value;
  else node.setAttribute(key,value===true?'':String(value));
 }
 append(node,children);
 return node;
}
function fmtDate(value){
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return '—';
 return new Intl.DateTimeFormat(lang==='en'?'en-GB':'zh-HK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Hong_Kong'}).format(date)+(lang==='en'?' (HKT)':'（香港时间）');
}
function setNotice(message,kind='info'){
 if(!message){statusEl.hidden=true;statusEl.textContent='';statusEl.className='status rc-status';return;}
 statusEl.hidden=false;statusEl.setAttribute('role',kind==='error'?'alert':'status');statusEl.setAttribute('aria-live',kind==='error'?'assertive':'polite');
 statusEl.className='status rc-status'+(kind==='error'?' is-error':kind==='ok'?' is-ok':'');
 statusEl.textContent=message;if(kind==='error'){requestAnimationFrame(()=>{if(statusEl.hidden||statusEl.textContent!==message)return;const bounds=statusEl.getBoundingClientRect();if(bounds.top<0||bounds.bottom>innerHeight)statusEl.scrollIntoView({block:'center',behavior:'instant'});});}
}
function currentSession(){return activeSession;}
function identityContext(){return {epoch:identityEpoch,id:activeSession?.user?.id||null};}
function isCurrentIdentity(context){return context.epoch===identityEpoch&&context.id===activeSession?.user?.id;}
function assertCurrentIdentity(context){if(!isCurrentIdentity(context))throw {code:'stale_context'};}
let closedReceipt=null;
// Focus one fixed, authorised destination after layout. Never interpret a URL as a selector.
// A subsequent user gesture, loss of identity or redraw cancels the jump.
const arrivalHash=location.hash;
const arrival=['#registration-next','#weekly-availability'].includes(arrivalHash)?new AbortController():null;
if(arrival)for(const event of ['focusin','pointerdown','keydown','wheel','touchstart','hashchange','pagehide']){
 window.addEventListener(event,()=>arrival.abort(),{signal:arrival.signal,passive:true,capture:true});
}
function focusOnArrival(target){
 if(!arrival||arrival.signal.aborted)return;
 const context=identityContext();
 requestAnimationFrame(()=>{
  if(arrival.signal.aborted)return;
  arrival.abort();
  if(location.hash===arrivalHash&&isCurrentIdentity(context)&&root.contains(target)&&document.activeElement===document.body){
   focusRegistrationSection(target);
  }
 });
}
function discardPrivateState({keepTerminal=false}={}){
 arrival?.abort();resetRegistrationViews(root);
 // A temporary SDK failure clears credentials, drafts, requests and panels,
 // but is not evidence of a sign-out. Keep only the scoped revocation fence.
 if(keepTerminal&&closedReceipt)closedReceipt.context={id:closedReceipt.context.id,epoch:identityEpoch+1};
 else closedReceipt=null;
 clearCardPreview();cardDraft=null;silentBaseline=null;updatePending=false;formDirty=false;paintUpdateBanner();
 weeklyAvailability.reset();attendanceKnown=false;attendanceIssue=null;
 identityEpoch++;activeSession=null;application=null;lobby=null;review=null;teamContacts=null;recruitProfile=null;pendingRecruitDraft=null;recruitmentReadContract=null;cardStatus=null;joinFeedback.clear();joinDirectoryNotice=null;
 retryUpload=null;cardNotice=null;cardBusy=false;cardEnabled=true;cardStatusError=false;cardStatusIssue=null;cardStatusChecking=false;forceReapply=false;busy=false;setNotice('');
 for(const dialog of document.querySelectorAll('dialog.rc-pics')){dialog.close();dialog.remove();}
}
async function requireSession(context=identityContext()){
 const result=await sessionSnapshot();
 assertCurrentIdentity(context);
 if(result.state==='unavailable')throw {code:'network'};
 if(result.state!=='authenticated'||!context.id||result.session.user.id!==context.id)throw {code:'login_required'};
 activeSession=result.session;return activeSession;
}
const registrationOpen=()=>registrationIntakeOpen(season,application);
function errorText(error){
 const key=ERROR_KEYS[error?.code];
 if(key)return t(key);
 if(error?.code==='network')return t('errNetwork');
 if(error?.code==='permission_denied')return t('permissionDenied');
 return t('errGeneric');
}

const objectRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
async function responseData(response){
 try{return await response.json();}
 catch{if(response.ok)throw {code:'invalid_response',status:response.status};return null;}
}
async function rpc(name,args,options={}){
 const context=options.anon?null:identityContext();
 const headers={apikey:SUPABASE_KEY,'Content-Type':'application/json'};
 if(context){
  const session=await requireSession(context);
  headers.Authorization='Bearer '+session.access_token;
 }
 let response;
 try{
  response=await fetch(SUPABASE_URL+'/rest/v1/rpc/'+name,{method:'POST',headers,body:JSON.stringify(args||{}),credentials:'omit',redirect:'error',...(options.noCache?{cache:'no-store'}:{}),signal:requestTimeout(12000)});
 }catch{throw {code:'network'};}
 if(context)assertCurrentIdentity(context);
 if(response.status===401)throw {code:'login_required'};
 const data=await responseData(response);
 if(!response.ok){
  if(context)assertCurrentIdentity(context);
  const raw=String(data?.message||data?.error_description||data?.error||'').toLowerCase();
  const match=raw.match(/[a-z]+(?:_[a-z]+)+/);
  const code=match?match[0]:'http';
  if(response.status===403&&!['cancel_stale','cancel_unavailable','cancel_team_unavailable','recruitment_profile_stale'].includes(code))throw {code:'permission_denied',status:403};
  throw {code,status:response.status,...(data?.code==='PGRST202'?{providerCode:'PGRST202'}:{})};
 }
 if(context)assertCurrentIdentity(context);
 return data;
}

async function load(options={}){
 // After an authoritative terminal decision, a stale retry must not restore access.
 rememberTerminalReceipt();
 const preservedForm=root?.querySelector('#application-card form')?.captureLanguageDraft?.(),preservedProfile=root?.querySelector('#recruitment-profile form')?.captureLanguageDraft?.();
 const priorCard=cardStatus,priorCardContext=identityContext();
 const epoch=++loadEpoch;cardStatusChecking=false;updatePending=false;paintUpdateBanner();
 if(root&&!loading)root.style.minHeight=Math.ceil(root.getBoundingClientRect().height)+'px';clearCardPreview();
 loading=true;expired=false;teamContacts=null;recruitProfile=null;
 if(!options.keepNotice)setNotice('');
 if(!options.keepData){application=null;lobby=null;review=null;}
 render();
 const sessionTask=sessionSnapshot();
 try{
  const state=await rpc('pkc_event_public_v1',{}, {anon:true});
  if(epoch!==loadEpoch)return;
  season=matchesSeasonScope(state,LEGACY_SCOPE)?state:null;
 }catch{if(epoch!==loadEpoch)return;season=null;}
 const snapshot=await sessionTask;
 if(epoch!==loadEpoch)return;
 const previousIdentity=activeSession?.user?.id||closedReceipt?.context.id;
 if(previousIdentity&&previousIdentity!==snapshot.session?.user?.id){
  discardPrivateState({keepTerminal:snapshot.state==='unavailable'});
 }
 authStatus=snapshot.state;activeSession=snapshot.session;
 // Redirect only after a known signed-out result on entry. Unknown or interrupted auth
 // keeps the neutral recovery screen; later logout preserves the explicit sign-in link.
 if(firstRegistrationEntry&&authStatus==='signed-out'){firstRegistrationEntry=false;location.replace('/login?return=%2Fseason2027%2Fmy-registration');return;}
 if(authStatus==='authenticated')firstRegistrationEntry=false;
 updateRegistrationChrome(authStatus==='authenticated'?'unavailable':authStatus);
 if(!season||authStatus!=='authenticated'){loading=false;render();return;}
 try{
  const next=await rpc('pkc_spring_application_v2');
  if(epoch!==loadEpoch)return;
  if(!objectRecord(next)||!['not_started','returned','pending','approved'].includes(next.state)||!Number.isSafeInteger(next.version)||next.version<0)throw {code:'invalid_response'};
  application=next;if(Object.hasOwn(next,'attendance'))attendanceKnown=true;if(attendanceIssue?.version!==next.version||attendanceIssue?.attendanceVersion!==next.attendance?.attendance_version)attendanceIssue=null;updateRegistrationChrome('authenticated');if(cardDraft&&(!isCurrentIdentity(cardDraft.context)||cardDraft.version!==next.version||next.state!=='pending'||next.cancelled===true))cardDraft=null;if(pendingRecruitDraft&&(!isCurrentIdentity(pendingRecruitDraft.context)||next.cancelled===true||pendingRecruitDraft.appVersion!==next.version))pendingRecruitDraft=null;
  if(!season.archived&&['pending','approved','returned'].includes(next.state)&&next.cancelled!==true&&(typeof next.can_cancel==='boolean'||next.recruitment_profile_enabled===true)){
   try{const profile=await readRecruitmentProfile(rpc,next.version,recruitmentReadContract==='v2'?'v2':null);if(epoch!==loadEpoch)return;recruitmentReadContract=profile.contract;if(profile.enabled){recruitProfile=profile;if(pendingRecruitDraft&&isCurrentIdentity(pendingRecruitDraft.context)&&pendingRecruitDraft.appVersion===next.version&&profile.peak_score===pendingRecruitDraft.peak&&profile.declaration===pendingRecruitDraft.text)pendingRecruitDraft=null;}}
   catch(error){if(epoch!==loadEpoch)return;if(error.code==='login_required')throw error;if(error.recruitmentContract==='v2')recruitmentReadContract='v2';recruitProfile=null;}
  }
  if(retryUpload&&(retryUpload.account!==activeSession.user.id||retryUpload.version!==application.version)){retryUpload=null;cardNotice=null;}
  let confirmedTeamRole=null;
  lobby=null;review=null;cardStatus=null;cardEnabled=true;cardStatusError=false;cardStatusIssue=null;
  if(application?.state==='approved'){
   try{const next=await rpc('pkc_spring_review_v2');if(epoch!==loadEpoch)return;if(!objectRecord(next)||typeof next.state!=='string')throw {code:'invalid_response'};review=next;}
   catch(error){if(epoch!==loadEpoch)return;if(error.code==='login_required')throw error;review=null;setNotice(errorText(error),'error');}
   if(closedReceipt&&isCurrentIdentity(closedReceipt.context)&&closedReceipt.seasonId===season.id&&
      application.version===closedReceipt.version&&!receiptTransition(closedReceipt.review,review,closedReceipt.seasonId,season.id)){
    review=closedReceipt.review;
   }
   rememberTerminalReceipt();
   if(review?.state!=='accepted'){
    try{const next=await rpc('pkc_spring_lobby_v2');if(epoch!==loadEpoch)return;if(!objectRecord(next)||!Object.hasOwn(next,'own')||(next.own!==null&&!objectRecord(next.own))||!['teams','requests','free_players'].every(key=>Array.isArray(next[key])))throw {code:'invalid_response'};lobby=next;}
    catch(error){if(epoch!==loadEpoch)return;if(error.code==='login_required')throw error;lobby=null;setNotice(errorText(error),'error');}
   }
   if(!season.archived&&teamServicesAllowed()){
    try{
     const next=await rpc('pkc_spring_team_contacts_v2',{}, {noCache:true});
     if(epoch!==loadEpoch)return;
     if(validContactProjection(next)){
      confirmedTeamRole=next.role||null;
      if(review.role&&confirmedTeamRole&&review.role!==confirmedTeamRole){
       review=null;lobby=null;setNotice(t('errGeneric'),'error');
      }else if(next.members.length)teamContacts=next;
     }
    }catch(error){if(epoch!==loadEpoch)return;if(error.code==='login_required')throw error;teamContacts=null;}
   }
  }
  if(application?.state==='approved'&&!season.archived&&teamServicesAllowed()){
   const teamKey=lobby?.own?.team||review?.team_id||('accepted:'+review.slot+':'+review.accepted_at);
   await weeklyAvailability.load(activeSession.user.id+'|'+teamKey,{
    teamName:lobby?.own?.name||review.team_name||null,
    role:review.role||confirmedTeamRole
   });
   if(epoch!==loadEpoch)return;
  }else{weeklyAvailability.reset();}
  if(application?.state==='pending'){
   try{const next=await readCardStatus(application,()=>epoch===loadEpoch);if(epoch!==loadEpoch)return;acceptCardStatus(next);}
   catch(error){if(epoch!==loadEpoch)return;if(error.code==='login_required')throw error;failCardStatus(error,isCurrentIdentity(priorCardContext)?priorCard:null);}
  }
 }catch(error){
  if(epoch!==loadEpoch)return;
  if(error.code==='login_required'){discardPrivateState();expired=true;authStatus='signed-out';updateRegistrationChrome('signed-out');}
  else{application=null;setNotice(errorText(error),'error');}
 }
 loading=false;render();if(preservedForm)root.querySelector('#application-card form')?.restoreLanguageDraft?.(preservedForm);if(preservedProfile)root.querySelector('#recruitment-profile form')?.restoreLanguageDraft?.(preservedProfile);if(previewEligible())void requestCardPreview();silentBaseline=currentRegistrationFingerprint();
 return Boolean(activeSession&&application&&(application.state!=='approved'||review?.state==='accepted'||(review&&lobby)));
}

async function handleError(error){
 const code=error?.code;
 if(code==='login_required'){
  discardPrivateState();expired=true;authStatus='signed-out';loading=false;updateRegistrationChrome('signed-out');render();
  setNotice(t('loginExpired'),'error');return;
 }
 setNotice(errorText(error),'error');
 if(REFRESH_CODES.includes(code))await load({keepNotice:true});
}
async function perform(work,message,allowed=registrationOpen){
 if(busy||!allowed()||!activeSession)return;
 const context=identityContext();
 busy=true;setNotice('');
 let result;
 try{result=await work();}
 catch(error){if(!isCurrentIdentity(context))return;busy=false;await handleError(error);return;}
 if(!isCurrentIdentity(context))return;
 busy=false;
 const refreshed=await load({keepNotice:true});
 if(!isCurrentIdentity(context))return;
 if(!refreshed){setNotice(t('refreshFailed'),'error');return;}
 const text=typeof message==='function'?message(result):message;
 if(text)setNotice(text,'ok');
}

function fieldWrap(labelText,control,helpText){
 const wrap=h('div',{class:'rc-field'});
 const id=control.id||('rc-f'+(++seq));
 control.id=id;
 wrap.append(h('label',{for:id},labelText),control);
 if(helpText)wrap.append(h('p',{class:'help'},helpText));
 return wrap;
}
function checkRow(control,label){
 const id='rc-c'+(++seq);
 control.id=id;
 return h('div',{class:'rc-check'},control,h('label',{for:id},label));
}

async function cardRequest(action,body,options={}){
 const context=identityContext();
 const session=await requireSession(context);
 let response;
 try{
  response=await fetch(OA_CARD_ORIGIN+'/api/cards/'+action,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',signal:requestTimeout(20000),
   headers:{Authorization:'Bearer '+session.access_token,...(body instanceof FormData?{}:{'Content-Type':'application/json'}),...(options.headers||{})},
   body:body instanceof FormData?body:JSON.stringify(body||{})});
 }catch{throw Object.assign(new Error('network'),{code:'network',status:0});}
 const data=await responseData(response);
 assertCurrentIdentity(context);
 if(!response.ok)throw Object.assign(new Error(String(data?.message||'')),{code:response.status===401?'login_required':'http',status:response.status});
 return data;
}
// Status is a read-only POST. Never retry reserve/upload or reuse a replaced
// account/token. Bind both attempts to the same application and read session.
function transientCardStatus(error){return error?.code==='network'||error?.status===0||[408,500,502,503,504].includes(error?.status);}
function cardStatusMatches(value,app){
 return objectRecord(value)&&Object.hasOwn(value,'case')&&(value.case===null||objectRecord(value.case))&&
   Number.isSafeInteger(value.version)&&value.version===app.version&&
   (!Object.hasOwn(value,'pics_version')||value.pics_version===app.pics_version)&&
   (!Object.hasOwn(value,'card_version')||value.card_version===app.card_version);
}
async function readCardStatus(app,stillCurrent=()=>true){
 const context=identityContext(),version=app.version;let usedToken=null;
 const current=()=>stillCurrent()&&app.version===version&&isCurrentIdentity(context)&&(!usedToken||activeSession?.access_token===usedToken);
 for(let attempt=0;attempt<2;attempt++){
  if(!current())throw {code:'stale_context'};
  let timer,controller;
  try{
   const session=await requireSession(context);
   if(!current()||usedToken&&session.access_token!==usedToken)throw {code:'stale_context'};
   usedToken=session.access_token;
   controller=new AbortController();timer=setTimeout(()=>controller.abort(),attempt?6000:8000);
   let response;
   try{response=await fetch(OA_CARD_ORIGIN+'/api/cards/status',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal,headers:{Authorization:'Bearer '+usedToken,'Content-Type':'application/json'},body:'{}'});}
   catch{throw {code:'network',status:0};}
   if(!current())throw {code:'stale_context'};
   const result=await responseData(response);
   if(!current())throw {code:'stale_context'};
   if(!response.ok)throw {code:response.status===401?'login_required':'http',status:response.status};
   if(!cardStatusMatches(result,app)||app.version!==version)throw {code:'invalid_response'};
   return result;
  }catch(error){
   if(!current())throw {code:'stale_context'};
   if(attempt||!transientCardStatus(error))throw error;
  }finally{clearTimeout(timer);}
  await new Promise(resolve=>setTimeout(resolve,300));
 }
 throw {code:'network'};
}
function acceptCardStatus(value){
 cardStatus=value;cardEnabled=true;cardStatusError=false;cardStatusIssue=null;
 if(value.case?.state==='ready'){retryUpload=null;cardDraft=null;}
}
function failCardStatus(error,previous=null){
 cardEnabled=false;cardStatusError=error?.status!==404;
 cardStatusIssue=[403,409,410].includes(error?.status)?'denied':'unavailable';
 // Last confirmed status is display-only during a transient failure. No
 // preview, upload, replacement or approval action may use this stale result.
 cardStatus=transientCardStatus(error)&&previous?.version===application?.version&&cardStatusMatches(previous,application)?previous:null;
 clearCardPreview();
}
function paintCardOnly(){
 const existing=document.getElementById('card-upload-card'),next=cardUploadPanel();
 const progress=document.getElementById('pending-card');if(progress&&application?.state==='pending')progress.replaceWith(pendingCard());
 if(existing&&next)existing.replaceWith(next);
 if(application&&root.querySelector('.rc-registration-progress'))refreshRegistrationWizardProgress(root,{application,review,lobby,season,forceReapply,open:registrationOpen(),lang,cardStatus,cardStatusConfirmed:!!verifiedCardStatus()});
 if(previewEligible())void requestCardPreview();
}
async function refreshCardStatus(){
 if(loading||busy||cardBusy||cardStatusChecking||application?.state!=='pending')return;
 const context=identityContext(),epoch=loadEpoch,app=application;
 const current=()=>epoch===loadEpoch&&isCurrentIdentity(context)&&application===app;
 cardStatusChecking=true;paintCardOnly();
 try{
  const next=await readCardStatus(app,current);
  if(!current())return;
  acceptCardStatus(next);silentBaseline=currentRegistrationFingerprint();
 }catch(error){
  if(!current())return;
  if(error.code==='login_required'){await handleError(error);return;}
  failCardStatus(error,cardStatus);
 }finally{if(current()){cardStatusChecking=false;paintCardOnly();}}
}
const previewEligible=()=>!!activeSession&&application?.state==='pending'&&!forceReapply&&!season?.archived&&cardEnabled&&cardStatus?.version===application.version&&cardStatus.case?.state==='ready'&&!cardStatus.case.decision&&cardStatus.case.preview_available===true;
function clearCardPreview(){
 cardPreviewEpoch++;cardPreviewController?.abort();cardPreviewController=null;
 const image=document.querySelector('#card-owner-preview img');if(image){image.removeAttribute('src');image.remove();}
 if(cardPreview?.url)URL.revokeObjectURL(cardPreview.url);cardPreview=null;
 document.querySelector('#card-owner-preview')?.remove();
}
function renderCardPreview(){
 if(!previewEligible())return null;
 const preview=h('figure',{class:'rc-card-preview',id:'card-owner-preview'},h('figcaption',{},ct('cardPreviewTitle')));
 const frame=h('div',{class:'rc-card-preview-frame'},h('p',{class:'rc-card-preview-message',role:'status'},ct('cardPreviewLoading')));
 preview.append(frame,h('p',{class:'help'},ct('cardPreviewPrivate')));return preview;
}
function paintCardPreview(){
 const preview=document.querySelector('#card-owner-preview');if(!preview||!previewEligible())return;
 const frame=preview.querySelector('.rc-card-preview-frame');if(!frame)return;frame.replaceChildren();
 if(cardPreview?.state==='ready'&&cardPreview.url){
  const url=cardPreview.url,img=h('img',{alt:ct('cardPreviewAlt'),src:url,draggable:'false'});
  img.addEventListener('error',()=>{if(cardPreview?.url!==url)return;URL.revokeObjectURL(url);cardPreview={...cardPreview,url:null,state:'error'};paintCardPreview();},{once:true});frame.append(img);return;
 }
 const failed=cardPreview?.state==='error';frame.append(h('p',{role:failed?'alert':'status',class:'rc-card-preview-message'},ct(failed?'cardPreviewUnavailable':'cardPreviewLoading')));
 if(failed)frame.append(h('button',{type:'button',class:'btn ghost',onclick:()=>explicitRefresh()},ct('cardPreviewRetry')));
}
async function requestCardPreview(){
 if(!previewEligible()||cardPreview?.state==='loading'||cardPreview?.state==='ready')return;
 const context=identityContext(),version=application.version,epoch=++cardPreviewEpoch,controller=new AbortController();cardPreviewController=controller;cardPreview={state:'loading',url:null};paintCardPreview();
 const current=()=>epoch===cardPreviewEpoch&&isCurrentIdentity(context)&&application?.version===version&&previewEligible()&&!controller.signal.aborted;
 const timer=setTimeout(()=>controller.abort(),15000);
 try{
  const session=await requireSession(context);if(!current())return;
  const response=await fetch(OA_CARD_ORIGIN+'/api/cards/self-preview',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({application_version:version}),credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
  if(!current())return;
  if(!response.ok||(response.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase()!=='image/png')throw Error('preview unavailable');
  const declared=Number(response.headers.get('Content-Length'));if(declared>MAX_CARD_BYTES)throw Error('preview too large');
  const blob=await response.blob();if(!current())return;
  if(blob.size<24||blob.size>MAX_CARD_BYTES)throw Error('invalid preview');
  const head=new Uint8Array(await blob.slice(0,8).arrayBuffer());if(!current())return;
  if(![137,80,78,71,13,10,26,10].every((n,i)=>head[i]===n))throw Error('invalid preview');
  const url=URL.createObjectURL(blob);if(!current()){URL.revokeObjectURL(url);return;}
  cardPreview={state:'ready',url};paintCardPreview();
 }catch(error){if(epoch===cardPreviewEpoch&&isCurrentIdentity(context)&&previewEligible()){cardPreview={state:'error',url:null};paintCardPreview();}}
 finally{clearTimeout(timer);if(cardPreviewController===controller)cardPreviewController=null;}
}
const verifiedCardStatus=()=>cardEnabled&&cardStatus&&(!Object.hasOwn(cardStatus,'version')||cardStatus.version===application?.version);
function canStartUpload(ticket=null){
 if(cardBusy||!registrationOpen()||!activeSession||application?.state!=='pending'||forceReapply||!verifiedCardStatus())return false;
 const record=cardStatus.case;
 if(!ticket)return record===null&&!retryUpload;
 return retryUpload?.ticket===ticket&&retryUpload.account===activeSession.user.id&&retryUpload.version===application.version&&(!record||record.state==='reserved'&&!record.decision);
}

function validateCardFile(file){
 if(!file||!(file instanceof Blob)||typeof file.name!=='string'||!/\.png$/i.test(file.name)||file.type!=='image/png')return ct('cardErrType');
 if(file.size>MAX_CARD_BYTES)return ct('cardErrSize');
 return '';
}
function cardSourceKind(file){
 if(!file||!(file instanceof Blob)||typeof file.name!=='string')return 'other';
 const type=String(file.type||'').toLowerCase(),name=file.name.toLowerCase();
 if(type==='image/heic'||type==='image/heif'||/\.(heic|heif)$/.test(name))return 'heic';
 if(type==='image/jpeg'||/\.(jpe?g)$/.test(name)&&(!type||type==='image/jpeg'))return 'jpeg';
 if(type==='image/png'||/\.png$/.test(name)&&(!type||type==='image/png'))return 'png';
 return 'other';
}
function decodeViaImage(file){
 return new Promise((resolve,reject)=>{
  const url=URL.createObjectURL(file),image=new Image();
  image.onload=()=>{URL.revokeObjectURL(url);resolve(image);};
  image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('decode'));};
  image.src=url;
 });
}
async function prepareCardImage(file){
 const kind=cardSourceKind(file);
 if(kind==='heic')throw Object.assign(new Error('heic'),{cardCode:'heic'});
 if(kind==='other')throw Object.assign(new Error('type'),{cardCode:'type'});
 if(file.size>30*1024*1024)throw Object.assign(new Error('big'),{cardCode:'source'});
 let source;
 try{
  if(typeof createImageBitmap==='function')source=await createImageBitmap(file,{imageOrientation:'from-image'});
  else source=await decodeViaImage(file);
 }catch{throw Object.assign(new Error('decode'),{cardCode:'decode'});}
 const width=source.width,height=source.height;
 if(!(width>0&&height>0))throw Object.assign(new Error('decode'),{cardCode:'decode'});
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
 if(!ctx)throw Object.assign(new Error('decode'),{cardCode:'decode'});
 // Canvas emits ~4 KB IDAT chunks; keep well below the OA validator's 192-chunk ceiling.
 const targetBytes=640*1024;
 let maxSide=Math.min(1600,Math.max(width,height)),blob=null;
 try{
  for(let attempt=0;attempt<12;attempt++){
   const scale=Math.min(1,maxSide/Math.max(width,height));
   canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
   ctx.drawImage(source,0,0,canvas.width,canvas.height);
   blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
   if(blob&&blob.size<=targetBytes&&blob.size<=MAX_CARD_BYTES)break;
   blob=null;maxSide=Math.round(maxSide*0.82);
   if(maxSide<420)break;
  }
 }finally{if(typeof source.close==='function')source.close();}
 if(!blob)throw Object.assign(new Error('size'),{cardCode:'size'});
 return new File([blob],'student-card.png',{type:'image/png'});
}
function openPicsDialog(onAgree){
 document.querySelector('dialog.rc-pics')?.remove();
 const dismiss=()=>{if(typeof dialog.close==='function')dialog.close();else dialog.remove();};
 const dialog=h('dialog',{class:'rc-pics','aria-labelledby':'rc-pics-title'},
  h('h2',{id:'rc-pics-title'},ct('cardPicsTitle',{pics:application?.pics_version??'—',card:application?.card_version??'—'})),
  h('p',{class:'muted'},ct('cardPicsIntro')),
  h('p',{},ct('cardPicsA')),
  h('p',{},ct('cardPicsB')),
  h('div',{class:'rc-actions'},h('button',{type:'button',class:typeof onAgree==='function'?'btn ghost':'btn',onclick:dismiss},ct('cardPicsClose')),
   typeof onAgree==='function'?h('button',{type:'button',class:'btn',onclick:()=>{onAgree();dismiss();}},lang==='en'?'Agree and continue':'同意并继续'):null));
 dialog.addEventListener('close',()=>dialog.remove());
 document.body.append(dialog);
 if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
}
function cardReason(code){return CARD_TEXT[lang]['cardReason_'+code]??CARD_TEXT.zh['cardReason_'+code]??code??'';}
function cardErrorText(error){
 const status=error?.status;
 if(error?.code==='login_required')return ct('cardErrLogin');
 if(error?.code==='network'||status===0)return ct('cardErrNetwork');
 if(status===413)return ct('cardErrSize');
 if(status===415)return ct('cardErrType');
 if(status===429)return ct('cardErrRate');
 if(status===409||status===410)return ct('cardErrConflict');
 if(status===400)return ct('cardErrInvalid');
 if(status===403)return ct('cardErrForbidden');
 if(status>=500)return ct('cardErrUnavailable');
 return ct('cardErrGeneric');
}
async function startUpload(file,existingTicket=null){
 if(!canStartUpload(existingTicket))return;
 const context=identityContext();
 const bad=validateCardFile(file);
 if(bad){cardNotice={text:bad,kind:'error'};render();return;}
 cardBusy=true;cardNotice={text:ct('cardBusy'),kind:'info'};render();
 let ticket=existingTicket,stage=existingTicket?'upload':'reserve';
 try{
  if(!ticket){
   const reserved=await cardRequest('reserve',{});
   assertCurrentIdentity(context);
   if(!reserved?.caseId||!reserved?.nonce)throw Object.assign(new Error('bad ticket'),{status:503});
   ticket=reserved;stage='upload';
   cardNotice={text:ct('cardUploadStoring'),kind:'info'};render();
  }
  const form=new FormData();
  form.append('card',file,file.name||'student-card.png');
  assertCurrentIdentity(context);
  await cardRequest('upload',form,{headers:{'X-Card-Case':ticket.caseId,'X-Card-Nonce':ticket.nonce}});
  assertCurrentIdentity(context);
  retryUpload=null;cardNotice=null;cardBusy=false;
  const refreshed=await load({keepNotice:true});
  if(!isCurrentIdentity(context))return;
  if(refreshed&&cardEnabled&&cardStatus?.case?.decision){setNotice('');return;}
  if(!refreshed||cardStatusError||cardStatus?.case?.state!=='ready'){setNotice(ct('cardUploadConfirmedStatusUnknown'),'error');return;}
  setNotice(ct('cardUploaded',{version:application?.version??''}),'ok');
 }catch(error){
  if(!isCurrentIdentity(context))return;
  cardBusy=false;
  const mapped=cardErrorText(error);
  if(error?.code==='login_required'){await handleError(error);return;}
  if(error?.code==='network'||error?.status===0||error?.status>=500||error?.status===429){
   try{const latest=await readCardStatus(application,()=>isCurrentIdentity(context));if(!isCurrentIdentity(context))return;if(!objectRecord(latest)||!Object.hasOwn(latest,'case')||(Object.hasOwn(latest,'version')&&latest.version!==application?.version))throw Error('status unavailable');cardStatus=latest;cardEnabled=true;if(latest.case?.state==='ready'&&!latest.case.decision){retryUpload=null;cardNotice=null;await load({keepNotice:true});if(isCurrentIdentity(context))setNotice(ct('cardUploaded',{version:application?.version??''}),'ok');return;}}catch(statusError){if(!isCurrentIdentity(context)||statusError.code==='stale_context')return;if(statusError.code==='login_required'){await handleError(statusError);return;}failCardStatus(statusError,cardStatus);}
   retryUpload={file,ticket:stage==='upload'?ticket:null,account:context.id,version:application?.version};
   cardNotice={text:mapped,kind:'error'};render();return;
  }
  retryUpload=null;cardNotice={text:mapped,kind:'error'};
  try{await load({keepNotice:true});}catch{/* keep the upload message even when refresh fails */}
  if(isCurrentIdentity(context))setNotice(mapped,'error');
 }
}
function cardUploadPanel(){
 if(!application)return null;
 const card=h('section',{class:'card',id:'card-upload-card'},h('h2',{},ct('cardTitle')),h('p',{class:'muted'},ct('cardIntro')));
 const state=application.state,version=application.version;
 if(cardNotice)card.append(h('p',{class:'rc-notice '+(cardNotice.kind==='error'?'warn':'ok'),role:'status'},cardNotice.text));
 if(state==='not_started'||state==='returned'){card.append(h('p',{class:'rc-notice'},ct('cardNeedApply')));return card;}
 if(state==='approved'){card.append(h('p',{class:'rc-notice'},ct('cardApproved')));return card;}
 if(state!=='pending')return card;
 if(forceReapply){card.append(h('p',{class:'rc-notice'},ct('cardReapplyNote')));return card;}
 if(!cardEnabled){
  card.append(h('p',{class:'rc-notice warn',role:'alert'},ct(cardStatusError?(cardStatusIssue==='denied'?'cardStatusDenied':'cardStatusUnavailable'):'cardDisabled')));
  const last=cardStatus?.case;
  if(last?.decision==='returned')card.append(h('p',{class:'rc-notice warn',role:'status'},ct('cardLastReturned',{reason:cardReason(last.reason_code)})));
  else if(last?.decision==='approved')card.append(h('p',{class:'rc-notice',role:'status'},ct('cardLastApproved')));
  else if(last?.state==='ready')card.append(h('p',{class:'rc-notice',role:'status'},ct('cardLastReady')));
  if(cardStatusError)card.append(h('button',{type:'button',class:'btn',disabled:cardStatusChecking,onclick:()=>refreshCardStatus()},cardStatusChecking?ct('cardStatusChecking'):t('retry')));
  return card;
 }
 card.append(h('p',{class:'muted'},ct('cardVersion',{version,pics:application.pics_version??'—',card:application.card_version??'—'})));
 const record=cardStatus?.case||null;
 const reapply=()=>{if(!registrationOpen())return;clearCardPreview();cardDraft=null;forceReapply=true;cardNotice=null;retryUpload=null;render();focusRegistrationSection(root.querySelector('#application-card'));};
 if(record){
  if(record.state==='ready'&&!record.decision){card.append(h('p',{class:'rc-notice ok',role:'status'},ct('cardStatusReady',{version})));const preview=renderCardPreview();if(preview)card.append(preview);}
  else if(record.decision==='approved')card.append(h('p',{class:'rc-notice ok',role:'status'},ct('cardStatusApproved',{version})));
  else if(record.decision==='returned'){
   card.append(h('p',{class:'rc-notice warn',role:'status'},ct('cardStatusReturned',{version,reason:cardReason(record.reason_code)})));
   card.append(h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn',disabled:!registrationOpen(),onclick:reapply},ct('cardReapply'))));
  }else if(record.state==='reserved'&&retryUpload?.ticket&&!cardBusy){
   card.append(h('p',{class:'rc-notice warn',role:'alert'},ct('cardRetryHint')),h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn',onclick:()=>{const retry=retryUpload;if(!retry.ticket&&verifiedCardStatus()&&cardStatus.case===null)retryUpload=null;startUpload(retry.file,retry.ticket)}},ct('cardRetry'))));
  }else{
   card.append(h('p',{class:'rc-notice warn',role:'status'},ct(record.state==='reserved'||record.state==='uploading'?'cardStatusPendingTask':'cardStatusRetired',{version})));
   card.append(h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn',disabled:!registrationOpen(),onclick:reapply},ct('cardReapply'))));
  }
  return card;
 }
 if(!registrationOpen()){card.append(h('p',{class:'rc-notice warn'},t('closedHint')));return card;}
 if(retryUpload&&!cardBusy){
  card.append(h('p',{class:'rc-notice warn',role:'status'},ct('cardRetryHint')));
  card.append(h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn',onclick:()=>{const retry=retryUpload;if(!retry.ticket&&verifiedCardStatus()&&cardStatus.case===null)retryUpload=null;startUpload(retry.file,retry.ticket)}},ct('cardRetry'))));
  return card;
 }
 if(cardBusy){card.append(h('p',{class:'muted',role:'status'},cardNotice?.text||ct('cardBusy')));return card;}
 const draftContext=identityContext();if(!cardDraft||!isCurrentIdentity(cardDraft.context)||cardDraft.version!==version)cardDraft={context:draftContext,version,source:null,prepared:null,consent:false};const draft=cardDraft;
 const consent=h('input',{type:'checkbox',checked:draft.consent});
 const fileInput=h('input',{type:'file',accept:'image/png,image/jpeg,.png,.jpg,.jpeg'});
 let chosen=draft.prepared,serial=0,preparing=false;
 const inline=h('p',{class:'help rc-card-inline'});inline.setAttribute('role','status');inline.hidden=true;
 const upload=h('button',{type:'button',class:'btn',disabled:true},ct('cardUpload',{version}));
 const sync=()=>{upload.disabled=!(consent.checked&&chosen&&!preparing&&canStartUpload());};
 consent.addEventListener('change',()=>{if(cardDraft===draft)draft.consent=consent.checked;sync();});
 fileInput.addEventListener('change',async()=>{
  const mine=++serial;
  inline.hidden=false;inline.textContent='';chosen=null;preparing=false;sync();
  const source=fileInput.files?.[0]||null;if(cardDraft===draft){draft.source=source;draft.prepared=null;}
  if(!source){inline.hidden=true;return;}
  const kind=cardSourceKind(source);
  if(kind==='heic'){inline.textContent=ct('cardErrHeic');fileInput.value='';draft.source=null;return;}
  if(kind==='other'){inline.textContent=ct('cardErrType');fileInput.value='';draft.source=null;return;}
  if(source.size>30*1024*1024){inline.textContent=ct('cardErrSourceTooBig');fileInput.value='';draft.source=null;return;}
  preparing=true;inline.textContent=ct('cardConverting');sync();
  try{
   const prepared=await prepareCardImage(source);
   if(mine!==serial||!fileInput.isConnected)return;
   chosen=prepared;preparing=false;if(cardDraft===draft&&isCurrentIdentity(draft.context))draft.prepared=prepared;
   inline.textContent=ct('cardReady',{kb:Math.max(1,Math.round(prepared.size/1024))});
   sync();
  }catch(error){
   if(mine!==serial||!fileInput.isConnected)return;
   preparing=false;chosen=null;fileInput.value='';if(cardDraft===draft){draft.source=null;draft.prepared=null;}
   inline.textContent=ct(error?.cardCode==='heic'?'cardErrHeic':error?.cardCode==='source'?'cardErrSourceTooBig':error?.cardCode==='size'?'cardErrSize':error?.cardCode==='type'?'cardErrType':'cardErrDecode');
   sync();
  }
 });
 upload.addEventListener('click',()=>{if(!consent.checked||!chosen||preparing)return;startUpload(chosen);});
 const consentRow=checkRow(consent,ct('cardConsent',{pics:application.pics_version??'—',card:application.card_version??'—',version}));
 consentRow.append(h('button',{type:'button',class:'btn ghost rc-pics-open',onclick:()=>openPicsDialog()},ct('cardPicsOpen')));
 card.append(consentRow,fieldWrap(ct('cardFileLabel'),fileInput,ct('cardFileHelp')),h('div',{class:'rc-actions'},upload),inline);
 if(draft.source){try{const transfer=new DataTransfer();transfer.items.add(draft.source);fileInput.files=transfer.files;}catch{/* prepared copy remains in-memory for the same account/version */}if(chosen){inline.hidden=false;inline.textContent=ct('cardReady',{kb:Math.max(1,Math.round(chosen.size/1024))});}else if(fileInput.files?.length)queueMicrotask(()=>{if(fileInput.isConnected)fileInput.dispatchEvent(new Event('change'));});}sync();
 return card;
}

function seasonCard(){
 const state=season;
 const badge=state.archived?t('statusArchived'):state.registration_open===true?t('statusOpen'):state.full?t('statusFull'):t('statusClosed');
 const badgeClass=state.registration_open===true?'ok':state.full?'wait':'';
 return h('section',{class:'card','aria-labelledby':'season-status-title'},
  h('h2',{id:'season-status-title'},t('seasonName'),h('span',{class:'rc-badge '+badgeClass},badge)),
  h('dl',{class:'rc-facts'},
   h('div',{},h('dt',{},t('deadlineLabel')),h('dd',{},fmtDate(state.closes_at))),
   h('div',{},h('dt',{},t('capacityLabel')),h('dd',{},Number.isInteger(state.capacity)?state.capacity+' '+t('capacityUnit'):'—'))),
  h('p',{class:'muted'},state.registration_open===true?t('openHint'):t('closedHint')),
  h('p',{class:'muted'},t('isolationNote')));
}

function signInCard(){
 return h('section',{class:'card',id:'sign-in-card'},
  h('h2',{},t('signInTitle')),
  expired?h('p',{class:'rc-notice warn'},t('loginExpired')):null,
  h('p',{},t('signInBody')),
  h('div',{class:'rc-actions'},h('a',{class:'btn',href:'/login?return=%2Fseason2027%2Fmy-registration'},t('signInAction'))));
}

// Only an explicit typed current-application response enables the new consent path.
// Older deployments omit the additive field. Once seen, a missing/malformed field
// cannot silently fall back to the old write contract within this account session.
function attendanceData(app=application){
 const a=app?.attendance;if(!objectRecord(a)||a.application_version!==app.version||typeof a.attendance_version!=='string'||!a.attendance_version.trim()||typeof a.terms!=='string'||!a.terms.trim()||typeof a.can_apply!=='boolean'||typeof a.can_confirm!=='boolean'||!(a.confirmed_at===null||typeof a.confirmed_at==='string'&&Number.isFinite(Date.parse(a.confirmed_at))))return null;return a;
}
const attendanceText=()=>lang==='en'?{title:'Attendance commitment',check:'I have read and agree to the attendance arrangements above (version: {version}).',submit:'Confirm attendance',saved:'Attendance commitment confirmed.',unavailable:'The current attendance commitment could not be verified. Check the latest status before submitting.',unknown:'Confirmation was not verified. Check saved status before trying again.',checkStatus:'Check saved confirmation',jump:'Review my attendance commitment',done:'You have confirmed the current attendance commitment. No repeat confirmation is needed.',terms:'The binding text below is the current server version (Chinese prevails).',saving:'Confirming…'}:{title:'参赛时间承诺',check:'我已阅读并同意以上参赛时间安排（版本：{version}）。',submit:'确认参赛时间承诺',saved:'参赛时间承诺已确认。',unavailable:'暂时无法核实当前版本参赛时间承诺，请先查询最新状态，再提交。',unknown:'尚未核实确认结果，请先查询已保存状态，再决定是否重新提交。',checkStatus:'查询确认状态',jump:'查看／补确认参赛时间承诺',done:'你已确认当前版本参赛时间承诺，无需重复确认。',terms:'以下为服务端当前版本的正式承诺原文（以中文为准）。',saving:'正在确认…'};
function attendanceTerms(a){return [h('p',{class:'muted'},attendanceText().terms),h('blockquote',{class:'rc-terms'},a.terms)];}
function attendanceJump(){return h('a',{href:'#prereg-attendance',onclick:event=>{const target=document.getElementById('prereg-attendance');if(!target)return;event.preventDefault();focusRegistrationSection(target);}},attendanceText().jump);}
function preregAttendancePanel(){
 if(!attendanceKnown||!['pending','approved'].includes(application?.state)||application.cancelled||season?.archived||review?.state==='accepted')return null;
 const a=attendanceData(),copy=attendanceText(),panel=h('section',{class:'card',id:'prereg-attendance',tabindex:'-1'},h('h3',{},copy.title));
 if(!a){panel.append(h('p',{class:'rc-notice warn',role:'status'},copy.unavailable),h('button',{type:'button',class:'btn ghost',onclick:()=>void checkAttendanceStatus()},copy.checkStatus));return panel;}
 if(a.confirmed_at){panel.append(h('p',{class:'rc-notice ok',role:'status'},copy.done),h('p',{class:'muted'},fmtDate(a.confirmed_at)),h('details',{},h('summary',{},(lang==='en'?'View commitment · ':'查看承诺原文 · ')+a.attendance_version),...attendanceTerms(a)));return panel;}
 panel.append(...attendanceTerms(a));
 if(attendanceIssue){panel.append(h('p',{class:'rc-notice warn',role:'status'},copy.unknown),h('button',{type:'button',class:'btn ghost',disabled:busy,onclick:()=>void checkAttendanceStatus()},copy.checkStatus));return panel;}
 if(!a.can_confirm||!registrationOpen()){panel.append(h('p',{class:'muted'},t('confirmUnavailable')));return panel;}
 const check=h('input',{id:'prereg-attendance-check',type:'checkbox',disabled:busy}),button=h('button',{id:'prereg-attendance-submit',type:'button',class:'btn',disabled:true},copy.submit);
 check.addEventListener('change',()=>button.disabled=busy||!check.checked||!registrationOpen());
 button.addEventListener('click',()=>{if(panel.isConnected&&check.checked&&!button.disabled&&attendanceData()===a)void checkAttendanceStatus(a);});
 panel.append(h('div',{class:'rc-check'},check,h('label',{for:check.id},copy.check.replace('{version}',a.attendance_version))),h('div',{class:'rc-actions'},button));return panel;
}
function paintPreregAttendance(){const old=document.getElementById('prereg-attendance'),next=preregAttendancePanel();if(old&&next)old.replaceWith(next);else if(old)old.remove();else if(next)document.getElementById('registration-stage-1')?.append(next);}
function refreshAttendanceTeam(previous,next){
 if(!sameDraftTeam(previous,lobby?.own)||!sameDraftTeam(next,lobby?.own)||next.membership_id!==previous.membership_id||next.version!==previous.version||next.terms!==previous.terms)return false;
 review=next;const blocks=ownTeamBlocks(lobby,next,registrationOpen());
 for(const id of ['attendance-commitment','team-roster','registration-submit']){const old=document.getElementById(id),replacement=blocks.find(x=>x?.id===id);if(old&&replacement)old.replaceWith(replacement);else if(old&&!replacement)old.remove();else if(replacement)document.getElementById('registration-submit')?.before(replacement);if(id==='team-roster'&&replacement?.classList.contains('rc-final-roster'))document.getElementById('registration-submit')?.before(replacement);}
 refreshRegistrationWizardProgress(root,{application,review,lobby,season,forceReapply,open:registrationOpen(),lang,cardStatus,cardStatusConfirmed:!!verifiedCardStatus()});return true;
}
async function checkAttendanceStatus(consent=null){
 if(busy||!activeSession||!application||consent&&(!consent.can_confirm||!registrationOpen()||attendanceData()!==consent||attendanceIssue))return;
 const ctx=identityContext(),epoch=loadEpoch,version=application.version,prior=review,copy=attendanceText(),panel=document.getElementById('prereg-attendance'),current=()=>isCurrentIdentity(ctx)&&epoch===loadEpoch&&application?.version===version;
 ++attendanceMutationGeneration;busy=true;if(panel){for(const control of panel.querySelectorAll('input,button'))control.disabled=true;const btn=panel.querySelector('#prereg-attendance-submit');if(btn)btn.textContent=copy.saving;}
 let nextReview=null;
 try{
  const value=await rpc('pkc_spring_prereg_attendance_v1',consent?{p_action:'confirm',p_application_version:version,p_attendance_version:consent.attendance_version,p_agree:true}:{p_action:'read',p_application_version:null,p_attendance_version:null,p_agree:false},{noCache:true});if(!current())return;
  const view={...application,attendance:value},valid=attendanceData(view);if(!valid||consent&&(valid.attendance_version!==consent.attendance_version||valid.terms!==consent.terms||!valid.confirmed_at))throw {code:'invalid_response'};
  application=view;attendanceIssue=null;
  if(prior&&sameDraftTeam(prior,lobby?.own)){try{nextReview=await rpc('pkc_spring_review_v2',{}, {noCache:true});if(!current())return;}catch(error){if(error.code==='login_required')throw error;updatePending=true;paintUpdateBanner();}}
 }catch(error){if(!current())return;if(error.code==='login_required'){await handleError(error);return;}attendanceIssue={version,attendanceVersion:attendanceData()?.attendance_version};}
 finally{if(current()){busy=false;if(nextReview&&!refreshAttendanceTeam(prior,nextReview)){updatePending=true;paintUpdateBanner();}paintPreregAttendance();document.getElementById('prereg-attendance')?.focus({preventScroll:true});silentBaseline=currentRegistrationFingerprint();}}
}

function commitmentSummary(){
 return h('div',{class:'rc-notice participation-commitment'},
  h('h3',{},t('commitmentTitle')),
  h('p',{},t('commitmentBody')),
  h('p',{},h('a',{href:'/rules#rule-2.1.4',target:'_blank',rel:'noopener noreferrer'},t('commitmentLink'))));
}

function applicationForm(){
 const app=application,open=registrationOpen();
 const card=h('section',{class:'card',id:'application-card'},h('h2',{},t('appTitle')));
 if(app.state==='returned')card.append(h('p',{class:'rc-notice warn'},t(app.cancelled===true?'cancelledNotice':'returnedNotice')));
 if(!open)card.append(h('p',{class:'rc-notice warn'},t('closedHint')));
 if(!attendanceKnown)card.append(commitmentSummary());
 const form=h('form',{'aria-label':t('appTitle'),novalidate:true});
 const req=()=>h('span',{class:'req','aria-hidden':'true'},' *');
 form.append(h('p',{class:'muted'},t('requiredNote')),h('p',{class:'rc-notice'},t('rankNoGate')));
 const name=h('input',{type:'text',required:true,maxlength:80,autocomplete:'name'});
 const uid=h('input',{type:'text',inputmode:'numeric',required:true,maxlength:10,pattern:'[0-9]{10}',autocomplete:'off'});
 const from=h('input',{type:'date',required:true}),to=h('input',{type:'date',required:true});
 const en=lang==='en',dates=h('p',{role:'status',class:'help'});
 const update=()=>{
  const s=application?.competition_start,e=application?.competition_end;
  dates.textContent=!s||!e||s>e?(en?'Competition dates pending. Coverage cannot be confirmed yet.':'比赛日期待确认，暂无法判断是否覆盖。'):
   s+' – '+e+' (HKT) · '+(!from.value||!to.value?(en?'Enter both study dates':'请填写在校起止日期'):from.value<=s&&to.value>=e?(en?'Dates cover the event. Review pending.':'日期覆盖比赛期，仍须审核。'):(en?'Dates do not cover the event. Contact staff.':'未覆盖比赛期，请联系工作人员。'));
 };
 update();
 for(const input of [from,to])input.addEventListener('input',update);
 const alias=h('input',{type:'text',required:true,maxlength:40});
 const english=h('input',{type:'text',maxlength:40});
 const wechat=h('input',{type:'text',required:true,maxlength:32,pattern:'[a-zA-Z0-9_\\-]{3,32}',autocomplete:'off'});
 const rank=h('input',{type:'text',maxlength:20,autocomplete:'off'});
 const primary=h('select',{required:true},h('option',{value:'',disabled:true,selected:true},t('primaryChoose')),...LANES.map(value=>h('option',{value},laneName(value))));
 const secondary=h('select',{},h('option',{value:''},t('secondaryNone')),...LANES.map(value=>h('option',{value},laneName(value))));
 form.append(h('div',{class:'rc-row'},fieldWrap([t('name'),req()],name),fieldWrap([t('uid'),req()],uid,t('uidHelp'))));
 form.append(h('div',{class:'rc-row'},fieldWrap([t('from'),req()],from),fieldWrap([t('to'),req()],to)),dates);
 form.append(h('div',{class:'rc-row'},fieldWrap([t('alias'),req()],alias),fieldWrap([t('primary'),req()],primary)));
 form.append(fieldWrap([t('wechat'),req()],wechat,t('wechatHelp')));
 const details=h('details',{class:'rc-heroes'},
  h('summary',{},t('recruitProfileTitle')),
  h('div',{class:'rc-row'},fieldWrap(t('englishAlias'),english),fieldWrap(t('secondary'),secondary)),
  fieldWrap(t('rank'),rank,t('rankHelp')),
  h('h3',{},t('heroesLegend')));
 const heroes=[];
 for(let index=0;index<3;index++){
  const heroName=h('input',{type:'text',maxlength:22}),power=h('input',{type:'number',min:0,max:999999,step:1,inputmode:'numeric'});
  heroes.push({name:heroName,power});
  details.append(h('fieldset',{class:'rc-hero'},h('legend',{},t('heroGroup',{n:index+1})),
   h('div',{class:'rc-row'},fieldWrap(t('heroName'),heroName),fieldWrap(t('heroPower'),power))));
 }
 form.append(details);
 const optionalRecruit=typeof app.can_cancel==='boolean'||app.recruitment_profile_enabled===true;
 const peakScore=h('input',{type:'number',min:0,max:9999,step:1,inputmode:'numeric'}),declaration=h('textarea',{rows:3,maxlength:200});
 if(optionalRecruit)details.append(h('div',{class:'rc-sub'},h('p',{class:'muted'},t('recruitProfileHelp')),fieldWrap(t('peakScore'),peakScore),fieldWrap(t('declaration'),declaration,t('declarationHelp'))));
 const pics=h('input',{type:'checkbox',required:true});
 const att=attendanceData(app),attendanceCheck=att?h('input',{id:'prereg-attendance-check',type:'checkbox',required:true,disabled:!open||!att.can_apply}):null;
 const current=consentCurrent(app)&&(!attendanceKnown||!!att?.can_apply);
 const context=identityContext();
 const consentRow=checkRow(pics,en?'I agree to the combined privacy notice and student card use for manual verification (29 December 2026).':'我已阅读并同意合并个人资料收集声明及学生证人工核验用途（2026年12月29日版）。');
 const confirmNotice=()=>openPicsDialog(()=>{if(isCurrentIdentity(context)&&form.isConnected&&application?.version===app.version&&application?.pics_version===app.pics_version&&application?.card_version===app.card_version&&current)pics.checked=true;});
 pics.addEventListener('change',()=>{if(pics.checked){pics.checked=false;confirmNotice();}});
 consentRow.append(h('button',{type:'button',class:'btn ghost rc-pics-open',onclick:()=>current&&open&&!pics.checked?confirmNotice():openPicsDialog()},ct('cardPicsOpen')));
 form.append(consentRow);
 if(attendanceKnown){const box=h('section',{id:'prereg-attendance',class:'rc-sub'},h('h3',{},attendanceText().title));if(att&&attendanceCheck)box.append(...attendanceTerms(att),h('div',{class:'rc-check'},attendanceCheck,h('label',{for:attendanceCheck.id},attendanceText().check.replace('{version}',att.attendance_version))));else box.append(h('p',{class:'rc-notice warn',role:'status'},attendanceText().unavailable));form.append(box);}
 if(!current)form.append(h('p',{class:'rc-notice warn',role:'alert'},en?'Notice version unavailable. Submission is paused.':'声明版本不匹配，暂不能提交。'));
 form.append(h('div',{class:'rc-actions'},h('button',{type:'submit',class:'btn',disabled:!open||busy||!current},t('submitApplication'))));
 // A language toggle is a synchronous same-account view change; preserve
 // editable text only in memory, and never copy the selected student card file.
 const draftControls=[name,uid,from,to,alias,english,wechat,rank,primary,secondary,...heroes.flatMap(hero=>[hero.name,hero.power]),...(optionalRecruit?[peakScore,declaration]:[])];
 form.captureLanguageDraft=()=>({context:identityContext(),version:app.version,picsVersion:app.pics_version,cardVersion:app.card_version,values:draftControls.map(el=>el.value),heroesOpen:details.open,
  pics:pics.checked,attendance:attendanceCheck?.checked,attendanceVersion:att?.attendance_version,attendanceTerms:att?.terms});
 form.restoreLanguageDraft=draft=>{
  if(!isCurrentIdentity(draft.context)||draft.version!==app.version||draft.picsVersion!==app.pics_version||draft.cardVersion!==app.card_version)return;
  draftControls.forEach((el,i)=>{el.value=draft.values[i];});
  details.open=draft.heroesOpen;pics.checked=draft.pics;if(attendanceCheck&&draft.attendanceVersion===att.attendance_version&&draft.attendanceTerms===att.terms)attendanceCheck.checked=!!draft.attendance;
  update();
 };
 const custom=[name,uid,alias,wechat,rank,from,to,...heroes.flatMap(hero=>[hero.name,hero.power]),...(optionalRecruit?[peakScore,declaration]:[])];
 for(const el of custom)el.addEventListener('input',()=>{
  el.setCustomValidity('');
  if(el.hasAttribute('aria-invalid'))el.setAttribute('aria-invalid',String(!el.validity.valid));
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();
  for(const el of custom)el.setCustomValidity('');
  let first=null;
  const fail=(el,message)=>{el.setCustomValidity(message);if(!first)first=el;};
  const heroList=[];
  for(const hero of heroes){
   const heroValue=hero.name.value.trim(),powerValue=hero.power.value.trim();
   if(!heroValue&&powerValue==='')continue;
   if(!heroValue||heroValue.length>22||/\d{8}|[<>@]|[\x00-\x1f\x7f]/.test(heroValue))fail(hero.name,t('errHeroName'));
   const powerNumber=Number(powerValue);
   if(powerValue===''||!Number.isInteger(powerNumber)||powerNumber<0||powerNumber>999999)fail(hero.power,t('errHeroPower'));
   if(heroValue&&powerValue!==''&&!hero.name.validationMessage&&!hero.power.validationMessage)heroList.push({name:heroValue,power:Number(powerValue)});
  }
  if(!/^[A-Za-z][A-Za-z .'-]{1,79}$/.test(name.value.trim()))fail(name,t('errName'));
  if(!/^[0-9]{10}$/.test(uid.value))fail(uid,t('errUid'));
  if(/[0-9]{8}|@|[\x00-\x1f\x7f]/.test(alias.value.trim()))fail(alias,t('errAlias'));
  if(!/^[a-zA-Z0-9_-]{3,32}$/.test(wechat.value))fail(wechat,t('errWechat'));
  const rankValue=rank.value.trim();
  if(rankValue&&!validRecruitmentRank(rankValue))fail(rank,t('errRank'));
  if(from.value&&to.value&&from.value>to.value)fail(to,t('errDates'));
  const peak=optionalRecruit&&peakScore.value.trim()!==''?Number(peakScore.value):null,text=optionalRecruit?declaration.value.trim():'';
  if(optionalRecruit&&(!validPeak(peak)||!validDeclaration(text))){fail(!validPeak(peak)?peakScore:declaration,t('invalidRecruitProfile'));}
  if(details.querySelector(':invalid'))details.open=true;
  first=form.querySelector('input:invalid,select:invalid,textarea:invalid')||first;
  for(const el of custom)el.setAttribute('aria-invalid',el.validationMessage?'true':'false');
  if(first){first.focus();form.reportValidity();return;}
  if(!form.reportValidity()||!current||!pics.checked||attendanceKnown&&(!attendanceCheck?.checked||attendanceData()?.can_apply!==true||attendanceData()?.attendance_version!==att?.attendance_version||attendanceData()?.terms!==att?.terms)||!registrationOpen()||!form.isConnected||!isCurrentIdentity(context)||application?.version!==app.version)return;
  const data={name:name.value.trim(),uid:uid.value,from:from.value,to:to.value,alias:alias.value.trim(),wechat:wechat.value,rank:rankValue,primary:primary.value,secondary:secondary.value,heroes:heroList};
  if(english.value.trim())data.english_alias=english.value.trim();
  perform(async()=>{const result=await rpc(att?'pkc_spring_apply_v3':'pkc_spring_apply_v2',{p_version:app.version,p_data:data,p_pics:app.pics_version,p_card:app.card_version,p_agree_pics:true,p_agree_card:true,...(att?{p_attendance_version:att.attendance_version,p_agree_attendance:true}:{})});if(att&&(!attendanceData(result)?.confirmed_at||result.attendance.attendance_version!==att.attendance_version))throw {code:'invalid_response'};forceReapply=false;cardStatus=null;cardNotice=null;retryUpload=null;
   if(!optionalRecruit||peak===null&&!text)return {recruit:'empty'};
   if(!objectRecord(result)||result.state!=='pending'||!Number.isSafeInteger(result.version)||result.version!==app.version+1)throw {code:'invalid_response'};
   const draft={context,appVersion:result.version,peak,text};pendingRecruitDraft=draft;
   try{await saveRecruitDraft(draft);if(isCurrentIdentity(context)&&pendingRecruitDraft===draft)pendingRecruitDraft=null;return {recruit:'saved'};}
   catch(error){if(error.code==='login_required'||error.code==='stale_context')throw error;return {recruit:'pending'};}
  },result=>result.recruit==='saved'?t('appliedWithRecruitProfile'):result.recruit==='pending'?t('appliedRecruitPending'):t('msgApplied'));
 });
 card.append(form);
 return card;
}

const validPeak=value=>value===null||Number.isSafeInteger(value)&&value>=0&&value<=9999;
const validDeclaration=value=>typeof value==='string'&&[...value].length<=200&&!/[<>@\u0000-\u001f\u007f]|\d{8}/.test(value);
async function saveRecruitDraft(draft){
 assertCurrentIdentity(draft.context);
 let profile;
 try{profile=await readRecruitmentProfile(rpc,draft.appVersion,recruitmentReadContract==='v2'?'v2':null);}
 catch(error){assertCurrentIdentity(draft.context);if(error.recruitmentContract==='v2')recruitmentReadContract='v2';throw error;}
 assertCurrentIdentity(draft.context);recruitmentReadContract=profile.contract;
 if(!profile.enabled||profile.can_edit!==true)throw {code:'recruitment_profile_stale'};
 if(profile.peak_score===draft.peak&&profile.declaration===draft.text)return profile;
 // A freshly submitted application has revision zero. A concurrent v2 edit
 // is not permission to rebase an unsaved initial draft; keep it for review.
 if(profile.contract==='v2'&&profile.revision!==0)throw {code:'recruitment_profile_stale'};
 const values={peak_score:draft.peak,declaration:draft.text,...(profile.contract==='v2'?{rank:profile.rank,heroes:profile.heroes}:{})};
 const payload=recruitmentPayload(profile,values);
 const receipt=await rpc('pkc_spring_recruitment_profile_'+profile.contract,{p_action:'save',p_payload:payload},{noCache:true});
 return recruitmentReceipt(profile,payload,receipt);
}
const pendingDraftForApplication=()=>pendingRecruitDraft&&application&&isCurrentIdentity(pendingRecruitDraft.context)&&pendingRecruitDraft.appVersion===application.version&&!application.cancelled&&!season?.archived&&review?.state!=='accepted'?pendingRecruitDraft:null;
function pendingRecruitPanel(){
 const draft=pendingDraftForApplication();if(!draft)return null;
 const panel=h('section',{class:'card',id:'recruitment-profile'},h('h2',{},t('recruitProfileTitle')),h('p',{class:'rc-notice warn',role:'status'},t('recruitDraftUnsaved')));
 const form=h('form',{'aria-label':t('recruitProfileTitle')});
 const peak=h('input',{type:'number',min:0,max:9999,step:1,inputmode:'numeric',value:draft.peak??''});
 const declaration=h('textarea',{rows:3,maxlength:200,value:draft.text});
 const modern=recruitmentReadContract==='v2';
 const editableModern=()=>recruitProfile?.can_edit===true&&recruitProfile.revision===0&&validRecruitmentRank(recruitProfile.rank)&&validRecruitmentHeroes(recruitProfile.heroes);
 const allowed=()=>pendingDraftForApplication()===draft&&!season.archived&&typeof application.can_cancel==='boolean'&&(!modern||editableModern());
 if(modern){
  if(!editableModern())panel.append(h('p',{class:'rc-notice warn',role:'status'},t('recruitDraftConflict')));
  const saved=h('details',{class:'rc-sub'},h('summary',{},t('recruitSavedPreview')));
  if(recruitProfile?.enabled){
   const value=x=>x===null||x===''?t('recruitProfileNoValue'):String(x);
   saved.append(h('dl',{class:'rc-list'},h('dt',{},t('rank')),h('dd',{},value(recruitProfile.rank)),h('dt',{},t('heroesLegend')),h('dd',{},recruitProfile.heroes.length?recruitProfile.heroes.map(x=>x.name+' · '+x.power).join(' / '):t('recruitProfileNoValue')),h('dt',{},t('peakScore')),h('dd',{},value(recruitProfile.peak_score)),h('dt',{},t('declaration')),h('dd',{},value(recruitProfile.declaration))));
  }else saved.append(h('p',{class:'muted'},t('recruitSavedUnavailable')));
  panel.append(saved);
 }
 const discard=h('button',{class:'btn ghost',type:'button',disabled:busy,onclick:()=>{
  if(busy||!panel.isConnected||pendingDraftForApplication()!==draft||!confirm(t('recruitDiscardConfirm'))||pendingDraftForApplication()!==draft)return;
  pendingRecruitDraft=null;
  const next=recruitProfilePanel();if(next)panel.replaceWith(next);else panel.remove();
  setNotice(t('recruitDiscarded'),'success');
 }},t('recruitDiscard'));
 form.append(fieldWrap(t('peakScore'),peak),fieldWrap(t('declaration'),declaration,t('declarationHelp')),h('div',{class:'rc-actions'},h('button',{class:'btn',type:'submit',disabled:!allowed()||busy},t('saveRecruitProfile')),discard));
 for(const input of [peak,declaration])input.addEventListener('input',()=>{input.setCustomValidity('');const p=peak.value.trim()===''?null:Number(peak.value),text=declaration.value.trim();if(validPeak(p)&&validDeclaration(text)){draft.peak=p;draft.text=text;}});
 form.addEventListener('submit',event=>{event.preventDefault();const p=peak.value.trim()===''?null:Number(peak.value),text=declaration.value.trim();if(!validPeak(p)||!validDeclaration(text)){const el=!validPeak(p)?peak:declaration;el.setCustomValidity(t('invalidRecruitProfile'));el.reportValidity();return;}if(!form.reportValidity()||!form.isConnected||!allowed())return;draft.peak=p;draft.text=text;
  perform(async()=>{const receipt=await saveRecruitDraft(draft);if(pendingRecruitDraft===draft&&isCurrentIdentity(draft.context))pendingRecruitDraft=null;return receipt;},t('recruitProfileSaved'),allowed);
 });
 panel.append(form);return panel;
}
const canEditRecruitProfile=()=>matchesSeasonScope(season,LEGACY_SCOPE)&&!season.archived&&recruitProfile?.can_edit===true&&application?.cancelled!==true&&review?.state!=='accepted';
function recruitProfilePanel(){
 if(pendingDraftForApplication())return pendingRecruitPanel();
 if(!recruitProfile||review?.state==='accepted')return null;
 const profile=recruitProfile,appVersion=application.version,context=identityContext(),extended=profile.contract==='v2';
 const panel=h('section',{class:'card',id:'recruitment-profile'},h('h2',{},t('recruitProfileTitle')));
 if(!canEditRecruitProfile()){
  if(!extended)return null;
  const value=x=>x===null||x===''?t('recruitProfileNoValue'):String(x);
  panel.append(h('p',{class:'rc-notice',role:'status'},t('recruitProfileReadOnly')),
   h('dl',{class:'rc-list'},
    h('dt',{},t('rank')),h('dd',{},value(profile.rank)),
    h('dt',{},t('heroesLegend')),h('dd',{},profile.heroes.length?profile.heroes.map(x=>x.name+' · '+x.power).join(' / '):t('recruitProfileNoValue')),
    h('dt',{},t('peakScore')),h('dd',{},value(profile.peak_score)),
    h('dt',{},t('declaration')),h('dd',{},value(profile.declaration))));
  return panel;
 }
 const form=h('form',{'aria-label':t('recruitProfileTitle'),class:'rc-sub'});
 const score=h('input',{type:'number',min:0,max:9999,step:1,inputmode:'numeric',value:profile.peak_score??''});
 const declaration=h('textarea',{rows:3,maxlength:200,value:profile.declaration});
 const button=h('button',{type:'submit',class:'btn ghost',disabled:busy},t('saveRecruitProfile'));
 form.append(h('p',{class:'muted'},extended?t('recruitProfileGameplayScope'):t('recruitProfileCurrentEditScope')),h('p',{class:'muted'},t('recruitProfileHelp')));
 const controls=[score,declaration],heroes=[];
 let rank=null;
 if(extended){
  if(!validRecruitmentRank(profile.rank)||!validRecruitmentHeroes(profile.heroes))form.append(h('p',{class:'rc-notice warn',role:'status'},t('recruitProfileLegacyCorrection')));
  rank=h('input',{type:'text',maxlength:20,autocomplete:'off',value:profile.rank});controls.push(rank);
  form.append(fieldWrap(t('rank'),rank,t('rankHelp')),h('h3',{},t('heroesLegend')));
  for(let index=0;index<3;index++){
   const value=profile.heroes[index]||{},name=h('input',{type:'text',maxlength:22,value:value.name??''}),power=h('input',{type:'number',min:0,max:999999,step:1,inputmode:'numeric',value:value.power??''});
   heroes.push({name,power});controls.push(name,power);
   form.append(h('fieldset',{class:'rc-hero'},h('legend',{},t('heroGroup',{n:index+1})),h('div',{class:'rc-row'},fieldWrap(t('heroName'),name),fieldWrap(t('heroPower'),power))));
  }
 }
 form.append(fieldWrap(t('peakScore'),score),fieldWrap(t('declaration'),declaration,t('declarationHelp')),h('div',{class:'rc-actions'},button));
 form.captureLanguageDraft=()=>({context,appVersion,contract:profile.contract,revision:profile.revision,values:controls.map(el=>el.value)});
 form.restoreLanguageDraft=draft=>{if(isCurrentIdentity(draft.context)&&draft.appVersion===appVersion&&draft.contract===profile.contract&&draft.revision===profile.revision&&draft.values?.length===controls.length)controls.forEach((el,index)=>el.value=draft.values[index]);};
 for(const input of controls)input.addEventListener('input',()=>input.setCustomValidity(''));
 form.addEventListener('submit',event=>{event.preventDefault();
  const peak=score.value.trim()===''?null:Number(score.value),text=declaration.value.trim();
  const fail=(el,message)=>{el.setCustomValidity(message);el.reportValidity();};
  if(!validPeak(peak)||!validDeclaration(text)){fail(!validPeak(peak)?score:declaration,t('invalidRecruitProfile'));return;}
  const values={peak_score:peak,declaration:text};
  if(extended){
   values.rank=rank.value.trim();values.heroes=[];
   if(!validRecruitmentRank(values.rank)){fail(rank,t('recruitProfileLegacyCorrection'));return;}
   for(const hero of heroes){
    const name=hero.name.value.trim(),raw=hero.power.value.trim();if(!name&&raw==='')continue;
    if(!name||!validRecruitmentHeroes([{name,power:0}])){fail(hero.name,t('errHeroName')+' '+t('recruitProfileLegacyCorrection'));return;}
    if(raw===''||!validRecruitmentHeroes([{name,power:Number(raw)}])){fail(hero.power,t('errHeroPower'));return;}
    values.heroes.push({name,power:Number(raw)});
   }
  }
  if(!form.reportValidity()||!form.isConnected||!isCurrentIdentity(context)||application.version!==appVersion||recruitProfile?.revision!==profile.revision||recruitProfile?.contract!==profile.contract)return;
  const payload=recruitmentPayload(profile,values);
  perform(async()=>{const result=await rpc('pkc_spring_recruitment_profile_'+profile.contract,{p_action:'save',p_payload:payload},{noCache:true});return extended?recruitmentReceipt(profile,payload,result):result;},t('recruitProfileSaved'),canEditRecruitProfile);
 });
 panel.append(form);return panel;
}
const canWithdrawApplication=()=>matchesSeasonScope(season,LEGACY_SCOPE)&&!season.archived&&application?.can_cancel===true&&application.cancelled!==true&&review?.state!=='accepted'&&typeof application.cancel_leaves_team==='boolean'&&(application.cancel_leaves_team===true?typeof application.cancel_membership==='string'&&application.cancel_membership.length>0:application.cancel_membership===null&&!lobby?.own);
function cancellationPanel(){
 if(!application||application.cancelled===true||application.state==='not_started'||review?.state==='accepted'||season.archived)return null;
 if(application.can_cancel!==true&&typeof application.cancel_block!=='string')return null;
 const appVersion=application.version,membership=application.cancel_membership,leavesTeam=application.cancel_leaves_team,context=identityContext();
 const panel=h('section',{class:'card',id:'withdraw-preregistration'},h('h2',{},t('cancelTitle')),h('p',{class:'muted'},t('cancelHelp')));
 if(application.cancel_block==='captain_has_team')panel.append(h('p',{class:'rc-notice warn'},t('cancelTeamHelp')));if(leavesTeam===true)panel.append(h('p',{class:'rc-notice warn'},t('cancelLeavesTeam')));
 if(!canWithdrawApplication())return panel;
 const button=h('button',{type:'button',class:'btn ghost',disabled:busy,onclick:()=>{
  if(!isCurrentIdentity(context)||application.version!==appVersion||application.cancel_membership!==membership||application.cancel_leaves_team!==leavesTeam||!canWithdrawApplication()||!button.isConnected)return;
  if(!confirm(t(leavesTeam?'cancelConfirmWithTeam':'cancelConfirm')))return;
  if(!isCurrentIdentity(context)||application.version!==appVersion||application.cancel_membership!==membership||application.cancel_leaves_team!==leavesTeam||!canWithdrawApplication())return;
  perform(async()=>{const receipt=await rpc('pkc_spring_cancel_prereg_v1',{p_version:appVersion,p_confirm:true,p_membership:membership},{noCache:true});if(!objectRecord(receipt)||receipt.cancelled!==true||receipt.state!=='returned'||!Number.isSafeInteger(receipt.version)||receipt.version!==appVersion)throw {code:'invalid_response'};cardNotice=null;retryUpload=null;forceReapply=false;pendingRecruitDraft=null;recruitProfile=null;lobby=null;review=null;teamContacts=null;weeklyAvailability.reset();application={...application,...receipt};return receipt;},t('cancelSuccess'),canWithdrawApplication);
 }},t('cancelButton'));
 panel.append(h('div',{class:'rc-actions'},button));return panel;
}
function pendingCard(){
 const record=cardStatus?.case,verified=Boolean(verifiedCardStatus());
 // Only the current, confirmed card receipt controls this pending-app summary.
 // Card approval is not final eligibility; an unavailable/stale receipt must not
 // be shown as confirmed approval or returned, nor prompt a replacement upload.
 const cardApproved=verified&&record?.decision==='approved';
 const underReview=verified&&record?.state==='ready'&&!record.decision;
 const returned=verified&&record?.decision==='returned',noCard=verified&&record===null;
 const [title,body]=!verified?['pendingUnavailableTitle','pendingUnavailableHint']:cardApproved?['pendingCardApprovedTitle','pendingCardApprovedHint']:returned?['pendingReturnedTitle','pendingReturnedHint']:underReview?['pendingTitle','pendingBody']:noCard?['pendingUploadTitle','pendingUploadHint']:['pendingTaskTitle','pendingTaskHint'];
 return h('section',{class:'card rc-review-progress'+(returned?' is-returned':''),id:'pending-card','aria-labelledby':'pending-progress-title'},
  h('h2',{id:'pending-progress-title'},t(title)),h('p',{},t(body)),underReview||cardApproved?h('p',{class:'muted'},t('pendingNext')):null,
  cardApproved?h('div',{class:'rc-actions'},h('button',{class:'btn ghost',type:'button',disabled:loading||busy||cardBusy||cardStatusChecking,onclick:()=>explicitRefresh()},t('pendingQualificationRefresh'))):null);
}

function teamContactsPanel(){
 if(!teamContacts?.members?.length||season?.archived||terminalTeam())return null;
 const panel=h('div',{class:'rc-sub',id:'team-contacts'},h('h3',{},t('teamContactsTitle')));
 if(teamContacts.role==='captain')panel.append(h('p',{class:'rc-notice warn rc-team-contact-reminder'},t('teamContactReminder')));
 const list=h('ul',{class:'rc-list'});
 for(const member of teamContacts.members){
  const heroes=Array.isArray(member.heroes)?member.heroes.filter(hero=>objectRecord(hero)&&typeof hero.name==='string'&&(typeof hero.power==='number'||typeof hero.power==='string')).map(hero=>hero.name+' '+hero.power).join(lang==='en'?', ':'、'):'';
  const line=(label,value)=>h('div',{},h('strong',{},t(label)+': '),value||'—');
  list.append(h('li',{},h('div',{class:'rc-item'},h('strong',{},member.alias),' ',h('span',{class:'rc-badge'},t(member.role==='captain'?'roleCaptain':'roleMember')),
   line('wechat',typeof member.contact==='string'?member.contact:''),line('teamContactPrimary',typeof member.primary==='string'?laneName(member.primary):''),line('teamContactSecondary',typeof member.secondary==='string'?laneName(member.secondary):''),
   typeof member.rank==='string'&&member.rank?line('teamContactRank',rankName(member.rank)):null,line('teamContactHeroes',heroes))));
 }
 panel.append(list);return panel;
}
function terminalTeam(){return review?.state==='accepted'&&['withdrawn','disqualified'].includes(review.team_status);}
// Keep only the terminal receipt for this signed-in identity in memory.
// A failed season/application fetch must not discard the minimum revision.
function rememberTerminalReceipt(){
 if(!terminalTeam()||!season?.id||!activeSession||application?.state!=='approved')return;
 const {state,slot,accepted_at,team_status,team_status_revision,team_name}=review;
 closedReceipt={context:identityContext(),version:application.version,seasonId:season.id,
  review:{state,slot,accepted_at,team_status,team_status_revision,team_name}};
}
function sameDraftTeam(rev,own){
 return !!own?.team&&own.team===rev?.team_id&&['captain','member'].includes(rev.role)&&own.captain===(rev.role==='captain');
}
function teamServicesAllowed(){
 return review?.state==='accepted'?!terminalTeam():sameDraftTeam(review,lobby?.own);
}
function acceptedCard(){
 const unresolved=!terminalTeam()&&!validReceipt(review);
 return h('section',{class:'card',id:'accepted-card'},
  h('h2',{},unresolved?(lang==='en'?'Registration record':'报名记录'):terminalTeam()?(lang==='en'?'Registration history':'历史报名记录'):t('acceptedTitle')),
  unresolved?h('p',{class:'rc-notice warn'},lang==='en'?'Receipt needs verification. Refresh the page to check your registration.':'回执信息不完整，请刷新页面核对报名结果。'):
  h('p',{class:terminalTeam()?'rc-notice warn':'rc-notice ok'},terminalTeam()?(lang==='en'?(review.team_status==='withdrawn'?'This team has officially withdrawn.':'This team has been officially disqualified.')+' Your registration receipt remains on record; team services are closed. Contact the organizers if you believe this decision is incorrect.':(review.team_status==='withdrawn'?'本队已正式退赛。':'本队已正式取消参赛资格。')+' 原报名记录保留，本队参赛功能已关闭。如对决定有异议，请联系组委会。'):t('acceptedNote')),
  h('dl',{class:'rc-facts'},
   h('div',{},h('dt',{},t('acceptedTeam')),h('dd',{},review.team_name||'—')),
   h('div',{},h('dt',{},t('acceptedSlot')),h('dd',{},String(review.slot??'—'))),
   h('div',{},h('dt',{},t('acceptedAt')),h('dd',{},fmtDate(review.accepted_at)))),teamContactsPanel());
}

function teamView(){
 if(review?.state==='accepted')return acceptedCard();
 const wrap=h('section',{class:'card',id:'team-card'},h('h2',{},t('teamTitle')));
 const open=registrationOpen();
 if(!open)wrap.append(h('p',{class:'rc-notice warn',id:'registration-closed-indicator'},t('closedTeamHint')));
 if(!review||!lobby){
  wrap.append(h('p',{},t('errGeneric')),h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn',onclick:()=>explicitRefresh()},t('retry'))));
  return wrap;
 }
 if(lobby?.own){
  const own=lobby.own;
  if(!sameDraftTeam(review,own)){
   wrap.append(h('p',{class:'rc-notice warn'},lang==='en'?'Team details changed. Reload to check your role.':'队伍资料有变化，请重新读取并核对身份。'),
    h('button',{type:'button',class:'btn ghost',onclick:explicitRefresh},t('retry')));
   return wrap;
  }
  append(wrap,ownTeamBlocks(lobby,review,open));return wrap;
 }
 const create=createTeamBlock(open),directory=availableTeamsBlock(lobby,open);
 append(wrap,open&&lobby.teams?.length?[directory,create]:[create,directory]);
 return wrap;
}

function teamManagementPanel(own,reviewData,open){
 // The server supplies opaque CAS capabilities only for current eligible teammates.
 // Do not render identifiers or derive permissions from the public roster/contact list.
 if(!open||!own?.team||own.team!==reviewData?.team_id||!Number.isSafeInteger(own.revision)||typeof own.management_revision!=='string'||!own.management_revision)return null;
 const captain=own.captain===true&&reviewData.role==='captain';
 const member=own.captain===false&&reviewData.role==='member';
 const transfer=own.management_transfer;
 const incoming=member&&transfer?.status==='pending'&&transfer.direction==='incoming'&&typeof transfer.request==='string'&&typeof transfer.alias==='string';
 const outgoing=captain&&transfer?.status==='pending'&&transfer.direction==='outgoing'&&typeof transfer.request==='string'&&typeof transfer.alias==='string';
 if(!captain&&!incoming)return null;
 const panel=h('div',{class:'rc-sub',id:'team-management'},h('h3',{},t('manageMembersTitle')));
 const act=(key,confirmKey,success,payload,name)=>h('button',{type:'button',class:key==='transferAccept'?'btn':'btn ghost',disabled:busy,'aria-label':name?t(key)+' '+name:t(key),onclick:()=>{
  if(confirm(t(confirmKey,name?{name}:undefined)))perform(()=>rpc('pkc_spring_team_action_v2',{p_action:payload.action,p_payload:{team:own.team,revision:own.revision,roster_revision:own.management_revision,...payload.value,confirm:true}}),t(success));
 }},t(key));
 if(captain){
  panel.append(h('p',{class:'muted'},t('manageMembersHelp')));
  if(Array.isArray(own.management_members)&&own.management_members.length<=5&&own.management_members.length){
   const list=h('ul',{class:'rc-list'});
   for(const m of own.management_members){
    if(!m||m.role!=='member'||typeof m.alias!=='string'||typeof m.membership_id!=='string'||m.membership_id===reviewData.membership_id)continue;
    const remove=act('removeMember','removeMemberConfirm','removeMemberSuccess',{action:'remove',value:{membership_id:m.membership_id}},m.alias);
    const offer=act('transferOffer','transferOfferConfirm','transferOffered',{action:'transfer_offer',value:{membership_id:m.membership_id}},m.alias);
    if(outgoing||m.can_transfer===false){offer.disabled=true;if(m.can_transfer===false)offer.title=t('transferUnavailable');}
    list.append(h('li',{},h('span',{class:'rc-item'},m.alias),h('div',{class:'rc-actions'},remove,offer)));
   }
   if(list.childElementCount)panel.append(list);
  }
 }
 if(outgoing){
  panel.append(h('p',{class:'rc-notice warn'},t('transferOutgoing',{name:transfer.alias})),h('div',{class:'rc-actions'},act('transferCancel','transferCancelConfirm','transferCancelled',{action:'transfer_cancel',value:{request:transfer.request}})));
 }
 if(incoming){
  panel.append(h('p',{class:'rc-notice warn'},t('transferIncoming',{name:transfer.alias})),h('div',{class:'rc-actions'},act('transferAccept','transferAcceptConfirm','transferAccepted',{action:'transfer_accept',value:{request:transfer.request}}),act('transferDecline','transferDeclineConfirm','transferDeclined',{action:'transfer_decline',value:{request:transfer.request}})));
 }
 return panel;
}
function freePlayersBlock(own,reviewData,lobbyData,open,selected=''){
  const freePlayers=h('div',{class:'rc-sub',id:'recruitment-directory'},h('h3',{},t('freeTitle')));
  const filter=h('select',{},h('option',{value:''},t('allLanes')),...LANES.map(value=>h('option',{value},laneName(value))));
  const freeList=h('ul',{class:'rc-list'});
  const available=open&&own.captain===true&&reviewData?.role==='captain'&&reviewData?.state!=='accepted'&&!season?.archived?(lobbyData.free_players||[]):[];
  const draw=()=>{
   freeList.replaceChildren();
   const items=available.filter(player=>!filter.value||player.primary===filter.value);
   if(!items.length){freeList.append(h('li',{},h('span',{class:'rc-item muted'},t('noFreePlayers'))));return;}
   for(const player of items){
    const meta=[rankName(player.rank||''),laneName(player.primary||''),player.secondary?laneName(player.secondary):null,
     Array.isArray(player.heroes)?player.heroes.map(hero=>hero.name+' '+hero.power).join('、'):null,
     typeof player.contact==='string'&&player.contact?t('wechat')+' '+player.contact:null,validPeak(player.peak_score)&&player.peak_score!==null?t('peakScore')+': '+player.peak_score:null].filter(Boolean).join(' · ');
    freeList.append(h('li',{},h('span',{class:'rc-item'},h('strong',{},player.alias),h('br'),meta,validDeclaration(player.declaration)&&player.declaration?h('p',{class:'rc-declaration'},t('declaration')+': '+player.declaration):null)));
   }
  };
  if(LANES.includes(selected))filter.value=selected;
  filter.addEventListener('change',draw);
  draw();
  freePlayers.append(fieldWrap(t('filterLabel'),filter),freeList);
  return freePlayers;
}
function captainRosterPanel(reviewData,info){
 const remaining=info.total-info.confirmed;
 const progress=lang==='en'?info.confirmed+'/'+info.total+' confirmed'+(remaining?' · '+remaining+' pending':''):
  info.confirmed+'/'+info.total+' 已确认'+(remaining?' · '+remaining+' 人待确认':'');
 const list=h('ul',{class:'rc-list'});
 for(const member of reviewData.members){
  list.append(h('li',{},h('span',{class:'rc-item'},member.alias,member.self?h('span',{class:'rc-tag-self'},t('rosterSelf')):null),
   h('span',{class:'rc-badge '+(member.confirmed?'ok':'wait')},member.confirmed?t('confirmedTag'):t('pendingConfirmTag'))));
 }
 return h('section',{id:'team-roster','aria-labelledby':'roster-heading'},
  h('div',{class:'rc-roster-head'},h('h3',{id:'roster-heading'},t('rosterTitle')),h('span',{class:'rc-roster-progress'},progress)),
  list,h('p',{class:'muted'},t('rosterCount',{count:info.total})));
}

function ownTeamBlocks(lobbyData,reviewData,open){
 const blocks=[];
 const own=lobbyData.own,captain=reviewData.role==='captain'&&own.captain===true;
 const info=verifiedCaptainRoster(own,reviewData);
 const roster=info?captainRosterPanel(reviewData,info):null;
 blocks.push(h('div',{class:'rc-team-head'},h('h3',{},own.name,h('span',{class:'rc-badge'},captain?t('roleCaptain'):t('roleMember')))));
 if(roster&&!info.ready)blocks.push(roster);
 else if(!captain)blocks.push(h('p',{class:'muted'},t('rosterMemberHint')));
 blocks.push(teamContactsPanel(),teamManagementPanel(own,reviewData,open));

 if(reviewData.version){
  const attendance=h('div',{id:'attendance-commitment',class:'rc-sub participation-commitment'},h('h3',{},t('confirmTitle')));
  const hasTerms=typeof reviewData.terms==='string'&&reviewData.terms.trim().length>0;
  const terms=hasTerms?[h('p',{class:'muted'},t('termsBinding')),h('blockquote',{class:'rc-terms'},reviewData.terms)]:[];
  if(attendanceKnown){attendance.append(reviewData.confirmed_at?h('p',{class:'rc-notice ok'},attendanceText().done):h('p',{class:'muted'},attendanceJump()));if(!reviewData.confirmed_at)attendance.append(h('p',{class:'muted'},lang==='en'?'You may continue team formation. Complete your personal confirmation before final registration.':'可以继续组队；正式报名前补确认自己的参赛时间即可。'));}
  else if(reviewData.confirmed_at){
   attendance.append(h('p',{},h('span',{class:'rc-badge ok'},t('confirmedAt'))),h('p',{class:'muted'},fmtDate(reviewData.confirmed_at)));
   if(hasTerms)attendance.append(h('details',{class:'rc-confirmed-terms'},
    h('summary',{},(lang==='en'?'View commitment · ':'查看承诺原文 · ')+reviewData.version),...terms));
  }else{
   attendance.append(...terms);
   if(canConfirmAttendance(reviewData)){
    const check=h('input',{type:'checkbox',disabled:!open||busy});
    const button=h('button',{type:'button',class:'btn',disabled:true,onclick:()=>{
     if(!registrationOpen()||check.disabled||!check.checked||!check.isConnected||review!==reviewData)return;
     perform(()=>rpc('pkc_spring_confirm_v2',{p_membership:reviewData.membership_id,p_version:reviewData.version,p_agree:true}),t('msgConfirmed'));
    }},t('confirmButton'));
    check.addEventListener('change',()=>{button.disabled=!open||!registrationOpen()||busy||!check.checked;});
    attendance.append(checkRow(check,t('confirmCheck',{version:reviewData.version})),h('div',{class:'rc-actions'},button));
   }else attendance.append(h('p',{class:'muted'},t('confirmUnavailable')));
  }
  blocks.push(attendance);
 }

 if(captain){
  const rosterSize=info?.total??null;
  const recruitmentAvailable=rosterSize!==null&&rosterSize<6;
  const recruit=h('div',{class:'rc-sub'},h('h3',{},t('recruitTitle')),h('p',{class:'muted'},t('recruitHelp')));
  const lanesField=h('fieldset',{class:'rc-lanes'},h('legend',{},t('lanesLabel')));
  const boxes=LANES.map(lane=>{
   const box=h('input',{type:'checkbox',checked:Array.isArray(own.lanes)&&own.lanes.includes(lane),disabled:!open||busy||!recruitmentAvailable});
   box.value=lane;
   const id='rc-lane-'+(++seq);
   box.id=id;
   lanesField.append(h('label',{for:id},box,laneName(lane)));
   return box;
  });
  const save=h('button',{type:'button',class:'btn ghost',disabled:!open||busy||!recruitmentAvailable,onclick:()=>perform(()=>rpc('pkc_spring_team_action_v2',{p_action:'recruit',p_payload:{team:own.team||reviewData?.team_id,revision:own.revision,lanes:boxes.filter(box=>box.checked).map(box=>box.value)}}),t('msgRecruit'))},t('recruitSave'));
  if(!recruitmentAvailable)recruit.append(h('p',{class:'rc-notice warn',role:'status'},t(rosterSize===6?'rosterFullRecruitment':'rosterUnknownRecruitment')));
  recruit.append(lanesField,h('div',{class:'rc-actions'},save));


  const requests=h('div',{class:'rc-sub',id:'join-requests'},h('h3',{},t('requestsTitle')));
  const pending=open?(lobbyData.requests||[]):[];
  if(!pending.length)requests.append(h('p',{class:'muted'},t('noRequests')));
  else{
   const list=h('ul',{class:'rc-list'});
   for(const request of pending)list.append(h('li',{},h('span',{class:'rc-item'},request.alias),
    h('button',{type:'button',class:'btn',disabled:!open||busy||!recruitmentAvailable,onclick:()=>perform(()=>rpc('pkc_spring_team_action_v2',{p_action:'accept',p_payload:{request:request.request}}),t('msgAccepted'))},t('accept')+' '+request.alias)));
   requests.append(list);
  }
  const directory=freePlayersBlock(own,reviewData,lobbyData,open);
  if(rosterSize===6&&!pending.length){
   // Keep the original controls available for reference without obscuring
   // confirmation. A pending join request always stays visible.
   const summary=lang==='en'?'Team full · View recruitment':'人数已满 · 查看招募设置';
   blocks.push(h('details',{class:'rc-full-recruitment'},h('summary',{},summary),recruit,requests,directory));
  }else blocks.push(...(pending.length?[requests,recruit]:[recruit,requests]),directory);

  const submit=h('div',{id:'registration-submit',class:'rc-sub participation-commitment'},h('h3',{},t('submitTitle')),h('p',{},t('submitHelp')));
  if(info?.ready){
   // Move the only copy of the roster next to final submission.
   roster.classList.add('rc-final-roster');
   blocks.push(roster);
   const check=h('input',{type:'checkbox',disabled:!open||busy});
   const button=h('button',{type:'button',class:'btn',disabled:true,onclick:()=>{
    if(!registrationOpen()||check.disabled||!check.checked||!check.isConnected||review!==reviewData||!verifiedCaptainRoster(lobby?.own,review)?.ready)return;
    perform(()=>rpc('pkc_spring_submit_v2',{p_team:reviewData.team_id,p_revision:reviewData.revision,p_confirm:true}),slot=>t('msgSubmitted',{slot}));
   }},t('submitButton'));
   check.addEventListener('change',()=>{button.disabled=!open||!registrationOpen()||busy||!check.checked;});
   submit.append(checkRow(check,t('submitCheck')),h('div',{class:'rc-actions'},button));
  }else{
   submit.append(h('p',{class:'muted'},t('submitDisabledHint')));
   if(!info||reviewData.state==='ready')submit.append(h('button',{type:'button',class:'btn ghost',onclick:explicitRefresh},t('retry')));
  }
  blocks.push(submit);
  if(own.captain===true && reviewData?.role==='captain' && own.team && own.team===reviewData.team_id && Number.isInteger(own.revision) && typeof own.disband_revision==='string' && own.disband_revision){
   const disband=h('div',{class:'rc-sub'},h('h3',{},t('disbandTitle')),h('p',{class:'muted'},t('disbandHelp')));
   const button=h('button',{type:'button',class:'btn ghost',disabled:!open||busy,onclick:()=>{
    if(confirm(t('disbandConfirm',{name:own.name})))perform(()=>rpc('pkc_spring_team_action_v2',{p_action:'disband',p_payload:{team:own.team,revision:own.revision,roster_revision:own.disband_revision,confirm:true}}),t('msgDisbanded'));
   }},t('disbandTeam'));
   disband.append(h('div',{class:'rc-actions'},button));
   blocks.push(disband);
  }
 }

 if(!captain){
  blocks.push(h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn ghost',disabled:!open||busy,onclick:()=>{
   if(confirm(t('leaveConfirm')))perform(()=>rpc('pkc_spring_team_action_v2',{p_action:'leave',p_payload:{team:own.team||reviewData?.team_id,membership_id:reviewData?.membership_id}}),t('msgLeft'));
  }},t('leaveTeam'))));
 }

 const others=lobbyData.teams||[];
 const otherTeams=h('details',{class:'rc-sub rc-other-teams'},h('summary',{},t('otherTeamsTitle')+' ('+others.length+')'));
 if(!others.length)otherTeams.append(h('p',{class:'muted'},t('noOther')));
 else otherTeams.append(h('ul',{class:'rc-list'},...others.map(team=>h('li',{},h('span',{class:'rc-item'},team.name)))));
 blocks.push(otherTeams);
 return blocks;
}

function createTeamBlock(open){
 const form=h('form',{class:'rc-sub',id:'create-team','aria-label':t('createTeamTitle')});
 const name=h('input',{type:'text',required:true,maxlength:40});
 name.addEventListener('input',()=>name.setCustomValidity(''));
 form.append(h('h3',{},t('createTeamTitle')),fieldWrap(t('teamName'),name,t('teamNameHelp')),
  h('div',{class:'rc-actions'},h('button',{type:'submit',class:'btn',disabled:!open||busy},t('createTeam'))));
 form.addEventListener('submit',event=>{
  event.preventDefault();
  name.setCustomValidity('');
  const value=name.value.trim();
  if(value.length<1||value.length>40||/\d{8}|@|[\x00-\x1f\x7f]/.test(value)){name.setCustomValidity(t('errTeamName'));name.reportValidity();return;}
  if(!form.reportValidity())return;
  perform(()=>rpc('pkc_spring_team_action_v2',{p_action:'create',p_payload:{name:value}}),t('msgCreated'));
 });
 return form;
}

function joinTeamKey(team){
 return typeof team?.team==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(team.team)&&Number.isSafeInteger(team.revision)&&team.revision>=0?team.team:null;
}
function joinProjection(value){
 return objectRecord(value)&&Object.hasOwn(value,'own')&&(value.own===null||objectRecord(value.own))&&['teams','requests','free_players'].every(k=>Array.isArray(value[k]));
}
function paintJoinDirectory(){
 const current=root?.querySelector('#join-team-directory');
 if(current&&lobby&&!lobby.own){
  const input=current.querySelector('input[type=search]');
  const selection=input&&input===document.activeElement?[input.selectionStart,input.selectionEnd]:null;
  const next=availableTeamsBlock(lobby,registrationOpen(),input?.value);
  current.replaceWith(next);
  const restored=next.querySelector('input[type=search]');
  if(selection&&restored){restored.focus({preventScroll:true});restored.setSelectionRange(...selection);}
  refreshRegistrationWizardProgress(root,{application,review,lobby,season,forceReapply,open:registrationOpen(),lang,cardStatus,cardStatusConfirmed:!!verifiedCardStatus()});}
}
function joinFeedbackFor(team){
 const key=joinTeamKey(team),local=key?joinFeedback.get(key):null;
 if(local?.kind==='sending'||local?.kind==='checking')return local;
 if(team.request_pending===true)return {kind:'sent',revision:team.revision};
 if(local?.kind==='sent'&&(local.revision!==team.revision||team.request_pending===false))return null;
 return local||null;
}
async function refreshJoinStatus(key,revision,error){
 const context=identityContext(),epoch=loadEpoch;
 if(epoch!==loadEpoch||!isCurrentIdentity(context)||!activeSession)return;
 try{
  const data=await rpc('pkc_spring_lobby_v2',{}, {noCache:true});
  if(epoch!==loadEpoch||!isCurrentIdentity(context))return;
  if(!joinProjection(data))throw {code:'invalid_response'};
  lobby=data;
  if(data.own){joinFeedback.delete(key);busy=false;await load({keepNotice:true});return;}
  const current=data.teams.find(team=>joinTeamKey(team)===key);
  if(current?.request_pending===true)joinFeedback.set(key,{kind:'sent',revision:current.revision});
  else if(error?.code==='network'||error?.code==='invalid_response'){
   // Old deployments cannot tell whether the write committed. Never retry the write automatically.
   if(current?.request_pending===false)joinFeedback.set(key,{kind:'error',revision:current.revision,error});
   else joinFeedback.set(key,{kind:'uncertain',revision});
  }else if(error)joinFeedback.set(key,{kind:'error',revision,error});
  else joinFeedback.delete(key);
  if(!current)joinDirectoryNotice=joinFeedback.get(key)?.kind==='uncertain'?{kind:'missing'}:{kind:'error',error:error||{code:'team_unavailable'}};
 }catch(e){
  if(epoch!==loadEpoch||!isCurrentIdentity(context))return;
  if(e.code==='login_required'){await handleError(e);return;}
  joinFeedback.set(key,{kind:'uncertain',revision});
 }
}
async function requestJoinTeam(team){
 const key=joinTeamKey(team),revision=team.revision,context=identityContext(),epoch=loadEpoch;
 if(!key||!activeSession||!registrationOpen()||lobby?.own){joinDirectoryNotice={kind:'blocked'};paintJoinDirectory();return;}
 if(busy||['sent','sending','checking','uncertain'].includes(joinFeedbackFor(team)?.kind))return;
 busy=true;joinDirectoryNotice=null;joinFeedback.set(key,{kind:'sending',revision});paintJoinDirectory();
 try{
  const data=await rpc('pkc_spring_team_action_v2',{p_action:'request',p_payload:{team:key,revision}});
  if(epoch!==loadEpoch||!isCurrentIdentity(context))return;
  if(!joinProjection(data))throw {code:'invalid_response'};
  // The mutation returns the authoritative lobby. No full-page refresh or jump.
  lobby=data;
  if(data.own){joinFeedback.delete(key);busy=false;await load({keepNotice:true});return;}
  const returned=data.teams.find(row=>joinTeamKey(row)===key);
  if(returned?.request_pending===false){
   joinFeedback.set(key,{kind:'error',revision,error:{code:'team_unavailable'}});
  }else joinFeedback.set(key,{kind:'sent',revision:returned?.revision??revision});
  if(!returned)joinDirectoryNotice={kind:'sent'};
 }catch(error){
  if(epoch!==loadEpoch||!isCurrentIdentity(context))return;
  if(error.code==='login_required'){await handleError(error);return;}
  if(['network','invalid_response'].includes(error.code)||REFRESH_CODES.includes(error.code)){
   joinFeedback.set(key,{kind:'checking',revision});paintJoinDirectory();await refreshJoinStatus(key,revision,error);
  }else joinFeedback.set(key,{kind:'error',revision,error});
 }finally{
  if(epoch===loadEpoch&&isCurrentIdentity(context)){busy=false;paintJoinDirectory();}
 }
}
async function checkJoinTeam(team){
 if(busy||!activeSession)return;const key=joinTeamKey(team),context=identityContext(),epoch=loadEpoch;if(!key)return;
 busy=true;joinFeedback.set(key,{kind:'checking',revision:team.revision});paintJoinDirectory();
 try{await refreshJoinStatus(key,team.revision,{code:'network'});}finally{if(epoch===loadEpoch&&isCurrentIdentity(context)){busy=false;paintJoinDirectory();}}
}
function joinStatusMessage(feedback){
 if(feedback?.kind==='missing')return lang==='en'?'The team is no longer listed. Your request is unconfirmed. Refresh to check before applying again.':'队伍已不在招募列表中，申请结果待核实。请刷新查看，暂勿重复申请。';
 if(feedback?.kind==='sent')return t('joinPendingHint');
 if(feedback?.kind==='sending')return t('joinSending');
 if(feedback?.kind==='checking')return t('joinChecking');
 if(feedback?.kind==='uncertain')return t('joinUncertain');
 if(feedback?.kind==='blocked')return t('joinBlocked');
 if(feedback?.kind==='error')return t('joinFailed',{reason:errorText(feedback.error)});
 return '';
}
// Search only the current authorised projection. No query in URLs, storage or RPCs.
function teamSearch(block,rows,query){
 const en=lang==='en',label=en?'Search by team or lane':'搜索队名或分路';
 const input=h('input',{type:'search',maxlength:60,autocomplete:'off',placeholder:label,'aria-label':label,value:query});
 const count=h('span',{class:'muted',role:'status'});
 const clear=h('button',{type:'button',class:'btn ghost',onclick:()=>{input.value='';filter();input.focus();}},en?'Clear filter':'清除筛选');
 function filter(){
  const term=input.value.trim().toLowerCase();
  let matches=0,extra=0;
  for(const {row,terms,pinned} of rows){
   const match=terms.some(text=>text.includes(term));
   row.hidden=!match&&!pinned;
   if(match)matches++;else if(pinned)extra++;
  }
  clear.hidden=!input.value;
  count.textContent=!term?'':(en?(matches?matches+' matching teams':'No matching teams'):(matches?'匹配 '+matches+' 支队伍':'没有匹配的队伍'))+
    (extra?(en?' · Requests needing attention also shown':' · 已保留需处理的申请'):'');
 }
 input.addEventListener('input',filter);
 block.querySelector('.rc-team-heading').append(h('div',{class:'rc-team-search'},input,clear));
 block.append(count);
 filter();
}
function availableTeamsBlock(lobbyData,open,query=''){
 const teams=lobbyData?.teams||[];
 const block=h('div',{class:'rc-sub',id:'join-team-directory'},h('h3',{},t('teamsAvailableTitle')));
 if(joinDirectoryNotice)block.append(h('p',{class:'rc-notice',role:joinDirectoryNotice.kind==='sent'?'status':'alert'},joinStatusMessage(joinDirectoryNotice)));
 if(!teams.length){block.append(h('p',{class:'muted'},t('noTeams')));return block;}
 if(open){
  const title=block.querySelector('h3'),head=h('div',{class:'rc-team-heading'});
  title.replaceWith(head);
  head.append(title,h('button',{type:'button',class:'rc-create-jump',onclick:()=>{
   const field=document.querySelector('#create-team input');field?.focus({preventScroll:true});field?.scrollIntoView({block:'center'});
  }},lang==='en'?'Start a team':'我要建队'));
 }
 const list=h('ul',{class:'rc-list'}),rows=[];
 for(const team of teams){
  const key=open?joinTeamKey(team):null,feedback=open?joinFeedbackFor(team):null,kind=feedback?.kind;
  const lanes=Array.isArray(team.lanes)&&team.lanes.length?team.lanes.map(laneName).join('、'):'—';
  const text=h('span',{class:'rc-item'},h('strong',{},team.name),open?h('br'):null,open?t('lanesLabel')+(lang==='en'?': ':'：')+lanes+(team.contact?' · '+t('contactLabel')+(lang==='en'?': ':'：')+team.contact:''):null);
  if(feedback)text.append(h('span',{class:'rc-join-feedback'+(kind==='error'||kind==='uncertain'?' is-error':''),role:kind==='error'||kind==='uncertain'?'alert':'status'},joinStatusMessage(feedback)));
  const action=key?h('button',{type:'button',class:'btn',disabled:busy||!open||['sent','sending','checking'].includes(kind),'aria-busy':kind==='sending'||kind==='checking'?'true':null,onclick:()=>kind==='uncertain'?checkJoinTeam(team):requestJoinTeam(team)},kind==='sent'?t('joinPending'):kind==='sending'?t('joinSending'):kind==='checking'?t('joinChecking'):kind==='uncertain'?t('joinRefresh'):t('requestJoin')):null;
  const row=h('li',{},text,action);list.append(row);
  if(action){
   const name=text.querySelector('strong');
   name.id='rc-team-name-'+(++seq);
   action.setAttribute('aria-describedby',name.id);
  }
  if(open)rows.push({row,terms:[String(team.name).toLowerCase(),lanes.toLowerCase()],pinned:['error','uncertain','checking','sending'].includes(kind)});
 }
 if(open&&(rows.length>1||query))teamSearch(block,rows,query);
 block.append(list);
 return block;
}
function render(){
 if(!root)return;
 root.setAttribute('aria-busy',String(loading));if(!loading)root.style.minHeight='';
 root.replaceChildren();
 if(loading){root.append(h('section',{class:'card'},h('p',{class:'muted',role:'status'},t('loading')),h('div',{class:'pkc-loading-skeleton','aria-hidden':'true'},h('i'),h('i'),h('i'))));return;}
 if(!season){
  root.append(h('section',{class:'card'},h('h2',{},t('seasonUnavailable')),
   h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn',onclick:()=>explicitRefresh()},t('retry')))));
  return;
 }
 root.append(seasonCard());
 if(authStatus==='unavailable'){root.append(h('section',{class:'card'},h('h2',{},t('authUnavailable')),h('button',{type:'button',class:'btn',onclick:()=>explicitRefresh()},t('retry'))));return;}
 if(!currentSession()||expired){root.append(signInCard());return;}
 if(!application){
  root.append(h('section',{class:'card'},h('h2',{},t('errGeneric')),
   h('div',{class:'rc-actions'},h('button',{type:'button',class:'btn',onclick:()=>explicitRefresh()},t('retry')))));
  return;
 }
 const state=application.state;
 const reapply=state==='pending'&&forceReapply;
 const uploadPanel=cardUploadPanel();
 if(state==='not_started'||state==='returned'||reapply){if(uploadPanel)root.append(uploadPanel);root.append(applicationForm());}
 else if(state==='pending'){root.append(pendingCard());if(uploadPanel)root.append(uploadPanel);}
 else if(state==='approved'){if(uploadPanel)root.append(uploadPanel);root.append(teamView());const weeklyPanel=!teamServicesAllowed()||season?.archived||review?.state==='accepted'&&!validReceipt(review)?null:weeklyAvailability.panel(lang,{showDisabled:true});if(weeklyPanel)root.append(weeklyPanel);}
 else root.append(h('section',{class:'card'},h('h2',{},t('errGeneric'))));
 const personalAttendance=!(state==='not_started'||state==='returned'||reapply)?preregAttendancePanel():null;if(personalAttendance)root.append(personalAttendance);
 const profile=recruitProfilePanel(),cancel=cancellationPanel();if(profile)root.append(profile);if(cancel)root.append(cancel);
 const target=layoutRegistrationWizard(root,{application,review,lobby,season,forceReapply,open:registrationOpen(),lang,cardStatus,cardStatusConfirmed:!!verifiedCardStatus()});if(previewEligible())paintCardPreview();paintUpdateBanner();
 focusOnArrival(arrivalHash==='#weekly-availability'?root.querySelector('#weekly-availability'):target);
}

function applyLanguage(){
 document.documentElement.lang=lang==='en'?'en':'zh-HK';
 for(const el of document.querySelectorAll('[data-i18n]'))el.textContent=t(el.dataset.i18n);
 updateRegistrationChrome(activeSession&&application?'authenticated':authStatus==='authenticated'?'unavailable':authStatus);
 if(langButton){langButton.textContent=lang==='en'?'中':'EN';langButton.setAttribute('aria-label',t('langButton'));langButton.setAttribute('aria-pressed',String(lang==='en'));}
}
function setLanguage(next){
 const draft=root.querySelector('#application-card form')?.captureLanguageDraft?.(),recruitDraft=root.querySelector('#recruitment-profile form')?.captureLanguageDraft?.();
 lang=next==='en'?'en':'zh';
 if(window.pkcLanguage)window.pkcLanguage.set(lang);else try{localStorage.setItem('hoks-language',lang);}catch{/* preference is optional */}
 try{const url=new URL(location.href);if(lang==='en')url.searchParams.set('lang','en');else url.searchParams.delete('lang');history.replaceState(null,'',url);}catch{/* optional history */}
 applyLanguage();
 render();
 if(draft)root.querySelector('#application-card form')?.restoreLanguageDraft?.(draft);if(recruitDraft)root.querySelector('#recruitment-profile form')?.restoreLanguageDraft?.(recruitDraft);
}
document.addEventListener('pkc:language',event=>{if(lang!==event.detail.language)setLanguage(event.detail.language);});
lang=window.pkcLanguage?.get()||(()=>{
 const explicit=new URLSearchParams(location.search).get('lang');if(explicit==='en'||explicit==='zh')return explicit;
 try{const saved=localStorage.getItem('hoks-language');if(saved==='en'||saved==='zh')return saved;}catch{/* ignore */}
 return new URLSearchParams(location.search).get('lang')==='en'?'en':'zh';
})();
langButton?.addEventListener('click',()=>setLanguage(lang==='en'?'zh':'en'));
applyLanguage();
const volatile=new Set(['server_time','now','checked_at','generated_at','request_id','trace_id']);
function stableData(value){if(Array.isArray(value))return value.map(stableData);if(objectRecord(value))return Object.fromEntries(Object.keys(value).filter(k=>!volatile.has(k)).sort().map(k=>[k,stableData(value[k])]));return value??null;}
function fingerprint(values){return JSON.stringify(stableData(values));}
function currentRegistrationFingerprint(){return application&&season&&activeSession?fingerprint([season,application,cardStatus,lobby,review,teamContacts,recruitProfile,weeklyAvailability.snapshot()]):null;}
function paintUpdateBanner(){
 let banner=document.getElementById('registration-update-notice');if(!updatePending){banner?.remove();return;}
 if(!banner){banner=h('aside',{id:'registration-update-notice',class:'rc-update-banner',role:'status','aria-live':'polite'});document.body.append(banner);}
 const message=h('div',{},h('strong',{},t('updateAvailable')),h('p',{},t('updateNext')));const button=h('button',{type:'button',class:'btn',onclick:()=>explicitRefresh()},t('updateAction'));
 banner.replaceChildren(message,button);
}
async function explicitRefresh(){if(loading||busy||cardBusy)return;if((formDirty||cardDraft?.source||pendingRecruitDraft)&&!confirm(t('updateConfirm')))return;formDirty=false;await load();}
window.matchMedia(weeklyPhone).addEventListener('change',()=>{
 document.querySelector('#weekly-availability .weekly-picker')?.reflow();
});
function renderWeeklyOnly(){
 const old=document.getElementById('weekly-availability');
 const next=!teamServicesAllowed()||season?.archived||review?.state==='accepted'&&!validReceipt(review)?null:weeklyAvailability.panel(lang,{showDisabled:true});
 if(old&&next)old.replaceWith(next);
 else if(old)old.remove();
 else if(next&&application?.state==='approved'){
  const stage=root.querySelector('#registration-stage-3');
  if(stage)stage.append(next);else document.getElementById('next-steps-card')?.before(next);
 }
 refreshWeeklyLink(root,lang);
 silentBaseline=currentRegistrationFingerprint();
}
function updateReceipt(nextReview){
 // Only reached for a verified newer terminal event on this exact receipt.
 // Invalidate pending requests before any new DOM is exposed.
 weeklyAvailability.reset();teamContacts=null;
 lobby=null;joinFeedback.clear();joinDirectoryNotice=null;
 review=nextReview;rememberTerminalReceipt();setNotice('');updatePending=false;paintUpdateBanner();
 render();
 silentBaseline=currentRegistrationFingerprint();
}
function contactProjectionScope(rev,projection){
 // Contacts deliberately expose no user IDs. Establish authority by current
 // session + exact immutable membership/team (or accepted season slot/time),
 // then replace the complete successful projection, never match by nickname.
 if(!objectRecord(rev))return null;
 if(rev.state==='accepted'&&Number.isSafeInteger(rev.slot)&&rev.slot>0&&typeof rev.accepted_at==='string'&&Number.isFinite(Date.parse(rev.accepted_at)))return JSON.stringify(['accepted',rev.slot,rev.accepted_at,rev.team_status??'active',rev.team_status_revision??0]);
 if(rev.state==='no_team'&&projection?.own===null)return 'ungrouped';
 const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
 if(!uuid(rev.team_id)||!uuid(rev.membership_id)||!['captain','member'].includes(rev.role)||projection?.own?.team!==rev.team_id||projection.own.captain!==(rev.role==='captain'))return null;
 return JSON.stringify(['draft',rev.team_id,rev.membership_id,rev.role]);
}
const optionalContactText=value=>value==null||typeof value==='string';
function validContactProjection(value){return objectRecord(value)&&Array.isArray(value.members)&&value.members.length<=6&&(!value.members.length&&value.role==null||['captain','member'].includes(value.role))&&value.members.every(member=>objectRecord(member)&&typeof member.alias==='string'&&['captain','member'].includes(member.role)&&['contact','primary','secondary','rank'].every(key=>optionalContactText(member[key]))&&(!Object.hasOwn(member,'heroes')||Array.isArray(member.heroes)&&member.heroes.every(hero=>objectRecord(hero)&&typeof hero.name==='string'&&['number','string'].includes(typeof hero.power))));}
function validRecruitmentProjection(value){return joinProjection(value)&&value.teams.every(team=>objectRecord(team)&&typeof team.name==='string'&&optionalContactText(team.contact)&&(!Object.hasOwn(team,'lanes')||Array.isArray(team.lanes)&&team.lanes.every(lane=>typeof lane==='string')))&&value.free_players.every(player=>objectRecord(player)&&typeof player.alias==='string'&&['contact','primary','secondary','rank'].every(key=>optionalContactText(player[key]))&&(!Object.hasOwn(player,'heroes')||player.heroes===null||Array.isArray(player.heroes)&&player.heroes.every(hero=>objectRecord(hero)&&typeof hero.name==='string'&&['number','string'].includes(typeof hero.power))));}
function replaceRecruitmentProjection(next){
 if(!registrationOpen()||!lobby||!validRecruitmentProjection(next)||fingerprint([lobby.teams,lobby.free_players])===fingerprint([next.teams,next.free_players]))return;
 lobby={...lobby,teams:next.teams,free_players:next.free_players};
 if(!lobby.own){
  for(const [key,feedback] of joinFeedback){
   if(lobby.teams.some(team=>joinTeamKey(team)===key))continue;
   if(['uncertain','checking','sending'].includes(feedback.kind))joinDirectoryNotice={kind:'missing'};
   joinFeedback.delete(key);
  }
  paintJoinDirectory();
 }
 else{const directory=document.getElementById('recruitment-directory');if(directory&&lobby.own.captain===true)directory.replaceWith(freePlayersBlock(lobby.own,review,lobby,true,directory.querySelector('select')?.value||''));}
}
function replaceContactProjection(next){
 const fresh=next?.members?.length?next:null;if(fingerprint([teamContacts])===fingerprint([fresh]))return;
 teamContacts=fresh;const old=document.getElementById('team-contacts'),panel=teamContactsPanel();
 if(old){if(panel)old.replaceWith(panel);else{const fold=old.closest('.rc-accepted-contacts');if(fold)fold.remove();else old.remove();}}else if(panel){const heading=document.querySelector('#registration-stage-2 #team-roster')||document.querySelector('#team-card .rc-team-head');if(heading)heading.after(panel);else{const extras=document.querySelector('.rc-accepted-extras');if(extras){const details=h('details',{class:'rc-accepted-contacts'},h('summary',{},lang==='en'?'Team contacts':'队内联络资料'),panel);extras.prepend(details);}}}
}
function suspendRecruitmentEditor(remove=false){
 if(recruitmentReadContract!=='v2')return;
 const editor=document.getElementById('recruitment-profile');
 if(remove){recruitProfile=null;const fold=editor?.closest('.rc-recruitment-fold');if(fold)fold.remove();else editor?.remove();return;}
 if(!recruitProfile?.can_edit)return;
 recruitProfile={...recruitProfile,can_edit:false};
 if(editor){for(const control of editor.querySelectorAll('input,textarea,button,select'))control.disabled=true;editor.prepend(h('p',{class:'rc-notice warn',role:'status'},t('recruitProfileReadOnly')));}
}
function suppressClosedRecruitment(nextSeason){
 // Only confirmed public closure/full-capacity is authoritative here. A transport
 // failure is not a policy change. Keep assigned teammate contacts separate.
 if(nextSeason.archived===true)suspendRecruitmentEditor(true);
 else if(nextSeason.registration_open===false||nextSeason.full===true)suspendRecruitmentEditor();
 if(application?.state!=='approved'||!(nextSeason.registration_open===false||nextSeason.full===true)||!registrationOpen())return;
 season={...season,registration_open:false,...(nextSeason.full===true?{full:true}:{})};
 if(lobby){const own=lobby.own;lobby={teams:lobby.teams.map(team=>({name:team.name})),free_players:[],requests:[],own:own?{team:own.team,name:own.name,revision:own.revision,captain:own.captain,lanes:own.lanes}:null};}
 joinFeedback.clear();joinDirectoryNotice=null;
 const directory=document.getElementById('join-team-directory');if(directory&&lobby&&!lobby.own)directory.replaceWith(availableTeamsBlock(lobby,false));
 for(const id of ['recruitment-directory','join-requests'])document.getElementById(id)?.remove();
 const teamCard=document.getElementById('team-card');if(teamCard){for(const control of teamCard.querySelectorAll('button,input,select'))if(!control.closest('#weekly-availability,#recruitment-profile'))control.disabled=true;if(!document.getElementById('registration-closed-indicator'))teamCard.querySelector('h2')?.after(h('p',{class:'rc-notice warn',id:'registration-closed-indicator'},t('closedTeamHint')));}
 for(const input of root.querySelectorAll('#attendance-commitment input,#registration-submit input'))input.checked=false;
 refreshRegistrationWizardProgress(root,{application,review,lobby,season,forceReapply,open:false,lang,cardStatus,cardStatusConfirmed:!!verifiedCardStatus()});
 // Reopening requires a fresh explicit snapshot; old private projections must
 // never return just because the locale or another local panel is repainted.
 if(!updatePending){updatePending=true;paintUpdateBanner();}
}
function suppressRevokedProjection(nextApp,nextReview,nextLobby,nextCard){
 if(nextApp.version!==application.version||nextApp.state!=='pending'||nextCard?.version!==application.version||nextCard?.case?.state!=='ready'||nextCard.case.decision||nextCard.case.preview_available!==true)clearCardPreview();
 const revokeOwn=nextApp.cancelled===true||nextApp.version!==application.version;const revokeTeam=application.state==='approved'&&(nextApp.state!=='approved'||nextReview?.role!==review?.role||nextReview?.team_id!==review?.team_id||nextReview?.membership_id!==review?.membership_id||nextReview?.slot!==review?.slot||nextReview?.accepted_at!==review?.accepted_at||nextReview?.team_status!==review?.team_status||nextReview?.team_status_revision!==review?.team_status_revision||nextLobby?.own?.team!==lobby?.own?.team||nextLobby?.own?.captain!==lobby?.own?.captain);if(revokeOwn||revokeTeam){
  root.querySelector('.rc-registration-progress')?.remove();root.querySelector('.rc-accepted-view')?.remove();for(const nav of root.querySelectorAll('.rc-stage-navigation'))nav.remove();
  document.getElementById('accepted-card')?.remove();
  for(const id of ['team-card','team-contacts','recruitment-directory','join-team-directory','weekly-availability','withdraw-preregistration'])document.getElementById(id)?.remove();teamContacts=null;lobby=null;review=null;joinFeedback.clear();joinDirectoryNotice=null;weeklyAvailability.reset();}if(revokeOwn){const editor=document.getElementById('recruitment-profile');if(editor?.closest('.rc-recruitment-fold'))editor.closest('.rc-recruitment-fold').remove();else editor?.remove();document.getElementById('prereg-attendance')?.remove();recruitProfile=null;attendanceIssue=null;}
}
async function silentCheck({force=false}={}){
 if(checkPending||loading||busy||cardBusy||cardStatusChecking||document.hidden||!application||!season||!activeSession||!silentBaseline||!force&&Date.now()-lastCheck<5000)return;
 const context=identityContext(),epoch=loadEpoch,attendanceGeneration=attendanceMutationGeneration;checkPending=true;lastCheck=Date.now();const current=()=>epoch===loadEpoch&&attendanceGeneration===attendanceMutationGeneration&&isCurrentIdentity(context)&&!loading&&!busy&&!cardBusy&&!cardStatusChecking;
 try{
  const [nextSeason,nextApp]=await Promise.all([rpc('pkc_event_public_v1',{}, {anon:true,noCache:true}),rpc('pkc_spring_application_v2',{}, {noCache:true})]);
  if(!current())return;if(!matchesSeasonScope(nextSeason,LEGACY_SCOPE)||!objectRecord(nextApp)||!['not_started','returned','pending','approved'].includes(nextApp.state)||!Number.isSafeInteger(nextApp.version))return;
  suppressClosedRecruitment(nextSeason);
  if(Object.hasOwn(nextApp,'attendance'))attendanceKnown=true;
  if(attendanceKnown&&fingerprint([nextApp.attendance])!==fingerprint([application.attendance])){
   const old=attendanceData(),fresh=attendanceData(nextApp);
   if(nextApp.version===application.version&&nextApp.state===application.state){
    application={...application,attendance:nextApp.attendance};attendanceIssue=null;
    const draft=document.getElementById('application-card');if(draft){if(!old||!fresh||old.attendance_version!==fresh.attendance_version||old.terms!==fresh.terms||!fresh.can_apply){const control=draft.querySelector('#prereg-attendance-check');if(control){control.checked=false;control.disabled=true;}const submit=draft.querySelector('button[type=submit]');if(submit)submit.disabled=true;updatePending=true;paintUpdateBanner();}}
    else paintPreregAttendance();
   }
  }
  // An explicitly changed application boundary is sufficient to notify and to revoke stale private projections.
  if(nextApp.version!==application.version||nextApp.state!==application.state||nextApp.cancelled!==application.cancelled||nextSeason.archived!==season.archived){document.getElementById('prereg-attendance')?.remove();attendanceIssue=null;suspendRecruitmentEditor(nextApp.version!==application.version||nextApp.cancelled===true||nextSeason.archived===true);suppressRevokedProjection(nextApp,null,null,null);if(!updatePending){updatePending=true;paintUpdateBanner();}return;}
  let nextCard=null,nextLobby=null,nextReview=null,nextContacts=null,nextRecruit=null,nextWeekly=null;
  if(nextApp.state==='pending'){
   try{
    nextCard=await readCardStatus(nextApp,current);
    if(!current())return;
    if(!cardEnabled&&cardStatusError){acceptCardStatus(nextCard);paintCardOnly();silentBaseline=currentRegistrationFingerprint();}
   }catch(error){
    if(!current())return;
    if(error.code==='login_required')throw error;
    if([403,409,410].includes(error.status)){failCardStatus(error);paintCardOnly();if(!updatePending){updatePending=true;paintUpdateBanner();}}
    // A private card transport failure does not authorize a stale gameplay edit.
    // Keep its last confirmed display/draft, but independently check a known v2 profile.
    if(recruitmentReadContract!=='v2')return;
    nextCard=cardStatus;
   }
  }
  if(!current())return;
  if(nextApp.state==='approved'){
   nextReview=await rpc('pkc_spring_review_v2',{}, {noCache:true});if(!current()||!objectRecord(nextReview))return;
   if(nextReview.state!=='accepted'){nextLobby=await rpc('pkc_spring_lobby_v2',{}, {noCache:true});if(!current()||!objectRecord(nextLobby))return;}
   const beforeScope=contactProjectionScope(review,lobby),afterScope=contactProjectionScope(nextReview,nextLobby),sameScope=beforeScope!==null&&beforeScope===afterScope;
   const transition=receiptTransition(review,nextReview,season.id,nextSeason.id);
   if(transition==='terminal'){updateReceipt(nextReview);return;}
   if(transition==='reactivate'){
    // Re-read the session, application, decision and dependent resources.
    await load();return;
   }
   if(terminalTeam()&&nextReview.state==='accepted'&&nextReview.slot===review.slot&&nextReview.accepted_at===review.accepted_at)return;
   if(nextLobby?.own&&!sameDraftTeam(nextReview,nextLobby.own)){
    suppressRevokedProjection(nextApp,null,null,null);
    updatePending=true;paintUpdateBanner();return;
   }
   if(beforeScope!==null&&afterScope!==null&&!sameScope){suppressRevokedProjection(nextApp,nextReview,nextLobby,nextCard);if(!updatePending){updatePending=true;paintUpdateBanner();}return;}
   if(sameScope&&nextLobby){replaceRecruitmentProjection(nextLobby);if(attendanceKnown&&attendanceData()?.confirmed_at&&nextReview.confirmed_at&&review?.confirmed_at!==nextReview.confirmed_at)refreshAttendanceTeam(review,nextReview);}
   if(!nextSeason.archived&&(nextReview.state==='accepted'||nextLobby?.own)){
    // A contacts outage or denial must never skip the separate weekly authority check.
    let roleConflict=false,contactRole=null,contactFailed=false;
    try{
     const x=await rpc('pkc_spring_team_contacts_v2',{}, {noCache:true});
     if(!current())return;
     if(validContactProjection(x)){
      contactRole=x.role||null;
      nextContacts=x.members.length?x:null;
      roleConflict=!!(nextReview.role&&contactRole&&nextReview.role!==contactRole);
      if(!roleConflict&&sameScope&&fingerprint([teamContacts])!==fingerprint([nextContacts])){
       const confirmed=await rpc('pkc_spring_review_v2',{}, {noCache:true});
       if(!current())return;
       if(contactProjectionScope(confirmed,nextLobby)!==afterScope)roleConflict=true;
       else replaceContactProjection(nextContacts);
      }
     }else contactFailed=true;
    }catch(error){
     if(!current())return;
     if(error.code==='login_required')throw error;
     if(error.status===403){
      replaceContactProjection(null);nextContacts=null;
      if(!updatePending){updatePending=true;paintUpdateBanner();}
      // Only contacts were denied. Still check weekly authority below.
     }else contactFailed=true;
    }
    const priorWeekly=weeklyAvailability.snapshot();
    // Revoke before the second read if the previous captain role is no longer attested.
    const role=nextReview.role||contactRole;
    const changedRole=weeklyAvailability.roleChanged(role);
    const resume=roleConflict||changedRole?weeklyAvailability.suspendRole(role):null;
    if(resume){
     if(roleConflict||contactFailed)replaceContactProjection(null);
     updatePending=true;paintUpdateBanner();
    }
    try{
     const x=await rpc('pkc_weekly_availability_v1',{p_action:'read',p_payload:{}},{noCache:true});
     if(!current())return;
     nextWeekly=validateWeeklyResponse(x);
     if(roleConflict)return;
     if(nextWeekly.enabled&&nextWeekly.team_name&&role&&nextWeekly.is_captain!==(role==='captain')){
      weeklyAvailability.reset();renderWeeklyOnly();updatePending=true;paintUpdateBanner();return;
     }
     if(resume)resume(nextWeekly);else weeklyAvailability.observeAuthority(priorWeekly,nextWeekly,null,role);
    }catch(error){
     if(!current())return;
     if(error.code==='login_required')throw error;
     if(weeklyAvailability.observeAuthority(priorWeekly,null,error)){
      updatePending=true;paintUpdateBanner();return;
     }
     if(weeklyAvailability.snapshot()!==null)return;
    }
    if(contactFailed)return;
   }
  }
  if(!current())return;
  if(!nextSeason.archived&&['pending','approved','returned'].includes(nextApp.state)&&nextApp.cancelled!==true&&(typeof nextApp.can_cancel==='boolean'||nextApp.recruitment_profile_enabled===true)){
   const known=recruitmentReadContract;
   try{const x=await readRecruitmentProfile(rpc,nextApp.version,known);if(!current())return;recruitmentReadContract=x.contract;if(x.enabled)nextRecruit=x;
    if(known==='v2'&&(!x.enabled||recruitProfile?.can_edit===true&&!x.can_edit)){
     // An authoritative boundary stops edits immediately without reloading other forms.
     suspendRecruitmentEditor(!x.enabled);if(x.enabled)recruitProfile=x;
     if(!updatePending){updatePending=true;paintUpdateBanner();}
    }
   }catch(error){if(!current())return;if(error.code==='login_required')throw error;if(error.recruitmentContract==='v2')recruitmentReadContract='v2';
    if(recruitmentReadContract==='v2'&&[403,404].includes(error.status)){suspendRecruitmentEditor(true);if(!updatePending){updatePending=true;paintUpdateBanner();}}
    else if(recruitProfile!==null)return;
   }
  }
  if(!current())return;
  const fresh=fingerprint([nextSeason,nextApp,nextCard,nextLobby,nextReview,nextContacts,nextRecruit,nextWeekly]);
  if(fresh!==silentBaseline){suppressRevokedProjection(nextApp,nextReview,nextLobby,nextCard);if(!updatePending){updatePending=true;paintUpdateBanner();}}
 }catch(error){if(current()&&error?.code==='login_required')await handleError(error);else if(current()&&error?.status===403){clearCardPreview();root.querySelector('.rc-registration-progress')?.remove();root.querySelector('.rc-accepted-view')?.remove();for(const nav of root.querySelectorAll('.rc-stage-navigation'))nav.remove();for(const id of ['team-card','accepted-card','team-contacts','recruitment-directory','join-team-directory','join-requests','weekly-availability','recruitment-profile','withdraw-preregistration','prereg-attendance'])document.getElementById(id)?.remove();teamContacts=null;recruitProfile=null;lobby=null;review=null;joinFeedback.clear();joinDirectoryNotice=null;weeklyAvailability.reset();if(!updatePending){updatePending=true;paintUpdateBanner();}}}
 finally{checkPending=false;}
}

let syncEpoch=0;
async function syncSession({refreshContacts=false}={}){
 const epoch=++syncEpoch,result=await sessionSnapshot();
 if(epoch!==syncEpoch)return;
 const old=activeSession?.user?.id||closedReceipt?.context.id||null,next=result.session?.user?.id||null;
 if(result.state==='unavailable'&&old)return; // transient network failure is not an account switch
 if(old===next&&authStatus===result.state){if(next)activeSession=result.session;if(refreshContacts&&next)void silentCheck();return;}
 // An account change or logout immediately hides the old user's protected state.
 ++loadEpoch;discardPrivateState({keepTerminal:!!next&&old===next});authStatus=result.state;
 updateRegistrationChrome(result.state==='authenticated'?'unavailable':result.state);
 await load();
}
window.addEventListener('storage',event=>{
 if(event.key!==SESSION_KEY&&event.key!==null)return;
 // A refresh for the same account is not a logout; an account change must
 // remove old forms, card files and retry consent before any asynchronous check.
 let incoming=null;
 try{incoming=JSON.parse(event.newValue)?.user?.id||null;}catch{}
 const previous=activeSession?.user?.id||closedReceipt?.context.id;
 if(previous&&incoming!==previous){
  ++loadEpoch;discardPrivateState();authStatus='unavailable';loading=true;
  updateRegistrationChrome('unavailable');render();
 }
 syncSession();
});
window.addEventListener('pagehide',event=>{clearCardPreview();if(event.persisted){++loadEpoch;if([...joinFeedback.values()].some(feedback=>['sending','checking'].includes(feedback.kind)))busy=false;teamContacts=null;recruitProfile=null;lobby=null;joinFeedback.clear();joinDirectoryNotice=null;weeklyAvailability.reset();document.getElementById('join-team-directory')?.remove();document.getElementById('join-requests')?.remove();document.getElementById('recruitment-profile')?.remove();document.getElementById('recruitment-directory')?.remove();document.getElementById('withdraw-preregistration')?.remove();document.getElementById('weekly-availability')?.remove();document.getElementById('team-contacts')?.remove();}});
window.addEventListener('pageshow',event=>{if(event.persisted){void syncSession();if(activeSession)void load();}});
window.addEventListener('focus',()=>syncSession({refreshContacts:true}));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void syncSession({refreshContacts:true});});
root?.addEventListener('input',()=>{formDirty=true;});root?.addEventListener('change',()=>{formDirty=true;});root?.addEventListener('click',e=>{if(e.target.closest?.('.weekly-cell'))formDirty=true;});
setInterval(()=>{if(!document.hidden)void syncSession({refreshContacts:true});},45000);
load();


