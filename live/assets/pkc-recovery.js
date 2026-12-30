/* ============================================================
   PKC · 数据恢复
   历史版本、完整 JSON 备份 / 导入与关键操作记录。
   ============================================================ */
(function () {
  const TYPES = {
    library: "队伍与系列赛",
    matches: "对局数据",
    bracket: "淘汰赛赛程",
    heroStats: "英雄胜率",
    prefs: "导出偏好",
    heroPick: "英雄配图",
    context: "当前场次",
  };
  const CORE_KEYS = Object.keys(TYPES);
  const CONFLICT_KEYS = new Set(["library", "matches", "bracket", "heroPick", "heroStats"]);
  let dialog = null;
  let activeKey = "matches";
  let versionsCache = new Map();
  let versionRequest=0, mutationBusy=false,recoveryNeedsReload=false;

  const status = (message,{reload=recoveryNeedsReload}={}) => {
    const el=document.getElementById("dataRecoveryStatus");
    if(!el)return;el.textContent=message;
    if(reload){
      const action=document.createElement("button");action.type="button";action.className="mini";action.textContent="核对后重新加载";
      action.onclick=()=>{if(confirm("重新加载会丢弃未保存的本地草稿。请确认已复制或导出需要保留的内容。继续？"))location.reload();};
      el.append(action);
    }
  };
  function blocksNormalWrites(){return mutationBusy||recoveryNeedsReload;}
  async function waitPendingNormalWrites(){
    const tasks=typeof STORE_QUEUES==="undefined"?[]:[...STORE_QUEUES.values()];
    if(typeof contextRequestTask!=="undefined"&&contextRequestTask)tasks.push(contextRequestTask);
    const done=Promise.allSettled(tasks);
    if(!tasks.length||typeof AbortSignal==="undefined"||typeof AbortSignal.timeout!=="function"){await done;return;}
    const timeout=AbortSignal.timeout(15000);
    const expired=new Promise((_,reject)=>timeout.addEventListener("abort",()=>reject(new Error("已发出的普通保存尚未结束，本次恢复或导入未开始，请稍后核对重试")),{once:true}));
    await Promise.race([done,expired]);
  }

  const fmtTime = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value || "未知时间") : date.toLocaleString("zh-CN", { hour12: false });
  };
  const versionTime = (name) => {
    const match = String(name || "").match(/(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z\.json$/);
    return match ? `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5] || "000"}Z` : name;
  };
  const fmtSize = (bytes) => bytes >= 1024 ? (bytes / 1024).toFixed(1) + " KB" : bytes + " B";

  async function fetchJson(url, options) {
    const response = await fetch(url, options);
    let result;
    try { result=await response.json(); } catch { throw new Error("服务响应无法确认（HTTP " + response.status + "）"); }
    if (!response.ok) {
      const error=new Error(result?.message || result?.error || ("HTTP " + response.status));
      error.httpStatus=response.status;throw error;
    }
    if(response.redirected)throw new Error("服务响应无法确认，请重新登录后核对");
    return { result, response };
  }
  function requireStoreReceipt(receipt,key){
    if(receipt.result?.ok!==true||receipt.result.key!==key||!receipt.response.headers.get("X-PKC-Rev"))
      throw new Error("数据写入回执未确认");
  }
  function requireContextReceipt(receipt,expected,revision){
    const result=receipt.result;
    if(result?.conflict!==false||!result.context||result.revision!==revision+1||result.context.revision!==result.revision
      ||["seriesId","gameId","matchKey"].some(key=>String(result.context[key]||"")!==String(expected?.[key]||""))
      ||(Object.hasOwn(result,"projectionPending")&&typeof result.projectionPending!=="boolean"))
      throw new Error("场次同步回执未确认");
    return result.projectionPending===true;
  }
  async function audit(action, detail = "", key = "") {
    try {
      await fetch("/api/store/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, detail, key }),
      });
    } catch { /* local service may be restarting; the data change must still proceed */ }
  }

  async function snapshotBeforeChange(action, keys = ["library", "matches", "bracket"], detail = "") {
    try {
      const response = await fetch("/api/store/snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, keys, detail }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.snapshots) || !result.snapshots.length) {
        status("操作前快照未写入；本次修改仍会继续，自动备份仍可尝试恢复");
      }
    } catch {
      status("操作前快照未写入；本次修改仍会继续，自动备份仍可尝试恢复");
    }
  }

  async function collectBackup() {
    const data = {};
    for (const key of CORE_KEYS) {
      const { result } = await fetchJson("/api/store/" + key, { cache: "no-store" });
      data[key] = result;
    }
    return {
      format: "pkc-full-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      data,
    };
  }

  function downloadJson(payload) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    if (typeof downloadBlob === "function") {
      downloadBlob(blob, "PKC_完整备份_" + stamp + ".json");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "PKC_完整备份_" + stamp + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function validateBackup(payload) {
    if (!payload || payload.format !== "pkc-full-backup" || payload.version !== 1) {
      throw new Error("不是受支持的 PKC 完整备份");
    }
    const data = payload.data;
    if (!data || typeof data !== "object") throw new Error("备份缺少 data");
    if (data.library && !Array.isArray(data.library.series)) throw new Error("队伍库结构不正确");
    if (data.matches && (!data.matches.games || typeof data.matches.games !== "object")) throw new Error("对局数据结构不正确");
    if (data.bracket && typeof data.bracket !== "object") throw new Error("赛程结构不正确");
    return CORE_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(data, key));
  }

  async function importBackup(payload) {
    if(blocksNormalWrites()){status(recoveryNeedsReload?"部分恢复或导入尚待核对，请先保存草稿并重新加载。":"已有恢复或导入正在处理，请等待结果",{reload:recoveryNeedsReload});return false;}
    const keys = validateBackup(payload);
    if (!keys.length) throw new Error("备份中没有可导入的数据");
    const counts = dataSummary(payload.data);
    if (!confirm("完整导入会覆盖当前 " + counts + "。\n每个文件都会先保留当前版本。继续吗？")) return false;
    mutationBusy=true;
    const completed=[];let reloadScheduled=false,currentKey='', attempted=false;
    try {
      status("正在等待已发出的普通保存结束…");
      await waitPendingNormalWrites();
      status("正在按项导入数据备份…");
      for(const key of keys){
        currentKey=key;attempted=false;
        if(key==='context'){
          const current=await fetchJson("/api/competition/context",{cache:"no-store"});
          if(!Number.isSafeInteger(current.result?.revision))throw new Error("无法确认当前场次版本");
          attempted=true;
          const receipt=await fetchJson("/api/competition/context",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({context:payload.data.context,revision:current.result.revision})});
          if(requireContextReceipt(receipt,payload.data.context,current.result.revision)){
            completed.push(key);
            const error=new Error("数据已保存，导播同步未确认");error.projectionPending=true;throw error;
          }
        }else{
          const current=await fetchJson("/api/store/"+key,{cache:"no-store"});
          const headers={"Content-Type":"application/json","X-PKC-Force-Backup":"1"};
          if(CONFLICT_KEYS.has(key)){
            const rev=current.response.headers.get("X-PKC-Rev");
            if(rev===null)throw new Error("无法确认当前数据版本");
            headers["X-PKC-Base-Rev"]=rev;
          }
          attempted=true;
          const receipt=await fetchJson("/api/store/"+key,{method:"POST",headers,body:JSON.stringify(payload.data[key])});
          requireStoreReceipt(receipt,key);
        }
        completed.push(key);
      }
      await audit("import-json", "完整备份导入：" + keys.join("、"), "all");
      status("完整备份已导入，正在重新加载…");
      reloadScheduled=true;setTimeout(() => location.reload(), 700);
      return true;
    }catch(error){
      if(completed.length||attempted&&!(error.httpStatus>=400&&error.httpStatus<500))recoveryNeedsReload=true;
      const rest=keys.slice(keys.indexOf(currentKey)+1).map(key=>TYPES[key]);
      const confirmed=completed.length?completed.map(key=>TYPES[key]).join("、"):"无";
      if(error.projectionPending)throw new Error("已确认导入："+confirmed+"；当前场次数据已保存，导播同步未确认。请先在导播台核对，不要直接重复导入。");
      const uncertain=attempted&&!(error.httpStatus>=400&&error.httpStatus<500)?"写入结果未确认":"未完成";
      throw new Error("已确认导入："+confirmed+"；"+(TYPES[currentKey]||"导入前检查")+uncertain+"（"+error.message+"）"+(rest.length?"；未执行："+rest.join("、"):"")+"。请先核对服务器最新数据，不要直接重复导入。");
    }finally{if(!reloadScheduled)mutationBusy=false;}
  }
  function dataSummary(data) {
    const series = data?.library?.series || [];
    const games = series.reduce((sum, item) => sum + ((data?.matches?.games?.[item.id] || []).length), 0);
    return series.length + " 个系列赛、" + games + " 局、"
      + series.reduce((sum, item) => sum + ((item.teams || []).length), 0) + " 支队伍";
  }

  function closeDialog() {
    if (dialog) dialog.remove();
    dialog = null;versionRequest++;
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement("div");
    dialog.className = "pkc-recovery-backdrop";
    dialog.innerHTML = `
      <section class="pkc-recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="pkcRecoveryTitle">
        <div class="pkc-recovery-head">
          <div><h2 id="pkcRecoveryTitle">历史版本与操作记录</h2><p>恢复前会保留当前版本。恢复后可立即在当前页面继续修改。</p></div>
          <button class="pkc-recovery-close" type="button" data-recovery-close aria-label="关闭">×</button>
        </div>
        <div class="pkc-recovery-tabs"></div>
        <div class="pkc-backup-list"></div>
        <div class="pkc-recovery-msg" role="status" aria-live="polite"></div>
        <div class="pkc-audit-list"><h3>最近操作</h3><div class="pkc-audit-items"></div></div>
      </section>`;
    const tabs = dialog.querySelector(".pkc-recovery-tabs");
    for (const [key, label] of Object.entries(TYPES)) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.key = key;
      button.textContent = label;
      button.onclick = () => switchKey(key);
      tabs.append(button);
    }
    dialog.querySelector("[data-recovery-close]").onclick = closeDialog;
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeDialog();
    });
    document.body.append(dialog);
    return dialog;
  }

  async function loadVersions(key, force) {
    if (!force && versionsCache.has(key)) return versionsCache.get(key);
    const { result } = await fetchJson("/api/store/backups?key=" + encodeURIComponent(key), { cache: "no-store" });
    if(result?.ok!==true||result.key!==key||!Array.isArray(result.versions))throw new Error("版本列表响应无法确认");
    versionsCache.set(key, result.versions);
    return result.versions;
  }

  async function switchKey(key) {
    activeKey = key;
    if (!dialog) return;
    const host=dialog, request=++versionRequest;
    const isCurrent=()=>dialog===host&&request===versionRequest&&activeKey===key;
    dialog.querySelectorAll(".pkc-recovery-tabs button").forEach((button) => {
      button.classList.toggle("on", button.dataset.key === key);
    });
    const list = dialog.querySelector(".pkc-backup-list");
    const message = dialog.querySelector(".pkc-recovery-msg");
    list.textContent = "正在读取版本…";
    try {
      const versions = await loadVersions(key, true);
      if(!isCurrent())return;
      list.replaceChildren();
      if (!versions.length) {
        const empty = document.createElement("div");
        empty.className = "hint";
        empty.textContent = "这个数据项还没有历史版本。";
        list.append(empty);
        return;
      }
      versions.forEach((version) => {
        const row = document.createElement("div");
        row.className = "pkc-backup-row backup-option";
        const copy = document.createElement("div");
        const title = document.createElement("b");
        title.textContent = fmtTime(versionTime(version.name));
        const file = document.createElement("span");
        file.textContent = version.name;
        copy.append(title, file);
        const size = document.createElement("span");
        size.className = "size";
        size.textContent = fmtSize(version.size || 0);
        const restore = document.createElement("button");
        restore.type = "button";
        restore.textContent = "恢复此版";
        restore.onclick = () => restoreVersion(key, version, restore);
        row.append(copy, size, restore);
        list.append(row);
      });
    } catch (error) {
      if(!isCurrent())return;
      list.textContent = "读取失败：" + error.message;
    }
    if(isCurrent())message.textContent = "";
  }

  async function restoreVersion(key, version, button) {
    if(!dialog||activeKey!==key||blocksNormalWrites()){status(recoveryNeedsReload?"部分恢复或导入尚待核对，请先保存草稿并重新加载。":"请选择当前版本，或等待正在处理的恢复/导入",{reload:recoveryNeedsReload});return;}
    if (!confirm("恢复「" + TYPES[key] + "」到 " + fmtTime(versionTime(version.name))
      + "？\n当前版本会先自动备份。")) return;
    const message = dialog.querySelector(".pkc-recovery-msg");
    mutationBusy=true;button.disabled = true;
    message.textContent = "正在等待已发出的普通保存结束…";
    let attempted=false,restored=false,reloadScheduled=false;
    try {
      await waitPendingNormalWrites();
      message.textContent="正在恢复…";
      const current = await fetchJson("/api/store/" + key, { cache: "no-store" });
      const baseRev=current.response.headers.get("X-PKC-Rev");
      if(baseRev===null)throw new Error("无法确认当前数据版本");
      attempted=true;
      const receipt=await fetchJson("/api/store/restore", {
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({key,name:version.name,baseRev}),
      });
      if(receipt.result?.ok!==true||receipt.result.key!==key||receipt.result.restored?.name!==version.name||typeof receipt.result.rev!=="string"||!receipt.result.rev)
        throw new Error("恢复回执未确认");
      restored=true;
      if (key === "context") {
        const ctx = await fetchJson("/api/competition/context", { cache: "no-store" });
        if(!Number.isSafeInteger(ctx.result?.revision))throw new Error("无法确认当前场次版本");
        const synced=await fetchJson("/api/competition/context", {
          method: "POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({context:ctx.result.context,revision:ctx.result.revision}),
        });
        if(requireContextReceipt(synced,ctx.result.context,ctx.result.revision)){
          const error=new Error("数据已保存，导播同步未确认");error.projectionPending=true;throw error;
        }
      }
      versionsCache.delete(key);
      message.textContent = "已恢复，正在刷新页面…";
      reloadScheduled=true;setTimeout(() => location.reload(), 600);
    } catch (error) {
      const feedback=error.projectionPending?"数据已保存，导播同步未确认。请先在导播台核对，不要直接重复恢复。":(restored?"已确认恢复，但当前场次同步未确认：":attempted&&!(error.httpStatus>=400&&error.httpStatus<500)?"恢复写入结果未确认：":"恢复未完成：")+error.message+"。请先核对最新数据，不要直接重试。";
      if(restored||attempted&&!(error.httpStatus>=400&&error.httpStatus<500))recoveryNeedsReload=true;
      message.textContent=feedback;status(feedback,{reload:recoveryNeedsReload});button.disabled=false;
    }finally{if(!reloadScheduled)mutationBusy=false;}
  }
  async function loadAudit() {
    if (!dialog) return;
    const host = dialog.querySelector(".pkc-audit-items");
    try {
      const { result } = await fetchJson("/api/store/audit?limit=40", { cache: "no-store" });
      if(result?.ok!==true||!Array.isArray(result.entries))throw new Error("操作记录响应无法确认");
      const entries = result.entries;
      host.replaceChildren();
      if (!entries.length) {
        const empty = document.createElement("div");
        empty.className = "hint";
        empty.textContent = "还没有恢复、完整导入或清空记录。";
        host.append(empty);
        return;
      }
      entries.forEach((entry) => {
        const row = document.createElement("div");
        row.className = "pkc-audit-item";
        const time = document.createElement("span");
        time.textContent = fmtTime(entry.at);
        const detail = document.createElement("span");
        detail.textContent = entry.detail || entry.action;
        row.append(time, detail);
        host.append(row);
      });
    } catch (error) {
      host.textContent = "操作记录读取失败：" + error.message;
    }
  }

  async function open() {
    ensureDialog();
    await Promise.all([switchKey(activeKey), loadAudit()]);
    dialog?.querySelector(".pkc-recovery-close")?.focus();
  }

  async function exportBackup() {
    status("正在整理完整备份…");
    try {
      const payload = await collectBackup();
      downloadJson(payload);
      await audit("export-json", dataSummary(payload.data), "all");
      status("完整备份已导出");
    } catch (error) {
      status("备份导出失败：" + error.message);
    }
  }

  async function handleImportFile(input) {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    status("正在校验备份…");
    try {
      const payload = JSON.parse(await file.text());
      await importBackup(payload);
    } catch (error) {
      status("备份未全部导入：" + error.message,{reload:recoveryNeedsReload});
    }
  }

  function init() {
    document.getElementById("btnDataHistory")?.addEventListener("click", open);
    document.getElementById("btnBackupJson")?.addEventListener("click", exportBackup);
    document.getElementById("fileDataImport")?.addEventListener("change", (event) => handleImportFile(event.target));
  }

  window.PKC_RECOVERY = {
    open,
    audit,
    snapshotBeforeChange,
    exportBackup,
    serialize: collectBackup,
    importPayload: importBackup,
    blocksNormalWrites,
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
