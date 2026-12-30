(() => {
  if (location.pathname.split("/").filter(Boolean)[1] !== "music") return;
  const audio = new Audio();
  const obsToken = new URLSearchParams(location.search).get("obs_token");
  audio.preload = "none";
  const button = document.createElement("button");
  button.type = "button";
  button.hidden = true;
  button.textContent = "启用 OBS 配乐";
  button.style.cssText = "position:absolute;top:4px;left:4px;z-index:99";
  document.body.append(audio, button);
  let revision = "";
  let current = null;
  let attempt = 0;

  function align() {
    if (!current || !Number.isFinite(audio.duration) || !audio.duration) return;
    let position = current.position;
    if (current.playing) position += Math.max(0, Date.now() - current.updatedAt) / 1000;
    if (current.loop) position %= audio.duration;
    else position = Math.min(position, audio.duration);
    if (Math.abs(audio.currentTime - position) > 0.6) audio.currentTime = position;
  }

  audio.addEventListener("loadedmetadata", align);
  const play = () => {
    const token = ++attempt;
    audio.play().then(() => {
      if (token === attempt) button.hidden = true;
    }).catch(() => {
      if (token !== attempt || !current?.playing) return;
      revision = "";
      button.hidden = false;
    });
  };
  button.onclick = play;
  window.PKCObsMusic = {
    update(next) {
      const key = JSON.stringify(next);
      if (key === revision) return;
      revision = key;
      const previous = current;
      current = next;
      ++attempt;
      button.hidden = true;
      const status = document.getElementById("status");
      if (status) status.style.display = "none";
      if (!next?.src) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        return;
      }
      if (previous?.src !== next.src) {
        const url = new URL(next.src, location.origin);
        if (obsToken) url.searchParams.set("obs_token", obsToken);
        audio.src = url.href;
      }
      audio.volume = next.volume;
      audio.loop = next.loop;
      align();
      if (next.playing) {
        play();
      } else {
        audio.pause();
      }
    },
  };
})();
