/* ── i18n ── */
const I18N = {
  pt: {
    caseTitle:       "CASO AURORA",
    suspect:         "Suspeita: Lúcia Menezes",
    reset:           "↺ Reiniciar",
    selectPlaceholder: "— Selecione uma pergunta —",
    inputPlaceholder: "Digite sua pergunta…",
    ready:           "INTERROGUE LÚCIA MENEZES",
    recording:       "● GRAVANDO…",
    processing:      "PROCESSANDO…",
    no_intent:       "REFORMULE A PERGUNTA",
    playing:         "",
  },
  en: {
    caseTitle:       "AURORA CASE",
    suspect:         "Suspect: Lúcia Menezes",
    reset:           "↺ Reset",
    selectPlaceholder: "— Select a question —",
    inputPlaceholder: "Type your question…",
    ready:           "INTERROGATE LÚCIA MENEZES",
    recording:       "● RECORDING…",
    processing:      "PROCESSING…",
    no_intent:       "REPHRASE YOUR QUESTION",
    playing:         "",
  },
};

const EVIDENCE_LABELS = {
  pt: [
    "Identidade de Lúcia",
    "Relacionamento secreto",
    "Batom no colarinho",
    "Café com gosto amargo",
    "Origem do cianeto",
    "Cianeto + café",
    "A faca de frutas",
    "Primeiro golpe",
    "Ele morrendo",
    "Fuga e ocultação",
    "Digitais + sangue",
    "Confissão final",
  ],
  en: [
    "Lúcia's identity",
    "Secret relationship",
    "Lipstick on collar",
    "Bitter coffee",
    "Cyanide source",
    "Cyanide + coffee",
    "The fruit knife",
    "First stab",
    "Him dying",
    "Escape & concealment",
    "Fingerprints + blood",
    "Final confession",
  ],
};

/* ── State ── */
let lang = "pt";
let discovered = new Set(JSON.parse(localStorage.getItem("discovered") || "[]").map(Number));
let isPlaying   = false;
let isRecording = false;
let mediaRecorder = null;
let audioChunks   = [];
let questions     = { pt: [], en: [] };

/* ── Video elements ── */
const vA = document.getElementById("videoA");
const vB = document.getElementById("videoB");
let active   = vA;
let inactive = vB;
let hlsA = null;
let hlsB = null;

function getHls(el) { return el === vA ? hlsA : hlsB; }
function setHls(el, h) { if (el === vA) hlsA = h; else hlsB = h; }

/* ── Video loading ── */
function videoName(n) { return n === 0 ? "videoloop" : `video${n}`; }

function loadHls(el, src, loop) {
  return new Promise((resolve) => {
    const h = new Hls({ maxBufferLength: 30 });
    h.loadSource(src);
    h.attachMedia(el);
    h.once(Hls.Events.MANIFEST_PARSED, () => { el.loop = loop; resolve(); });
    h.once(Hls.Events.ERROR, (_, d) => {
      if (d.fatal) { h.destroy(); resolve(null); }
    });
    setHls(el, h);
  });
}

async function loadVideo(el, num, loop) {
  const name   = videoName(num);
  const hlsSrc = `/videos/hls/${name}/index.m3u8`;
  const mp4Src = `/videos/${name}.mp4`;

  /* Destroy existing HLS instance for this element */
  const prev = getHls(el);
  if (prev) { prev.destroy(); setHls(el, null); }
  el.removeAttribute("src");

  if (Hls.isSupported()) {
    const result = await loadHls(el, hlsSrc, loop);
    if (result === null) {
      /* HLS failed — fall back to MP4 */
      el.src  = mp4Src;
      el.loop = loop;
      el.load();
      await new Promise(r => el.addEventListener("canplay", r, { once: true }));
    }
  } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
    el.src  = hlsSrc;
    el.loop = loop;
    el.load();
    await new Promise(r => el.addEventListener("canplay", r, { once: true }));
  } else {
    el.src  = mp4Src;
    el.loop = loop;
    el.load();
    await new Promise(r => el.addEventListener("canplay", r, { once: true }));
  }
}

async function crossfadeTo(num, loop) {
  await loadVideo(inactive, num, loop);

  try { await inactive.play(); } catch (_) { /* autoplay policy */ }

  /* Swap opacity + z-index */
  if (active === vA) {
    vA.style.zIndex = 1; vA.style.opacity = 0;
    vB.style.zIndex = 2; vB.style.opacity = 1;
  } else {
    vB.style.zIndex = 1; vB.style.opacity = 0;
    vA.style.zIndex = 2; vA.style.opacity = 1;
  }
  [active, inactive] = [inactive, active];
}

/* ── Intent flow ── */
async function playIntent(num) {
  if (isPlaying) return;
  isPlaying = true;
  lockControls(true);

  await crossfadeTo(num, false);

  /* Mark discovered */
  discovered.add(num);
  localStorage.setItem("discovered", JSON.stringify([...discovered]));
  updateEvidence();
  updateProgress();

  /* Wait for the response video to finish */
  await new Promise(resolve => active.addEventListener("ended", resolve, { once: true }));

  /* Return to loop */
  await crossfadeTo(0, true);

  lockControls(false);
  isPlaying = false;
  showToast(I18N[lang].ready, 2500);
}

async function processText(text) {
  text = text.trim();
  if (!text || isPlaying) return;

  showToast(I18N[lang].processing, 0);
  try {
    const res  = await fetch("/api/intent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, language: lang }),
    });
    const data = await res.json();

    if (data.intent > 0) {
      hideToast();
      await playIntent(data.intent);
    } else {
      showToast(I18N[lang].no_intent, 3000);
    }
  } catch (err) {
    console.error(err);
    showToast(I18N[lang].no_intent, 3000);
  }
}

