(() => {
  const layer = document.querySelector("#integratedRhythm");
  const frame = document.querySelector("#integratedRhythmFrame");
  const closeButton = document.querySelector("#closeIntegratedRhythm");
  const startButton = document.querySelector("#startRhythmBtn");
  const sideButtons = [...layer.querySelectorAll(".integrated-side-cat")];
  const sideImages = [document.querySelector("#rhythmCatLeft"), document.querySelector("#rhythmCatRight")];
  const sideNames = [document.querySelector("#rhythmCatLeftName"), document.querySelector("#rhythmCatRightName")];
  const freeControls = stage.querySelectorAll(".top-panels, .tool-selector, #freeGuideBtn, #overlay");
  const freeGuide = new PlayGuide("pet-beamer-free-guide-v1");
  const sideIndices = [0, 1];
  let alertTimer = 0;

  function showFreeGuide() {
    freeGuide.start([
      { target: catZone, title: "试试给猫咪梳毛", text: "按住鼠标左键或手指，在猫咪身上来回移动。看到它回头，马上松手。", image: getCurrentTool().img },
      { target: document.querySelector("#addCatBtn"), title: "自定义动物形象", text: "点「＋」上传放松和警惕两张图。用两侧箭头切换角色。" },
      { target: document.querySelector(".tool-upload"), title: "自定义梳毛工具", text: "点「＋」上传工具图片。用两侧箭头切换工具。" },
      { target: muteBtn, title: "调整音量", text: "点喇叭切换音量，旁边会显示当前音量条。" },
      { target: modeBtn, title: "进入节奏模式", text: "点这里选歌，用四个按键跟着音乐击打。" },
    ]);
  }

  window.getRhythmAudioLibrary = async () => {
    await gameReady;
    return songs.filter(song => song.audioBlob).map(({ id, name, audioBlob }) => ({ id, name, audioBlob }));
  };

  window.saveRhythmAudio = async (name, audioBlob) => {
    await gameReady;
    if (!state.db) throw new Error("无法保存歌曲，请检查浏览器的本地存储设置。");
    const song = normalizeSongDefinition({ id: createId("song"), name, bpm: 100,
      audioBlob, source: "auto", custom: true });
    await idbPut(DB_SONG_STORE, serializeSongRecord(song));
    songs.push(song);
    return { id: song.id, name: song.name, audioBlob: song.audioBlob };
  };

  function showSideCats(alerted = false) {
    if (!cats.length) return;
    for (let side = 0; side < 2; side++) {
      const cat = normalizeCatDefinition(cats[sideIndices[side] % cats.length]);
      sideImages[side].src = alerted ? cat.angryImg : cat.relaxImg;
      sideImages[side].alt = `${cat.name}${alerted ? "，警惕" : "，放松"}`;
      sideNames[side].textContent = cat.name;
      sideButtons[side].classList.toggle("is-alert", alerted);
    }
  }

  function closeIntegratedRhythm() {
    if (layer.hidden) return;
    clearTimeout(alertTimer);
    frame.src = "about:blank";
    layer.hidden = true;
    for (const control of freeControls) control.inert = false;
    resetRoundVisuals();
    startButton.focus();
  }

  window.openIntegratedRhythm = () => {
    if (!layer.hidden) return;
    freeGuide.dismiss();
    state.running = false;
    state.pointerDown = false;
    state.grooming = false;
    state.watching = false;
    clearTimers();
    stopBackgroundMusic();
    stopBrushLoop();
    stopRhythmTrack();
    stage.classList.remove("running", "brushing", "watching", "grace");
    overlay.classList.remove("show");
    sideIndices[0] = state.catIndex;
    sideIndices[1] = (state.catIndex + 1) % Math.max(cats.length, 1);
    showSideCats();
    for (const control of freeControls) control.inert = true;
    layer.hidden = false;
    frame.src = "beatmap-demo/index.html?embedded=1";
    closeButton.focus();
  };

  closeButton.addEventListener("click", closeIntegratedRhythm);
  startButton.addEventListener("click", () => window.openIntegratedRhythm());
  startBtn.addEventListener("click", () => {
    if (state.running && !state.rhythmMode && layer.hidden) showFreeGuide();
  });
  document.querySelector("#freeGuideBtn").addEventListener("click", showFreeGuide);
  sideButtons.forEach((button, side) => button.addEventListener("click", () => {
    sideIndices[side] = (sideIndices[side] + 1) % Math.max(cats.length, 1);
    showSideCats(button.classList.contains("is-alert"));
    frame.contentWindow.focus();
  }));
  window.addEventListener("message", event => {
    if (layer.hidden || event.source !== frame.contentWindow || event.origin !== location.origin) return;
    if (event.data?.type === "pet-beamer-rhythm-exit") {
      closeIntegratedRhythm();
    } else if (event.data?.type === "pet-beamer-rhythm-wrong") {
      clearTimeout(alertTimer);
      showSideCats(true);
      alertTimer = setTimeout(() => showSideCats(), 650);
    }
  });
  window.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!layer.hidden) closeIntegratedRhythm();
    else if (freeGuide.target) freeGuide.finish();
  });
})();
