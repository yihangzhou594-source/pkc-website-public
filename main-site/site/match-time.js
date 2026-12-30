(() => {
  const message = document.querySelector('#message');
  const panel = document.querySelector('#panel');
  const refresh = document.querySelector('#refresh');
  const select = document.querySelector('#match');
  function serviceOrigin() {
    if (!window.pkcRalllyOrigin) return null;
    const url = new URL(window.pkcRalllyOrigin);
    const loopback = ['localhost','127.0.0.1'];
    const local = url.protocol === 'http:' && loopback.includes(location.hostname) && loopback.includes(url.hostname);
    if ((!local && url.protocol !== 'https:') || url.origin === location.origin ||
        url.href !== url.origin + '/') throw new Error('约时服务地址配置错误。');
    return url.origin;
  }
  function render() {
    panel.replaceChildren();
    panel.hidden = !select.options.length;
    if (panel.hidden) return;
    const invite = select.value;
    const origin = serviceOrigin();
    if (!origin) { panel.textContent = '本站 Rallly 服务尚未配置。'; return; }
    if (!invite) { panel.textContent = '赛务尚未绑定本场投票。'; return; }
    if (!/^[A-Za-z0-9_-]{4,100}$/.test(invite)) throw new Error('本场邀请标识无效。');
    const link = document.createElement('a');
    link.href = origin + '/invite/' + invite + '/vote';
    link.rel = 'noreferrer';
    link.textContent = '进入本场 Rallly 投票';
    panel.append(link);
  }
  async function load() {
    refresh.disabled = true;
    panel.hidden = true;
    const previous = select.selectedOptions[0]?.text;
    select.replaceChildren();
    message.textContent = '正在读取比赛…';
    try {
      const rows = await window.pkcRalllyMatches();
      for (const row of rows) select.add(new Option(row.code,row.invite || '',false,row.code === previous));
      render();
      message.textContent = rows.length ? '' : '当前账号没有可参与约时的比赛。';
    } catch(e) { message.textContent = e.message; }
    finally { refresh.disabled = false; }
  }
  const organizer = document.querySelector('#organizer');
  const origin = serviceOrigin();
  if (origin) { organizer.href = origin + '/new'; organizer.hidden = false; }
  select.onchange = render;
  refresh.onclick = load;
  load();
})();