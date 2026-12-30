(() => {
  const labels = {accept:'受理',reject:'不予受理',supplement_notice:'发送补正通知',supplement:'提交补正',decision:'登记裁决送达'};
  const format = new Intl.DateTimeFormat('zh-HK',{timeZone:'Asia/Hong_Kong',dateStyle:'medium',timeStyle:'short'});
  window.pkcCaseClock = async (doc, parent) => {
    const box = document.createElement('section');
    parent.append(box);
    function node(tag, text, target=box) {
      const element = document.createElement(tag);
      element.textContent = text;
      target.append(element);
      return element;
    }
    async function render() {
      const data = await window.pkcDocuments('clock:view',{id:doc.id,version:doc.version});
      box.replaceChildren();
      node('h3','案件期限');
      if (!data.received) { node('p','正式发送后开始计算受理期限。'); return; }
      const dl = node('dl','');
      const late = data.intake && Date.parse(data.intake.received)>Date.parse(data.intake.due);
      if(data.intake) {
        node('dt',data.intake.basis+'起算的申诉截止',dl);
        node('dd',format.format(new Date(data.intake.due))+(late ? '（逾期收件）' : ''),dl);
      }
      for (const [key,label] of [['received','正式收件'],['accept_due','受理截止'],['notice_due','补正通知截止'],['supplement_due','补正截止'],['decision_due','裁决截止']]) {
        if (data[key]) { node('dt',label,dl); node('dd',format.format(new Date(data[key])),dl); }
      }
      const done = new Set(data.steps.map(step=>step.step));
      for (const step of data.steps) node('p',format.format(new Date(step.time))+'　'+labels[step.step]+'　'+step.reason);
      if (done.has('decision') || done.has('reject')) return;
      const options = data.admin ? (data.accepted ? ['supplement_notice','decision'] : ['accept','reject']) :
        (data.applicant && data.supplement_due ? ['supplement'] : []);
      const available = options.filter(action=>!done.has(action));
      if (!available.length) return;
      const form = node('form','');
      const op = node('label','办理事项',form);
      const select = node('select','',op);
      select.name = 'step';
      for (const item of available) select.add(new Option(labels[item],item));
      const wrapper = node('label','办理说明（必填）',form);
      const reason = node('textarea','',wrapper);
      reason.name='reason'; reason.required=true; reason.maxLength=8000;
      let exception;
      if(late && available.includes('accept')) {
        const label=node('label','适用第8.1.4条逾期例外（在办理说明中填写核验依据）',form);
        exception=node('input','',label); exception.type='checkbox'; exception.name='late_exception';
      }
      const submit = node('button','确认办理',form);
      submit.type='submit';
      const message=node('p','',form);
      message.setAttribute('role','alert');
      form.onsubmit=async event=>{
        event.preventDefault(); submit.disabled=true;
        try {
          await window.pkcDocuments('clock:'+select.value,{id:doc.id,version:doc.version,reason:reason.value.trim(),late_exception:!!exception?.checked});
          await render();
        } catch(error) { message.textContent=error.message; submit.disabled=false; }
      };
    }
    try { await render(); } catch(error) { node('p',error.message).setAttribute('role','alert'); }
  };
})();