/* ── Microphone ── */
async function startRecording() {
  if (isPlaying || isRecording) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks  = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = e => audioChunks.push(e.data);

    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(audioChunks, { type: "audio/webm" });
      const fd   = new FormData();
      fd.append("audio", blob, "audio.webm");
      fd.append("language", lang);

      showToast(I18N[lang].processing, 0);
      try {
        const res  = await fetch("/api/transcribe", { method: "POST", body: fd });
        const data = await res.json();
        if (data.text) {
          document.getElementById("textInput").value = data.text;
          hideToast();
          await processText(data.text);
        } else {
          showToast(I18N[lang].no_intent, 3000);
        }
      } catch {
        showToast(I18N[lang].no_intent, 3000);
      }
    };

    mediaRecorder.start();
    isRecording = true;
    document.getElementById("micBtn").classList.add("recording");
    showToast(I18N[lang].recording, 0);
  } catch (err) {
    console.error("Microphone error:", err);
  }
}

function stopRecording() {
  if (!isRecording || !mediaRecorder) return;
  mediaRecorder.stop();
  isRecording = false;
  document.getElementById("micBtn").classList.remove("recording");
}

/* ── UI helpers ── */
let toastTimer = null;

function showToast(msg, duration) {
  if (!msg) { hideToast(); return; }
  clearTimeout(toastTimer);
  const t  = document.getElementById("toast");
  document.getElementById("toastText").textContent = msg;
  t.classList.add("show");
  if (duration > 0) toastTimer = setTimeout(hideToast, duration);
}

function hideToast() {
  clearTimeout(toastTimer);
  document.getElementById("toast").classList.remove("show");
}

function lockControls(locked) {
  document.getElementById("controls").classList.toggle("locked", locked);
}

function updateEvidence() {
  const list   = document.getElementById("evidenceList");
  const labels = EVIDENCE_LABELS[lang];
  list.innerHTML = "";
  for (let i = 1; i <= 12; i++) {
    const li  = document.createElement("li");
    li.className = discovered.has(i) ? "found" : "";
    li.innerHTML = `<span class="dot"></span><span>${i}. ${labels[i - 1]}</span>`;
    list.appendChild(li);
  }
}

function updateProgress() {
  document.getElementById("progressCount").textContent = discovered.size;
}

function applyI18n() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const key = el.dataset.i18n;
    if (I18N[lang][key]) el.textContent = I18N[lang][key];
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    const key = el.dataset.i18nPlaceholder;
    if (I18N[lang][key]) el.placeholder = I18N[lang][key];
  });
  /* Update select placeholder */
  const sel = document.getElementById("questionSelect");
  if (sel.options[0]) sel.options[0].textContent = I18N[lang].selectPlaceholder;
  populateSelect();
  updateEvidence();
}

function populateSelect() {
  const sel  = document.getElementById("questionSelect");
  const list = questions[lang] || [];
  /* Remove all but the placeholder option */
  while (sel.options.length > 1) sel.remove(1);
  list.forEach((q, i) => {
    const opt   = document.createElement("option");
    opt.value   = String(i + 1);
    opt.textContent = `${i + 1}. ${q}`;
    sel.appendChild(opt);
  });
}

/* ── Events ── */
document.getElementById("micBtn").addEventListener("mousedown",  startRecording);
document.getElementById("micBtn").addEventListener("mouseup",    stopRecording);
document.getElementById("micBtn").addEventListener("mouseleave", stopRecording);
document.getElementById("micBtn").addEventListener("touchstart", e => { e.preventDefault(); startRecording(); }, { passive: false });
document.getElementById("micBtn").addEventListener("touchend",   e => { e.preventDefault(); stopRecording();  }, { passive: false });

document.getElementById("sendBtn").addEventListener("click", () => {
  const v = document.getElementById("textInput").value;
  processText(v);
  document.getElementById("textInput").value = "";
  document.getElementById("questionSelect").value = "";
});

document.getElementById("textInput").addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  const v = e.target.value;
  processText(v);
  e.target.value = "";
  document.getElementById("questionSelect").value = "";
});

/* Question select → fill text input */
document.getElementById("questionSelect").addEventListener("change", e => {
  const idx = parseInt(e.target.value, 10);
  if (!idx) return;
  const q = (questions[lang] || [])[idx - 1];
  if (q) document.getElementById("textInput").value = q;
});

/* Language buttons */
document.querySelectorAll(".lang-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    lang = btn.dataset.lang;
    document.querySelectorAll(".lang-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    applyI18n();
  });
});

/* Reset progress */
document.getElementById("resetBtn").addEventListener("click", () => {
  discovered.clear();
  localStorage.removeItem("discovered");
  updateEvidence();
  updateProgress();
  showToast(lang === "pt" ? "PROGRESSO REINICIADO" : "PROGRESS RESET", 2000);
});

/* Unmute on first interaction */
let unmuted = false;
function unmute() {
  if (unmuted) return;
  unmuted = true;
  vA.muted = false;
  vB.muted = false;
}
document.addEventListener("click",    unmute, { once: true });
document.addEventListener("keydown",  unmute, { once: true });
document.addEventListener("touchend", unmute, { once: true });

/* ── Init ── */
async function init() {
  /* Fetch interrogation questions from backend */
  try {
    const res = await fetch("/api/questions");
    questions  = await res.json();
  } catch {
    questions = { pt: [], en: [] };
  }

  populateSelect();
  applyI18n();
  updateProgress();

  /* Start loop video */
  await loadVideo(vA, 0, true);
  try { await vA.play(); } catch (_) { /* needs user gesture */ }

  showToast(I18N[lang].ready, 3500);
}

init();
