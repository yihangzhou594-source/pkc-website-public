'use strict';

(() => {
  const L=(zh,en)=>window.pkcLanguage?.get?.()==='en'?en:zh;
  const bindLabel=(el,render)=>{if(window.pkcLanguage?.bindText)return window.pkcLanguage.bindText(el,render);el.textContent=render();return el;};
  const reasonLabels = {unreadable:'图片不清晰',date:'有效期需复核',mismatch:'资料不符',missing:'需要补充材料'};
  const decideErrors = {
    review_denied:'无权办理、申请版本已变更或当前不在可审核时段。',
    card_proof_required:'真实模式下尚未收到同一申请版本、同一同意版本的证件核验通过结果。请先在私有证件核验中完成查阅并通过。',
    review_conflict:'该申请已被其他审核员处理。队列已刷新，请重新核对。',
    login_required:'官网登录状态已失效，请退出后重新使用官网账号登录。'
  };

  const mainOrigin='https://pkc.example.invalid',oaOrigin='https://oa.pkc.example.invalid',hex=/^[a-f0-9]{64}$/;
  function obtainProof(api,signal){
    return new Promise((resolve,reject)=>{
      if(location.origin!==oaOrigin||signal.aborted){reject(new Error('请从正式赛事工作台重新核对官网身份。'));return;}
      const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
      const popup=window.open('about:blank','_blank','popup,width=500,height=600');
      if(!popup){reject(new Error('浏览器阻止了验证窗口，请允许弹出窗口后重试。'));return;}
      let phase='challenge',accountProof,done=false,timer,watch;
      const finish=(error,value)=>{
        if(done)return;done=true;phase='finished';clearTimeout(timer);clearInterval(watch);
        window.removeEventListener('message',message);signal.removeEventListener('abort',abort);
        try{popup.close();}catch{}
        if(error)reject(error);else resolve(value);
      };
      const abort=()=>finish(new Error('身份续验已取消。'));
      const message=async event=>{
        const value=event.data;
        if(done||signal.aborted||event.origin!==mainOrigin||event.source!==popup||value?.state!==state)return;
        if(value.type==='pkc-review-ready'&&phase==='waiting'){
          phase='token';popup.postMessage({type:'pkc-review-request',state,accountProof},mainOrigin);return;
        }
        if(phase!=='token')return;
        if(value.type==='pkc-review-error'){
          const messages={'signed-out':'请先登录官网，再返回工作台核对身份。','account-changed':'官网账号与当前工作台身份不同，请先核对账号。','expired':'身份续验已过期，请重试。'};
          finish(new Error(messages[value.code]||'暂时无法核对官网身份，请重试。'));return;
        }
        if(value.type!=='pkc-review-token'||typeof value.accessToken!=='string'||value.accessToken.length>12000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(value.accessToken))return;
        phase='verifying';
        try{
          const receipt=await api('/api/auth/main/review-proof',{accessToken:value.accessToken});
          if(done||signal.aborted)return;
          if(receipt?.ok!==true||!Number.isSafeInteger(receipt.expiresAt)||receipt.expiresAt<=Date.now()/1000+5)throw new Error('身份续验已过期，请重试。');
          finish(null,{accessToken:value.accessToken,expiresAt:receipt.expiresAt});
        }catch(error){finish(error);}
      };
      window.addEventListener('message',message);signal.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>finish(new Error('身份续验等待超时，请重试。')),45000);
      watch=setInterval(()=>{if(popup.closed&&phase!=='verifying')finish(new Error('验证窗口已关闭，请重试。'));},350);
      try{popup.document.body.textContent='正在连接官网…';}catch{}
      (async()=>{
        try{
          const result=await api('/api/auth/main/review-challenge',{state});
          if(done||signal.aborted)return;
          if(!hex.test(result?.accountProof||''))throw new Error('身份续验暂不可用。');
          accountProof=result.accountProof;phase='waiting';popup.location.replace(mainOrigin+'/oa-proof?state='+state);
        }catch(error){finish(error);}
      })();
    });
  }
  window.pkcEligibilityReview = ({view,make,notify,user,token,canProof=false,api,onProof,proofExpiresAt=null,onExpire,renewProof=null}) => {
    let access = typeof token === 'function' ? token() : null;
    let config = null;
    const objects = new Set();
    let activePreview=null, accessTask=null;
    let disposed = false, cardEpoch = 0, expiryTimer=null;
    const proofAbort=new AbortController();
    const revoke = url => { if (url && objects.delete(url)) URL.revokeObjectURL(url); };
    const revokeAll = () => { for (const url of objects) revoke(url); };
    const clearPreviews=()=>{const previous=activePreview;activePreview=null;if(previous){previous.controller.abort();previous.clear();}revokeAll();};
    const dispose = () => { disposed = true; cardEpoch++; access=null; clearTimeout(expiryTimer); proofAbort.abort(); clearPreviews(); };
    const checkExpiry=()=>{if(disposed)throw new Error('审核页面已关闭。');if(!renewProof&&proofExpiresAt&&Date.now()/1000+5>=proofExpiresAt){dispose();onExpire?.();throw new Error('官网身份已过期，请重新核对。');}};
    if(!renewProof&&proofExpiresAt)expiryTimer=setTimeout(()=>{if(!disposed){dispose();onExpire?.();}},Math.max(0,(proofExpiresAt-5)*1000-Date.now()));
    const section = (heading, hint) => {
      const panel = make('section','panel');
      panel.append(make('h2','',heading));
      if (hint) panel.append(make('p','help',hint));
      view.append(panel);
      return panel;
    };
    const header = make('header','intro');
    header.append(make('h1','','2027 春季资格审核'),bindLabel(make('p'),()=>L('核对 HKU 在读身份、姓名、学号与有效期。不设段位门槛，不要求王者赛宝凭证。仅限获授权人员审核。','Verify HKU enrollment, name, student ID and validity. No rank or SaiBao credential is required. Authorized reviewers only.')));
    view.append(header);
    const notice = make('p','help'); notice.setAttribute('role','status'); notice.hidden = true;
    view.append(notice);
    const say = (message, error = false) => {
      if(disposed)return;
      notice.textContent = message || ''; notice.hidden = !message;
      notice.classList.toggle('error', Boolean(error));
      if (message) notify(message, error);
    };
    function proofButton(parent,label){
      const submit=make('button',access?'':'primary',label);submit.type='button';parent.append(submit);
      submit.addEventListener('click',async()=>{
        if(submit.disabled||disposed)return;
        submit.disabled=true;say('请在验证窗口核对当前官网账号。');
        try{const verified=await obtainProof(api,proofAbort.signal);if(!disposed)onProof(verified);}
        catch(error){if(!disposed)say(error?.message||'暂时无法核对官网身份。',true);}
        finally{if(!disposed)submit.disabled=false;}
      });
    }
    if (!access) {
      const p = section('需要验证官网账号',canProof?'当前工作台登录有效。核对官网身份后即可办理资格审核，无需再次输入密码。':'预注册审核队列与私有证件核验需要当前官网账号的访问凭证。当前工作台会话未携带该凭证（例如通过工作台密钥登录或页面刷新后）。');
      if(canProof)proofButton(p,'核对官网身份');else p.append(make('p','','请退出登录后使用「官网账号登录」重新进入工作台，再打开本页。'));
      if(renewProof){say('正在静默核对官网身份…');renewProof().then(v=>{if(!disposed)onProof(v);}).catch(()=>{if(!disposed)say('暂时无法静默核对，可使用上方按钮重新核对。');});}
      return dispose;
    }
    if(canProof)proofButton(header,'重新核对官网身份');

    async function ensureAccess(){checkExpiry();if(!renewProof)return;if(!accessTask)accessTask=Promise.resolve().then(renewProof).finally(()=>{accessTask=null});const proof=await accessTask;if(disposed)throw new Error('审核页面已关闭。');access=proof.accessToken;}
    const hkProblem = (message, status, code) => Object.assign(new Error(message), {status, code});
    async function hkRpc(name, args) {
      await ensureAccess();
      const deadline=name==='pkc_spring_review_queue_v2'?window.pkcReadDeadline?.(15000,proofAbort.signal):null;
      try{let response;
      try {
        response = await fetch(config.url + '/rest/v1/rpc/' + name, {
          method:'POST', credentials:'omit', cache:'no-store', redirect:'error',
          headers:{apikey:config.publicKey, Authorization:'Bearer ' + access, 'Content-Type':'application/json'},
          body:JSON.stringify(args || {}),signal:deadline?.signal
        });
      } catch { throw hkProblem('暂时无法连接官网账号服务，请稍后重试。', 503); }
      let body = null; try { body = await response.json(); } catch {}
      checkExpiry();
      if (response.status === 401){if(proofExpiresAt&&!disposed){dispose();onExpire?.();}throw hkProblem(canProof?'官网身份已过期，请重新核对官网身份。':'官网登录状态已失效，请退出后重新使用官网账号登录。', 401, 'login_required');}
      if(response.status===403)throw hkProblem('当前官网账号没有本项审核权限。',403,'review_denied');
      if (!response.ok) {
        const raw = String(body?.message || body?.error_description || '');
        const code = (raw.match(/[a-z]+(?:_[a-z]+)+/) || [''])[0];
        throw hkProblem(decideErrors[code] || '主站暂时无法处理此请求，请稍后重试。', response.status, code);
      }
      return body;
      }finally{deadline?.done();}
    }
    async function cardProblem(response) {
      let body = null; try { body = await response.json(); } catch {}
      if (response.status === 401){if(proofExpiresAt&&!disposed){dispose();onExpire?.();}return Object.assign(new Error('登录状态已失效，请重新登录。'), {status:401});}
      const fallback = {
        403:'没有证件核验授权，或该申请已回避、版本或授权已变更。',
        404:'证件核验功能暂未启用或申请已不可用。',
        409:'证件版本或授权已变更，请刷新后重新核对。',
        503:'证件核验服务暂不可用，请稍后重试。'
      }[response.status] || '操作未能完成，请稍后重试。';
      return Object.assign(new Error(body?.message || fallback), {status:response.status});
    }
    async function cardJson(action, payload, signal) {
      await ensureAccess();
      const deadline=!signal&&['queue','operators'].includes(action)?window.pkcReadDeadline?.(15000,proofAbort.signal):null;
      try{let response;
      try {
        response = await fetch('/api/cards/' + action, {
          method:'POST', credentials:'same-origin', cache:'no-store', redirect:'error',
          headers:{'Content-Type':'application/json', Authorization:'Bearer ' + access},
          body:JSON.stringify(payload || {}),signal:deadline?.signal||signal
        });
      } catch { throw new Error('暂时无法连接工作台，请稍后重试。'); }
      if (!response.ok) throw await cardProblem(response);
      const result=await response.json();checkExpiry();return result;
      }finally{deadline?.done();}
    }
    async function readCard(caseId, signal) {
      await ensureAccess();
      let response;
      try {
        response = await fetch('/api/cards/review', {
          method:'POST', credentials:'same-origin', cache:'no-store', redirect:'error',
          headers:{'Content-Type':'application/json', Authorization:'Bearer ' + access},
          body:JSON.stringify({caseId}),signal
        });
      } catch { throw new Error('暂时无法连接工作台，请稍后重试。'); }
      if (!response.ok) throw await cardProblem(response);
      if((response.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase()!=='image/png')throw new Error('证件图片格式异常，请重新查阅。');
      const blob=await response.blob();checkExpiry();if(!blob.size)throw new Error('证件图片为空，请重新查阅。');return blob;
    }

    async function readBundle(caseId,signal){
      await ensureAccess();let response;
      try{response=await fetch('/api/cards/review-bundle',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+access},body:JSON.stringify({caseId}),signal});}
      catch{throw new Error('暂时无法连接工作台，请稍后重试。');}
      if(!response.ok)throw await cardProblem(response);
      let parts,detail,blob;try{parts=await response.formData();detail=JSON.parse(parts.get('metadata'));blob=parts.get('card');}catch{throw new Error('同版证件资料格式异常，请重新查阅。');}
      checkExpiry();if([...parts.keys()].length!==2||!(blob instanceof Blob)||blob.type!=='image/png'||!blob.size)throw new Error('证件图片格式异常，请重新查阅。');
      return {blob,detail};
    }
    // ---- HKUL pre-registration review queue ----
    const reviewPanel = section('预注册资格审核队列','来自主站 2027 春季赛待审核申请（不含本人）。官网只核验 HKU 在读身份、学生证/姓名/UID/在校期限、同意声明与时间承诺；段位、擅长英雄和战力仅为选填招募展示，不是报名资格或审核硬条件。真实模式下批准前须先收到同一申请版本、同一同意版本的证件核验通过结果。');
    const reviewStatus = make('p','help'); reviewStatus.setAttribute('role','status'); reviewStatus.hidden = true;
    const refreshReview = make('button','', '刷新预注册队列'); refreshReview.type = 'button';
    const reviewList = make('div');
    reviewPanel.append(refreshReview, reviewStatus, reviewList);
    const setReviewStatus = (text, error = false) => { reviewStatus.textContent = text || ''; reviewStatus.hidden = !text; reviewStatus.classList.toggle('error', Boolean(error)); };

    let reviewLoading=false,reviewLoaded=false,reviewMutating=false,reviewRows=new Map(),reviewOrder='',reviewGeneration=0;
    async function loadReview(message) {
      if(disposed||reviewLoading)return;
      const generation=reviewGeneration,finish=!reviewList.childElementCount?(window.pkcInitialLoading?.(reviewPanel,'正在读取预注册队列…','Loading application queue…')||(()=>{})):(()=>{});
      reviewLoading=true;refreshReview.disabled=true;reviewList.inert=true;reviewList.setAttribute('aria-busy','true');
      setReviewStatus(message||(reviewList.childElementCount?'正在读取预注册队列…':''));
      try {
        const items = await hkRpc('pkc_spring_review_queue_v2', {});
        if (disposed||!reviewPanel.isConnected||generation!==reviewGeneration) return;
        if (!Array.isArray(items)) throw new Error('主站返回了无法识别的队列。');
        const next=new Map(),order=JSON.stringify(items);
        if(order!==reviewOrder){const fragment=document.createDocumentFragment();
          if(!items.length)fragment.append(make('div','empty','当前没有待审核的预注册申请。'));
          for(const item of items){const id=String(item.id),signature=JSON.stringify(item),prior=reviewRows.get(id);const node=prior?.signature===signature?prior.node:reviewCard(item);next.set(id,{signature,node});fragment.append(node);}
          reviewList.replaceChildren(fragment);reviewRows=next;reviewOrder=order;
        }
        reviewLoaded=true;setReviewStatus(message||'');
      } catch (error) {
        if (disposed||!reviewPanel.isConnected||generation!==reviewGeneration) return;
        reviewList.replaceChildren();reviewRows.clear();reviewOrder='';reviewLoaded=false;
        setReviewStatus(error?.message || '暂时无法读取预注册队列。', true);
      } finally {
        finish();reviewLoading=false;
        if(!disposed){
          const stale=generation!==reviewGeneration;reviewList.inert=stale;reviewList.setAttribute('aria-busy','false');refreshReview.disabled=reviewMutating;
          // A pre-write read may finish after the disclosure is reopened. Its
          // result was rejected above; only start a replacement while visible.
          if(stale&&(!independentDisclosure||independentDisclosure.open))void loadReview();
        }
      }
    }
    function reviewCard(item) {
      const card = make('article','review-case');
      const title = make('h3','', String(item.alias || '未命名申请'));if(item.alias)title.dataset.userContent='';
      const meta = make('p','help','申请版本 '+String(item.version??'—')+' · 同版申请资料仅在获授权私有证件查阅时展示。');
      const form = make('div','review-form');
      const decisionId = 'decision-' + Math.random().toString(36).slice(2);
      const decisionLabel = make('label','', '核验决定'); decisionLabel.htmlFor = decisionId;
      const decision = make('select',''); decision.id = decisionId;
      for (const [value, label] of [['approve','批准（证件同版通过）'],['return','退回（补正后重新提交）']]) {
        const option = make('option','', label); option.value = value; decision.append(option);
      }
      const identityId = 'identity-' + Math.random().toString(36).slice(2);
      const identityLabel = make('label','', '身份核验备注（选填，填写时 2–150 字；请勿填写姓名、身份号码或联系方式）'); identityLabel.htmlFor = identityId;
      const identity = make('input',''); identity.id = identityId; identity.type = 'text'; identity.maxLength = 150;identity.autocomplete='off';
      const returnBlock=make('div'),returnId='eligibility-return-'+Math.random().toString(36).slice(2),returnLabel=make('label','','资格退回原因'),returnReason=make('select');
      returnLabel.htmlFor=returnId;returnReason.id=returnId;returnBlock.hidden=true;returnReason.disabled=true;
      const emptyReason=make('option','','请选择退回原因');emptyReason.value='';returnReason.append(emptyReason);
      for(const [value,label] of Object.entries(reasonLabels)){const option=make('option','',label);option.value=value;returnReason.append(option);}
      returnBlock.append(returnLabel,returnReason);
      decision.addEventListener('change',()=>{const isReturn=decision.value==='return';returnBlock.hidden=!isReturn;returnReason.disabled=!isReturn;});
      const inline = make('p','help'); inline.setAttribute('role','status'); inline.hidden = true;
      const submit = make('button','primary','记录核验决定'); submit.type = 'button';
      submit.addEventListener('click', async () => {
        if (submit.disabled||!reviewLoaded||reviewLoading||reviewMutating||disposed) return;
        const approve = decision.value === 'approve';
        const identityText = identity.value.trim();
        if (identityText&&(identityText.length < 2 || identityText.length > 150 || (/[<>@\u0000-\u001f\u007f]|wechat|weixin|微信|邮箱|电话|手機|手机|联系方式|聯絡|email|phone|contact|mobile/i.test(identityText.normalize('NFKC'))||identityText.normalize('NFKC').replace(/[^0-9]/g,'').length>=8))) { inline.hidden = false; inline.textContent = '备注可留空，填写时须为 2–150 字，不得填写姓名、身份号码或联系方式。'; identity.focus(); return; }
        if(!approve&&!returnReason.value){inline.hidden=false;inline.textContent='请选择资格退回原因。';returnReason.focus();return;}
        if (!confirm('确认将「' + String(item.alias || '此申请') + '」的申请版本 ' + String(item.version) + ' 记录为' + (approve ? '批准' : '退回') + '？该决定会写入主站审核记录。')) return;
        reviewMutating=true;refreshReview.disabled=true;submit.disabled = true; inline.hidden = false;inline.textContent='正在记录核验决定…';
        try {
          await hkRpc('pkc_spring_decide_v2', {p_evidence:item.id, p_version:item.version, p_approve:approve, p_identity:identityText, p_rank:approve?'':returnReason.value});
          say('已记录核验决定：' + (approve ? '批准' : '退回') + '。');
          await refreshIndependent('队列已刷新。');
        } catch (error) {
          if (error?.code === 'review_conflict' || error?.status === 401) { say(error.message, true); await loadReview(); return; }
          inline.hidden = false; inline.textContent = error?.message || '未能记录核验决定。';
          submit.disabled = false;
        } finally {reviewMutating=false;if(!disposed)refreshReview.disabled=reviewLoading;}
      });
      form.append(decisionLabel, decision, returnBlock, identityLabel, identity, submit, inline);
      card.append(title, meta, form);
      return card;
    }
    refreshReview.addEventListener('click', () => { if(reviewMutating)return;say(''); loadReview(); });

    // ---- OA private student-card queue ----
    const cardPanel = section('私有证件核验');cardPanel.append(bindLabel(make('p','help'),()=>L('先查阅当前版本证件（及同版申请资料，如有），再记录通过或退回。查阅和办理均留有审计记录。','Check the current card version and matching application details when available. Then approve or return. Access and decisions are audited.')));
    if(user.role==='chair')cardPanel.hidden=true;
    view.append(reviewPanel);
    let independentDisclosure=null;const cardStatus = make('p','help'); cardStatus.setAttribute('role','status'); cardStatus.hidden = true;
    const refreshCards = make('button','', '刷新证件队列'); refreshCards.type = 'button';
    const cardList = make('div');
    const pager = make('div','row start'); pager.hidden = true;
    const prev = make('button','','上一页'), next = make('button','','下一页'), pageLabel = make('span','help');
    prev.type=next.type='button'; pager.append(prev,pageLabel,next);
    let cardPage=0;
    cardPanel.append(refreshCards, cardStatus, cardList,pager);
    const setCardStatus = (text, error = false) => { cardStatus.textContent = text || ''; cardStatus.hidden = !text; cardStatus.classList.toggle('error', Boolean(error)); };

    let cardLoading=false,cardMutating=false,cardRows=new Map(),cardOrder='',cardArchive=null;
    const refreshIndependent=(message)=>{
      if(disposed)return;
      // A completed workflow can change independent review eligibility. Keep
      // unchanged draft DOM, but do not make stale actions available or fetch
      // an unexpanded queue just to refresh hidden content.
      reviewGeneration++;reviewLoaded=false;reviewList.inert=true;
      if(!independentDisclosure||independentDisclosure.open)return loadReview(message);
      if(!reviewLoading)setReviewStatus(L('办理后需重新核对队列。','Recheck the queue after the review.'));
    };
    const ensureIndependent=(unified,scoped=false)=>{
      if(unified&&!independentDisclosure){
        independentDisclosure=make('details','card-history');independentDisclosure.append(make('summary','',scoped?'历史待复核（特殊情况）':'其他独立资格审核'),reviewPanel);view.append(independentDisclosure);
        independentDisclosure.addEventListener('toggle',()=>{if(independentDisclosure?.open&&!reviewLoaded&&!reviewLoading)loadReview();});
      }else if(unified&&independentDisclosure){independentDisclosure.querySelector('summary').textContent=scoped?'历史待复核（特殊情况）':'其他独立资格审核';}else if(!unified&&independentDisclosure){view.append(reviewPanel);independentDisclosure.remove();independentDisclosure=null;}
    };
    async function loadCards(message, page=cardPage) {
      if(disposed||cardLoading)return;const requestEpoch=++cardEpoch,finish=!cardList.childElementCount?(window.pkcInitialLoading?.(cardPanel,'正在读取证件队列…','Loading identity verification queue…')||(()=>{})):(()=>{});clearPreviews();cardLoading=true;
      refreshCards.disabled=true;prev.disabled=next.disabled=true;cardList.inert=true;cardList.setAttribute('aria-busy','true');
      setCardStatus(message||(cardList.childElementCount?'正在读取证件队列…':''));
      try {
        const result = await cardJson('queue', {page});
        if (disposed || requestEpoch!==cardEpoch || !cardPanel.isConnected) return;
        if (!Array.isArray(result?.cases)) throw new Error('证件队列格式异常，请刷新后重试。');
        const cases=result.cases,unified=result.review_workflow_enabled===true,details=result.review_details_enabled===true,scoped=result.scoped_qualification_enabled===true;
        ensureIndependent(unified,scoped);if(!unified&&!reviewLoaded&&!reviewLoading)void loadReview();
        const order=JSON.stringify([page,unified,details,scoped,cases]);
        if(order!==cardOrder){const fragment=document.createDocumentFragment(),nextRows=new Map();
          const row=item=>{const id=String(item.case_id),signature=JSON.stringify([unified,details,scoped,item]),prior=cardRows.get(id);const node=prior?.signature===signature?prior.node:cardCase(item,details||unified,unified,scoped);nextRows.set(id,{signature,node});return node;};
          if(!cases.length)fragment.append(make('div','empty','当前没有可核验的私有证件。'));
          if(unified){
            const pending=cases.filter(item=>!item.decision||item.workflow_state==='pending'||item.workflow_state==='awaiting_reviewer');
            const history=cases.filter(item=>item.decision&&item.workflow_state!=='pending'&&item.workflow_state!=='awaiting_reviewer');
            for(const item of pending)fragment.append(row(item));
            if(!pending.length&&history.length)fragment.append(make('p','help','本页暂无待办。'));
            if(history.length){const wasOpen=Boolean(cardArchive?.open),archive=make('details','card-history'),summary=make('summary','','已办理证件（'+history.length+'）');archive.append(summary);archive.open=wasOpen;
              // Archived decisions have no live preview: build their DOM only on explicit expansion.
              const archivedBody=make('div');archive.append(archivedBody);const fill=()=>{if(archive.open&&!archivedBody.childElementCount){const f=document.createDocumentFragment();for(const item of history)f.append(cardCase(item,true,true,scoped));archivedBody.append(f);}};archive.addEventListener('toggle',()=>{if(!archive.open&&activePreview?.card&&archive.contains(activePreview.card))clearPreviews();fill();});if(wasOpen)fill();fragment.append(archive);cardArchive=archive;
            }else cardArchive=null;
          }else {cardArchive=null;for(const item of cases)fragment.append(row(item));}
          cardList.replaceChildren(fragment);cardRows=nextRows;cardOrder=order;
        }
        cardPage=page;pager.hidden=page===0&&result.hasMore!==true;pageLabel.textContent='第 '+(page+1)+' 页';
        prev.disabled=page===0;next.disabled=result.hasMore!==true;setCardStatus(message||'');return true;
      } catch (error) {
        if (disposed || requestEpoch!==cardEpoch || !cardPanel.isConnected) return;
        cardList.replaceChildren();cardRows.clear();cardOrder='';cardArchive=null;
        setCardStatus(error?.message || '暂时无法读取证件队列。', true);
        if(!independentDisclosure&&!reviewLoaded&&!reviewLoading)void loadReview();
      } finally {finish();cardLoading=false;if(!disposed&&requestEpoch===cardEpoch){cardList.inert=false;cardList.setAttribute('aria-busy','false');refreshCards.disabled=cardMutating;}}
    }
    function workflowMessage(r,scoped=false){
      if(r?.state==='finalized')return '资格核验已完成：'+(r.result==='approved'?'批准':'退回')+'。';
      if(r?.state==='completed_independently')return '该版本已由另行资格审核完成，无需重复审核。';
      if(r?.state==='awaiting_reviewer')return scoped?'证件结论已送达，资格审批尚未完成；请原授权核验员继续同一决定。':'证件结论已送达；待具资格审核权限的人员办理。';
      if(r?.state==='manual_review')return '证件结论已记录；需组委会人工核对后续状态。';
      if(r?.state==='pending')return r.delivery_state==='sent'?'证件已送达；资格审批暂未确认，可继续原决定。':'证件结论已记录，正在等待同步；不必重新核验。';
      return '当前办理状态尚未核实，请刷新查阅。';
    }
    function cardCase(item,detailsEnabled,unified=false,scoped=false) {
      const card = make('article','review-case card-review-case');
      const state = item.state!=='ready'?'原件已不可用':unified&&item.workflow_state==='completed_authoritatively'?'资格审核已完成（权威状态）'+(item.qualification_disposition==='approved'?' · 批准':item.qualification_disposition==='returned'?' · 退回':''):unified&&item.workflow_state==='completed_independently'?'已由另行资格审核完成'+(item.qualification_disposition==='approved'?' · 批准':item.qualification_disposition==='returned'?' · 退回':''):unified&&item.workflow_state==='finalized'?'资格核验已完成':unified&&item.workflow_state==='awaiting_reviewer'?(scoped?'证件已送达 · 资格审批待继续':'证件已送达 · 待资格审核'):unified&&item.workflow_state==='manual_review'?'证件已记录 · 待人工处理':unified&&item.workflow_state==='pending'?(item.delivery_state==='sent'?'证件已送达 · 资格审批待确认':'证件已记录 · 同步待确认'):item.decision==='approved'?'已通过':item.decision==='returned'?'已退回':'待核验';
      const title = make('h3','', '证件核验 · 申请版本 ' + String(item.application_version ?? '—'));
      const meta = make('p','help','状态：' + state + (item.decision && item.reason_code ? '（' + (item.reason_code === 'manual_checked' ? '人工核对通过' : (reasonLabels[item.reason_code] || item.reason_code)) + '）' : '') + ' · 任务更新时间 ' + String(item.status_at || '—'));
      const inline = make('p','help'); inline.setAttribute('role','status'); inline.hidden = true;
      const readOnly=item.state==='ready'&&Boolean(item.decision)&&item.review_readonly_available===true;
      const viewButton = make('button','', readOnly?'再次查阅（只读）':'查阅当前版本证件'); viewButton.type = 'button';
      const image = make('img','card-preview'); image.alt = '私有证件预览'; image.hidden = true;
      const comparison=make('section','card-comparison');comparison.hidden=true;const previewPair=make('div','card-preview-pair');previewPair.append(image,comparison);
      const approve = make('button','primary',scoped?'核验并批准资格':'证件核验通过'); approve.type = 'button'; approve.disabled = true;
      const reasonId = 'reason-' + Math.random().toString(36).slice(2);
      const reasonLabel = make('label','', '退回原因'); reasonLabel.htmlFor = reasonId;
      const reason = make('select',''); reason.id = reasonId;
      { const option = make('option','', '请选择退回原因'); option.value = ''; reason.append(option); }
      for (const [value, label] of Object.entries(reasonLabels)) { const option = make('option','', label); option.value = value; reason.append(option); }
      const reject = make('button','danger',scoped?'核验并退回补充':'退回补充'); reject.type = 'button'; reject.disabled = true;
      const actions = make('div','row start');
      const form = make('div','review-form');
      const decided = Boolean(item.decision)||item.state!=='ready',note=make('input'),noteId='card-note-'+Math.random().toString(36).slice(2),noteLabel=make('label','','身份核验备注（选填，2–150 字，请勿填写姓名、身份号码或联系方式）');note.id=noteId;noteLabel.htmlFor=noteId;note.type='text';note.maxLength=150;note.autocomplete='off';
      if (!decided) {
        form.append(reasonLabel, reason);if(unified)form.append(noteLabel,note);form.append(actions);
        actions.append(viewButton, approve, reject);
      } else {
        if(readOnly){actions.append(viewButton);form.append(make('p','help','仅供重新核对原证件与同版资料，已审结论不可修改或重复审批。'));}else if(!item.workflow_state)form.append(make('p','help',scoped?'原件目前不可再次查阅。若旧申请仍未完成，请联系主席核对历史待复核记录。':'原件目前不可再次查阅。如证件结论已记录但仍待资格审核，请在独立资格审核队列办理。'));
        form.append(actions);
      }
      if(unified&&['pending','awaiting_reviewer'].includes(item.workflow_state)&&item.workflow_retry_allowed===1){
        const handed=item.workflow_state==='awaiting_reviewer';if(handed){form.prepend(noteLabel,note);noteLabel.textContent='原备注（原为空则留空，不可更改；勿填姓名、身份号码或联系方式）';}
        if(item.handoff_status_unavailable){inline.hidden=false;inline.textContent='交接状态暂未核实，请刷新后重试。';}
        const retry=make('button','primary',handed?'继续原资格审批':'继续同步');retry.type='button';actions.append(retry);
        retry.addEventListener('click',async()=>{
          if(retry.disabled||disposed||cardLoading||cardMutating)return;
          cardMutating=true;refreshCards.disabled=true;retry.disabled=true;inline.hidden=false;inline.textContent='正在确认原核验决定…';
          try{
            const r=await cardJson('workflow',{action:'retry',caseId:item.case_id,...(handed?{note:note.value.trim()}:{})});
            if(disposed||!card.isConnected)return;
            const exact=r?.caseId===item.case_id&&r.result===item.decision&&['pending','awaiting_reviewer','finalized','manual_review','completed_independently'].includes(r.state)&&['pending','sending','sent','stale','closed','conflict','manual'].includes(r.delivery_state);
            const message=exact?workflowMessage(r,scoped):'原核验决定回执尚未核实，请核对刷新后的办理状态。';
            say(message);
            const [fresh]=await Promise.all([loadCards(),refreshIndependent()]);
            // An exact, unchanged pending receipt can reuse the same row. Restore
            // its explicit retry only after the fresh authority queue retained it.
            if(fresh===true&&!disposed&&card.isConnected&&cardRows.get(String(item.case_id))?.node===card){
              inline.hidden=false;inline.textContent=message;
              if(exact&&r.state===item.workflow_state&&r.delivery_state===item.delivery_state)retry.disabled=false;
            }
          }catch(error){if(!disposed){inline.textContent=error?.message||'暂未确认，请稍后继续原决定。';retry.disabled=false;}}
          finally{cardMutating=false;if(!disposed)refreshCards.disabled=cardLoading;}
        });
      }
      card.append(title, meta, form, previewPair, inline);
      let currentUrl = null,selection=null;
      let read = false;
      const canDecide = () => read && !decided && activePreview===selection && !cardLoading && !cardMutating;
      const sync = () => { approve.disabled = !canDecide(); reject.disabled = !(canDecide() && Boolean(reason.value)); };
      const clearPreview = () => {if(activePreview===selection){activePreview=null;selection?.controller.abort();}selection=null;revoke(currentUrl);currentUrl=null;image.removeAttribute('src');image.hidden=true;comparison.hidden=true;comparison.replaceChildren();inline.hidden=true;read=false;sync();};
      reason.addEventListener('change', sync);
      viewButton.addEventListener('click', async () => {
        if(viewButton.disabled||cardLoading||cardMutating||disposed)return;
        clearPreviews();clearPreview();const selected={controller:new AbortController(),clear:clearPreview,card};selection=activePreview=selected;
        viewButton.disabled = true;inline.hidden=false;inline.textContent=(unified||readOnly)?'正在加载证件和同版申请资料…':'正在读取当前版本证件…';
        const requestEpoch=cardEpoch;
        try {
          const bundle=(unified||readOnly)?await readBundle(item.case_id,selected.controller.signal):null,blob=bundle?bundle.blob:await readCard(item.case_id,selected.controller.signal);
          if (disposed || requestEpoch!==cardEpoch || activePreview!==selected || !card.isConnected) return;
          currentUrl = URL.createObjectURL(blob); objects.add(currentUrl);
          image.src = currentUrl;
          // The authenticated byte response is not proof that the browser
          // displayed the image. CSP or malformed image data can block decoding.
          try{await image.decode();}catch{throw new Error('证件图片无法显示，请重新查阅。');}
          checkExpiry();
          if(disposed||requestEpoch!==cardEpoch||activePreview!==selected||!card.isConnected){if(selection===selected)clearPreview();return;}
          if(!image.complete||image.naturalWidth<1||image.naturalHeight<1)throw new Error('证件图片无法显示，请重新查阅。');
          if(detailsEnabled||readOnly){
            const detail=bundle?bundle.detail:await cardJson('details',{caseId:item.case_id},selected.controller.signal);
            if(disposed||requestEpoch!==cardEpoch||activePreview!==selected||!card.isConnected){if(selection===selected)clearPreview();return;}
            if(!detail||Object.keys(detail).length!==6||detail.caseId!==item.case_id||detail.application_version!==item.application_version||typeof detail.name!=='string'||!detail.name.trim()||!/^\d{10}$/.test(detail.uid)||!/^\d{4}-\d{2}-\d{2}$/.test(detail.from)||!/^\d{4}-\d{2}-\d{2}$/.test(detail.to))throw new Error('无法核实同版申请资料，请重新查阅。');
            const dl=make('dl','card-details');
            for(const [label,value] of [['申请英文姓名',detail.name],['HKU UID',detail.uid],['在读开始日期',detail.from],['在读结束日期',detail.to]]){const dt=make('dt','',label),dd=make('dd','',value);dd.dataset.userContent='';dl.append(dt,dd);}
            comparison.append(make('h4','','同版申请资料'),dl,make('p','help','请与左侧证件逐项对照；以上为申请人填报信息，并非自动识别或验证结论。'));comparison.hidden=false;
          }
          image.hidden = false;
          read = true;sync();
          inline.hidden = false; inline.textContent = readOnly?'已审证件及同版资料仅供只读查阅，访问已记录至审计。原审核结论不变。':detailsEnabled?'当前版本证件及申请资料已成功加载，访问已记录至审计。请逐项人工核对。':'当前版本证件已成功加载，访问已记录至审计。请独立核对在校身份信息；段位、擅长英雄与战力仅作招募展示，不是核验条件。';
        } catch (error) {
          if(selection===selected){clearPreview();if(!disposed&&requestEpoch===cardEpoch&&card.isConnected){inline.hidden=false;inline.textContent=error?.message||'暂时无法查阅证件，请重试。';}}
        } finally { viewButton.disabled = false; }
      });
      const decide = async (result, reasonCode) => {
        if (!canDecide()) return;
        const remark=unified?note.value.trim():'';if(remark&&(remark.length<2||remark.length>150||(/[<>@\u0000-\u001f\u007f]|wechat|weixin|微信|邮箱|电话|手機|手机|联系方式|聯絡|email|phone|contact|mobile/i.test(remark.normalize('NFKC'))||remark.normalize('NFKC').replace(/[^0-9]/g,'').length>=8))){inline.hidden=false;inline.textContent='备注可留空，填写时须为 2–150 字，不得填写姓名、身份号码或联系方式。';note.focus();return;}
        if (!confirm(scoped?(result==='approved'?'确认当前版本证件核验通过并批准本届参赛资格？':'确认当前版本证件与参赛资格一并退回补充？')+' 将登记同一审核决定；若跨库未确认，可继续原决定，无需重复核验。':unified?(result==='approved'?'确认当前版本证件核验通过，并尝试独立资格审批？':'确认当前版本证件退回补充，并尝试独立资格退回？')+' 若没有独立资格审批权限，仅送达证件结论，由有权限人员继续办理。':result === 'approved' ? '确认当前版本的私有证件核验通过？该结论仅用于核验 HKU 在读身份，与段位无关。' : '确认退回当前版本的私有证件（' + (reasonLabels[reasonCode] || reasonCode) + '）？申请人需补正后重新提交。')) return;
        cardMutating=true;refreshCards.disabled=true;approve.disabled = true; reject.disabled = true; viewButton.disabled = true; inline.hidden = false;inline.textContent=unified?'正在登记原核验决定并同步资格审核，请稍候…':'正在登记证件核验决定…';
        try {
          const receipt=unified?await cardJson('workflow',{action:'start',caseId:item.case_id,result,reason:reasonCode,note:remark}):await cardJson('decision',{caseId:item.case_id,result,reason:reasonCode});
          clearPreview();
          if(disposed||!card.isConnected)return;
          say(unified?workflowMessage(receipt,scoped):'证件核验结论已记录：'+(result==='approved'?'通过':'退回')+'。');
          if(unified)await Promise.all([loadCards(),refreshIndependent()]);else await loadCards('证件队列已刷新。');
        } catch (error) {
          inline.hidden = false; inline.textContent = error?.message || '未能记录证件核验结论。';
          viewButton.disabled = false; clearPreview();if(unified&&!disposed)await loadCards('办理状态已刷新，请核对原决定。');
        } finally {cardMutating=false;if(!disposed)refreshCards.disabled=cardLoading;}
      };
      approve.addEventListener('click', () => decide('approved', 'manual_checked'));
      reject.addEventListener('click', () => { if (!reason.value) { inline.hidden = false; inline.textContent = '请选择退回原因。'; return; } decide('returned', reason.value); });
      return card;
    }
    refreshCards.addEventListener('click', () => {if(cardMutating||cardLoading)return;say('');loadCards();});
    prev.addEventListener('click',()=>{if(!cardMutating&&!cardLoading)loadCards('',Math.max(0,cardPage-1));});
    next.addEventListener('click',()=>{if(!cardMutating&&!cardLoading)loadCards('',cardPage+1);});

    let loadOperators=null;
    if(user.role==='chair'){
      const panel=section('证件核验员权限','主席负责授予和撤销管理员核验权限。仅获授权的核验人员可查阅证件，且不得审核本人。');
      const refresh=make('button','','刷新核验员');refresh.type='button';const state=make('p','help');state.setAttribute('role','status');
      const list=make('ul','list');panel.append(refresh,state,list);let busy=false,firstLoad=true;
      loadOperators=async(message='')=>{
        if(disposed)return;
        refresh.disabled=true;list.replaceChildren();const finish=firstLoad?window.pkcInitialLoading?.(panel,'正在读取核验员…','Loading verifier privileges…'):null;firstLoad=false;state.textContent=message||(finish?'':'正在读取核验员…');
        try{
          const result=await cardJson('operators',{});
          if(disposed||!panel.isConnected)return;
          if(!Array.isArray(result?.operators)||result.operators.some(row=>typeof row.id!=='string'||typeof row.alias!=='string'||typeof row.enabled!=='boolean'))throw new Error('核验员列表格式异常。');
          state.textContent=message||'';
          if(!result.operators.length)list.append(make('li','empty','尚无已关联官网账号的管理员。'));
          for(const actor of result.operators){
            const row=make('li'),info=make('div'),button=make('button',actor.enabled?'danger':'primary',actor.enabled?'撤销核验权限':'授予核验权限');
            info.append(make('strong','',actor.alias),make('span','meta',actor.enabled?'已授权':'未授权'));button.type='button';
            button.setAttribute('aria-label',(actor.enabled?'撤销核验权限：':'授予核验权限：')+actor.alias);
            row.append(info,button);list.append(row);
            button.addEventListener('click',async()=>{
              const enable=!actor.enabled;if(busy||disposed||!confirm((enable?'授予':'撤销')+'「'+actor.alias+'」学生证核验权限？'))return;
              busy=true;refresh.disabled=true;for(const entry of list.querySelectorAll('button'))entry.disabled=true;
              try{const response=await cardJson('grant',{target:actor.id,enabled:enable});if(response?.enabled!==enable)throw new Error('授权结果无法确认。');await loadOperators(enable?'核验权限已授予。':'核验权限已撤销。');}
              catch(error){if(!disposed){state.textContent=error?.message||'授权状态尚未确认，请刷新核验员。';state.classList.add('error');list.replaceChildren();}}
              finally{busy=false;if(!disposed)refresh.disabled=false;}
            });
          }
          state.classList.remove('error');
        }catch(error){if(!disposed){state.textContent=error?.message||'暂时无法读取核验员。';state.classList.add('error');}}
        finally{finish?.();if(!disposed)refresh.disabled=false;}
      };
      refresh.addEventListener('click',()=>loadOperators());
    }
    (async () => {
      const finish=window.pkcInitialLoading?.(view,'正在读取审核配置…','Loading review configuration…')||(()=>{}),deadline=window.pkcReadDeadline?.(15000,proofAbort.signal);
      try { config = await (await fetch('/api/auth/main/config', {credentials:'same-origin', cache:'no-store', headers:{Accept:'application/json'},signal:deadline?.signal||proofAbort.signal})).json(); }
      catch { config = null; }finally{deadline?.done();finish();}
      if (!config?.url || !config?.publicKey) {
        setReviewStatus('暂时无法读取官网登录配置，请刷新后重试。', true);
        reviewList.replaceChildren(); refreshReview.disabled = true;
        setCardStatus('暂时无法读取官网登录配置，请刷新后重试。', true);
        cardList.replaceChildren(); refreshCards.disabled = true;
        return;
      }
      if(disposed)return;
      if(user.role==='chair')cardPanel.hidden=config.chairCardReview!==true;
      if(user.role==='chair'&&config.chairCardReview!==true)await Promise.all([loadReview(),loadOperators()]);else await Promise.all([loadCards(),...(user.role==='chair'?[loadOperators()]:[])]);
    })();
    return dispose;
  };
})();
