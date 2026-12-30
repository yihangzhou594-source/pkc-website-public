(() => {
  const names = {handle:'经办签名',review:'纪律组复核签名',authorize:'负责人签名并批准'};
  window.pkcDiscipline = async (doc,parent) => {
    const section=document.createElement('section');
    parent.append(section);
    const add=(tag,text,target=section)=>{
      const n=document.createElement(tag);
      n.textContent=text; target.append(n); return n;
    };
    const call=(action,extra={})=>window.pkcDocuments('discipline:'+action,{id:doc.id,version:doc.version,...extra});
    async function render() {
      const data=await call('view');
      section.replaceChildren();
      add('h3','纪律处理签认');
      for (const record of data.records) add('p',names[record.stage]+'　'+record.notation+'　'+new Date(record.signed_at).toLocaleString('zh-HK',{timeZone:'Asia/Hong_Kong'}));
      if (!data.can_sign || !data.next) return;
      const form=add('form','');
      const label=add('label',names[data.next]+'（本人填写）',form);
      const input=add('input','',label);
      input.required=true; input.maxLength=120; input.name='notation';
      const submit=add('button',names[data.next],form);
      submit.type='submit';
      const msg=add('p','',form);
      msg.setAttribute('role','alert');
      form.onsubmit=async event=>{
        event.preventDefault(); submit.disabled=true;
        try {await call(data.next,{notation:input.value.trim()}); await render();}
        catch(error){msg.textContent=error.message;submit.disabled=false;}
      };
    }
    try {await render();} catch(error){add('p',error.message).setAttribute('role','alert');}
  };
})();
