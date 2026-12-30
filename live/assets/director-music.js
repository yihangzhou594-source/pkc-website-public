(() => {
  const panel = document.getElementById("wkMusic");
  const track = document.getElementById("wkMusicTrack");
  const audio = document.getElementById("wkMusicAudio");
  const playButton = document.getElementById("wkMusicPlay");
  const position = document.getElementById("wkMusicPosition");
  const volume = document.getElementById("wkMusicVolume");
  const volumeValue = document.getElementById("wkMusicVolumeValue");
  const loop = document.getElementById("wkMusicLoop");
  const file = document.getElementById("wkMusicFile");
  const status = document.getElementById("wkMusicStatus");
  const scene = document.getElementById("wkMusicScene");
  const cue = document.getElementById("wkMusicCue");
  const output = document.getElementById("wkMusicOutput");
  const copyObs = document.getElementById("wkMusicCopyObs");
  const returnUrl = document.getElementById("wkMusicReturnUrl");
  const monitor = document.getElementById("wkMusicMonitor");
  const returnAudio = document.getElementById("wkMusicReturnAudio");
  const monitorStatus = document.getElementById("wkMusicMonitorStatus");
  const micButton = document.getElementById("wkMusicMic");
  const micStatus = document.getElementById("wkMusicMicStatus");
  let localMix = null;
  let localUrl = "";
  let onAirScene;
  let sceneListKey;
  const storageKey = "pkc.director.musicCues";
  let musicWrite = Promise.resolve();
  let cueSaving = false;
  let cloudCues = null;
  let publishTimer;
  const cues = new Map();
  try {
    for (const [id, value] of Object.entries(JSON.parse(localStorage.getItem(storageKey)) || {})) cues.set(id, value);
    output.value = localStorage.getItem("pkc.director.musicOutput") === "obs" ? "obs" : "local";
    returnUrl.value = localStorage.getItem("pkc.director.obsAudioReturn") || "";
    const savedVolume = Number(localStorage.getItem("pkc.director.musicVolume") ?? 100);
    if (Number.isFinite(savedVolume)) volume.value = String(Math.max(0, Math.min(100, savedVolume)));
  } catch {}
  // 曲目编号和比赛环节采用 COA IX 合集 BV1RndaBWErn 的分 P 标注。
  const tracks = [
    ["04", "赛前"],
    ["10", "BP"],
    ["12", "巅峰对决"],
    ["13", "区域选择"],
    ["16", "胜利"],
    ["18", "解说席"],
  ];
  const options = tracks.map(([page, title]) => [title, `/assets/music/coa-ix-p${page}.mp3`]);
  track.append(...options.map(([title, url]) => new Option(title, url)));
  cue.append(new Option("保持当前音乐", ""), new Option("暂停音乐", "pause"),
    ...options.map(([title, url]) => new Option(title, url)));

  function applyVolume() {
    audio.volume = Number(volume.value) / 100;
    volumeValue.textContent = volume.value + "%";
  }
  applyVolume();
  volume.oninput = () => {
    applyVolume();
    try { localStorage.setItem("pkc.director.musicVolume", volume.value); } catch {}
  };
  playButton.onclick = () => {
    if (!audio.paused) audio.pause();
    else audio.play().catch(() => {
      status.textContent = "无法播放，请检查音频是否可用后重试。";
    });
  };
  function syncTransport() {
    playButton.textContent = audio.paused ? "播放" : "暂停";
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    position.disabled = !duration;
    position.max = duration;
    if (!position.matches(":active")) position.value = audio.currentTime;
  }
  for (const event of ["play", "pause", "ended", "loadedmetadata", "durationchange", "timeupdate", "emptied"]) {
    audio.addEventListener(event, syncTransport);
  }
  position.onchange = () => { if (!position.disabled) audio.currentTime = Number(position.value); };

  function publishMusic(clear = false) {
    if (!clear && output.value !== "obs") return;
    const src = !clear && options.some(([, url]) => url === track.value) ? track.value : null;
    const body = {
      src, playing: Boolean(src && !audio.paused && !audio.ended),
      position: audio.currentTime, volume: audio.volume, loop: audio.loop,
    };
    musicWrite = musicWrite.then(async () => {
      const response = await fetch("/api/director/music", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("save");
    }).catch(() => {
      status.textContent = "OBS 配乐同步失败，请检查连接后重试。";
    });
  }

  function syncOutput() {
    const obs = output.value === "obs";
    audio.muted = obs || Boolean(localMix);
    copyObs.hidden = !obs;
    file.disabled = obs;
  }
  syncOutput();
  output.onchange = () => {
    clearTimeout(publishTimer);
    status.textContent = "";
    if (output.value === "obs" && track.value === localUrl) {
      track.selectedIndex = 0;
      switchTrack();
    }
    syncOutput();
    try { localStorage.setItem("pkc.director.musicOutput", output.value); } catch {}
    publishMusic(output.value !== "obs");
  };
  for (const event of ["play", "pause", "seeked", "ended", "volumechange"]) {
    audio.addEventListener(event, () => {
      if ((output.value === "obs" || localMix) && !audio.muted) audio.muted = true;
      syncLocalMix();
      clearTimeout(publishTimer);
      publishTimer = setTimeout(publishMusic, 120);
    });
  }

  function syncLocalMix() {
    if (!localMix) return;
    const { music } = localMix;
    if (music.src !== audio.src) music.src = audio.src;
    music.volume = audio.volume;
    music.loop = audio.loop;
    if (Number.isFinite(music.duration) && Math.abs(music.currentTime - audio.currentTime) > 0.5) {
      music.currentTime = audio.currentTime;
    }
    if (audio.paused || audio.ended) music.pause();
    else music.play().catch(() => {});
  }
  function stopLocalMix() {
    const mix = localMix;
    if (!mix) return;
    localMix = null;
    mix.stream.getTracks().forEach(track => track.stop());
    mix.music.pause();
    mix.monitor.pause();
    mix.monitor.srcObject = null;
    mix.context.close().catch(() => {});
    syncOutput();
    micButton.textContent = "开启麦克风＋音乐监听";
  }
  micButton.onclick = async () => {
    micStatus.textContent = "";
    if (localMix) { stopLocalMix(); return; }
    micButton.disabled = true;
    let stream;
    let context;
    try {
      context = new AudioContext();
      await context.resume();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true }, video: false,
      });
      const music = new Audio(audio.src);
      const micGain = context.createGain();
      micGain.gain.value = .6;
      const musicGain = context.createGain();
      musicGain.gain.value = .4;
      const mix = context.createMediaStreamDestination();
      context.createMediaStreamSource(stream).connect(micGain).connect(mix);
      context.createMediaElementSource(music).connect(musicGain).connect(mix);
      const monitorElement = new Audio();
      monitorElement.srcObject = mix.stream;
      localMix = { stream, context, music, monitor: monitorElement };
      stream.getAudioTracks()[0]?.addEventListener("ended", () => {
        if (localMix?.stream !== stream) return;
        stopLocalMix();
        micStatus.textContent = "麦克风已断开。";
      }, { once: true });
      syncOutput();
      syncLocalMix();
      await monitorElement.play();
      micButton.textContent = "停止本机混音监听";
      micStatus.textContent = "正在监听音乐＋麦克风。建议使用耳机以免回授。";
    } catch {
      if (localMix) stopLocalMix();
      else {
        stream?.getTracks().forEach(track => track.stop());
        context?.close().catch(() => {});
      }
      micStatus.textContent = "无法开启监听，请检查麦克风权限和音频设备。";
    } finally {
      micButton.disabled = false;
    }
  };
  window.addEventListener("pagehide", stopLocalMix);

  copyObs.onclick = async () => {
    try {
      const response = await fetch("/api/obs-links", { cache: "no-store" });
      const { token } = await response.json();
      if (!response.ok || !token) {
        status.textContent = "请先在 OBS 链接面板生成访问凭证。";
        return;
      }
      const url = new URL("/obs/music?transparent=1", location.origin);
      url.searchParams.set("obs_token", token);
      await navigator.clipboard.writeText(url.href);
      status.textContent = "已复制。请在 OBS 添加一个浏览器源，并勾选「通过 OBS 控制音频」。";
    } catch {
      status.textContent = "复制失败，请检查浏览器剪贴板权限。";
    }
  };

  function stopMonitoring() {
    returnAudio.pause();
    returnAudio.removeAttribute("src");
    returnAudio.load();
    returnAudio.hidden = true;
    monitor.textContent = "用扬声器监听";
  }
  monitor.onclick = async () => {
    monitorStatus.textContent = "";
    if (!returnAudio.hidden) {
      stopMonitoring();
      return;
    }
    try {
      const url = new URL(returnUrl.value.trim());
      const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
      if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) || url.username || url.password) throw new Error("url");
      if (!url.search) {
        try { localStorage.setItem("pkc.director.obsAudioReturn", url.href); } catch {}
      }
      returnAudio.muted = false;
      returnAudio.src = url.href;
      returnAudio.hidden = false;
      monitor.textContent = "停止监听";
      await returnAudio.play();
    } catch (error) {
      if (error.name === "AbortError" && returnAudio.hidden) return;
      stopMonitoring();
      monitorStatus.textContent = "无法监听。请填写浏览器可播放的 OBS 节目音频直链并检查回传服务。";
    }
  };
  returnAudio.onerror = () => {
    if (returnAudio.hidden) return;
    stopMonitoring();
    monitorStatus.textContent = "OBS 音频回传已断开。";
  };

  function syncCue() {
    cue.disabled = !scene.value || cueSaving;
    const value = cloudCues === null ? cues.get(scene.value) : cloudCues[scene.value];
    cue.value = Array.from(cue.options).some(option => option.value === value) ? value : "";
  }
  scene.onchange = syncCue;
  cue.onchange = async () => {
    if (!scene.value || cueSaving) return;
    const value = cue.value;
    cueSaving = true;
    cue.disabled = true;
    try {
      const response = await fetch("/api/director/music/cue", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scene: scene.value, cue: value,
          initial: cloudCues === null ? Object.fromEntries(cues) : undefined }),
      });
      const next = await response.json();
      if (!response.ok || !next.live?.musicCues || next.workspaceSaveFailed) throw new Error("save");
      cloudCues = next.live.musicCues;
      status.textContent = "场景配乐已同步到云端。";
    } catch {
      status.textContent = "场景配乐同步失败，请重试。";
    } finally {
      cueSaving = false;
      syncCue();
    }
  };

  window.PKCDirectorMusic = {
    update(scenes, liveScene, savedCues) {
      if (savedCues && JSON.stringify(cloudCues) !== JSON.stringify(savedCues)) {
        cloudCues = savedCues;
        if (!cueSaving) syncCue();
      }
      const key = JSON.stringify(scenes.map(({ id, label }) => [id, label]));
      if (sceneListKey !== key) {
        sceneListKey = key;
        const selected = scene.value;
        scene.replaceChildren(...scenes.map(({ label, id }) => new Option(label, id)));
        if (scenes.some(item => item.id === selected)) scene.value = selected;
        syncCue();
      }
      const previous = onAirScene;
      onAirScene = liveScene;
      if (!previous || previous === liveScene) return;
      const selected = cloudCues === null ? cues.get(liveScene) : cloudCues[liveScene];
      if (selected === "pause") {
        audio.pause();
      } else if (options.some(([, url]) => url === selected)) {
        if (track.value !== selected) {
          track.value = selected;
          switchTrack();
        }
        audio.play().catch(error => {
          if (onAirScene === liveScene && track.value === selected && error.name === "NotAllowedError") {
            panel.open = true;
            status.textContent = "浏览器阻止了自动播放，请点击播放。";
          }
        });
      }
    },
  };

  function switchTrack() {
    audio.pause();
    audio.src = track.value;
    status.textContent = "";
    publishMusic();
  }

  audio.loop = loop.checked;
  loop.onchange = () => { audio.loop = loop.checked; syncLocalMix(); publishMusic(); };
  track.onchange = switchTrack;
  file.onchange = () => {
    if (!file.files.length) return;
    const selected = file.files[0];
    if (localUrl) {
      track.querySelector('option[data-local]').remove();
      URL.revokeObjectURL(localUrl);
    }
    localUrl = URL.createObjectURL(selected);
    const option = new Option(selected.name, localUrl);
    option.dataset.local = "";
    track.append(option);
    track.value = localUrl;
    switchTrack();
  };
  audio.onerror = () => { status.textContent = "当前音频无法播放，请换一首或导入其他音频。"; };
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel.open) {
      panel.open = false;
      panel.querySelector("summary").focus();
    }
  });
  audio.src = track.value;
})();
