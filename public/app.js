// Yora Studio v5.7.3 — Timeline, Live Preview, Web Audio Sync & FFmpeg Export
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const previewCanvas = document.getElementById("previewCanvas");
const ctx = previewCanvas.getContext("2d", { alpha: false });
const previewOverlay = document.getElementById("previewOverlay");
const ovCtx = previewOverlay.getContext("2d");
const previewZoomSelect = document.getElementById("previewZoomSelect");

const project = {
  width: 1920,
  height: 1080,
  fps: 30,
  imageClips: [],
  textClips: [],
  audioClips: [],
  imageTrackCount: 1,
  textTrackCount: 1,
  audioTrackCount: 2,
  mutedTracks: { image: {}, audio: {} },
  globalMembers: [],
  watermark: {
    enabled: false,
    text: "NAMA CHANNEL",
    fontFamily: "manga_temple",
    position: "top-center",
    fontSize: 36,
    opacity: 48
  }
};

let pxPerSec = 80;
let currentTime = 0;
let isPlaying = false;
let isScrubbingPlayhead = false;
let playStartWall = 0;
let playStartTimeline = 0;
let rafId = null;

let selected = null; // { type: "image"|"text"|"audio", id: string }
let selectedTextIds = new Set(); // v4.8.1: multi-select klip teks di timeline
let selectedImageIds = new Set(); // v4.9.6: multi-select klip panel di timeline
let selectedAudioIds = new Set(); // v4.9.6: multi-select klip audio di timeline
const lockedTracks = { text: {}, image: {}, audio: {} }; // v4.9: kunci layer timeline (multi-layer teks v5.1.5)
const imageCache = new Map();
const audioBuffers = new Map();
const audioPeaks = new Map(); // url -> { rate, peaks: Float32Array }
let waveScrollRaf = 0;
let audioCtx = null;
let playingAudioNodes = [];
let customFonts = [];
let toastTimer = null;

// --- UI Refs ---
const ratio916 = document.getElementById("ratio916");
const ratio169 = document.getElementById("ratio169");
const folderPathInput = document.getElementById("folderPathInput");
const setFolderBtn = document.getElementById("setFolderBtn");
const refreshFolderBtn = document.getElementById("refreshFolderBtn");
const folderGrid = document.getElementById("folderGrid");
const audioList = document.getElementById("audioList");
const videoList = document.getElementById("videoList");
const audioUploadInput = document.getElementById("audioUploadInput");
const imageUploadInput = document.getElementById("imageUploadInput");
const videoUploadInput = document.getElementById("videoUploadInput");
const addTextBtn = document.getElementById("addTextBtn");
const openFontsBtn = document.getElementById("openFontsBtn");
const exportBtn = document.getElementById("exportBtn");
const fpsSelect = document.getElementById("fpsSelect");
const playPauseBtn = document.getElementById("playPauseBtn");
const previewStage = document.getElementById("previewStage");
const quickFillBtn = document.getElementById("quickFillBtn");
const quickMirrorBtn = document.getElementById("quickMirrorBtn");
const splitBtn = document.getElementById("splitBtn");
const undoBtn = document.getElementById("undoBtn");
const redoBtn = document.getElementById("redoBtn");
const timelineScroll = document.getElementById("timelineScroll");
const timecodeDisplay = document.getElementById("timecodeDisplay");
const tlZoomSlider = document.getElementById("tlZoomSlider");

const timelineCanvas = document.getElementById("timelineCanvas");
const timelineRuler = document.getElementById("timelineRuler");
const textTrackLabels = document.getElementById("textTrackLabels");
const textTracksContainer = document.getElementById("textTracksContainer");
const addTextTrackBtn = document.getElementById("addTextTrackBtn");
const txtTrackSelect = document.getElementById("txtTrackSelect");
const imageTrackLabels = document.getElementById("imageTrackLabels");
const imageTracksContainer = document.getElementById("imageTracksContainer");
const addImageTrackBtn = document.getElementById("addImageTrackBtn");
const imgTrackSelect = document.getElementById("imgTrackSelect");
const audioTrackLabels = document.getElementById("audioTrackLabels");
const audioTracksContainer = document.getElementById("audioTracksContainer");
const addAudioTrackBtn = document.getElementById("addAudioTrackBtn");
const audTrackSelect = document.getElementById("audTrackSelect");
const playhead = document.getElementById("playhead");
const snapGuide = document.getElementById("snapGuide");

const inspectorEmpty = document.getElementById("inspectorEmpty");
const imageInspector = document.getElementById("imageInspector");
const outroInspector = document.getElementById("outroInspector");
const watermarkInspector = document.getElementById("watermarkInspector");
const textInspector = document.getElementById("textInspector");
const audioInspector = document.getElementById("audioInspector");

function isOutroClip(c) {
  return Boolean(c && (c.mediaType === "outro" || c.mediaType === "member_overlay"));
}

function isWatermarkClip(c) {
  return Boolean(c && c.mediaType === "watermark");
}

function isSpecialImageClip(c) {
  return isOutroClip(c) || isWatermarkClip(c);
}

function getOutroBgUrl(c) {
  const cfg = c?.outroConfig || {};
  if (cfg.bgType === "solid") return "";
  if (cfg.bgType === "custom" && cfg.bgUrl) return cfg.bgUrl;
  return window.YoraOutroEngine ? window.YoraOutroEngine.DEFAULT_BG_URL : "/assets/outro-default-bg.jpg";
}

function preloadOutroClipAssets(c) {
  if (!c || c.mediaType !== "outro") return;
  const bgUrl = getOutroBgUrl(c);
  if (bgUrl) preloadImage(bgUrl);
}

const openCurveModalBtn = document.getElementById("openCurveModalBtn");
const curveTriggerIcon = document.getElementById("curveTriggerIcon");
const curveTriggerLabel = document.getElementById("curveTriggerLabel");
const curveTriggerScope = document.getElementById("curveTriggerScope");
const curveModal = document.getElementById("curveModal");
const fontSelect = document.getElementById("fontSelect");
const toastEl = document.getElementById("toast");
let selectedKfIdx = null; // Indeks keyframe tujuan (sorted) untuk edit kurva per segmen

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// --- Undo / Redo History (Ctrl+Z / Ctrl+Y) ---
const undoStack = [];
const redoStack = [];
const MAX_HISTORY = 60;

function captureSnapshot() {
  return JSON.stringify({
    imageClips: project.imageClips,
    textClips: project.textClips,
    audioClips: project.audioClips,
    imageTrackCount: project.imageTrackCount,
    textTrackCount: project.textTrackCount,
    audioTrackCount: project.audioTrackCount,
    mutedTracks: project.mutedTracks || { image: {}, audio: {} },
    watermark: project.watermark || null,
    globalMembers: project.globalMembers || []
  });
}

function pushUndo(prevSnap = null) {
  const snap = prevSnap || captureSnapshot();
  if (undoStack.length > 0 && undoStack[undoStack.length - 1] === snap) return;
  undoStack.push(snap);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

function applySnapshot(snapStr) {
  const data = JSON.parse(snapStr);
  project.imageClips = data.imageClips || [];
  project.textClips = data.textClips || [];
  project.audioClips = data.audioClips || [];
  project.imageTrackCount = data.imageTrackCount || 1;
  project.textTrackCount = data.textTrackCount || 1;
  project.audioTrackCount = data.audioTrackCount || 2;
  project.mutedTracks = {
    image: (data.mutedTracks?.image && typeof data.mutedTracks.image === "object") ? { ...data.mutedTracks.image } : {},
    audio: (data.mutedTracks?.audio && typeof data.mutedTracks.audio === "object") ? { ...data.mutedTracks.audio } : {}
  };
  if (data.watermark && typeof data.watermark === "object") {
    project.watermark = { ...project.watermark, ...data.watermark };
  }
  if (Array.isArray(data.globalMembers)) {
    const prevKey = JSON.stringify(project.globalMembers || []);
    const nextMembers = data.globalMembers.map(s => String(s ?? "").trim()).filter(Boolean);
    const nextKey = JSON.stringify(nextMembers);
    project.globalMembers = nextMembers;
    if (prevKey !== nextKey) {
      try { localStorage.setItem("yora_global_members_v1", nextKey); } catch (_) {}
      fetch("/api/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ members: nextMembers })
      }).catch(() => {});
    }
  }
  for (const c of project.imageClips) {
    if (c.mediaType === "outro") preloadOutroClipAssets(c);
    else if (c.mediaType === "member_overlay" || c.mediaType === "watermark") continue;
    else if (c.mediaType === "video") preloadVideo(c.url, getVideoCacheKey(c));
    else preloadImage(c.url, c.name);
  }
  const imgIds = new Set(project.imageClips.map(c => c.id));
  const txtIds = new Set(project.textClips.map(c => c.id));
  const audIds = new Set(project.audioClips.map(c => c.id));
  for (const id of Array.from(selectedImageIds)) if (!imgIds.has(id)) selectedImageIds.delete(id);
  for (const id of Array.from(selectedTextIds)) if (!txtIds.has(id)) selectedTextIds.delete(id);
  for (const id of Array.from(selectedAudioIds)) if (!audIds.has(id)) selectedAudioIds.delete(id);
  const selCur = selected ? getSelectedClip() : null;
  if (!selCur || Boolean(lockedTracks[selected.type]?.[selCur.trackIndex ?? 0])) selected = null;
  if (typeof syncWatermarkBtn === "function") syncWatermarkBtn();
  syncInspector();
  renderTimeline();
  renderPreview();
  updateUndoButtons();
}

function undo() {
  if (undoStack.length === 0) return showToast("Belum ada riwayat untuk di-Undo.");
  redoStack.push(captureSnapshot());
  const prev = undoStack.pop();
  applySnapshot(prev);
  showToast("↩ Undo", false, 700);
}

function redo() {
  if (redoStack.length === 0) return showToast("Belum ada riwayat untuk di-Redo.");
  undoStack.push(captureSnapshot());
  const next = redoStack.pop();
  applySnapshot(next);
  showToast("↪ Redo", false, 700);
}

function updateUndoButtons() {
  if (undoBtn) undoBtn.disabled = undoStack.length === 0;
  if (redoBtn) redoBtn.disabled = redoStack.length === 0;
}

undoBtn.addEventListener("click", undo);
redoBtn.addEventListener("click", redo);
updateUndoButtons();

function showToast(msg, isErr = false, durationMs = 2200) {
  toastEl.textContent = msg;
  toastEl.className = isErr ? "toast error" : "toast";
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, durationMs);
}

function getTotalDuration() {
  let maxT = 5;
  for (const c of [...project.imageClips, ...project.textClips, ...project.audioClips]) {
    maxT = Math.max(maxT, c.start + c.duration);
  }
  return maxT;
}

function formatTime(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = (s % 60).toFixed(2).padStart(5, "0");
  return `${String(m).padStart(2, "0")}:${r}`;
}

// Helper mini SVG kurva (dipakai tombol trigger & 14 kartu preset ala CapCut)
function buildCurveSvgMarkup(name, customBezier = null, opts = {}) {
  const { width = 58, height = 46, padX = 7, padY = 9, stroke = "#f8fafc", strokeWidth = 2.2, showGuides = true, withDot = false } = opts;
  if (name === "None" && showGuides) {
    return `<svg class="curve-card-svg" viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <circle cx="${width / 2}" cy="${height / 2}" r="12" fill="none" stroke="#94a3b8" stroke-width="2.4" />
      <line x1="${width / 2 - 8.5}" y1="${height / 2 - 8.5}" x2="${width / 2 + 8.5}" y2="${height / 2 + 8.5}" stroke="#94a3b8" stroke-width="2.4" stroke-linecap="round" />
    </svg>`;
  }
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;
  const pts = window.YoraCurves.sampleCurve(name, customBezier, 32);
  const poly = pts.map(p => `${(padX + p.t * plotW).toFixed(1)},${(height - padY - p.y * plotH).toFixed(1)}`).join(" ");
  const guides = showGuides
    ? `<line x1="${padX}" y1="${padY}" x2="${width - padX}" y2="${padY}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="2 2" />
       <line x1="${padX}" y1="${height / 2}" x2="${width - padX}" y2="${height / 2}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="2 2" />
       <line x1="${padX}" y1="${height - padY}" x2="${width - padX}" y2="${height - padY}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="2 2" />`
    : "";
  const dot = withDot ? `<circle class="curve-anim-dot" cx="${padX}" cy="${height - padY}" r="2.8" fill="#38BDF8" opacity="0" />` : "";
  return `<svg class="${showGuides ? "curve-card-svg" : ""}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${guides}<polyline points="${poly}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />${dot}</svg>`;
}

function getActiveCurveInfo(clip) {
  if (!clip) return { curve: "Ease", customBezier: null, scopeLabel: "Semua", targetIdx: null, sortedKfs: [] };
  const sortedKfs = (clip.keyframes || []).slice().sort((a, b) => a.time - b.time);
  const canSeg = sortedKfs.length >= 2 && selectedKfIdx !== null && selectedKfIdx >= 1 && selectedKfIdx < sortedKfs.length;
  if (canSeg) {
    const kf = sortedKfs[selectedKfIdx];
    const cName = kf.curve || clip.curve || "Ease";
    const cBez = cName === "Custom" ? (Array.isArray(kf.customBezier) ? kf.customBezier : clip.customBezier || [0.445, 0.05, 0.55, 0.95]) : null;
    return { curve: cName, customBezier: cBez, scopeLabel: `KF ${selectedKfIdx}→${selectedKfIdx + 1}`, targetIdx: selectedKfIdx, sortedKfs };
  }
  const cName = clip.curve || "Ease";
  const cBez = cName === "Custom" ? (Array.isArray(clip.customBezier) ? clip.customBezier : [0.445, 0.05, 0.55, 0.95]) : null;
  return { curve: cName, customBezier: cBez, scopeLabel: "Semua", targetIdx: null, sortedKfs };
}

function syncCurveTrigger(clip) {
  if (!openCurveModalBtn) return;
  const info = getActiveCurveInfo(clip);
  if (curveTriggerIcon) {
    curveTriggerIcon.innerHTML = buildCurveSvgMarkup(info.curve, info.customBezier, {
      width: 24, height: 18, padX: 2, padY: 4, stroke: "#38BDF8", strokeWidth: 2, showGuides: false
    });
  }
  if (curveTriggerLabel) curveTriggerLabel.textContent = info.curve;
  if (curveTriggerScope) curveTriggerScope.textContent = info.scopeLabel;
}

// --- Tabs Kiri ---
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

// --- Rasio 9:16 vs 16:9 ---
let previewScale = parseFloat(localStorage.getItem("yora_preview_qual") || "1");
if (![1, 0.75, 0.5].includes(previewScale)) previewScale = 1;

function applyPreviewCanvasSize() {
  const tw = Math.max(160, Math.round(project.width * previewScale));
  const th = Math.max(160, Math.round(project.height * previewScale));
  if (previewCanvas.width !== tw) previewCanvas.width = tw;
  if (previewCanvas.height !== th) previewCanvas.height = th;
}

const previewQualSwitch = document.getElementById("previewQualSwitch");
if (previewQualSwitch) {
  const syncQualBtns = () => {
    previewQualSwitch.querySelectorAll(".qual-btn").forEach(btn => {
      btn.classList.toggle("active", parseFloat(btn.dataset.qual) === previewScale);
    });
  };
  syncQualBtns();
  previewQualSwitch.addEventListener("click", e => {
    const btn = e.target.closest(".qual-btn");
    if (!btn) return;
    const next = parseFloat(btn.dataset.qual);
    if (![1, 0.75, 0.5].includes(next) || next === previewScale) return;
    previewScale = next;
    localStorage.setItem("yora_preview_qual", String(next));
    syncQualBtns();
    applyPreviewCanvasSize();
    renderPreview();
    const label = next === 1 ? "Raw (1080p)" : next === 0.75 ? "Normal (75%)" : "Cepat (50%)";
    showToast(`Preview: ${label}`, false, 900);
  });
}

// --- Workspace Mode (long 16:9 / short 9:16), Safe Zone Shorts, & Resizable Panels ---
const WORKSPACE_STORAGE_KEY = "yora_workspace_layout_v1";
const PROJ_NAME_KEY = "yora_project_display_name";
const SAFE_ZONE_KEY = "yora_safe_zone_shorts";

const workspaceGrid = document.getElementById("workspaceGrid");
const leftResizer = document.getElementById("leftResizer");
const rightResizer = document.getElementById("rightResizer");
const safeZoneBtn = document.getElementById("safeZoneBtn");
const projectNameLabel = document.getElementById("projectNameLabel");
const assetSettingsBtn = document.getElementById("assetSettingsBtn");
const assetSettingsDrawer = document.getElementById("assetSettingsDrawer");
const previewPanelTitle = document.getElementById("previewPanelTitle");
const previewPanelMeta = document.getElementById("previewPanelMeta");
const playheadBadge = document.getElementById("playheadBadge");

const UI_ICONS = {
  lock: `<svg class="ui-ico" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
  unlock: `<svg class="ui-ico" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-1.9"/></svg>`,
  text: `<svg class="ui-ico" viewBox="0 0 24 24"><path d="M4 7V5h16v2"/><path d="M12 5v14"/><path d="M9 19h6"/></svg>`,
  image: `<svg class="ui-ico" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-5-5L5 20"/></svg>`,
  video: `<svg class="ui-ico" viewBox="0 0 24 24"><rect x="3" y="5" width="14" height="14" rx="2"/><path d="M17 9l4-2v10l-4-2V9z"/></svg>`,
  audio: `<svg class="ui-ico" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  mic: `<svg class="ui-ico" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/></svg>`,
  trash: `<svg class="ui-ico" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>`,
  sparkle: `<svg class="ui-ico" viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>`,
  play: `<svg class="ui-ico" viewBox="0 0 24 24"><polygon points="6,4 20,12 6,20" fill="currentColor" stroke="none"/></svg>`,
  pause: `<svg class="ui-ico" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/></svg>`,
  close: `<svg class="ui-ico" viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>`,
  volumeOn: `<svg class="ui-ico" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`,
  volumeOff: `<svg class="ui-ico" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
};

function isTrackMuted(kind, trackIndex) {
  return Boolean(project.mutedTracks?.[kind]?.[trackIndex]);
}

function toggleTrackMute(kind, trackIndex) {
  pushUndo();
  if (!project.mutedTracks || typeof project.mutedTracks !== "object") {
    project.mutedTracks = { image: {}, audio: {} };
  }
  if (!project.mutedTracks[kind] || typeof project.mutedTracks[kind] !== "object") {
    project.mutedTracks[kind] = {};
  }
  const next = !project.mutedTracks[kind][trackIndex];
  if (next) project.mutedTracks[kind][trackIndex] = true;
  else delete project.mutedTracks[kind][trackIndex];

  if (kind === "audio") {
    if (isPlaying) startAudioFrom(currentTime, playbackToken);
    showToast(`Track Audio ${trackIndex + 1} ${next ? "di-mute" : "aktif lagi"}`, false, 1100);
  } else if (kind === "image") {
    for (const c of project.imageClips) {
      if (c.mediaType === "video" && (c.trackIndex ?? 0) === trackIndex) {
        const vid = imageCache.get(getVideoCacheKey(c)) || imageCache.get(c.url);
        if (vid && vid.tagName === "VIDEO") vid.muted = Boolean(c.muted || !c.hasAudio || next);
      }
    }
    showToast(`Audio Panel ${trackIndex + 1} ${next ? "di-mute" : "aktif lagi"}`, false, 1100);
  }
  renderTimeline();
  saveProjectState(true);
}

if (assetSettingsBtn && assetSettingsDrawer) {
  assetSettingsBtn.addEventListener("click", () => {
    const willOpen = assetSettingsDrawer.hidden;
    assetSettingsDrawer.hidden = !willOpen;
    assetSettingsBtn.classList.toggle("active-toggle", willOpen);
  });
}

function syncPreviewHeader() {
  const isShort = project.width < project.height;
  if (previewPanelTitle) previewPanelTitle.textContent = isShort ? "Preview 9:16" : "Preview 16:9";
  if (previewPanelMeta) previewPanelMeta.textContent = `${project.width}x${project.height}`;
}

let showSafeZone = localStorage.getItem(SAFE_ZONE_KEY) === "1";
let workspaceLayout = (() => {
  const def = {
    mode: "long",
    long: { leftW: 260, rightW: 296, tlH: 240 }
  };
  try {
    const raw = JSON.parse(localStorage.getItem(WORKSPACE_STORAGE_KEY) || "null");
    if (raw && typeof raw === "object") {
      return {
        mode: raw.mode === "short" ? "short" : "long",
        long: { ...def.long, ...(raw.long || {}) }
      };
    }
  } catch (_) {}
  return def;
})();

function saveWorkspaceLayout() {
  try { localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspaceLayout)); } catch (_) {}
}

function clampPanelSizes() {
  const vh = Math.max(480, window.innerHeight || 720);
  const maxTlH = Math.max(150, Math.round(vh * 0.65));
  const l = workspaceLayout.long;
  l.leftW = Math.round(Math.max(210, Math.min(400, l.leftW || 260)));
  l.rightW = Math.round(Math.max(250, Math.min(420, l.rightW || 296)));
  l.tlH = Math.round(Math.max(150, Math.min(maxTlH, l.tlH || 240)));
}

function applyWorkspaceCssVars() {
  if (!workspaceGrid) return;
  clampPanelSizes();
  const l = workspaceLayout.long;
  workspaceGrid.style.setProperty("--long-left-w", `${l.leftW}px`);
  workspaceGrid.style.setProperty("--long-right-w", `${l.rightW}px`);
  workspaceGrid.style.setProperty("--long-tl-h", `${l.tlH}px`);
}

function syncSafeZoneBtn() {
  if (!safeZoneBtn) return;
  safeZoneBtn.classList.toggle("active-toggle", showSafeZone);
}

if (safeZoneBtn) {
  syncSafeZoneBtn();
  safeZoneBtn.addEventListener("click", () => {
    showSafeZone = !showSafeZone;
    localStorage.setItem(SAFE_ZONE_KEY, showSafeZone ? "1" : "0");
    syncSafeZoneBtn();
    drawPreviewOverlay();
    showToast(showSafeZone ? "Safe Zone Shorts: ON (hanya di editor)" : "Safe Zone Shorts: OFF", false, 1200);
  });
}

if (projectNameLabel) {
  const savedName = localStorage.getItem(PROJ_NAME_KEY);
  if (savedName) projectNameLabel.textContent = savedName;
  projectNameLabel.addEventListener("click", () => {
    const next = prompt("Nama tampilan project (lokal):", projectNameLabel.textContent || "Proyek Aktif");
    if (next === null) return;
    const clean = next.trim() || "Proyek Aktif";
    projectNameLabel.textContent = clean;
    localStorage.setItem(PROJ_NAME_KEY, clean);
  });
}

function setRatio(w, h) {
  project.width = w;
  project.height = h;
  applyPreviewCanvasSize();
  const isShort = w < h;
  ratio916.classList.toggle("active", isShort);
  ratio169.classList.toggle("active", !isShort);
  ratio916.setAttribute("aria-selected", String(isShort));
  ratio169.setAttribute("aria-selected", String(!isShort));
  syncPreviewHeader();
  const addOutroBtnLabel = document.getElementById("addOutroBtnLabel");
  if (addOutroBtnLabel) addOutroBtnLabel.textContent = isShort ? "Member" : "Outro";
  const targetMode = isShort ? "short" : "long";
  if (document.body.dataset.workspace !== targetMode) {
    workspaceLayout.mode = targetMode;
    document.body.dataset.workspace = targetMode;
    applyWorkspaceCssVars();
    saveWorkspaceLayout();
  }
  renderPreview();
  requestAnimationFrame(() => {
    renderTimeline();
    drawPreviewOverlay();
  });
  setTimeout(drawPreviewOverlay, 80);
}
ratio916.addEventListener("click", () => setRatio(1080, 1920));
ratio169.addEventListener("click", () => setRatio(1920, 1080));
applyWorkspaceCssVars();
document.body.dataset.workspace = workspaceLayout.mode;
syncPreviewHeader();
if (fpsSelect) {
  fpsSelect.value = String(project.fps);
  fpsSelect.addEventListener("change", () => {
    project.fps = Number(fpsSelect.value) === 60 ? 60 : 30;
    showToast(`Framerate export diset ke 1080p ${project.fps}fps`);
    saveProjectState(true);
  });
}

// --- Muat Workspace (Folder Panel, Audio, Custom Fonts) ---
async function loadCustomFonts(fonts) {
  customFonts = fonts || [];
  fontSelect.innerHTML = "";
  const defaultFonts = ["Impact", "Arial Black", "Segoe UI", "Georgia"];

  for (const f of customFonts) {
    try {
      const face = new FontFace(f.name, `url("${String(f.url).replace(/"/g, "%22")}")`);
      await face.load();
      document.fonts.add(face);
    } catch (_) {}
    const opt = document.createElement("option");
    opt.value = f.name;
    opt.textContent = `${f.name}`;
    fontSelect.appendChild(opt);
  }
  for (const df of defaultFonts) {
    const opt = document.createElement("option");
    opt.value = df;
    opt.textContent = df;
    fontSelect.appendChild(opt);
  }
  const mt = customFonts.find(f => /manga.*temple|mangat/i.test(f.name));
  if (mt && project.watermark) project.watermark.fontFamily = mt.name;
  else if (customFonts[0] && project.watermark && project.watermark.fontFamily === "manga_temple") {
    project.watermark.fontFamily = customFonts[0].name;
  }
  if (typeof window.syncOutroFontSelects === "function") window.syncOutroFontSelects();
  if (typeof window.recalcAllOutroDurations === "function") {
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => window.recalcAllOutroDurations()).catch(() => {});
    } else {
      window.recalcAllOutroDurations();
    }
  }
}

function preloadImage(url, fallbackName = "") {
  if (!url) return null;
  const existing = imageCache.get(url);
  if (existing && (!existing.complete || existing.naturalWidth > 0)) return existing;
  const img = new Image();
  img.decoding = "async";
  let retried = 0;
  img._retrying = false;
  img._loadDone = false;
  img.onload = () => {
    img._retrying = false;
    img._loadDone = true;
    if (img.decode) img.decode().catch(() => {}).finally(() => renderPreview());
    else renderPreview();
  };
  img.onerror = () => {
    if (retried === 0 && url.includes("?")) {
      retried = 1;
      img._retrying = true;
      img.src = url.split("?")[0];
    } else if (retried < 2 && fallbackName) {
      retried = 2;
      img._retrying = true;
      img.src = `/folder-file/${encodeURIComponent(fallbackName)}`;
    } else {
      img._retrying = false;
      img._loadDone = true;
    }
  };
  img.src = url;
  imageCache.set(url, img);
  return img;
}
window.preloadImage = preloadImage;

const HD_NOISE_KEY = "yora_hd_noise_level";
const hdNoiseSelect = document.getElementById("hdNoiseSelect");
let hdNoiseLevel = (() => {
  const rawStr = localStorage.getItem(HD_NOISE_KEY);
  if (rawStr === null || rawStr === "") return 1;
  const raw = Number(rawStr);
  return Number.isFinite(raw) && raw >= -1 && raw <= 3 ? Math.round(raw) : 1;
})();
if (hdNoiseSelect) {
  hdNoiseSelect.value = String(hdNoiseLevel);
  hdNoiseSelect.addEventListener("change", () => {
    const raw = Number(hdNoiseSelect.value);
    hdNoiseLevel = Number.isFinite(raw) ? Math.max(-1, Math.min(3, Math.round(raw))) : 1;
    localStorage.setItem(HD_NOISE_KEY, String(hdNoiseLevel));
    const labels = { "-1": "Off (-1)", "1": "Low (1)", "2": "High (2)", "3": "Highest (3)" };
    showToast(`Noise Waifu2x diset ke ${labels[String(hdNoiseLevel)] || hdNoiseLevel}`, false, 1500);
    refreshWorkspace(false);
  });
}

const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v|avi)$/i;
const hdPanelMap = new Map(); // assetKey -> hdUrl
let latestFolderItems = [];
let autoHdEnabled = false;
let hdBusy = false;

function getMediaDims(media) {
  if (!media) return { w: 0, h: 0, ready: false };
  if (media.tagName === "VIDEO") {
    const w = media.videoWidth || 0;
    const h = media.videoHeight || 0;
    return { w, h, ready: media.readyState >= 2 && w > 0 && h > 0 };
  }
  const w = media.naturalWidth || 0;
  const h = media.naturalHeight || 0;
  return { w, h, ready: Boolean(media.complete) && w > 0 && h > 0 };
}

function getHiddenVideoPool() {
  let pool = document.getElementById("hiddenVideoPool");
  if (!pool) {
    pool = document.createElement("div");
    pool.id = "hiddenVideoPool";
    pool.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.001;pointer-events:none;overflow:hidden;";
    document.body.appendChild(pool);
  }
  return pool;
}

function getVideoCacheKey(clip, projRef = project) {
  if (!clip || !clip.url) return "";
  const trk = clip.trackIndex ?? 0;
  const sameList = (projRef?.imageClips || [])
    .filter(c => c.mediaType === "video" && c.url === clip.url && (c.trackIndex ?? 0) === trk)
    .sort((a, b) => (a.start - b.start) || String(a.id).localeCompare(String(b.id)));
  const idx = sameList.findIndex(c => c.id === clip.id);
  const slot = idx >= 0 ? (idx % 2) : 0;
  return `${clip.url}::${trk}::${slot}`;
}
window.getVideoCacheKey = getVideoCacheKey;

function snapshotVideoFrame(vid, maxW = 960) {
  if (!vid || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) return;
  const scale = (maxW > 0 && vid.videoWidth > maxW) ? (maxW / vid.videoWidth) : 1;
  const tw = Math.max(2, Math.round(vid.videoWidth * scale));
  const th = Math.max(2, Math.round(vid.videoHeight * scale));
  if (!vid._lastFrame) vid._lastFrame = document.createElement("canvas");
  if (vid._lastFrame.width !== tw || vid._lastFrame.height !== th) {
    vid._lastFrame.width = tw;
    vid._lastFrame.height = th;
  }
  try {
    vid._lastFrame.getContext("2d").drawImage(vid, 0, 0, tw, th);
    vid._lastFrameClipId = vid._activeClipId || null;
  } catch (_) {}
}

function preloadVideo(url, keyOrTrack = 0) {
  if (!url) return null;
  const vKey = typeof keyOrTrack === "string" ? keyOrTrack : `${url}::${keyOrTrack}::0`;
  const existing = imageCache.get(vKey);
  if (existing && existing.tagName === "VIDEO") return existing;
  const vid = document.createElement("video");
  vid.preload = "auto";
  vid.playsInline = true;
  vid.muted = true;
  vid.style.cssText = "width:1px;height:1px;";
  vid.addEventListener("loadedmetadata", () => {
    if (!isExporting) syncVideosForPreview(currentTime, isPlaying);
  });
  vid.addEventListener("loadeddata", () => {
    if (!isExporting && !isPlaying) snapshotVideoFrame(vid);
    if (!isExporting) renderPreview();
  });
  vid.addEventListener("canplay", () => { if (!isExporting) renderPreview(); });
  vid.addEventListener("seeked", () => {
    if (!isExporting && !isPlaying) snapshotVideoFrame(vid);
    if (!isExporting) renderPreview();
    if (!isExporting && !isPlaying && vid._pendingSeek != null) {
      const nextT = vid._pendingSeek;
      vid._pendingSeek = null;
      if (Math.abs((vid.currentTime || 0) - nextT) > 0.04) {
        try {
          if (isScrubbingPlayhead && typeof vid.fastSeek === "function") vid.fastSeek(nextT);
          else vid.currentTime = nextT;
        } catch (_) {}
      }
    }
  });
  vid.addEventListener("error", () => {
    showToast("Video tidak bisa didecode browser (coba re-import atau pastikan codec H.264 MP4).", true, 3200);
  });
  getHiddenVideoPool().appendChild(vid);
  vid.src = url;
  try { vid.load(); } catch (_) {}
  imageCache.set(vKey, vid);
  if (!imageCache.has(url)) imageCache.set(url, vid);
  return vid;
}
window.preloadVideo = preloadVideo;

function pauseAllVideos() {
  for (const v of imageCache.values()) {
    if (v && v.tagName === "VIDEO") {
      try { v.pause(); } catch (_) {}
    }
  }
}

function syncVideosForPreview(time, playing) {
  const activeVids = new Set();
  const precuedVids = new Set();
  for (const clip of project.imageClips) {
    if (clip.mediaType !== "video") continue;
    const vKey = getVideoCacheKey(clip);
    const vid = preloadVideo(clip.url, vKey);
    if (!vid) continue;
    const isActive = time >= clip.start - 0.005 && time < clip.start + clip.duration - 0.005;
    if (!isActive) continue;
    activeVids.add(vid);
    const switchedClip = vid._activeClipId !== clip.id;
    vid._activeClipId = clip.id;
    const localT = Math.max(0, (clip.trimStart || 0) + (time - clip.start));
    const maxT = Number.isFinite(vid.duration) && vid.duration > 0 ? Math.max(0, vid.duration - 0.02) : localT;
    const targetT = Math.min(localT, maxT);

    if (playing) {
      vid.muted = Boolean(clip.muted || !clip.hasAudio || isTrackMuted("image", clip.trackIndex ?? 0));
      vid.volume = Math.max(0, Math.min(1, (clip.volume ?? 100) / 100));
      const driftTol = switchedClip ? 0.06 : 0.28;
      if (Math.abs((vid.currentTime || 0) - targetT) > driftTol) {
        try { vid.currentTime = targetT; } catch (_) {}
      }
      if (vid.paused) {
        vid.play().catch(() => {
          vid.muted = true;
          vid.play().catch(() => {});
        });
      }
    } else {
      if (!vid.paused) { try { vid.pause(); } catch (_) {} }
      const tol = isScrubbingPlayhead ? 0.08 : 0.03;
      if (vid.readyState >= 1 && Math.abs((vid.currentTime || 0) - targetT) > tol) {
        if (!vid.seeking) {
          vid._pendingSeek = null;
          try {
            if (isScrubbingPlayhead && typeof vid.fastSeek === "function") vid.fastSeek(targetT);
            else vid.currentTime = targetT;
          } catch (_) {}
        } else {
          vid._pendingSeek = targetT;
        }
      }
    }
  }

  // Ping-pong pre-cue: saat lagi Play, siapkan slot video klip BERIKUTNYA 0..2.2 detik sebelum batas cut!
  if (playing) {
    for (const clip of project.imageClips) {
      if (clip.mediaType !== "video") continue;
      const dist = clip.start - time;
      if (dist <= 0 || dist > 2.2) continue;
      const vKey = getVideoCacheKey(clip);
      const vid = preloadVideo(clip.url, vKey);
      if (!vid || activeVids.has(vid) || precuedVids.has(vid)) continue;
      precuedVids.add(vid);
      if (!vid.paused) { try { vid.pause(); } catch (_) {} }
      vid.muted = true;
      const cueT = Math.max(0, clip.trimStart || 0);
      if (vid._precuedClipId !== clip.id && vid.readyState >= 1 && !vid.seeking) {
        vid._precuedClipId = clip.id;
        vid._activeClipId = clip.id;
        if (Math.abs((vid.currentTime || 0) - cueT) > 0.05) {
          try { vid.currentTime = cueT; } catch (_) {}
        }
      }
    }
  }

  for (const v of imageCache.values()) {
    if (v && v.tagName === "VIDEO" && !activeVids.has(v) && !v.paused) {
      try { v.pause(); } catch (_) {}
    }
  }
}

function seekVideoExact(vid, targetSec, timeoutMs = 350, waitReady = false) {
  return new Promise(resolve => {
    if (!vid) return resolve();
    if (!vid.paused) { try { vid.pause(); } catch (_) {} }
    let done = false;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      vid.removeEventListener("loadedmetadata", onMeta);
      vid.removeEventListener("loadeddata", onData);
      vid.removeEventListener("canplay", onData);
      vid.removeEventListener("seeked", onSeeked);
      vid.removeEventListener("error", finish);
      resolve();
    };
    const onData = () => {
      if (vid.readyState >= 2 && vid.videoWidth > 0) finish();
    };
    const onSeeked = () => {
      if (!waitReady || (vid.readyState >= 2 && vid.videoWidth > 0)) {
        finish();
      } else {
        vid.addEventListener("loadeddata", onData);
        vid.addEventListener("canplay", onData);
      }
    };
    const doSeek = () => {
      if (done) return;
      const tailPad = waitReady ? 0.05 : 0.02;
      const maxT = Number.isFinite(vid.duration) && vid.duration > 0 ? Math.max(0, vid.duration - tailPad) : targetSec;
      const clamped = Math.max(0, Math.min(targetSec, maxT));
      if (vid.readyState >= 2 && vid.videoWidth > 0 && Math.abs((vid.currentTime || 0) - clamped) < 0.008) {
        return finish();
      }
      vid.addEventListener("seeked", onSeeked, { once: true });
      try { vid.currentTime = clamped; } catch (_) { finish(); }
    };
    const onMeta = () => doSeek();

    timer = setTimeout(finish, timeoutMs);
    vid.addEventListener("error", finish, { once: true });
    if (waitReady && vid.readyState < 1) {
      vid.addEventListener("loadedmetadata", onMeta, { once: true });
      if (vid.networkState === 0) { try { vid.load(); } catch (_) {} }
    } else {
      doSeek();
    }
  });
}

async function enhancePanelHd(item, btnEl = null, silent = false) {
  const key = normalizeAssetKey(item.url);
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "...";
  }
  try {
    const res = await fetch("/api/upscale/panel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: item.url, name: item.name, scale: 2, noise: hdNoiseLevel })
    });
    const data = await res.json();
    if (!res.ok) {
      if (!silent) showToast(data.error || "Gagal proses AI HD", true, 3200);
      return null;
    }
    hdPanelMap.set(key, data.hdUrl);
    preloadImage(data.hdUrl, item.name);
    // Upgrade otomatis klip di timeline yang memakai panel ini (file asli tetap aman)
    let upgraded = 0;
    for (const c of project.imageClips) {
      if (c.mediaType === "video") continue;
      if (normalizeAssetKey(c.originalUrl || c.url) === key) {
        if (!c.originalUrl) c.originalUrl = c.url;
        c.url = data.hdUrl;
        upgraded++;
      }
    }
    if (upgraded > 0) {
      renderPreview();
      syncFolderUsedBadges();
      scheduleAutoSave();
      lastFolderSig = latestFolderItems.map(i => `${i.url}#${hdPanelMap.get(normalizeAssetKey(i.url)) || i.hdUrl || ""}`).join("|");
    }
    if (btnEl) {
      btnEl.classList.add("is-hd");
      btnEl.innerHTML = `${UI_ICONS.sparkle}<span>HD</span>`;
      btnEl.title = `Sudah HD (${data.engine || "AI"})`;
    }
    if (!silent) {
      showToast(data.cached ? `${item.name} pakai cache HD` : `${item.name} selesai di-HD (${data.engine})!`, false, 1600);
    }
    return data.hdUrl;
  } catch (err) {
    if (!silent) showToast("Gagal proses AI HD: " + err.message, true);
    return null;
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      if (!btnEl.classList.contains("is-hd")) btnEl.innerHTML = UI_ICONS.sparkle;
    }
  }
}

let lastFolderSig = "";
let lastAudioSig = "";
let lastVideoSig = "";
let lastFontSig = "";
let isExporting = false;

function syncHdMapFromItems(items) {
  const presentKeys = new Set();
  for (const it of (items || [])) {
    const key = normalizeAssetKey(it.url);
    if (!key) continue;
    presentKeys.add(key);
    if (it.hdUrl) hdPanelMap.set(key, it.hdUrl);
    else hdPanelMap.delete(key);
  }
  for (const existingKey of Array.from(hdPanelMap.keys())) {
    if (!presentKeys.has(existingKey)) hdPanelMap.delete(existingKey);
  }
}

async function refreshWorkspace(silent = false) {
  try {
    const res = await fetch(`/api/workspace?noise=${encodeURIComponent(hdNoiseLevel)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (!silent || document.activeElement !== folderPathInput) {
      folderPathInput.value = data.panelsFolder || "";
    }
    const allImgs = [...(data.folderImages || []), ...(data.media?.images || [])];
    syncHdMapFromItems(allImgs);
    const folderSig = allImgs.map(i => `${i.url}#${i.hdUrl || ""}`).join("|");
    if (!silent || folderSig !== lastFolderSig) {
      const prevScroll = folderGrid.scrollTop;
      lastFolderSig = folderSig;
      renderFolderGrid(allImgs);
      folderGrid.scrollTop = prevScroll;
    }
    const auds = data.media?.audios || [];
    const audioSig = auds.map(a => a.url).join("|");
    if (!silent || audioSig !== lastAudioSig) {
      lastAudioSig = audioSig;
      renderAudioList(auds);
    }
    const vids = data.media?.videos || [];
    const videoSig = vids.map(v => v.url).join("|");
    if (!silent || videoSig !== lastVideoSig) {
      lastVideoSig = videoSig;
      renderVideoList(vids);
    }
    const fnts = data.fonts || [];
    const fontSig = fnts.map(f => f.url).join("|");
    if (!silent || fontSig !== lastFontSig) {
      lastFontSig = fontSig;
      await loadCustomFonts(fnts);
    }
  } catch (_) {}
}

function normalizeAssetKey(url) {
  if (!url) return "";
  try {
    return decodeURIComponent(String(url).split("?")[0]).toLowerCase();
  } catch (_) {
    return String(url).split("?")[0].toLowerCase();
  }
}

function getTimelineUsedCounts() {
  const map = new Map();
  for (const c of (project.imageClips || [])) {
    if (c.mediaType === "video") continue;
    const keys = new Set();
    if (c.originalUrl) keys.add(normalizeAssetKey(c.originalUrl));
    if (c.url) keys.add(normalizeAssetKey(c.url));
    if (c.name) keys.add(normalizeAssetKey(`/folder-file/${c.name}`));
    for (const k of keys) {
      if (!k) continue;
      map.set(k, (map.get(k) || 0) + 1);
    }
  }
  return map;
}

function syncFolderUsedBadges() {
  if (!folderGrid) return;
  const counts = getTimelineUsedCounts();
  folderGrid.querySelectorAll(".media-card[data-asset-key]").forEach(card => {
    const cnt = counts.get(card.dataset.assetKey) || 0;
    card.classList.toggle("in-timeline", cnt > 0);
    let badge = card.querySelector(".media-used-badge");
    if (cnt > 0) {
      if (!badge) {
        badge = document.createElement("div");
        badge.className = "media-used-badge";
        card.appendChild(badge);
      }
      badge.textContent = cnt > 1 ? `${cnt}x` : "Dipakai";
    } else if (badge) {
      badge.remove();
    }
  });
}

function renderFolderGrid(items) {
  latestFolderItems = items.slice();
  syncHdMapFromItems(items);
  folderGrid.innerHTML = "";
  if (items.length === 0) {
    folderGrid.innerHTML = `<p class="empty-hint" style="grid-column:1/-1">Folder masih kosong. Crop panel di Yora Manga Reader lalu buka ikon pengaturan untuk Refresh.</p>`;
    return;
  }
  for (const item of items) {
    const key = normalizeAssetKey(item.url);
    const isHd = hdPanelMap.has(key);
    const card = document.createElement("div");
    card.className = "media-card";
    card.dataset.assetKey = key;
    const safeName = escapeHtml(item.name);
    const safeUrl = escapeHtml(item.url);
    card.title = `Klik untuk tambah ${item.name} ke Timeline`;
    card.innerHTML = `<img src="${safeUrl}" loading="lazy" /><span>${safeName}</span><button class="media-hd-btn${isHd ? " is-hd" : ""}" type="button" title="${isHd ? "Sudah HD (Waifu2x/Real-CUGAN)" : "Haluskan & HD-kan panel ini"}">${isHd ? `${UI_ICONS.sparkle}<span>HD</span>` : UI_ICONS.sparkle}</button><button class="media-del-btn" type="button" title="Hapus gambar ini dari folder">${UI_ICONS.close}</button>`;
    const hdBtn = card.querySelector(".media-hd-btn");
    hdBtn.addEventListener("click", async e => {
      e.stopPropagation();
      await enhancePanelHd(item, hdBtn, false);
    });
    const delBtn = card.querySelector(".media-del-btn");
    delBtn.addEventListener("click", async e => {
      e.stopPropagation();
      try {
        const res = await fetch("/api/delete-panel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: item.url, name: item.name, noise: hdNoiseLevel })
        });
        const data = await res.json();
        if (!res.ok) return showToast(data.error || "Gagal hapus file", true);
        const allImgs = [...(data.folderImages || []), ...(data.media?.images || [])];
        lastFolderSig = allImgs.map(i => `${i.url}#${i.hdUrl || ""}`).join("|");
        renderFolderGrid(allImgs);
        showToast(`${item.name} dihapus`, false, 1100);
      } catch (_) {
        showToast("Gagal menghapus gambar", true);
      }
    });
    card.addEventListener("click", () => addImageClip(item));
    folderGrid.appendChild(card);
  }
  syncFolderUsedBadges();
  if (autoHdEnabled && !hdBusy && latestFolderItems.length > 0) {
    const pending = latestFolderItems.filter(it => !hdPanelMap.has(normalizeAssetKey(it.url)));
    if (pending.length > 0) {
      hdBusy = true;
      (async () => {
        try {
          for (const it of pending) {
            if (!autoHdEnabled) break;
            const cEl = folderGrid.querySelector(`.media-card[data-asset-key="${CSS.escape(normalizeAssetKey(it.url))}"] .media-hd-btn`);
            const ok = await enhancePanelHd(it, cEl, true);
            if (!ok) break;
          }
        } finally {
          hdBusy = false;
        }
      })();
    }
  }
}

async function deleteSidebarMediaFile(fileName, displayLabel) {
  if (!confirm(`Hapus file "${displayLabel}" dari folder media Yora Studio?`)) return;
  try {
    const r = await fetch("/api/delete-media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName })
    });
    const d = await r.json();
    if (!r.ok) return showToast(d.error || "Gagal menghapus file.", true);
    if (d.media?.audios) renderAudioList(d.media.audios);
    if (d.media?.videos) renderVideoList(d.media.videos);
    showToast(`${displayLabel} dihapus dari media.`);
  } catch (err) {
    showToast(`Gagal hapus: ${err.message}`, true);
  }
}

function renderAudioList(items) {
  audioList.innerHTML = "";
  if (items.length === 0) {
    audioList.innerHTML = `<p class="empty-hint">Belum ada audio. Klik ikon Audio di bawah.</p>`;
    return;
  }
  for (const item of items) {
    const div = document.createElement("div");
    div.className = "audio-item";
    const cleanName = item.name.replace(/^\d+_/, "");
    const safeClean = escapeHtml(cleanName);
    div.innerHTML = `<span title="${safeClean}">${UI_ICONS.audio}<span>${safeClean}</span></span><span class="audio-item-actions"><button type="button" class="sidebar-del-btn" title="Hapus file dari media/">${UI_ICONS.trash}</button><span class="btn tiny">+</span></span>`;
    div.querySelector(".sidebar-del-btn").addEventListener("click", ev => {
      ev.stopPropagation();
      deleteSidebarMediaFile(item.name, cleanName);
    });
    div.addEventListener("click", () => addAudioClip(item));
    audioList.appendChild(div);
  }
}

function renderVideoList(items) {
  if (!videoList) return;
  videoList.innerHTML = "";
  if (!items || items.length === 0) {
    videoList.innerHTML = `<p class="empty-hint">Belum ada video. Klik ikon Vid di bawah untuk impor MP4/MKV/WEBM/MOV.</p>`;
    return;
  }
  for (const item of items) {
    const div = document.createElement("div");
    div.className = "audio-item";
    const cleanName = item.name.replace(/^\d+_/, "");
    const safeClean = escapeHtml(cleanName);
    div.innerHTML = `<span title="${safeClean}">${UI_ICONS.video}<span>${safeClean}</span></span><span class="audio-item-actions"><button type="button" class="sidebar-del-btn" title="Hapus file dari media/">${UI_ICONS.trash}</button><span class="btn tiny">+</span></span>`;
    div.querySelector(".sidebar-del-btn").addEventListener("click", ev => {
      ev.stopPropagation();
      deleteSidebarMediaFile(item.name, cleanName);
    });
    div.addEventListener("click", async () => {
      showToast(`Memuat ${cleanName}...`, false, 1500);
      let meta = null;
      try {
        const r = await fetch(`/api/probe-media?name=${encodeURIComponent(item.name)}`);
        if (r.ok) {
          const d = await r.json();
          meta = d.meta || null;
        }
      } catch (_) {}
      addVideoClip({ name: cleanName, fileName: item.name, url: item.url, meta });
      showToast(`Video ${cleanName} masuk ke Timeline!`);
    });
    videoList.appendChild(div);
  }
}

setFolderBtn.addEventListener("click", async () => {
  const res = await fetch("/api/set-folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: folderPathInput.value, noise: hdNoiseLevel })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error, true);
  renderFolderGrid(data.folderImages || []);
  showToast("Folder panel berhasil dimuat!");
});

refreshFolderBtn.addEventListener("click", async () => {
  await refreshWorkspace();
  showToast("Isi folder diperbarui!");
});

openFontsBtn.addEventListener("click", () => {
  fetch("/api/open-folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: "fonts" })
  });
});

audioUploadInput.addEventListener("change", async e => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const isVid = (file.type && file.type.startsWith("video/")) || VIDEO_EXT_RE.test(file.name);
      const mb = (file.size / (1024 * 1024)).toFixed(1);
      const prefix = files.length > 1 ? `[${i + 1}/${files.length}] ` : "";
      showToast(
        isVid
          ? `${prefix}Mengekstrak audio dari ${file.name} (${mb} MB)... tunggu sebentar`
          : `${prefix}Mengimpor audio ${file.name} (${mb} MB)...`,
        false,
        600000
      );
      const res = await fetch(`/api/upload-media?name=${encodeURIComponent(file.name)}&mode=audio`, {
        method: "POST",
        body: file
      });
      const data = await res.json();
      if (!res.ok) { showToast(data.error || "Gagal upload audio.", true, 5000); continue; }
      if (isVid) {
        const exRes = await fetch("/api/extract-audio", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: data.name, deleteSource: true })
        });
        const exData = await exRes.json();
        if (!exRes.ok) { showToast(exData.error || "Gagal ekstrak audio.", true, 5000); continue; }
        renderAudioList(exData.media.audios || []);
        if (exData.media?.videos) renderVideoList(exData.media.videos);
        await addAudioClip({ name: exData.name, url: exData.url });
        showToast(`Audio dari ${file.name} masuk ke Timeline (file video mentah dibersihkan)!`);
      } else {
        renderAudioList(data.media.audios || []);
        await addAudioClip({ name: data.name, url: data.url });
        showToast(`Audio ${file.name} masuk ke Timeline!`);
      }
    }
  } catch (err) {
    showToast(`Gagal impor audio: ${err.message}`, true, 5000);
  } finally {
    e.target.value = "";
  }
});

if (videoUploadInput) {
  videoUploadInput.addEventListener("change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    showToast(`Mengimpor & menyiapkan ${file.name} (${mb} MB)... tunggu sampai selesai`, false, 600000);
    try {
      const res = await fetch(`/api/upload-media?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        body: file
      });
      const data = await res.json();
      if (!res.ok) return showToast(data.error || "Gagal impor video.", true, 5000);
      if (data.media?.videos) renderVideoList(data.media.videos);
      addVideoClip({
        name: data.displayName || file.name,
        fileName: data.name,
        url: data.url,
        meta: data.videoMeta
      });
      showToast(`Video ${file.name} masuk ke Timeline!`);
    } catch (err) {
      showToast(`Gagal impor video: ${err.message}`, true, 5000);
    } finally {
      e.target.value = "";
    }
  });
}

// --- AI Panel HD Controls (Waifu2x / Real-CUGAN) ---
const hdAllPanelsBtn = document.getElementById("hdAllPanelsBtn");
const autoHdChk = document.getElementById("autoHdChk");
const hdSetupBtn = document.getElementById("hdSetupBtn");

if (hdAllPanelsBtn) {
  hdAllPanelsBtn.addEventListener("click", async () => {
    if (hdBusy) return showToast("Proses AI HD sedang berjalan...", false, 1200);
    if (!latestFolderItems.length) return showToast("Folder panel masih kosong.", true);
    const stRes = await fetch("/api/upscale/status");
    const st = await stRes.json();
    if (!st.ready) {
      showToast("Taruh folder waifu2x-ncnn-vulkan atau realcugan-ncnn-vulkan ke folder tools/ dulu bro!", true, 4000);
      fetch("/api/open-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: "tools" }) });
      return;
    }
    hdBusy = true;
    hdAllPanelsBtn.disabled = true;
    let done = 0;
    try {
      for (let i = 0; i < latestFolderItems.length; i++) {
        const it = latestFolderItems[i];
        hdAllPanelsBtn.textContent = `${i + 1}/${latestFolderItems.length}`;
        const cEl = folderGrid.querySelector(`.media-card[data-asset-key="${CSS.escape(normalizeAssetKey(it.url))}"] .media-hd-btn`);
        const ok = await enhancePanelHd(it, cEl, true);
        if (ok) done++;
      }
      showToast(`${done}/${latestFolderItems.length} panel siap dalam kualitas HD (${st.label})!`, false, 2400);
    } finally {
      hdBusy = false;
      hdAllPanelsBtn.disabled = false;
      hdAllPanelsBtn.innerHTML = `${UI_ICONS.sparkle}<span>HD Semua</span>`;
    }
  });
}

if (autoHdChk) {
  autoHdChk.addEventListener("change", async e => {
    if (e.target.checked) {
      const st = await fetch("/api/upscale/status").then(r => r.json()).catch(() => ({ ready: false }));
      if (!st.ready) {
        e.target.checked = false;
        autoHdEnabled = false;
        showToast("Mesin Waifu2x / Real-CUGAN belum ada di folder tools/. Membuka folder tools/...", true, 3600);
        fetch("/api/open-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: "tools" }) });
        return;
      }
      autoHdEnabled = true;
      showToast(`Auto HD aktif (${st.label}) — panel baru otomatis di-HD!`, false, 2000);
      renderFolderGrid(latestFolderItems);
    } else {
      autoHdEnabled = false;
      showToast("Auto HD dimatikan.", false, 1200);
    }
  });
}

if (hdSetupBtn) {
  hdSetupBtn.addEventListener("click", async () => {
    const st = await fetch("/api/upscale/status").then(r => r.json()).catch(() => ({ ready: false }));
    if (st.ready) {
      showToast(`AI HD Siap: ${st.label} (${st.exeName}) · ${st.cachedCount} panel di cache`, false, 3000);
    } else {
      showToast("Taruh folder portable realcugan-ncnn-vulkan atau waifu2x-ncnn-vulkan ke folder tools/ yang baru dibuka.", true, 4200);
    }
    fetch("/api/open-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: "tools" }) });
  });
}

imageUploadInput.addEventListener("change", async e => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  let okCount = 0;
  const failMsgs = [];
  let lastAddedStart = null;
  try {
    for (const file of files) {
      try {
        const res = await fetch(`/api/upload-media?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          body: file
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          failMsgs.push(data.error || `${file.name}: gagal diimpor (${res.status})`);
          continue;
        }
        const beforeCount = project.imageClips.length;
        addImageClip({ name: data.displayName, url: data.url });
        if (project.imageClips.length > beforeCount) {
          lastAddedStart = project.imageClips[project.imageClips.length - 1].start;
        }
        okCount++;
      } catch (err) {
        failMsgs.push(`${file.name}: ${err.message || "gagal upload"}`);
      }
    }
    await refreshWorkspace();
    if (okCount > 0 && failMsgs.length === 0) {
      const posInfo = (okCount === 1 && lastAddedStart !== null) ? ` di ${formatTime(lastAddedStart)}` : "";
      showToast(`${okCount} gambar masuk Timeline${posInfo}!`, false, 2000);
    } else if (failMsgs.length > 0) {
      const okPrefix = okCount > 0 ? `${okCount} berhasil, ` : "";
      showToast(`${okPrefix}Gagal impor: ${failMsgs[0]}`, true, 4800);
    }
  } finally {
    e.target.value = "";
  }
});

// --- Tambah Klip ke Timeline ---
addImageTrackBtn.addEventListener("click", () => {
  pushUndo();
  project.imageTrackCount += 1;
  renderTimeline();
  syncInspector();
  showToast(`Layer Panel ${project.imageTrackCount} (Atas) ditambahkan!`);
});

function addImageClip(item) {
  const key = normalizeAssetKey(item.url);
  const useUrl = item.hdUrl || hdPanelMap.get(key) || item.url;
  preloadImage(useUrl, item.name);
  const baseClips = project.imageClips.filter(c => (c.trackIndex ?? 0) === 0);
  const lastEnd = baseClips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  const clip = {
    id: uid(),
    mediaType: "image",
    name: item.name,
    url: useUrl,
    originalUrl: item.url,
    trackIndex: 0,
    start: Number(lastEnd.toFixed(2)),
    duration: 3.0,
    scaleX: 100,
    scaleY: 100,
    uniformScale: true,
    posX: 0,
    posY: 0,
    rotate: 0,
    mirror: false,
    fadeIn: 0,
    fadeOut: 0,
    blur: 0,
    frameShadow: false,
    cornerRadius: 10,
    microShake: true,
    microShakeIntensity: 1.0,
    delayZoom: false,
    coverPopAnim: false,
    coverPopDur: 0.35,
    crop: null,
    mangaFilter: "ink",
    mangaFilterIntensity: 1.0,
    curve: "Ease",
    keyframes: [],
    censors: []
  };
  pushUndo();
  project.imageClips.push(clip);
  selectClip("image", clip.id);
  renderTimeline();
  renderPreview();
}

function addVideoClip(item) {
  const baseClips = project.imageClips.filter(c => (c.trackIndex ?? 0) === 0);
  const lastEnd = baseClips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  const insertAt = currentTime > 0.05 ? currentTime : lastEnd;
  const dur = Math.max(0.2, Number(item.meta?.duration) || 5.0);
  let targetTrack = -1;
  for (let t = 0; t < project.imageTrackCount; t++) {
    const busy = project.imageClips.some(c => (c.trackIndex ?? 0) === t && c.start < insertAt + 0.5 && (c.start + c.duration) > insertAt + 0.05);
    if (!busy) { targetTrack = t; break; }
  }
  if (targetTrack === -1) {
    targetTrack = project.imageTrackCount;
    project.imageTrackCount += 1;
  }
  const clip = {
    id: uid(),
    mediaType: "video",
    name: item.name,
    fileName: item.fileName || decodeURIComponent(String(item.url || "").split("/").pop().split("?")[0]),
    url: item.url,
    trackIndex: targetTrack,
    start: Number(insertAt.toFixed(2)),
    duration: Number(dur.toFixed(2)),
    sourceDuration: Number(dur.toFixed(2)),
    trimStart: 0,
    hasAudio: item.meta ? Boolean(item.meta.hasAudio) : true,
    muted: false,
    volume: 100,
    scaleX: 100,
    scaleY: 100,
    uniformScale: true,
    posX: 0,
    posY: 0,
    rotate: 0,
    mirror: false,
    fadeIn: 0,
    fadeOut: 0,
    blur: 0,
    frameShadow: false,
    cornerRadius: 10,
    microShake: false,
    microShakeIntensity: 1.0,
    delayZoom: false,
    coverPopAnim: false,
    coverPopDur: 0.35,
    crop: null,
    mangaFilter: "none",
    mangaFilterIntensity: 1.0,
    curve: "Ease",
    keyframes: [],
    censors: []
  };
  pushUndo();
  project.imageClips.push(clip);
  preloadVideo(clip.url, getVideoCacheKey(clip));
  selectClip("image", clip.id);
  renderTimeline();
  renderPreview();
}

if (addTextTrackBtn) {
  addTextTrackBtn.addEventListener("click", () => {
    pushUndo();
    project.textTrackCount += 1;
    renderTimeline();
    syncInspector();
    showToast(`Layer Teks ${project.textTrackCount} (Atas) ditambahkan!`);
  });
}

function addTextClip(customStart = null, preferredTrack = null) {
  const defaultFont = customFonts[0]?.name || "Impact";
  const startAt = customStart !== null ? Number(customStart.toFixed(2)) : Number(currentTime.toFixed(2));
  const dur = 2.0;
  let targetTrack = -1;
  if (preferredTrack !== null && preferredTrack >= 0) {
    targetTrack = preferredTrack;
    if (targetTrack >= project.textTrackCount) project.textTrackCount = targetTrack + 1;
  } else {
    for (let t = 0; t < project.textTrackCount; t++) {
      const busy = project.textClips.some(c => (c.trackIndex ?? 0) === t && c.start < startAt + dur - 0.05 && (c.start + c.duration) > startAt + 0.05);
      if (!busy) { targetTrack = t; break; }
    }
    if (targetTrack === -1) {
      targetTrack = project.textTrackCount;
      project.textTrackCount += 1;
    }
  }
  const clip = {
    id: uid(),
    text: "Ketik subtitle di sini",
    trackIndex: targetTrack,
    start: startAt,
    duration: dur,
    fontFamily: defaultFont,
    fontSize: project.width > project.height ? 58 : 64,
    color: "#ffffff",
    strokeColor: "#000000",
    strokeWidth: 10,
    shadowEnabled: true,
    shadowBlur: 10,
    shadowOffsetY: 4,
    shadowColor: "#000000",
    colorRanges: [],
    posX: 0,
    posY: Math.round(project.height * 0.28),
    miniZoom: true,
    animIn: 0.1,
    animOut: 0.1,
    karaokeMode: "none",
    karaokeColor: "#facc15",
    type1Anim: false,
    type1Dur: 0.35,
    words: null
  };
  pushUndo();
  project.textClips.push(clip);
  selectClip("text", clip.id);
  renderTimeline();
  renderPreview();
}
addTextBtn.addEventListener("click", () => addTextClip());

function computeAudioPeaks(buf, rate = 100) {
  const ch = buf.getChannelData(0);
  const totalBins = Math.max(1, Math.ceil(buf.duration * rate));
  const samplesPerBin = Math.max(1, Math.floor(buf.sampleRate / rate));
  const peaks = new Float32Array(totalBins);
  for (let i = 0; i < totalBins; i++) {
    const start = i * samplesPerBin;
    const end = Math.min(ch.length, start + samplesPerBin);
    let maxVal = 0;
    const step = Math.max(1, Math.floor((end - start) / 40));
    for (let j = start; j < end; j += step) {
      const v = Math.abs(ch[j]);
      if (v > maxVal) maxVal = v;
    }
    peaks[i] = maxVal;
  }
  return { rate, peaks };
}

async function getAudioBuffer(url) {
  if (audioBuffers.has(url)) return audioBuffers.get(url);
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const arr = await (await fetch(url)).arrayBuffer();
  const buf = await audioCtx.decodeAudioData(arr);
  audioBuffers.set(url, buf);
  audioPeaks.set(url, computeAudioPeaks(buf, 100));
  return buf;
}

addAudioTrackBtn.addEventListener("click", () => {
  pushUndo();
  project.audioTrackCount += 1;
  renderTimeline();
  syncInspector();
  showToast(`Track Audio ${project.audioTrackCount} ditambahkan!`);
});

async function addAudioClip(item) {
  let dur = 5.0;
  try {
    const buf = await getAudioBuffer(item.url);
    dur = Number(buf.duration.toFixed(2));
  } catch (_) {}

  const insertAt = (project.audioClips.length > 0 && currentTime > 0.5) ? Number(currentTime.toFixed(2)) : 0;
  let targetTrack = -1;
  for (let t = 0; t < project.audioTrackCount; t++) {
    const busy = project.audioClips.some(c => (c.trackIndex ?? 0) === t && c.start < insertAt + 0.5 && (c.start + c.duration) > insertAt + 0.05);
    if (!busy) {
      targetTrack = t;
      break;
    }
  }
  if (targetTrack === -1) {
    targetTrack = project.audioTrackCount;
    project.audioTrackCount += 1;
  }

  const clip = {
    id: uid(),
    name: item.name.replace(/^\d+_/, ""),
    fileName: item.name,
    url: item.url,
    trackIndex: targetTrack,
    start: insertAt,
    trimStart: 0,
    sourceDuration: dur,
    duration: dur,
    volume: targetTrack === 0 ? 100 : 35,
    fadeIn: 0,
    fadeOut: 0
  };
  pushUndo();
  project.audioClips.push(clip);
  selectClip("audio", clip.id);
  renderTimeline();
}

// --- Seleksi & Inspector ---
function getSelectedClip() {
  if (!selected) return null;
  if (selected.type === "image") return project.imageClips.find(c => c.id === selected.id);
  if (selected.type === "text") return project.textClips.find(c => c.id === selected.id);
  if (selected.type === "audio") return project.audioClips.find(c => c.id === selected.id);
  return null;
}

function getSelectedTextClips() {
  if (!selected || selected.type !== "text") return [];
  const ids = selectedTextIds.size > 0 ? selectedTextIds : new Set([selected.id]);
  return project.textClips.filter(c => ids.has(c.id));
}

function clearAllMultiSelection() {
  selectedTextIds.clear();
  selectedImageIds.clear();
  selectedAudioIds.clear();
}

function getSelectedImageClips() {
  if (selectedImageIds.size > 0) {
    return project.imageClips.filter(c => selectedImageIds.has(c.id));
  }
  if (selected && selected.type === "image") {
    const one = project.imageClips.find(c => c.id === selected.id);
    return one ? [one] : [];
  }
  return [];
}

function getTotalMultiSelectedCount() {
  return selectedTextIds.size + selectedImageIds.size + selectedAudioIds.size;
}

function isClipMultiSelected(type, id) {
  if (type === "text") return selectedTextIds.has(id);
  if (type === "image") return selectedImageIds.has(id);
  if (type === "audio") return selectedAudioIds.has(id);
  return false;
}

function getAllMultiSelectedClips() {
  const out = [];
  for (const c of project.textClips) if (selectedTextIds.has(c.id)) out.push({ type: "text", clip: c });
  for (const c of project.imageClips) if (selectedImageIds.has(c.id)) out.push({ type: "image", clip: c });
  for (const c of project.audioClips) if (selectedAudioIds.has(c.id)) out.push({ type: "audio", clip: c });
  return out;
}

function setMultiClipSelection({ textIds = [], imageIds = [], audioIds = [] }, primary = null) {
  const vText = Array.from(new Set(textIds)).filter(id => project.textClips.some(c => c.id === id));
  const vImg = Array.from(new Set(imageIds)).filter(id => project.imageClips.some(c => c.id === id));
  const vAud = Array.from(new Set(audioIds)).filter(id => project.audioClips.some(c => c.id === id));
  selectedTextIds = new Set(vText);
  selectedImageIds = new Set(vImg);
  selectedAudioIds = new Set(vAud);

  if (primary && isClipMultiSelected(primary.type, primary.id)) {
    selected = { type: primary.type, id: primary.id };
  } else if (vImg.length > 0) {
    selected = { type: "image", id: vImg[0] };
  } else if (vText.length > 0) {
    selected = { type: "text", id: vText[0] };
  } else if (vAud.length > 0) {
    selected = { type: "audio", id: vAud[0] };
  } else {
    selected = null;
  }
  syncInspector();
  renderTimeline();
  renderPreview();
}

function setMultiTextSelection(ids, primaryId = null) {
  setMultiClipSelection({ textIds: ids }, primaryId ? { type: "text", id: primaryId } : null);
}

function selectClip(type, id, skipRender = false) {
  if (!selected || selected.type !== type || selected.id !== id) {
    selectedKfIdx = null;
  }
  selected = id ? { type, id } : null;
  clearAllMultiSelection();
  if (id) {
    if (type === "text") selectedTextIds.add(id);
    else if (type === "image") selectedImageIds.add(id);
    else if (type === "audio") selectedAudioIds.add(id);
  }
  syncInspector();
  if (skipRender) {
    document.querySelectorAll(".tl-clip.selected, .tl-clip.multi-selected").forEach(n => {
      n.classList.remove("selected");
      n.classList.remove("multi-selected");
    });
    const targetEl = document.querySelector(`.tl-clip[data-type="${type}"][data-id="${id}"]`);
    if (targetEl) targetEl.classList.add("selected");
  } else {
    renderTimeline();
  }
}

function showSnapGuide(sec) {
  if (!snapGuide) return;
  if (sec === null || sec === undefined) {
    snapGuide.hidden = true;
  } else {
    snapGuide.style.left = `${sec * pxPerSec}px`;
    snapGuide.hidden = false;
  }
}

// Snap magnetik ke 0s, garis merah playhead, dan ujung semua klip lain (toleransi ~12px)
function snapTime(rawSec, excludeId = null, includePlayhead = true) {
  const thresholdSec = Math.max(0.06, 12 / pxPerSec);
  const targets = [0];
  if (includePlayhead) targets.push(currentTime);
  for (const c of [...project.imageClips, ...project.textClips, ...project.audioClips]) {
    if (c.id === excludeId) continue;
    targets.push(c.start, c.start + c.duration);
  }
  let best = rawSec;
  let bestDist = thresholdSec;
  let didSnap = false;
  for (const t of targets) {
    const d = Math.abs(rawSec - t);
    if (d <= bestDist) {
      bestDist = d;
      best = t;
      didSnap = true;
    }
  }
  const finalSec = Math.max(0, Number(best.toFixed(2)));
  showSnapGuide(didSnap ? finalSec : null);
  return finalSec;
}

function syncInspector() {
  const clip = getSelectedClip();
  const selIsOutro = Boolean(clip && selected.type === "image" && isOutroClip(clip));
  const selIsWm = Boolean(clip && selected.type === "image" && isWatermarkClip(clip));
  inspectorEmpty.hidden = Boolean(clip);
  imageInspector.hidden = !(clip && selected.type === "image" && !selIsOutro && !selIsWm);
  if (outroInspector) outroInspector.hidden = !selIsOutro;
  if (watermarkInspector) watermarkInspector.hidden = !selIsWm;
  textInspector.hidden = !(clip && selected.type === "text");
  audioInspector.hidden = !(clip && selected.type === "audio");
  if (!clip) return;

  if (selIsOutro) {
    if (typeof window.syncOutroInspectorUI === "function") window.syncOutroInspectorUI(clip);
    return;
  }

  if (selIsWm) {
    if (typeof window.syncWatermarkInspectorUI === "function") window.syncWatermarkInspectorUI(clip);
    return;
  }

  if (selected.type === "image") {
    const localT = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
    const tr = window.YoraCurves.interpolateClipTransform(clip, localT);

    imgTrackSelect.innerHTML = "";
    for (let i = project.imageTrackCount - 1; i >= 0; i--) {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = i === 0 ? "Panel 1 (Bawah / Utama)" : `Panel ${i + 1} (Atas / Overlay)`;
      imgTrackSelect.appendChild(opt);
    }
    imgTrackSelect.value = String(clip.trackIndex ?? 0);
    document.getElementById("imgStart").value = clip.start;
    document.getElementById("imgDuration").value = clip.duration;
    document.getElementById("scaleSlider").value = Math.round(tr.scaleX);
    document.getElementById("scaleNum").value = Math.round(tr.scaleX);
    document.getElementById("uniformScaleChk").checked = clip.uniformScale !== false;
    document.getElementById("scaleYRow").hidden = clip.uniformScale !== false;
    document.getElementById("scaleYSlider").value = Math.round(tr.scaleY);
    document.getElementById("scaleYNum").value = Math.round(tr.scaleY);
    document.getElementById("posXInput").value = Math.round(tr.posX);
    document.getElementById("posYInput").value = Math.round(tr.posY);
    document.getElementById("rotateSlider").value = Number(tr.rotate.toFixed(1));
    document.getElementById("rotateNum").value = Number(tr.rotate.toFixed(1));
    if (quickMirrorBtn) quickMirrorBtn.classList.toggle("active-toggle", Boolean(clip.mirror));
    syncCurveTrigger(clip);

    document.getElementById("microShakeChk").checked = Boolean(clip.microShake);
    document.getElementById("microShakeSlider").value = clip.microShakeIntensity ?? 1.0;
    const microShakeRow = document.getElementById("microShakeRow");
    if (microShakeRow) microShakeRow.hidden = !clip.microShake;
    document.getElementById("delayZoomChk").checked = Boolean(clip.delayZoom);
    document.getElementById("coverPopChk").checked = Boolean(clip.coverPopAnim);
    const popDurRow = document.getElementById("coverPopDurRow");
    const popDurInput = document.getElementById("coverPopDur");
    if (popDurRow) popDurRow.hidden = !clip.coverPopAnim;
    if (popDurInput) popDurInput.value = Number(clip.coverPopDur ?? 0.35).toFixed(2);
    document.getElementById("cropImgBtn").classList.toggle("active-toggle", Boolean(clip.crop));
    const isVidClip = clip.mediaType === "video";
    const vidBox = document.getElementById("videoClipControls");
    if (vidBox) {
      vidBox.hidden = !isVidClip;
      if (isVidClip) {
        document.getElementById("vidMuteChk").checked = Boolean(clip.muted);
        const vVol = clip.volume ?? 100;
        document.getElementById("vidVolSlider").value = vVol;
        document.getElementById("vidVolVal").textContent = `${vVol}%`;
      }
    }
    const fMode = (clip.mangaFilter === "ink" || clip.mangaFilter === "navy" || clip.mangaFilter === "none")
      ? clip.mangaFilter
      : (isVidClip ? "none" : (clip.clearFilter ? "ink" : "none"));
    document.querySelectorAll("#mangaFilterSwitch .mf-btn").forEach(b => {
      b.classList.toggle("active", b.dataset.filter === fMode);
    });
    const fVal = Number(clip.mangaFilterIntensity ?? clip.clearIntensity ?? 1.0);
    const mfSlider = document.getElementById("mangaFilterSlider");
    const mfRow = document.getElementById("mangaFilterRow");
    const mfValEl = document.getElementById("mangaFilterVal");
    if (mfSlider) mfSlider.value = fVal;
    if (mfValEl) mfValEl.textContent = fVal.toFixed(1);
    if (mfRow) mfRow.hidden = fMode === "none";
    document.getElementById("frameShadowChk").checked = Boolean(clip.frameShadow);
    const cornerRadiusRow = document.getElementById("cornerRadiusRow");
    if (cornerRadiusRow) cornerRadiusRow.hidden = !clip.frameShadow;
    document.getElementById("cornerRadiusSlider").value = clip.cornerRadius ?? 10;
    document.getElementById("cornerRadiusVal").textContent = `${clip.cornerRadius ?? 10}px`;
    const fInVal = Number(clip.fadeIn || 0);
    const fOutVal = Number(clip.fadeOut || 0);
    document.getElementById("imgFadeInSlider").value = fInVal;
    document.getElementById("imgFadeInVal").textContent = `${fInVal.toFixed(2)}s`;
    document.getElementById("imgFadeOutSlider").value = fOutVal;
    document.getElementById("imgFadeOutVal").textContent = `${fOutVal.toFixed(2)}s`;
    document.getElementById("blurSlider").value = clip.blur || 0;
    document.getElementById("blurVal").textContent = `${clip.blur || 0}px`;

    const kfList = document.getElementById("kfList");
    kfList.innerHTML = "";
    if (Array.isArray(clip.keyframes) && clip.keyframes.length > 0) {
      clip.keyframes.sort((a, b) => a.time - b.time);
      if (selectedKfIdx !== null && (selectedKfIdx < 0 || selectedKfIdx >= clip.keyframes.length)) {
        selectedKfIdx = null;
      }
      clip.keyframes.forEach((kf, idx) => {
        const chip = document.createElement("div");
        const isActive = selectedKfIdx === idx;
        chip.className = "kf-chip" + (isActive ? " active" : "");
        const lbl = document.createElement("span");
        const curveTxt = idx === 0 ? "Awal" : (kf.curve || clip.curve || "Ease");
        lbl.textContent = `◆ ${kf.time.toFixed(2)}s · ${curveTxt}`;
        chip.title = idx === 0
          ? "Keyframe awal (klik untuk lompat ke posisi ini)"
          : `Klik untuk pilih & atur kurva segmen KF ${idx} → ${idx + 1}`;
        chip.addEventListener("click", () => {
          selectedKfIdx = idx >= 1 ? idx : null;
          currentTime = Number((clip.start + kf.time).toFixed(2));
          updatePlayheadUI();
          syncInspector();
          renderPreview();
        });
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "kf-del";
        delBtn.textContent = "×";
        delBtn.title = "Hapus keyframe ini";
        delBtn.addEventListener("click", ev => {
          ev.stopPropagation();
          pushUndo();
          const rmIdx = clip.keyframes.indexOf(kf);
          if (rmIdx >= 0) clip.keyframes.splice(rmIdx, 1);
          if (selectedKfIdx === idx || clip.keyframes.length < 2) selectedKfIdx = null;
          else if (selectedKfIdx !== null && idx < selectedKfIdx) selectedKfIdx -= 1;
          syncInspector();
          renderTimeline();
          renderPreview();
        });
        chip.appendChild(lbl);
        chip.appendChild(delBtn);
        kfList.appendChild(chip);
      });
    } else {
      selectedKfIdx = null;
    }
    syncCurveTrigger(clip);

    const censorList = document.getElementById("censorList");
    censorList.innerHTML = "";
    const censors = clip.censors || [];
    if (censors.length === 0) {
      censorList.innerHTML = `<span style="font-size:11px;color:var(--muted)">Klik "+ Tambah" untuk pasang awan putih / blur area tertentu (bisa digeser langsung di Preview).</span>`;
    }
    censors.forEach((cs, idx) => {
      const card = document.createElement("div");
      card.className = "censor-card";
      card.innerHTML = `
        <div class="censor-card-head">
          <select class="cs-type">
            <option value="cloud" ${cs.type === "cloud" ? "selected" : ""}>Awan Putih (Anime)</option>
            <option value="blur" ${cs.type === "blur" ? "selected" : ""}>Blur Lokal</option>
            <option value="mosaic" ${cs.type === "mosaic" ? "selected" : ""}>Mozaik</option>
          </select>
          <button class="btn tiny ${cs.locked ? "" : "cyan"} cs-lock" title="Simpan & kunci posisi sensor">${cs.locked ? "Edit" : "Kunci"}</button>
          <button class="btn tiny danger cs-del">×</button>
        </div>
        <div class="control-row"><span>Lebar</span><input type="range" class="cs-rw" min="0.06" max="0.9" step="0.02" value="${cs.rw ?? 0.28}" /></div>
        <div class="control-row"><span>Tinggi</span><input type="range" class="cs-rh" min="0.06" max="0.9" step="0.02" value="${cs.rh ?? 0.18}" /></div>
      `;
      card.querySelector(".cs-type").addEventListener("change", e => {
        pushUndo(); cs.type = e.target.value; renderPreview();
      });
      card.querySelector(".cs-rw").addEventListener("input", e => {
        cs.rw = parseFloat(e.target.value); renderPreview();
      });
      card.querySelector(".cs-rh").addEventListener("input", e => {
        cs.rh = parseFloat(e.target.value); renderPreview();
      });
      card.querySelector(".cs-lock").addEventListener("click", () => {
        pushUndo();
        cs.locked = !cs.locked;
        syncInspector();
        renderPreview();
        showToast(cs.locked ? "Sensor disimpan & dikunci!" : "Mode edit sensor aktif.");
      });
      card.querySelector(".cs-del").addEventListener("click", () => {
        pushUndo(); clip.censors.splice(idx, 1); syncInspector(); renderPreview();
      });
      censorList.appendChild(card);
    });
  } else if (selected.type === "text") {
    const multiBanner = document.getElementById("multiTextBanner");
    const multiCount = document.getElementById("multiTextCount");
    const selTxts = getSelectedTextClips();
    if (multiBanner) {
      multiBanner.hidden = selTxts.length <= 1;
      if (multiCount && selTxts.length > 1) {
        multiCount.textContent = `${selTxts.length} klip teks diblok`;
      }
    }
    document.getElementById("textContentInput").value = clip.text;
    lastTextSel = { start: 0, end: 0 };
    if (txtTrackSelect) {
      txtTrackSelect.innerHTML = "";
      for (let i = project.textTrackCount - 1; i >= 0; i--) {
        const opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = i === 0 ? "Teks 1 (Bawah / Utama)" : `Teks ${i + 1} (Atas / Overlay)`;
        txtTrackSelect.appendChild(opt);
      }
      txtTrackSelect.value = String(clip.trackIndex ?? 0);
    }
    document.getElementById("txtStart").value = clip.start;
    document.getElementById("txtDuration").value = clip.duration;
    fontSelect.value = clip.fontFamily;
    document.getElementById("txtSize").value = clip.fontSize;
    document.getElementById("txtStrokeW").value = clip.strokeWidth;
    document.getElementById("txtColor").value = clip.color;
    document.getElementById("txtStrokeColor").value = clip.strokeColor;
    document.getElementById("txtPosX").value = clip.posX;
    document.getElementById("txtPosY").value = clip.posY;
    document.getElementById("txtShadowChk").checked = clip.shadowEnabled !== false;
    const txtShadowOpts = document.getElementById("txtShadowOpts");
    if (txtShadowOpts) txtShadowOpts.hidden = clip.shadowEnabled === false;
    document.getElementById("txtShadowBlur").value = clip.shadowBlur ?? 10;
    document.getElementById("txtShadowY").value = clip.shadowOffsetY ?? 4;
    document.getElementById("txtShadowColor").value = clip.shadowColor || "#000000";
    document.getElementById("txtMiniZoomChk").checked = clip.miniZoom !== false;
    const kMode = clip.karaokeMode || "none";
    const kModeEl = document.getElementById("txtKaraokeMode");
    const kOptsEl = document.getElementById("txtKaraokeOpts");
    const kColorEl = document.getElementById("txtKaraokeColor");
    if (kModeEl) kModeEl.value = kMode;
    if (kOptsEl) kOptsEl.hidden = kMode === "none";
    if (kColorEl) kColorEl.value = clip.karaokeColor || "#facc15";
    const t1Chk = document.getElementById("txtType1Chk");
    const t1Row = document.getElementById("txtType1DurRow");
    const t1Dur = document.getElementById("txtType1Dur");
    if (t1Chk) t1Chk.checked = Boolean(clip.type1Anim);
    if (t1Row) t1Row.hidden = !clip.type1Anim;
    if (t1Dur) t1Dur.value = clip.type1Dur ?? 0.35;
  } else if (selected.type === "audio") {
    document.getElementById("audioClipName").textContent = clip.name;
    audTrackSelect.innerHTML = "";
    for (let i = 0; i < project.audioTrackCount; i++) {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = i === 0 ? "Audio 1 (VO)" : i === 1 ? "Audio 2 (BGM)" : `Audio ${i + 1}`;
      audTrackSelect.appendChild(opt);
    }
    audTrackSelect.value = String(clip.trackIndex ?? 0);
    document.getElementById("audStart").value = clip.start;
    document.getElementById("audDuration").value = clip.duration;
    document.getElementById("audVolSlider").value = clip.volume;
    document.getElementById("audVolVal").textContent = `${clip.volume}%`;
    document.getElementById("audFadeIn").value = clip.fadeIn;
    document.getElementById("audFadeOut").value = clip.fadeOut;
  }
}

// Helper update transform: Auto-Keyframe ala CapCut kalau klip sudah punya minimal 1 keyframe!
function updateImageTransform(patch) {
  const clip = getSelectedClip();
  if (!clip || selected.type !== "image") return;
  if (clip.keyframes && clip.keyframes.length > 0) {
    const localT = Number(Math.max(0, Math.min(clip.duration, currentTime - clip.start)).toFixed(2));
    const existing = clip.keyframes.find(k => Math.abs(k.time - localT) <= 0.06);
    if (existing) {
      Object.assign(existing, patch);
    } else {
      const cur = window.YoraCurves.interpolateClipTransform(clip, localT);
      const activeCurve = clip.curve || "Ease";
      const newKf = {
        time: localT,
        scaleX: cur.scaleX,
        scaleY: cur.scaleY,
        posX: cur.posX,
        posY: cur.posY,
        rotate: cur.rotate,
        curve: activeCurve,
        ...(activeCurve === "Custom" && Array.isArray(clip.customBezier) ? { customBezier: [...clip.customBezier] } : {}),
        ...patch
      };
      clip.keyframes.push(newKf);
      clip.keyframes.sort((a, b) => a.time - b.time);
      renderTimeline();
    }
  } else {
    Object.assign(clip, patch);
  }
  renderPreview();
}

function setKeyframeAtPlayhead() {
  const clip = getSelectedClip();
  if (!clip || selected.type !== "image") return;
  const localT = Number(Math.max(0, Math.min(clip.duration, currentTime - clip.start)).toFixed(2));
  const cur = window.YoraCurves.interpolateClipTransform(clip, localT);
  const activeCurve = clip.curve || "Ease";
  const kf = {
    time: localT,
    scaleX: Number(document.getElementById("scaleNum").value) || cur.scaleX,
    scaleY: clip.uniformScale !== false
      ? (Number(document.getElementById("scaleNum").value) || cur.scaleX)
      : (Number(document.getElementById("scaleYNum").value) || cur.scaleY),
    posX: Number(document.getElementById("posXInput").value) || 0,
    posY: Number(document.getElementById("posYInput").value) || 0,
    rotate: Number(document.getElementById("rotateNum").value) || 0,
    curve: activeCurve,
    ...(activeCurve === "Custom" && Array.isArray(clip.customBezier) ? { customBezier: [...clip.customBezier] } : {})
  };
  pushUndo();
  clip.keyframes = (clip.keyframes || []).filter(k => Math.abs(k.time - localT) > 0.05);
  clip.keyframes.push(kf);
  syncInspector();
  renderTimeline();
  renderPreview();
  showToast(`Keyframe dipasang di ${localT}s (${kf.curve})`);
}

// --- Bind Event Inspector Gambar ---
imgTrackSelect.addEventListener("change", e => {
  const c = getSelectedClip();
  if (!c || selected.type !== "image") return;
  const targetIdx = Number(e.target.value) || 0;
  if (lockedTracks.image[targetIdx]) {
    e.target.value = String(c.trackIndex ?? 0);
    return showToast(`Panel ${targetIdx + 1} sedang terkunci!`, true);
  }
  pushUndo();
  c.trackIndex = targetIdx;
  renderTimeline();
  renderPreview();
});
document.getElementById("imgStart").addEventListener("input", e => {
  const c = getSelectedClip(); if (!c) return;
  c.start = Math.max(0, parseFloat(e.target.value) || 0);
  renderTimeline(); renderPreview();
});
document.getElementById("imgDuration").addEventListener("input", e => {
  const c = getSelectedClip(); if (!c) return;
  c.duration = Math.max(0.1, parseFloat(e.target.value) || 0.1);
  renderTimeline(); renderPreview();
});

function handleScaleChange(val) {
  const c = getSelectedClip(); if (!c) return;
  const v = Number(val) || 100;
  document.getElementById("scaleSlider").value = v;
  document.getElementById("scaleNum").value = v;
  if (c.uniformScale !== false) {
    document.getElementById("scaleYSlider").value = v;
    document.getElementById("scaleYNum").value = v;
    updateImageTransform({ scaleX: v, scaleY: v });
  } else {
    updateImageTransform({ scaleX: v });
  }
}
document.getElementById("scaleSlider").addEventListener("input", e => handleScaleChange(e.target.value));
document.getElementById("scaleNum").addEventListener("input", e => handleScaleChange(e.target.value));
document.getElementById("uniformScaleChk").addEventListener("change", e => {
  const c = getSelectedClip(); if (!c) return;
  c.uniformScale = e.target.checked;
  document.getElementById("scaleYRow").hidden = c.uniformScale;
  if (c.uniformScale) handleScaleChange(document.getElementById("scaleNum").value);
});
document.getElementById("scaleYSlider").addEventListener("input", e => {
  document.getElementById("scaleYNum").value = e.target.value;
  updateImageTransform({ scaleY: Number(e.target.value) || 100 });
});
document.getElementById("scaleYNum").addEventListener("input", e => {
  document.getElementById("scaleYSlider").value = e.target.value;
  updateImageTransform({ scaleY: Number(e.target.value) || 100 });
});
document.getElementById("posXInput").addEventListener("input", e => updateImageTransform({ posX: Number(e.target.value) || 0 }));
document.getElementById("posYInput").addEventListener("input", e => updateImageTransform({ posY: Number(e.target.value) || 0 }));
document.getElementById("rotateSlider").addEventListener("input", e => {
  document.getElementById("rotateNum").value = e.target.value;
  updateImageTransform({ rotate: Number(e.target.value) || 0 });
});
document.getElementById("rotateNum").addEventListener("input", e => {
  document.getElementById("rotateSlider").value = e.target.value;
  updateImageTransform({ rotate: Number(e.target.value) || 0 });
});
function fillSelectedImageToScreen() {
  const c = selected?.type === "image" ? getSelectedClip() : null;
  if (!c) return showToast("Pilih klip gambar di Timeline dulu!", true, 1200);
  const img = c.mediaType === "video"
    ? (imageCache.get(getVideoCacheKey(c)) || imageCache.get(c.url))
    : imageCache.get(c.url);
  const dim = getMediaDims(img);
  if (!dim.w || !dim.h) return;
  pushUndo();
  const cp = c.crop;
  const srcW = (cp && cp.w > 0.01) ? dim.w * cp.w : dim.w;
  const srcH = (cp && cp.h > 0.01) ? dim.h * cp.h : dim.h;
  const fitScale = Math.min(project.width / srcW, project.height / srcH);
  const drawW = srcW * fitScale;
  const drawH = srcH * fitScale;
  const fillPct = Math.ceil(Math.max(project.width / drawW, project.height / drawH) * 100);
  c.uniformScale = true;
  updateImageTransform({ scaleX: fillPct, scaleY: fillPct, posX: 0, posY: 0 });
  syncInspector();
  showToast(`Gambar dipaskan penuh layar (${fillPct}%)!`);
}
function toggleMirrorSelectedImage() {
  const c = selected?.type === "image" ? getSelectedClip() : null;
  if (!c) return showToast("Pilih klip gambar di Timeline dulu!", true, 1200);
  pushUndo();
  c.mirror = !c.mirror;
  syncInspector(); renderPreview();
}

document.querySelectorAll("[data-align]").forEach(btn => {
  btn.addEventListener("click", () => {
    const a = btn.dataset.align;
    if (a === "left") { document.getElementById("posXInput").value = -Math.round(project.width * 0.25); updateImageTransform({ posX: -Math.round(project.width * 0.25) }); }
    if (a === "centerX") { document.getElementById("posXInput").value = 0; updateImageTransform({ posX: 0 }); }
    if (a === "right") { document.getElementById("posXInput").value = Math.round(project.width * 0.25); updateImageTransform({ posX: Math.round(project.width * 0.25) }); }
    if (a === "top") { document.getElementById("posYInput").value = -Math.round(project.height * 0.22); updateImageTransform({ posY: -Math.round(project.height * 0.22) }); }
    if (a === "centerY") { document.getElementById("posYInput").value = 0; updateImageTransform({ posY: 0 }); }
    if (a === "bottom") { document.getElementById("posYInput").value = Math.round(project.height * 0.22); updateImageTransform({ posY: Math.round(project.height * 0.22) }); }
  });
});

document.getElementById("addKfBtn").addEventListener("click", setKeyframeAtPlayhead);
document.getElementById("clearKfBtn").addEventListener("click", () => {
  const c = getSelectedClip(); if (!c) return;
  pushUndo();
  c.keyframes = [];
  selectedKfIdx = null;
  syncInspector(); renderTimeline(); renderPreview();
});

// --- Curve Editor Modal (14 Preset Curves SVG + Custom Bezier Graph Editor ala CapCut) ---
const curveCloseBtn = document.getElementById("curveCloseBtn");
const curveCancelBtn = document.getElementById("curveCancelBtn");
const curveApplyBtn = document.getElementById("curveApplyBtn");
const curveApplyAllChk = document.getElementById("curveApplyAllChk");
const curveTargetBadge = document.getElementById("curveTargetBadge");
const curvePresetGrid = document.getElementById("curvePresetGrid");
const curveTabPresets = document.getElementById("curveTabPresets");
const curveTabCustom = document.getElementById("curveTabCustom");
const bezierSvg = document.getElementById("bezierSvg");
const bezierLine1 = document.getElementById("bezierLine1");
const bezierLine2 = document.getElementById("bezierLine2");
const bezierCurvePath = document.getElementById("bezierCurvePath");
const bezierHandle1 = document.getElementById("bezierHandle1");
const bezierHandle2 = document.getElementById("bezierHandle2");
const bezierCoords = document.getElementById("bezierCoords");
const bezierLoadPresetBtn = document.getElementById("bezierLoadPresetBtn");
const bezierResetLinearBtn = document.getElementById("bezierResetLinearBtn");
const curvePreviewBall = document.getElementById("curvePreviewBall");

const BZ_X0 = 24, BZ_W = 212, BZ_Y0 = 162, BZ_H = 104;
let curveState = {
  open: false,
  tab: "presets",
  draftCurve: "Ease",
  draftBezier: [0.445, 0.05, 0.55, 0.95],
  lastPreset: "Ease",
  targetIdx: null,
  clipId: null,
  snapshot: null
};
let presetHoverRaf = 0;
let customBallRaf = 0;

function stopPresetHoverPreview() {
  if (presetHoverRaf) { cancelAnimationFrame(presetHoverRaf); presetHoverRaf = 0; }
  if (curvePresetGrid) {
    curvePresetGrid.querySelectorAll(".curve-anim-dot").forEach(d => d.setAttribute("opacity", "0"));
  }
}

function startPresetHoverPreview(card, name) {
  stopPresetHoverPreview();
  const dot = card.querySelector(".curve-anim-dot");
  if (!dot) return;
  const width = 58, height = 46, padX = 7, padY = 9;
  const plotW = width - padX * 2, plotH = height - padY * 2;
  const tStart = performance.now();
  const tick = (now) => {
    if (!curveState.open || curveState.tab !== "presets") { stopPresetHoverPreview(); return; }
    const cycle = ((now - tStart) % 1300) / 1300;
    const t = Math.min(1, cycle / 0.78);
    const y = window.YoraCurves.ease(name, t);
    dot.setAttribute("cx", (padX + t * plotW).toFixed(1));
    dot.setAttribute("cy", (height - padY - y * plotH).toFixed(1));
    dot.setAttribute("opacity", cycle > 0.92 ? "0.25" : "1");
    presetHoverRaf = requestAnimationFrame(tick);
  };
  presetHoverRaf = requestAnimationFrame(tick);
}

function stopCustomBallPreview() {
  if (customBallRaf) { cancelAnimationFrame(customBallRaf); customBallRaf = 0; }
}

function startCustomBallPreview() {
  stopCustomBallPreview();
  if (!curvePreviewBall) return;
  const tStart = performance.now();
  const tick = (now) => {
    if (!curveState.open || curveState.tab !== "custom") { stopCustomBallPreview(); return; }
    const cycle = ((now - tStart) % 1500) / 1500;
    const t = Math.min(1, cycle / 0.72);
    const y = window.YoraCurves.evalCubicBezier(
      curveState.draftBezier[0], curveState.draftBezier[1],
      curveState.draftBezier[2], curveState.draftBezier[3], t
    );
    const topPx = Math.max(-4, Math.min(92, 82 - y * 74));
    curvePreviewBall.style.top = `${topPx.toFixed(1)}px`;
    customBallRaf = requestAnimationFrame(tick);
  };
  customBallRaf = requestAnimationFrame(tick);
}

function applyCurveDraftToClip(clip, curveName, bezierArr, applyAll, targetIdx) {
  const cleanBez = curveName === "Custom" ? window.YoraCurves.clampBezier(bezierArr) : null;
  const kfs = Array.isArray(clip.keyframes) ? clip.keyframes.sort((a, b) => a.time - b.time) : [];
  if (applyAll || kfs.length < 2 || targetIdx === null || targetIdx < 1 || targetIdx >= kfs.length) {
    clip.curve = curveName;
    if (cleanBez) clip.customBezier = [...cleanBez];
    else delete clip.customBezier;
    kfs.forEach(k => {
      k.curve = curveName;
      if (cleanBez) k.customBezier = [...cleanBez];
      else delete k.customBezier;
    });
  } else {
    const kf = kfs[targetIdx];
    kf.curve = curveName;
    if (cleanBez) kf.customBezier = [...cleanBez];
    else delete kf.customBezier;
  }
}

function restoreCurveSnapshot(clip, snap) {
  if (!clip || !snap) return;
  clip.curve = snap.curve;
  if (snap.customBezier) clip.customBezier = [...snap.customBezier];
  else delete clip.customBezier;
  if (Array.isArray(clip.keyframes) && Array.isArray(snap.keyframes)) {
    clip.keyframes = snap.keyframes.map(k => ({ ...k, ...(Array.isArray(k.customBezier) ? { customBezier: [...k.customBezier] } : {}) }));
  }
}

function previewDraftOnCanvas() {
  const clip = getSelectedClip();
  if (!clip || selected?.type !== "image" || !curveState.snapshot) return;
  restoreCurveSnapshot(clip, curveState.snapshot);
  applyCurveDraftToClip(
    clip,
    curveState.draftCurve,
    curveState.draftBezier,
    Boolean(curveApplyAllChk?.checked),
    curveState.targetIdx
  );
  renderPreview();
}

function updateCurveTargetBadge() {
  if (!curveTargetBadge) return;
  const applyAll = Boolean(curveApplyAllChk?.checked);
  if (applyAll || curveState.targetIdx === null) {
    curveTargetBadge.textContent = "Target: Seluruh Segmen Klip";
  } else {
    curveTargetBadge.textContent = `Target: Segmen KF ${curveState.targetIdx} → KF ${curveState.targetIdx + 1}`;
  }
}

function renderCurvePresetGrid() {
  if (!curvePresetGrid) return;
  curvePresetGrid.innerHTML = "";
  for (const name of window.YoraCurves.NAMES) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "curve-card" + (curveState.draftCurve === name ? " active" : "");
    card.dataset.curveName = name;
    card.innerHTML = buildCurveSvgMarkup(name, null, {
      width: 58, height: 46, padX: 7, padY: 9,
      stroke: curveState.draftCurve === name ? "#38BDF8" : "#f8fafc",
      strokeWidth: 2.3, showGuides: true, withDot: name !== "None"
    }) + `<span class="curve-card-name">${name}</span>`;
    card.addEventListener("mouseenter", () => {
      if (name !== "None") startPresetHoverPreview(card, name);
    });
    card.addEventListener("mouseleave", stopPresetHoverPreview);
    card.addEventListener("click", () => {
      curveState.draftCurve = name;
      curveState.lastPreset = name;
      const pb = window.YoraCurves.PRESET_BEZIER?.[name];
      if (pb) curveState.draftBezier = [...pb];
      curvePresetGrid.querySelectorAll(".curve-card").forEach(btn => {
        const isAct = btn.dataset.curveName === name;
        btn.classList.toggle("active", isAct);
        const poly = btn.querySelector("polyline");
        if (poly) poly.setAttribute("stroke", isAct ? "#38BDF8" : "#f8fafc");
      });
      renderCustomBezierGraph();
      previewDraftOnCanvas();
    });
    curvePresetGrid.appendChild(card);
  }
}

function renderCustomBezierGraph() {
  if (!bezierCurvePath || !bezierHandle1 || !bezierHandle2 || !bezierLine1 || !bezierLine2) return;
  const [x1, y1, x2, y2] = window.YoraCurves.clampBezier(curveState.draftBezier);
  const hx1 = BZ_X0 + x1 * BZ_W;
  const hy1 = BZ_Y0 - y1 * BZ_H;
  const hx2 = BZ_X0 + x2 * BZ_W;
  const hy2 = BZ_Y0 - y2 * BZ_H;
  bezierLine1.setAttribute("x2", hx1.toFixed(1));
  bezierLine1.setAttribute("y2", hy1.toFixed(1));
  bezierLine2.setAttribute("x2", hx2.toFixed(1));
  bezierLine2.setAttribute("y2", hy2.toFixed(1));
  bezierHandle1.setAttribute("cx", hx1.toFixed(1));
  bezierHandle1.setAttribute("cy", hy1.toFixed(1));
  bezierHandle2.setAttribute("cx", hx2.toFixed(1));
  bezierHandle2.setAttribute("cy", hy2.toFixed(1));
  const d = `M ${BZ_X0} ${BZ_Y0} C ${hx1.toFixed(1)} ${hy1.toFixed(1)}, ${hx2.toFixed(1)} ${hy2.toFixed(1)}, ${BZ_X0 + BZ_W} ${BZ_Y0 - BZ_H}`;
  bezierCurvePath.setAttribute("d", d);
  if (bezierCoords) {
    bezierCoords.innerHTML = `P1(${x1.toFixed(2)}, ${y1.toFixed(2)})<br>P2(${x2.toFixed(2)}, ${y2.toFixed(2)})`;
  }
}

function setCurveModalTab(tab) {
  curveState.tab = tab;
  document.querySelectorAll(".curve-tab-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.curvetab === tab);
  });
  if (curveTabPresets) curveTabPresets.hidden = tab !== "presets";
  if (curveTabCustom) curveTabCustom.hidden = tab !== "custom";
  if (tab === "custom") {
    stopPresetHoverPreview();
    if (curveState.draftCurve !== "Custom") {
      const pb = window.YoraCurves.PRESET_BEZIER?.[curveState.draftCurve];
      if (pb) curveState.draftBezier = [...pb];
    }
    renderCustomBezierGraph();
    startCustomBallPreview();
  } else {
    stopCustomBallPreview();
    renderCurvePresetGrid();
  }
}

function openCurveModal() {
  const clip = getSelectedClip();
  if (!clip || selected?.type !== "image" || !curveModal) return;
  const info = getActiveCurveInfo(clip);
  curveState = {
    open: true,
    tab: info.curve === "Custom" ? "custom" : "presets",
    draftCurve: info.curve,
    draftBezier: info.customBezier
      ? [...info.customBezier]
      : [...(window.YoraCurves.PRESET_BEZIER?.[info.curve] || [0.445, 0.05, 0.55, 0.95])],
    lastPreset: info.curve === "Custom" ? "Ease" : info.curve,
    targetIdx: info.targetIdx,
    clipId: clip.id,
    snapshot: {
      curve: clip.curve || "Ease",
      customBezier: Array.isArray(clip.customBezier) ? [...clip.customBezier] : null,
      keyframes: (clip.keyframes || []).map(k => ({
        ...k,
        ...(Array.isArray(k.customBezier) ? { customBezier: [...k.customBezier] } : {})
      }))
    }
  };
  if (curveApplyAllChk) {
    curveApplyAllChk.checked = info.targetIdx === null;
    curveApplyAllChk.disabled = info.sortedKfs.length < 2 || info.targetIdx === null;
  }
  updateCurveTargetBadge();
  curveModal.hidden = false;
  setCurveModalTab(curveState.tab);
}

function closeCurveModal(revert = true) {
  stopPresetHoverPreview();
  stopCustomBallPreview();
  if (revert && curveState.snapshot && curveState.clipId) {
    const clip = project.imageClips.find(c => c.id === curveState.clipId);
    if (clip) {
      restoreCurveSnapshot(clip, curveState.snapshot);
      syncInspector();
      renderPreview();
    }
  }
  curveState.open = false;
  curveState.snapshot = null;
  if (curveModal) curveModal.hidden = true;
}

if (openCurveModalBtn) openCurveModalBtn.addEventListener("click", openCurveModal);
if (curveCloseBtn) curveCloseBtn.addEventListener("click", () => closeCurveModal(true));
if (curveCancelBtn) curveCancelBtn.addEventListener("click", () => closeCurveModal(true));
if (curveModal) {
  curveModal.addEventListener("click", e => {
    if (e.target === curveModal) closeCurveModal(true);
  });
}
document.querySelectorAll(".curve-tab-btn").forEach(btn => {
  btn.addEventListener("click", () => setCurveModalTab(btn.dataset.curvetab));
});
if (curveApplyAllChk) {
  curveApplyAllChk.addEventListener("change", () => {
    updateCurveTargetBadge();
    previewDraftOnCanvas();
  });
}
if (bezierLoadPresetBtn) {
  bezierLoadPresetBtn.addEventListener("click", () => {
    const srcPreset = curveState.lastPreset || "Ease";
    const pb = window.YoraCurves.PRESET_BEZIER?.[srcPreset] || [0.445, 0.05, 0.55, 0.95];
    curveState.draftBezier = [...pb];
    curveState.draftCurve = "Custom";
    renderCustomBezierGraph();
    previewDraftOnCanvas();
    showToast(`Bentuk awal dimuat dari ${srcPreset}!`, false, 1100);
  });
}
if (bezierResetLinearBtn) {
  bezierResetLinearBtn.addEventListener("click", () => {
    curveState.draftBezier = [0, 0, 1, 1];
    curveState.draftCurve = "Custom";
    renderCustomBezierGraph();
    previewDraftOnCanvas();
  });
}
if (curveApplyBtn) {
  curveApplyBtn.addEventListener("click", () => {
    const clip = project.imageClips.find(c => c.id === curveState.clipId);
    if (!clip || !curveState.snapshot) return closeCurveModal(false);
    restoreCurveSnapshot(clip, curveState.snapshot);
    pushUndo();
    const applyAll = Boolean(curveApplyAllChk?.checked);
    applyCurveDraftToClip(clip, curveState.draftCurve, curveState.draftBezier, applyAll, curveState.targetIdx);
    const label = curveState.draftCurve;
    const scopeTxt = (applyAll || curveState.targetIdx === null) ? "seluruh segmen klip" : `segmen KF ${curveState.targetIdx}→${curveState.targetIdx + 1}`;
    closeCurveModal(false);
    syncInspector();
    renderPreview();
    showToast(`Kurva ${label} diterapkan ke ${scopeTxt}!`, false, 1500);
  });
}

// Drag interaktif handle Bezier P1 & P2 (Pointer Events + setPointerCapture)
function bindBezierHandleDrag(handleEl, idx) {
  if (!handleEl || !bezierSvg) return;
  handleEl.addEventListener("pointerdown", e => {
    e.preventDefault();
    e.stopPropagation();
    handleEl.classList.add("dragging");
    handleEl.setPointerCapture(e.pointerId);
    const onMove = mv => {
      const rect = bezierSvg.getBoundingClientRect();
      const vx = ((mv.clientX - rect.left) / Math.max(1, rect.width)) * 260;
      const vy = ((mv.clientY - rect.top) / Math.max(1, rect.height)) * 220;
      const nx = Math.max(0, Math.min(1, (vx - BZ_X0) / BZ_W));
      const ny = Math.max(-0.5, Math.min(1.5, (BZ_Y0 - vy) / BZ_H));
      if (idx === 1) {
        curveState.draftBezier[0] = Number(nx.toFixed(3));
        curveState.draftBezier[1] = Number(ny.toFixed(3));
      } else {
        curveState.draftBezier[2] = Number(nx.toFixed(3));
        curveState.draftBezier[3] = Number(ny.toFixed(3));
      }
      curveState.draftCurve = "Custom";
      renderCustomBezierGraph();
      previewDraftOnCanvas();
    };
    const onUp = ev => {
      handleEl.classList.remove("dragging");
      try { handleEl.releasePointerCapture(ev.pointerId); } catch (_) {}
      handleEl.removeEventListener("pointermove", onMove);
      handleEl.removeEventListener("pointerup", onUp);
      handleEl.removeEventListener("pointercancel", onUp);
    };
    handleEl.addEventListener("pointermove", onMove);
    handleEl.addEventListener("pointerup", onUp);
    handleEl.addEventListener("pointercancel", onUp);
  });
}
bindBezierHandleDrag(bezierHandle1, 1);
bindBezierHandleDrag(bezierHandle2, 2);

// Preset Gerak Cepat 1-Klik (Pan Kiri->Kanan, Kanan->Kiri, Zoom In, Zoom Out)
document.querySelectorAll("[data-motion]").forEach(btn => {
  btn.addEventListener("click", () => {
    const c = getSelectedClip(); if (!c || selected.type !== "image") return;
    pushUndo();
    const m = btn.dataset.motion;
    const curve = c.curve || "Ease";
    const bezPatch = curve === "Custom" && Array.isArray(c.customBezier) ? { customBezier: [...c.customBezier] } : {};
    if (m === "pan-lr") {
      c.keyframes = [
        { time: 0, scaleX: 135, scaleY: 135, posX: 140, posY: 0, rotate: 0, curve, ...bezPatch },
        { time: c.duration, scaleX: 135, scaleY: 135, posX: -140, posY: 0, rotate: 0, curve, ...bezPatch }
      ];
    } else if (m === "pan-rl") {
      c.keyframes = [
        { time: 0, scaleX: 135, scaleY: 135, posX: -140, posY: 0, rotate: 0, curve, ...bezPatch },
        { time: c.duration, scaleX: 135, scaleY: 135, posX: 140, posY: 0, rotate: 0, curve, ...bezPatch }
      ];
    } else if (m === "zoom-in") {
      c.keyframes = [
        { time: 0, scaleX: 100, scaleY: 100, posX: 0, posY: 0, rotate: 0, curve, ...bezPatch },
        { time: c.duration, scaleX: 122, scaleY: 122, posX: 0, posY: 0, rotate: 0, curve, ...bezPatch }
      ];
    } else if (m === "zoom-out") {
      c.keyframes = [
        { time: 0, scaleX: 122, scaleY: 122, posX: 0, posY: 0, rotate: 0, curve, ...bezPatch },
        { time: c.duration, scaleX: 100, scaleY: 100, posX: 0, posY: 0, rotate: 0, curve, ...bezPatch }
      ];
    }
    selectedKfIdx = null;
    syncInspector(); renderTimeline(); renderPreview();
    showToast(`Preset gerak diterapkan (${curve})!`);
  });
});

document.getElementById("microShakeChk").addEventListener("change", e => { const c = getSelectedClip(); if (c) { c.microShake = e.target.checked; const r = document.getElementById("microShakeRow"); if (r) r.hidden = !c.microShake; renderPreview(); } });
document.getElementById("microShakeSlider").addEventListener("input", e => { const c = getSelectedClip(); if (c) { c.microShakeIntensity = parseFloat(e.target.value); renderPreview(); } });
document.getElementById("delayZoomChk").addEventListener("change", e => { const c = getSelectedClip(); if (c) { c.delayZoom = e.target.checked; renderPreview(); } });
document.getElementById("coverPopChk").addEventListener("change", e => {
  const c = getSelectedClip();
  if (c) {
    c.coverPopAnim = e.target.checked;
    const popDurRow = document.getElementById("coverPopDurRow");
    if (popDurRow) popDurRow.hidden = !c.coverPopAnim;
    renderPreview();
  }
});
document.getElementById("coverPopDur").addEventListener("input", e => {
  const c = getSelectedClip();
  if (c) {
    const val = Math.max(0.05, Math.min(3, parseFloat(e.target.value) || 0.35));
    c.coverPopDur = val;
    renderPreview();
  }
});
document.querySelectorAll("#mangaFilterSwitch .mf-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const targets = getSelectedImageClips();
    if (!targets.length) return;
    const mode = btn.dataset.filter || "none";
    pushUndo();
    for (const c of targets) {
      c.mangaFilter = mode;
      delete c.clearFilter;
      delete c.sharpenFilter;
    }
    syncInspector();
    renderPreview();
    if (targets.length > 1) {
      const lbl = mode === "ink" ? "Ink Clear" : (mode === "navy" ? "Yora Navy" : "Polos");
      showToast(`Filter ${lbl} diterapkan ke ${targets.length} panel terblok.`);
    }
  });
});
document.getElementById("mangaFilterSlider").addEventListener("input", e => {
  const targets = getSelectedImageClips();
  if (!targets.length) return;
  const val = parseFloat(e.target.value);
  for (const c of targets) c.mangaFilterIntensity = val;
  const valEl = document.getElementById("mangaFilterVal");
  if (valEl) valEl.textContent = val.toFixed(1);
  renderPreview();
});

// --- Kontrol Klip Video (Volume, Mute, & Extract Audio) ---
document.getElementById("vidMuteChk").addEventListener("change", e => {
  const c = getSelectedClip();
  if (!c || c.mediaType !== "video") return;
  pushUndo();
  c.muted = e.target.checked;
  const vid = imageCache.get(getVideoCacheKey(c)) || imageCache.get(c.url);
  if (vid && vid.tagName === "VIDEO") vid.muted = Boolean(c.muted || isTrackMuted("image", c.trackIndex ?? 0));
  renderTimeline();
});
document.getElementById("vidVolSlider").addEventListener("input", e => {
  const c = getSelectedClip();
  if (!c || c.mediaType !== "video") return;
  const val = Number(e.target.value) || 0;
  c.volume = val;
  document.getElementById("vidVolVal").textContent = `${val}%`;
  const vid = imageCache.get(getVideoCacheKey(c)) || imageCache.get(c.url);
  if (vid && vid.tagName === "VIDEO") vid.volume = Math.max(0, Math.min(1, val / 100));
});
document.getElementById("extractVideoAudioBtn").addEventListener("click", async () => {
  const c = getSelectedClip();
  if (!c || c.mediaType !== "video") return;
  const fileName = c.fileName || decodeURIComponent(String(c.url || "").split("/").pop().split("?")[0]);
  showToast("Memisahkan audio dari video...", false, 2000);
  try {
    const res = await fetch("/api/extract-audio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName, trimStart: c.trimStart || 0, duration: c.duration })
    });
    const data = await res.json();
    if (!res.ok) return showToast(data.error || "Gagal memisahkan audio", true);
    renderAudioList(data.media.audios || []);
    const buf = await getAudioBuffer(data.url);
    pushUndo();
    c.muted = true;
    const vid = imageCache.get(getVideoCacheKey(c)) || imageCache.get(c.url);
    if (vid && vid.tagName === "VIDEO") vid.muted = true;
    const startSec = Number(c.start.toFixed(2));
    const durSec = Number(Math.min(buf.duration || c.duration, c.duration).toFixed(2));
    let targetAudTrack = -1;
    for (let t = 0; t < project.audioTrackCount; t++) {
      if (lockedTracks.audio[t]) continue;
      const busy = project.audioClips.some(a => (a.trackIndex ?? 0) === t && a.start < startSec + durSec && (a.start + a.duration) > startSec);
      if (!busy) { targetAudTrack = t; break; }
    }
    if (targetAudTrack === -1) {
      targetAudTrack = project.audioTrackCount;
      project.audioTrackCount += 1;
    }
    const audClip = {
      id: uid(),
      name: data.displayName || data.name,
      fileName: data.name,
      url: data.url,
      trackIndex: targetAudTrack,
      start: startSec,
      duration: durSec,
      sourceDuration: Number((buf.duration || c.duration).toFixed(2)),
      trimStart: 0,
      volume: c.volume ?? 100,
      fadeIn: 0,
      fadeOut: 0
    };
    project.audioClips.push(audClip);
    syncInspector();
    renderTimeline();
    showToast("Audio berhasil dipisahkan ke track Audio (video otomatis di-mute)!");
  } catch (err) {
    showToast("Gagal ekstrak audio: " + err.message, true);
  }
});
document.getElementById("frameShadowChk").addEventListener("change", e => {
  const targets = getSelectedImageClips();
  if (!targets.length) return;
  pushUndo();
  for (const c of targets) c.frameShadow = e.target.checked;
  const r = document.getElementById("cornerRadiusRow"); if (r) r.hidden = !e.target.checked;
  renderPreview();
});
document.getElementById("cornerRadiusSlider").addEventListener("input", e => {
  const targets = getSelectedImageClips();
  if (!targets.length) return;
  const val = Number(e.target.value) || 0;
  for (const c of targets) c.cornerRadius = val;
  document.getElementById("cornerRadiusVal").textContent = `${val}px`;
  renderPreview();
});
document.getElementById("imgFadeInSlider").addEventListener("input", e => {
  const targets = getSelectedImageClips();
  if (!targets.length) return;
  const val = Number(parseFloat(e.target.value).toFixed(2)) || 0;
  for (const c of targets) c.fadeIn = val;
  document.getElementById("imgFadeInVal").textContent = `${val.toFixed(2)}s`;
  renderPreview();
});
document.getElementById("imgFadeInSlider").addEventListener("change", () => pushUndo());
document.getElementById("imgFadeOutSlider").addEventListener("input", e => {
  const targets = getSelectedImageClips();
  if (!targets.length) return;
  const val = Number(parseFloat(e.target.value).toFixed(2)) || 0;
  for (const c of targets) c.fadeOut = val;
  document.getElementById("imgFadeOutVal").textContent = `${val.toFixed(2)}s`;
  renderPreview();
});
document.getElementById("imgFadeOutSlider").addEventListener("change", () => pushUndo());
document.getElementById("blurSlider").addEventListener("input", e => {
  const targets = getSelectedImageClips();
  if (!targets.length) return;
  const val = parseFloat(e.target.value);
  for (const c of targets) c.blur = val;
  document.getElementById("blurVal").textContent = `${val}px`;
  renderPreview();
});
document.getElementById("addCensorBtn").addEventListener("click", () => {
  const c = getSelectedClip();
  if (!c || selected.type !== "image") return;
  pushUndo();
  if (!c.censors) c.censors = [];
  c.censors.push({ id: uid(), type: "cloud", rx: 0, ry: 0, rw: 0.28, rh: 0.18, opacity: 0.96 });
  syncInspector();
  renderPreview();
  showToast("Awan sensor dipasang! Geser langsung di layar Preview.");
});

document.getElementById("applyAllVisualBtn").addEventListener("click", () => {
  const c = getSelectedClip(); if (!c) return;
  pushUndo();
  const mode = c.mangaFilter || (c.clearFilter ? "ink" : "none");
  const str = c.mangaFilterIntensity ?? c.clearIntensity ?? 1.0;
  let count = 0;
  for (const item of project.imageClips) {
    if (item.mediaType === "video" || isSpecialImageClip(item)) continue; // Jangan timpa filter manga ke klip video/outro/member/watermark!
    item.mangaFilter = mode;
    item.mangaFilterIntensity = str;
    delete item.clearFilter;
    delete item.sharpenFilter;
    item.microShake = c.microShake;
    item.microShakeIntensity = c.microShakeIntensity;
    count++;
  }
  renderPreview();
  showToast(`Filter & Micro-Shake diterapkan ke ${count} panel manga!`);
});

// --- Bind Event Inspector Teks ---
document.getElementById("textContentInput").addEventListener("input", e => {
  const c = getSelectedClip();
  if (!c) return;
  c.text = e.target.value;
  if (Array.isArray(c.words) && c.words.length > 0) {
    const newToks = c.text.trim().split(/\s+/).filter(Boolean);
    if (newToks.length === c.words.length) {
      c.words = c.words.map((w, i) => ({ ...w, text: newToks[i] }));
    } else {
      c.words = null;
    }
  }
  renderTimeline();
  renderPreview();
});
if (txtTrackSelect) {
  txtTrackSelect.addEventListener("change", e => {
    const c = getSelectedClip();
    if (!c || selected.type !== "text") return;
    const targetIdx = Number(e.target.value) || 0;
    if (lockedTracks.text[targetIdx]) {
      e.target.value = String(c.trackIndex ?? 0);
      return showToast(`Teks ${targetIdx + 1} sedang terkunci!`, true);
    }
    pushUndo();
    c.trackIndex = targetIdx;
    renderTimeline();
    renderPreview();
  });
}
document.getElementById("txtStart").addEventListener("input", e => { const c = getSelectedClip(); if (c) { c.start = Math.max(0, parseFloat(e.target.value) || 0); renderTimeline(); renderPreview(); } });
document.getElementById("txtDuration").addEventListener("input", e => { const c = getSelectedClip(); if (c) { c.duration = Math.max(0.1, parseFloat(e.target.value) || 0.1); renderTimeline(); renderPreview(); } });
function forEachSelectedText(fn) {
  const list = getSelectedTextClips();
  if (!list.length) return;
  list.forEach(fn);
  renderPreview();
}
document.getElementById("clearMultiTextBtn").addEventListener("click", () => {
  if (selected && selected.type === "text") selectClip("text", selected.id);
});
fontSelect.addEventListener("change", e => forEachSelectedText(tc => { tc.fontFamily = e.target.value; }));
document.getElementById("txtSize").addEventListener("input", e => { const v = Number(e.target.value) || 48; forEachSelectedText(tc => { tc.fontSize = v; }); });
document.getElementById("txtStrokeW").addEventListener("input", e => { const v = Number(e.target.value) || 0; forEachSelectedText(tc => { tc.strokeWidth = v; }); });
document.getElementById("txtColor").addEventListener("input", e => applyTextColorOrSelection("color", e.target.value));
document.getElementById("txtStrokeColor").addEventListener("input", e => applyTextColorOrSelection("strokeColor", e.target.value));
document.getElementById("txtPosX").addEventListener("input", e => { const v = Number(e.target.value) || 0; forEachSelectedText(tc => { tc.posX = v; }); });
document.getElementById("txtPosY").addEventListener("input", e => { const v = Number(e.target.value) || 0; forEachSelectedText(tc => { tc.posY = v; }); });
document.getElementById("txtShadowChk").addEventListener("change", e => {
  const on = e.target.checked;
  const r = document.getElementById("txtShadowOpts"); if (r) r.hidden = !on;
  forEachSelectedText(tc => { tc.shadowEnabled = on; });
});
document.getElementById("txtShadowBlur").addEventListener("input", e => { const v = Number(e.target.value) || 0; forEachSelectedText(tc => { tc.shadowBlur = v; }); });
document.getElementById("txtShadowY").addEventListener("input", e => { const v = Number(e.target.value) || 0; forEachSelectedText(tc => { tc.shadowOffsetY = v; }); });
document.getElementById("txtShadowColor").addEventListener("input", e => { const v = e.target.value; forEachSelectedText(tc => { tc.shadowColor = v; }); });
const textContentInput = document.getElementById("textContentInput");
let lastTextSel = { start: 0, end: 0 };
function rememberTextSelection() {
  lastTextSel = {
    start: textContentInput.selectionStart || 0,
    end: textContentInput.selectionEnd || 0
  };
}
textContentInput.addEventListener("select", rememberTextSelection);
textContentInput.addEventListener("mouseup", rememberTextSelection);
textContentInput.addEventListener("keyup", rememberTextSelection);

function applyTextColorOrSelection(prop, hex) {
  const c = getSelectedClip();
  if (!c || selected.type !== "text") return;
  pushUndo();
  const s = lastTextSel.start;
  const e = lastTextSel.end;
  if (e > s && e <= (c.text || "").length) {
    // Warnai HANYA bagian teks yang diblok!
    if (!Array.isArray(c.colorRanges)) c.colorRanges = [];
    const entry = { start: s, end: e };
    entry[prop] = hex;
    c.colorRanges.push(entry);
    showToast(`Warna diterapkan ke "${c.text.slice(s, e)}"!`);
  } else {
    // Tidak ada teks diblok -> ubah warna seluruh klip (semua klip teks yang diblok!)
    for (const tc of getSelectedTextClips()) {
      if (prop === "color") tc.color = hex;
      else tc.strokeColor = hex;
      if (Array.isArray(tc.colorRanges)) {
        tc.colorRanges.forEach(r => { delete r[prop]; });
        tc.colorRanges = tc.colorRanges.filter(r => r.color || r.strokeColor);
      }
    }
  }
  renderPreview();
}

document.getElementById("resetWordColorBtn").addEventListener("click", () => {
  const c = getSelectedClip();
  if (!c || selected.type !== "text") return;
  pushUndo();
  c.colorRanges = [];
  lastTextSel = { start: 0, end: 0 };
  renderPreview();
  showToast("Warna per-kata direset.");
});

document.querySelectorAll(".swatch-row").forEach(row => {
  const targetId = row.dataset.swatchTarget;
  const prop = targetId === "txtColor" ? "color" : "strokeColor";
  row.querySelectorAll(".swatch-btn").forEach(btn => {
    // Prevent button mousedown from wiping textarea selection before we read it
    btn.addEventListener("mousedown", e => e.preventDefault());
    btn.addEventListener("click", () => {
      const hex = btn.dataset.color;
      document.getElementById(targetId).value = hex;
      applyTextColorOrSelection(prop, hex);
    });
  });
});
document.getElementById("txtMiniZoomChk").addEventListener("change", e => {
  const v = e.target.checked;
  forEachSelectedText(tc => { tc.miniZoom = v; });
});
document.getElementById("txtType1Chk").addEventListener("change", e => {
  const list = getSelectedTextClips();
  if (!list.length) return;
  pushUndo();
  const on = e.target.checked;
  const r = document.getElementById("txtType1DurRow");
  if (r) r.hidden = !on;
  list.forEach(tc => { tc.type1Anim = on; });
  renderTimeline();
  renderPreview();
});
document.getElementById("txtType1Dur").addEventListener("input", e => {
  const v = Math.max(0.05, parseFloat(e.target.value) || 0.35);
  forEachSelectedText(tc => { tc.type1Dur = v; });
  renderTimeline();
  renderPreview();
});
document.getElementById("txtKaraokeMode").addEventListener("change", e => {
  const list = getSelectedTextClips();
  if (!list.length) return;
  pushUndo();
  const v = e.target.value;
  list.forEach(tc => { tc.karaokeMode = v; });
  const kOptsEl = document.getElementById("txtKaraokeOpts");
  if (kOptsEl) kOptsEl.hidden = v === "none";
  renderPreview();
});
document.getElementById("txtKaraokeColor").addEventListener("input", e => {
  const v = e.target.value;
  forEachSelectedText(tc => { tc.karaokeColor = v; });
  renderPreview();
});
document.querySelectorAll(".k-swatch-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const list = getSelectedTextClips();
    if (!list.length) return;
    pushUndo();
    const hex = btn.dataset.kcolor;
    list.forEach(tc => { tc.karaokeColor = hex; });
    const kColorEl = document.getElementById("txtKaraokeColor");
    if (kColorEl) kColorEl.value = hex;
    renderPreview();
  });
});
document.getElementById("applyAllTextBtn").addEventListener("click", () => {
  const c = getSelectedClip();
  if (!c || selected.type !== "text") return;
  if (!project.textClips.length) return;
  pushUndo();
  for (const tc of project.textClips) {
    tc.fontFamily = c.fontFamily;
    tc.fontSize = c.fontSize;
    tc.strokeWidth = c.strokeWidth;
    tc.color = c.color;
    tc.strokeColor = c.strokeColor;
    tc.posX = c.posX;
    tc.posY = c.posY;
    tc.shadowEnabled = c.shadowEnabled;
    tc.shadowBlur = c.shadowBlur;
    tc.shadowOffsetY = c.shadowOffsetY;
    tc.shadowColor = c.shadowColor;
    tc.miniZoom = c.miniZoom;
    tc.karaokeMode = c.karaokeMode || "none";
    tc.karaokeColor = c.karaokeColor || "#facc15";
    tc.type1Anim = Boolean(c.type1Anim);
    tc.type1Dur = c.type1Dur ?? 0.35;
  }
  renderPreview();
  showToast(`Style & Karaoke diterapkan ke semua ${project.textClips.length} klip subtitle!`);
});
document.getElementById("dupTextBtn").addEventListener("click", () => {
  const c = getSelectedClip(); if (!c) return;
  pushUndo();
  const clone = {
    ...c,
    id: uid(),
    start: Number((c.start + c.duration).toFixed(2)),
    colorRanges: Array.isArray(c.colorRanges) ? c.colorRanges.map(r => ({ ...r })) : [],
    words: Array.isArray(c.words) ? c.words.map(w => ({ ...w })) : null
  };
  project.textClips.push(clone);
  selectClip("text", clone.id);
  currentTime = clone.start + 0.15;
  renderTimeline(); renderPreview();
});

// --- Bind Event Inspector Audio ---
audTrackSelect.addEventListener("change", e => {
  const c = getSelectedClip();
  if (!c || selected.type !== "audio") return;
  const targetIdx = Number(e.target.value) || 0;
  if (lockedTracks.audio[targetIdx]) {
    e.target.value = String(c.trackIndex ?? 0);
    return showToast(`Audio ${targetIdx + 1} sedang terkunci!`, true);
  }
  pushUndo();
  c.trackIndex = targetIdx;
  renderTimeline();
});
document.getElementById("audStart").addEventListener("input", e => { const c = getSelectedClip(); if (c) { c.start = Math.max(0, parseFloat(e.target.value) || 0); renderTimeline(); } });
document.getElementById("audDuration").addEventListener("input", e => { const c = getSelectedClip(); if (c) { c.duration = Math.max(0.1, parseFloat(e.target.value) || 0.1); renderTimeline(); } });
document.getElementById("audVolSlider").addEventListener("input", e => {
  const c = getSelectedClip(); if (!c) return;
  c.volume = Number(e.target.value);
  document.getElementById("audVolVal").textContent = `${c.volume}%`;
  renderTimeline();
});
document.getElementById("audFadeIn").addEventListener("input", e => { const c = getSelectedClip(); if (c) c.fadeIn = Math.max(0, parseFloat(e.target.value) || 0); });
document.getElementById("audFadeOut").addEventListener("input", e => { const c = getSelectedClip(); if (c) c.fadeOut = Math.max(0, parseFloat(e.target.value) || 0); });

// Hapus Klip
function deleteSelectedClip() {
  if (!selected) return;
  pushUndo();
  const totalMulti = getTotalMultiSelectedCount();
  if (totalMulti > 1) {
    if (selectedImageIds.size > 0) project.imageClips = project.imageClips.filter(c => !selectedImageIds.has(c.id));
    if (selectedTextIds.size > 0) project.textClips = project.textClips.filter(c => !selectedTextIds.has(c.id));
    if (selectedAudioIds.size > 0) project.audioClips = project.audioClips.filter(c => !selectedAudioIds.has(c.id));
    clearAllMultiSelection();
    showToast(`${totalMulti} klip dihapus sekaligus!`);
  } else {
    if (selected.type === "image") project.imageClips = project.imageClips.filter(c => c.id !== selected.id);
    if (selected.type === "text") project.textClips = project.textClips.filter(c => c.id !== selected.id);
    if (selected.type === "audio") project.audioClips = project.audioClips.filter(c => c.id !== selected.id);
    clearAllMultiSelection();
  }
  selected = null;
  const maxUsedImg = project.imageClips.reduce((m, x) => Math.max(m, x.trackIndex ?? 0), 0);
  project.imageTrackCount = Math.max(1, maxUsedImg + 1);
  if (typeof syncWatermarkBtn === "function") syncWatermarkBtn();
  syncInspector(); renderTimeline(); renderPreview();
}
document.getElementById("deleteImgClipBtn").addEventListener("click", deleteSelectedClip);
document.getElementById("deleteTxtClipBtn").addEventListener("click", deleteSelectedClip);
document.getElementById("snapAudZeroBtn").addEventListener("click", () => {
  const c = getSelectedClip();
  if (!c || selected.type !== "audio") return;
  pushUndo();
  c.start = 0;
  timelineScroll.scrollLeft = 0;
  syncInspector();
  renderTimeline();
  showToast("Audio ditempel ke awal (0.00s)!");
});
document.getElementById("deleteAudClipBtn").addEventListener("click", deleteSelectedClip);

function getClipUnderPlayhead() {
  const cur = getSelectedClip();
  if (cur && currentTime > cur.start + 0.05 && currentTime < cur.start + cur.duration - 0.05) {
    return { type: selected.type, clip: cur };
  }
  const imgs = project.imageClips
    .filter(c => !lockedTracks.image[c.trackIndex ?? 0] && currentTime > c.start + 0.05 && currentTime < c.start + c.duration - 0.05)
    .sort((a, b) => (b.trackIndex ?? 0) - (a.trackIndex ?? 0));
  if (imgs.length) return { type: "image", clip: imgs[0] };
  const auds = project.audioClips
    .filter(c => !lockedTracks.audio[c.trackIndex ?? 0] && currentTime > c.start + 0.05 && currentTime < c.start + c.duration - 0.05)
    .sort((a, b) => (a.trackIndex ?? 0) - (b.trackIndex ?? 0));
  if (auds.length) return { type: "audio", clip: auds[0] };
  const txts = project.textClips
    .filter(c => !lockedTracks.text[c.trackIndex ?? 0] && currentTime > c.start + 0.05 && currentTime < c.start + c.duration - 0.05)
    .sort((a, b) => (b.trackIndex ?? 0) - (a.trackIndex ?? 0));
  if (txts.length) return { type: "text", clip: txts[0] };
  return null;
}

function trimClipAtPlayhead(side) {
  const hit = getClipUnderPlayhead();
  if (!hit) return showToast("Arahkan garis merah (playhead) ke tengah klip yang mau dipotong!", true);
  const { type, clip: c } = hit;
  if (isOutroClip(c)) {
    return showToast("Durasi Klip Outro / Member diatur lewat Inspector atau Modal Editor.", true);
  }
  selectClip(type, c.id, true);
  const cutOffset = Number((currentTime - c.start).toFixed(2));
  if (cutOffset <= 0.08 || cutOffset >= c.duration - 0.08) {
    return showToast("Geser garis merah sedikit ke tengah klip dulu!", true);
  }
  pushUndo();
  if (side === "left") {
    const nextDur = Number((c.duration - cutOffset).toFixed(2));
    c.start = Number(currentTime.toFixed(2));
    c.duration = nextDur;
    if (type === "audio" || c.mediaType === "video") {
      c.trimStart = Number(((c.trimStart || 0) + cutOffset).toFixed(2));
    }
    showToast("⇤ Bagian kiri klip dibuang (Q)", false, 900);
  } else {
    c.duration = cutOffset;
    showToast("⇥ Bagian kanan klip dibuang (W)", false, 900);
  }
  syncInspector();
  renderTimeline();
  renderPreview();
}

function splitSelectedClip() {
  let c = getSelectedClip();
  if (!c || currentTime <= c.start + 0.08 || currentTime >= c.start + c.duration - 0.08) {
    const hit = getClipUnderPlayhead();
    if (hit) {
      selectClip(hit.type, hit.clip.id, true);
      c = hit.clip;
    }
  }
  if (!c) return showToast("Arahkan garis merah ke klip yang mau dipotong!", true);
  if (isOutroClip(c)) {
    return showToast("Klip Outro / Member tidak bisa di-split. Ubah gaya atau daftar member lewat Modal Editor.", true);
  }
  const cutOffset = Number((currentTime - c.start).toFixed(2));
  if (cutOffset <= 0.08 || cutOffset >= c.duration - 0.08) {
    return showToast("Geser garis merah (playhead) ke tengah klip yang mau dipotong!", true);
  }

  pushUndo();
  const rightDur = Number((c.duration - cutOffset).toFixed(2));
  c.duration = cutOffset;

  const rightClip = JSON.parse(JSON.stringify(c));
  rightClip.id = uid();
  rightClip.start = Number(currentTime.toFixed(2));
  rightClip.duration = rightDur;

  if (selected.type === "audio") {
    rightClip.trimStart = Number(((c.trimStart || 0) + cutOffset).toFixed(2));
    project.audioClips.push(rightClip);
  } else if (selected.type === "image") {
    if (c.mediaType === "video") {
      rightClip.trimStart = Number(((c.trimStart || 0) + cutOffset).toFixed(2));
    }
    rightClip.keyframes = [];
    project.imageClips.push(rightClip);
  } else if (selected.type === "text") {
    project.textClips.push(rightClip);
  }

  selectClip(selected.type, rightClip.id);
  if (typeof syncWatermarkBtn === "function") syncWatermarkBtn();
  renderTimeline();
  renderPreview();
  showToast(`Klip dipotong di ${currentTime.toFixed(2)}s!`);
}
splitBtn.addEventListener("click", splitSelectedClip);
const trimLeftBtn = document.getElementById("trimLeftBtn");
const trimRightBtn = document.getElementById("trimRightBtn");
if (trimLeftBtn) trimLeftBtn.addEventListener("click", () => trimClipAtPlayhead("left"));
if (trimRightBtn) trimRightBtn.addEventListener("click", () => trimClipAtPlayhead("right"));

// --- Copy & Paste Klip (Ctrl+C / Ctrl+V + Tombol Bawah) ---
let clipClipboard = null; // { type, data }
function copySelectedClip() {
  const c = getSelectedClip();
  if (!c) return showToast("Pilih klip (Teks/Panel/Audio) dulu sebelum Copy!", true);
  clipClipboard = { type: selected.type, data: JSON.parse(JSON.stringify(c)) };
  showToast("Dicopy", false, 700);
}

function pasteCopiedClip() {
  if (!clipClipboard) return showToast("Belum ada klip yang di-Copy!", true);
  pushUndo();
  const clone = JSON.parse(JSON.stringify(clipClipboard.data));
  clone.id = uid();
  // Tempel tepat di posisi playhead; kalau tabrakan dengan klip di layer yang sama (atau layer terkunci), otomatis naik ke layer di atasnya!
  const targetStart = Number(currentTime.toFixed(2));
  const dur = Math.max(0.05, Number(clone.duration) || 0.05);
  const targetEnd = targetStart + dur;
  const EPS = 0.02;

  const isText = clipClipboard.type === "text";
  const isImage = clipClipboard.type === "image";
  const list = isText ? project.textClips : isImage ? project.imageClips : project.audioClips;
  const lockMap = isText ? lockedTracks.text : isImage ? lockedTracks.image : lockedTracks.audio;
  const trackCountKey = isText ? "textTrackCount" : isImage ? "imageTrackCount" : "audioTrackCount";
  const layerName = isText ? "Teks" : isImage ? "Panel" : "Audio";

  const hasOverlap = (trackIdx) => list.some(x =>
    (x.trackIndex ?? 0) === trackIdx &&
    x.start < targetEnd - EPS &&
    (x.start + x.duration) > targetStart + EPS
  );

  const origTrack = Math.max(0, clone.trackIndex ?? 0);
  let targetTrack = origTrack;
  while (hasOverlap(targetTrack) || Boolean(lockMap[targetTrack])) {
    targetTrack += 1;
  }

  const createdNewLayer = targetTrack >= project[trackCountKey];
  if (createdNewLayer) {
    project[trackCountKey] = targetTrack + 1;
  }

  clone.start = targetStart;
  clone.trackIndex = targetTrack;

  list.push(clone);
  selectClip(clipClipboard.type, clone.id);
  if (typeof syncWatermarkBtn === "function") syncWatermarkBtn();
  currentTime = Number((clone.start + Math.min(0.15, clone.duration / 2)).toFixed(2));
  renderTimeline();
  renderPreview();

  if (createdNewLayer) {
    showToast(`Dipaste ke ${layerName} ${targetTrack + 1} (layer baru di atas)`, false, 1600);
  } else if (targetTrack !== origTrack) {
    showToast(`Dipaste ke ${layerName} ${targetTrack + 1} (otomatis ke atas)`, false, 1400);
  } else {
    showToast(`Dipaste ke ${layerName} ${targetTrack + 1}`, false, 800);
  }
}
document.getElementById("copyClipBtn").addEventListener("click", copySelectedClip);
document.getElementById("pasteClipBtn").addEventListener("click", pasteCopiedClip);

function drawAudioClipWaveform(wCanvas, c, clipW, waveData) {
  if (!waveData || !waveData.peaks || !waveData.peaks.length) return;
  const clipLeft = c.start * pxPerSec;
  const pad = 400;
  const viewL = Math.max(0, (timelineScroll.scrollLeft || 0) - pad);
  const viewR = (timelineScroll.scrollLeft || 0) + (timelineScroll.clientWidth || 1280) + pad;
  const visLeft = Math.max(0, Math.floor(viewL - clipLeft));
  const visRight = Math.min(Math.ceil(clipW), Math.ceil(viewR - clipLeft));
  const visW = visRight - visLeft;
  if (visW <= 0) {
    wCanvas.style.display = "none";
    wCanvas.dataset.waveSig = "";
    return;
  }
  const drawH = 34;
  const tStart = c.trimStart || 0;
  const vol = Math.round(c.volume ?? 100);
  const sig = `${visLeft}|${visW}|${clipW.toFixed(1)}|${vol}|${tStart.toFixed(3)}|${c.trackIndex ?? 0}`;
  if (wCanvas.dataset.waveSig === sig) return;
  wCanvas.dataset.waveSig = sig;
  wCanvas.style.display = "";
  wCanvas.style.left = `${visLeft}px`;
  wCanvas.style.width = `${visW}px`;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const targetW = Math.max(1, Math.round(visW * dpr));
  const targetH = Math.round(drawH * dpr);
  if (wCanvas.width !== targetW) wCanvas.width = targetW;
  if (wCanvas.height !== targetH) wCanvas.height = targetH;

  const ctx = wCanvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, visW, drawH);

  const barColor = (c.trackIndex ?? 0) === 0 ? "#1ea7e1" : "#2dd4bf";
  const volScale = Math.min(2.0, Math.max(0.45, vol / 100));
  const peaks = waveData.peaks;
  const rate = waveData.rate;
  const maxIdx = peaks.length - 1;
  const barStep = 2;
  const barW = 1.25;

  for (let x = 0; x < visW; x += barStep) {
    const sec0 = tStart + ((visLeft + x) / clipW) * c.duration;
    const sec1 = tStart + ((visLeft + x + barStep) / clipW) * c.duration;
    const i0 = Math.max(0, Math.min(maxIdx, Math.floor(sec0 * rate)));
    const i1 = Math.max(i0, Math.min(maxIdx, Math.floor(sec1 * rate)));
    let amp = 0;
    for (let k = i0; k <= i1; k++) {
      if (peaks[k] > amp) amp = peaks[k];
    }
    const h = Math.max(1.5, Math.min(drawH - 1, amp * volScale * (drawH - 2)));
    const yTop = drawH - h;
    ctx.fillStyle = barColor;
    ctx.fillRect(x, yTop, barW, h);
    if (h > drawH * 0.80) {
      ctx.fillStyle = "#ff5722";
      ctx.fillRect(x, yTop, barW, Math.min(3, h));
    }
  }
  const volLineY = Math.max(2, Math.min(drawH - 2, drawH - (vol / 200) * drawH));
  ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
  ctx.fillRect(0, volLineY, visW, 1);
}

function refreshVisibleAudioWaveforms() {
  const canvases = timelineCanvas.querySelectorAll(".wave-canvas[data-clip-id]");
  if (!canvases.length) return;
  for (const wCanvas of canvases) {
    const c = project.audioClips.find(a => a.id === wCanvas.dataset.clipId);
    if (!c) continue;
    const waveData = audioPeaks.get(c.url);
    if (!waveData) continue;
    const clipW = Math.max(24, c.duration * pxPerSec);
    drawAudioClipWaveform(wCanvas, c, clipW, waveData);
  }
}

timelineScroll.addEventListener("scroll", () => {
  if (waveScrollRaf) return;
  waveScrollRaf = requestAnimationFrame(() => {
    waveScrollRaf = 0;
    refreshVisibleAudioWaveforms();
  });
}, { passive: true });

// --- Render Timeline & Drag Geser Klip ---
function renderTimeline() {
  const totalDur = Math.max(15, Math.ceil(getTotalDuration() + 5));
  const totalPx = totalDur * pxPerSec;
  timelineCanvas.style.width = `${totalPx}px`;

  // Ruler waktu adaptif (v5.0.2) — otomatis atur jarak label sesuai zoom agar tidak pernah bertumpuk
  timelineRuler.innerHTML = "";
  const rulerSteps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const majorStep = rulerSteps.find(st => st * pxPerSec >= 78) || 600;
  const subCount = majorStep === 0.5 ? 2 : (majorStep === 15 || majorStep === 30 || majorStep === 60 || majorStep === 300 || majorStep === 600 ? 3 : 5);
  const minorStep = majorStep / subCount;
  const showMinor = minorStep * pxPerSec >= 12;
  const useMinSec = totalDur >= 60 || majorStep >= 30;
  const fmtRuler = (sec) => {
    if (!useMinSec) {
      return Number.isInteger(sec) ? `${sec}s` : `${sec.toFixed(1)}s`;
    }
    const hasFrac = Math.abs(sec - Math.round(sec)) > 0.01;
    const baseSec = Math.floor(sec + 1e-6);
    const h = Math.floor(baseSec / 3600);
    const m = Math.floor((baseSec % 3600) / 60);
    const s = baseSec % 60;
    const frac = hasFrac ? `.${Math.round((sec - baseSec) * 10)}` : "";
    const ms = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${frac}`;
    return h > 0 ? `${h}:${ms}` : ms;
  };
  const rulerFrag = document.createDocumentFragment();
  for (let s = 0; s <= totalDur + 1e-6; s = Number((s + majorStep).toFixed(4))) {
    const tick = document.createElement("div");
    tick.className = "ruler-tick";
    tick.style.left = `${s * pxPerSec}px`;
    tick.textContent = fmtRuler(s);
    rulerFrag.appendChild(tick);
    if (showMinor) {
      for (let k = 1; k < subCount; k++) {
        const msPos = Number((s + k * minorStep).toFixed(4));
        if (msPos > totalDur) break;
        const minor = document.createElement("div");
        minor.className = "ruler-minor";
        minor.style.left = `${msPos * pxPerSec}px`;
        rulerFrag.appendChild(minor);
      }
    }
  }
  timelineRuler.appendChild(rulerFrag);

  function renderLane(laneEl, clips, type, cls) {
    laneEl.innerHTML = "";
    for (const c of clips) {
      const el = document.createElement("div");
      const isPrimarySel = selected && selected.type === type && selected.id === c.id;
      const isMultiSel = isClipMultiSelected(type, c.id);
      const multiCount = getTotalMultiSelectedCount();
      el.className = `tl-clip ${cls}` + (isPrimarySel || isMultiSel ? " selected" : "") + (isMultiSel && multiCount > 1 ? " multi-selected" : "");
      el.dataset.type = type;
      el.dataset.id = c.id;
      const clipW = Math.max(24, c.duration * pxPerSec);
      el.style.left = `${c.start * pxPerSec}px`;
      el.style.width = `${clipW}px`;
      if (clipW < 48) el.classList.add("narrow-clip");

      // Gambar gelombang suara (waveform) 1:1 adaptif viewport (v5.0.3) — rapat, tajam, tidak melar di audio panjang
      if (type === "audio") {
        const waveData = audioPeaks.get(c.url);
        if (waveData) {
          const wCanvas = document.createElement("canvas");
          wCanvas.className = "wave-canvas";
          wCanvas.dataset.clipId = c.id;
          drawAudioClipWaveform(wCanvas, c, clipW, waveData);
          el.appendChild(wCanvas);
        }
      }

      if (type === "image" && c.mediaType === "video") {
        el.classList.add("video-clip");
      } else if (type === "image" && c.mediaType === "outro") {
        el.classList.add("outro-clip");
      } else if (type === "image" && c.mediaType === "member_overlay") {
        el.classList.add("outro-clip", "member-overlay-clip");
      } else if (type === "image" && c.mediaType === "watermark") {
        el.classList.add("watermark-clip");
      }
      const labelSpan = document.createElement("span");
      labelSpan.className = "clip-label";
      if (type === "text") {
        labelSpan.textContent = c.text;
      } else if (c.mediaType === "video") {
        labelSpan.innerHTML = `${UI_ICONS.video}<span>${escapeHtml(c.name)}</span>${c.muted ? '<span class="clip-mute-tag">MUTE</span>' : ""}`;
      } else if (c.mediaType === "outro") {
        const lm = c.outroConfig?.listMode === "scroll" ? "SCROLL" : (c.outroConfig?.listMode === "static2" ? "2 KOL" : "1 KOL");
        labelSpan.innerHTML = `<span>${escapeHtml(c.name || "Outro 16:9")}</span><span class="outro-clip-tag">${lm}</span>`;
      } else if (c.mediaType === "member_overlay") {
        const st = String(c.outroConfig?.shortsStyle || "ticker").toUpperCase();
        labelSpan.innerHTML = `<span>${escapeHtml(c.name || "Member Overlay")}</span><span class="outro-clip-tag">${st}</span>`;
      } else if (c.mediaType === "watermark") {
        const wmLbl = (c.watermarkConfig?.text || c.name || "Watermark").trim();
        labelSpan.innerHTML = `<span>${escapeHtml(wmLbl)}</span><span class="outro-clip-tag">WM</span>`;
      } else {
        labelSpan.textContent = c.name;
      }
      el.appendChild(labelSpan);

      // Handle tarik ujung kiri & kanan (Trim ala CapCut)
      const leftHandle = document.createElement("div");
      leftHandle.className = "trim-handle left";
      leftHandle.title = "Tarik ujung kiri untuk potong awal";
      leftHandle.addEventListener("mousedown", e => {
        e.stopPropagation();
        e.preventDefault();
        if (isOutroClip(c)) {
          selectClip(type, c.id, true);
          return showToast("Durasi Klip Outro / Member diatur lewat Inspector atau Modal Editor.", false, 1600);
        }
        selectClip(type, c.id, true);
        const beforeDrag = captureSnapshot();
        const startX = e.clientX;
        const startScroll = timelineScroll.scrollLeft;
        const origStart = c.start;
        const origDur = c.duration;
        const origTrim = c.trimStart || 0;
        const origEnd = origStart + origDur;
        const hasTrim = type === "audio" || c.mediaType === "video";
        const onMove = mv => {
          const scrollDelta = timelineScroll.scrollLeft - startScroll;
          let dt = (mv.clientX - startX + scrollDelta) / pxPerSec;
          if (hasTrim) dt = Math.max(-origTrim, dt);
          dt = Math.max(-origStart, Math.min(origDur - 0.15, dt));
          let nextStart = Number((origStart + dt).toFixed(2));
          if (!mv.altKey) {
            const snapped = snapTime(nextStart, c.id);
            const snapDt = snapped - origStart;
            if ((!hasTrim || origTrim + snapDt >= 0) && snapped <= origEnd - 0.15) {
              nextStart = snapped;
            }
          }
          const finalDt = nextStart - origStart;
          c.start = nextStart;
          c.duration = Number((origEnd - c.start).toFixed(2));
          if (hasTrim) c.trimStart = Number((origTrim + finalDt).toFixed(2));
          el.style.left = `${c.start * pxPerSec}px`;
          el.style.width = `${Math.max(24, c.duration * pxPerSec)}px`;
          if (type !== "audio") schedulePreview();
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          showSnapGuide(null);
          if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
          renderTimeline();
          syncInspector();
          if (type !== "audio") renderPreview();
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
      el.appendChild(leftHandle);

      const rightHandle = document.createElement("div");
      rightHandle.className = "trim-handle right";
      rightHandle.title = "Tarik ujung kanan untuk potong / panjangkan durasi";
      rightHandle.addEventListener("mousedown", e => {
        e.stopPropagation();
        e.preventDefault();
        if (isOutroClip(c)) {
          selectClip(type, c.id, true);
          return showToast("Durasi Klip Outro / Member diatur lewat Inspector atau Modal Editor.", false, 1600);
        }
        selectClip(type, c.id, true);
        const beforeDrag = captureSnapshot();
        const startX = e.clientX;
        const startScroll = timelineScroll.scrollLeft;
        const origDur = c.duration;
        const maxDur = (type === "audio" || c.mediaType === "video") && c.sourceDuration ? Math.max(0.15, c.sourceDuration - (c.trimStart || 0)) : 3600;
        const onMove = mv => {
          const scrollDelta = timelineScroll.scrollLeft - startScroll;
          const dt = (mv.clientX - startX + scrollDelta) / pxPerSec;
          let nextDur = Math.max(0.15, Math.min(maxDur, origDur + dt));
          if (!mv.altKey) {
            const snappedEnd = snapTime(c.start + nextDur, c.id);
            const snappedDur = snappedEnd - c.start;
            if (snappedDur >= 0.15 && snappedDur <= maxDur) nextDur = snappedDur;
          }
          c.duration = Number(nextDur.toFixed(2));
          el.style.width = `${Math.max(24, c.duration * pxPerSec)}px`;
          if (type !== "audio") schedulePreview();
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          showSnapGuide(null);
          if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
          renderTimeline();
          syncInspector();
          if (type !== "audio") renderPreview();
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
      el.appendChild(rightHandle);

      // v4.9: Panah indikator animasi ala CapCut (────▶ Masuk & ◀──── Keluar) + bisa ditarik langsung!
      if (type === "text") {
        const durSafe = Math.max(0.05, c.duration);
        if (c.type1Anim) {
          const t1Dur = Math.max(0.05, Math.min(Number(c.type1Dur ?? 0.35), durSafe * 0.92));
          const pct = Math.max(6, Math.min(94, (t1Dur / durSafe) * 100));
          const inBar = document.createElement("div");
          inBar.className = "anim-bar anim-in type1-bar draggable-anim";
          inBar.style.width = `calc(${pct}% - 2px)`;
          inBar.title = `Type 1 Ketik Masuk: ${t1Dur.toFixed(2)}s (tarik panah buat atur durasi)`;
          inBar.innerHTML = `<span class="anim-line"></span><span class="anim-head"></span><span class="anim-drag-zone"></span>`;
          const dragZone = inBar.querySelector(".anim-drag-zone");
          dragZone.addEventListener("mousedown", e => {
            e.stopPropagation();
            e.preventDefault();
            selectClip("text", c.id, true);
            const beforeDrag = captureSnapshot();
            const clipLeftPx = el.getBoundingClientRect().left;
            const clipWidthPx = Math.max(18, c.duration * pxPerSec);
            const onMove = mv => {
              const relX = Math.max(4, Math.min(clipWidthPx * 0.95, mv.clientX - clipLeftPx));
              const nextDur = Math.max(0.05, Number(((relX / clipWidthPx) * c.duration).toFixed(2)));
              c.type1Dur = nextDur;
              const nextPct = Math.max(6, Math.min(94, (nextDur / durSafe) * 100));
              inBar.style.width = `calc(${nextPct}% - 2px)`;
              inBar.title = `Type 1 Ketik Masuk: ${nextDur.toFixed(2)}s`;
              const inp = document.getElementById("txtType1Dur");
              if (inp) inp.value = nextDur;
              schedulePreview();
            };
            const onUp = () => {
              window.removeEventListener("mousemove", onMove);
              window.removeEventListener("mouseup", onUp);
              if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
              renderPreview();
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
          });
          el.appendChild(inBar);
        } else if (c.miniZoom !== false && (c.animIn ?? 0.1) > 0) {
          const inPct = Math.min(45, ((c.animIn ?? 0.1) / durSafe) * 100);
          if (inPct >= 4) {
            const inBar = document.createElement("div");
            inBar.className = "anim-bar anim-in";
            inBar.style.width = `calc(${inPct}% - 2px)`;
            inBar.innerHTML = `<span class="anim-line"></span><span class="anim-head"></span>`;
            el.appendChild(inBar);
          }
        }
        if (c.miniZoom !== false && (c.animOut ?? 0.1) > 0) {
          const outPct = Math.min(45, ((c.animOut ?? 0.1) / durSafe) * 100);
          if (outPct >= 4) {
            const outBar = document.createElement("div");
            outBar.className = "anim-bar anim-out";
            outBar.style.width = `calc(${outPct}% - 2px)`;
            outBar.innerHTML = `<span class="anim-head"></span><span class="anim-line"></span>`;
            el.appendChild(outBar);
          }
        }
      } else if (type === "image" && c.coverPopAnim) {
        const durSafe = Math.max(0.05, c.duration);
        const popDur = Math.max(0.05, Math.min(Number(c.coverPopDur ?? 0.35), durSafe * 0.85));
        const pct = Math.max(6, Math.min(90, (popDur / durSafe) * 100));
        const inBar = document.createElement("div");
        inBar.className = "anim-bar anim-in";
        inBar.style.width = `calc(${pct}% - 2px)`;
        inBar.innerHTML = `<span class="anim-line"></span><span class="anim-head"></span>`;
        el.appendChild(inBar);
      }

      // Tampilkan titik berlian keyframe pada klip gambar
      if (type === "image" && c.keyframes) {
        for (const kf of c.keyframes) {
          const dot = document.createElement("div");
          dot.className = "kf-dot";
          dot.style.left = `${(kf.time / Math.max(0.1, c.duration)) * 100}%`;
          el.appendChild(dot);
        }
      }

      // Drag geser posisi klip di timeline (mendukung multi-select teks: Shift+Klik, Ctrl+Klik, geser bareng)
      el.addEventListener("mousedown", e => {
        e.stopPropagation();
        e.preventDefault();
        if (type === "text" && e.shiftKey && selected?.type === "text") {
          const sorted = project.textClips.slice().sort((a, b) => a.start - b.start);
          const idxA = sorted.findIndex(x => x.id === selected.id);
          const idxB = sorted.findIndex(x => x.id === c.id);
          if (idxA !== -1 && idxB !== -1) {
            const [lo, hi] = idxA <= idxB ? [idxA, idxB] : [idxB, idxA];
            setMultiTextSelection(sorted.slice(lo, hi + 1).map(x => x.id), c.id);
            return;
          }
        }
        if (e.ctrlKey || e.metaKey) {
          const tSet = new Set(selectedTextIds);
          const iSet = new Set(selectedImageIds);
          const aSet = new Set(selectedAudioIds);
          const targetSet = type === "text" ? tSet : (type === "image" ? iSet : aSet);
          if (targetSet.has(c.id) && (tSet.size + iSet.size + aSet.size) > 1) targetSet.delete(c.id);
          else targetSet.add(c.id);
          setMultiClipSelection({ textIds: Array.from(tSet), imageIds: Array.from(iSet), audioIds: Array.from(aSet) }, { type, id: c.id });
          return;
        }
        const keepMultiDrag = isClipMultiSelected(type, c.id) && getTotalMultiSelectedCount() > 1;
        if (!keepMultiDrag) {
          selectClip(type, c.id, true);
        } else {
          selected = { type, id: c.id };
          syncInspector();
        }
        const beforeDrag = captureSnapshot();
        const startX = e.clientX;
        const startScroll = timelineScroll.scrollLeft;
        const origStart = c.start;
        const multiDragItems = keepMultiDrag
          ? getAllMultiSelectedClips().map(item => ({
              type: item.type,
              clip: item.clip,
              origStart: item.clip.start,
              dom: timelineCanvas.querySelector(`.tl-clip[data-type="${item.type}"][data-id="${item.clip.id}"]`)
            }))
          : null;
        const minGroupStart = multiDragItems ? Math.min(...multiDragItems.map(x => x.origStart)) : origStart;
        let autoCreatedTrack = false;
        const onMove = mv => {
          // Auto-scroll kiri/kanan kalau mouse digeser dekat pinggir layar
          const rect = timelineScroll.getBoundingClientRect();
          if (mv.clientX < rect.left + 45) timelineScroll.scrollLeft = Math.max(0, timelineScroll.scrollLeft - 18);
          else if (mv.clientX > rect.right - 45) timelineScroll.scrollLeft += 18;

          const scrollDelta = timelineScroll.scrollLeft - startScroll;
          const dt = (mv.clientX - startX + scrollDelta) / pxPerSec;
          if (multiDragItems) {
            const clampedDt = Math.max(-minGroupStart, Number(dt.toFixed(2)));
            for (const item of multiDragItems) {
              item.clip.start = Number((item.origStart + clampedDt).toFixed(2));
              if (item.dom) item.dom.style.left = `${item.clip.start * pxPerSec}px`;
            }
          } else {
            const rawStart = Math.max(0, origStart + dt);
            c.start = mv.altKey ? Number(rawStart.toFixed(2)) : snapTime(rawStart, c.id);
            el.style.left = `${c.start * pxPerSec}px`;
          }

          // Geser atas/bawah ala CapCut (hanya saat drag 1 klip, bukan multi-blok)
          if (!multiDragItems && type === "text") {
            const lanes = Array.from(textTracksContainer.querySelectorAll(".track-lane"));
            const topLane = lanes[0];
            if (topLane && !autoCreatedTrack && mv.clientY < topLane.getBoundingClientRect().top - 22) {
              const topIdx = Number(topLane.dataset.trackIndex);
              if ((c.trackIndex ?? 0) === topIdx) {
                autoCreatedTrack = true;
                const newIdx = project.textTrackCount;
                project.textTrackCount += 1;
                const newLbl = document.createElement("div");
                newLbl.className = "track-label";
                const lblSpan = document.createElement("span");
                lblSpan.className = "track-label-main";
                lblSpan.innerHTML = `${UI_ICONS.text}<span>Teks ${newIdx + 1}</span>`;
                const lockBtn = document.createElement("button");
                lockBtn.className = "track-lock-btn";
                lockBtn.innerHTML = UI_ICONS.unlock;
                newLbl.appendChild(lblSpan);
                newLbl.appendChild(lockBtn);
                textTrackLabels.prepend(newLbl);

                const newLane = document.createElement("div");
                newLane.className = "track-lane";
                newLane.dataset.trackIndex = String(newIdx);
                textTracksContainer.prepend(newLane);

                c.trackIndex = newIdx;
                newLane.appendChild(el);
                el.classList.add("txt-overlay");
              }
            } else {
              for (const ln of lanes) {
                const r = ln.getBoundingClientRect();
                if (mv.clientY >= r.top && mv.clientY <= r.bottom) {
                  const newIdx = Number(ln.dataset.trackIndex);
                  if (!Number.isNaN(newIdx) && !lockedTracks.text[newIdx] && (c.trackIndex ?? 0) !== newIdx) {
                    c.trackIndex = newIdx;
                    ln.appendChild(el);
                    el.classList.toggle("txt-overlay", newIdx > 0);
                  }
                  break;
                }
              }
            }
          } else if (!multiDragItems && type === "image") {
            const lanes = Array.from(imageTracksContainer.querySelectorAll(".track-lane"));
            const topLane = lanes[0];
            if (topLane && !autoCreatedTrack && mv.clientY < topLane.getBoundingClientRect().top - 22) {
              // Auto-buat maksimal 1 layer Panel baru per drag (anti bablas!)
              const topIdx = Number(topLane.dataset.trackIndex);
              if ((c.trackIndex ?? 0) === topIdx) {
                autoCreatedTrack = true;
                const newIdx = project.imageTrackCount;
                project.imageTrackCount += 1;
                const newLbl = document.createElement("div");
                newLbl.className = "track-label";
                newLbl.innerHTML = `<span class="track-label-main">${UI_ICONS.image}<span>Panel ${newIdx + 1}</span></span>`;
                imageTrackLabels.prepend(newLbl);

                const newLane = document.createElement("div");
                newLane.className = "track-lane";
                newLane.dataset.trackIndex = String(newIdx);
                imageTracksContainer.prepend(newLane);

                c.trackIndex = newIdx;
                newLane.appendChild(el);
                el.classList.add("img-overlay");
              }
            } else {
              for (const ln of lanes) {
                const r = ln.getBoundingClientRect();
                if (mv.clientY >= r.top && mv.clientY <= r.bottom) {
                  const newIdx = Number(ln.dataset.trackIndex);
                  if (!Number.isNaN(newIdx) && !lockedTracks.image[newIdx] && (c.trackIndex ?? 0) !== newIdx) {
                    c.trackIndex = newIdx;
                    ln.appendChild(el);
                    el.classList.toggle("img-overlay", newIdx > 0);
                  }
                  break;
                }
              }
            }
          } else if (!multiDragItems && type === "audio") {
            const lanes = Array.from(audioTracksContainer.querySelectorAll(".track-lane"));
            const botLane = lanes[lanes.length - 1];
            if (botLane && !autoCreatedTrack && mv.clientY > botLane.getBoundingClientRect().bottom + 22) {
              const botIdx = Number(botLane.dataset.trackIndex);
              if ((c.trackIndex ?? 0) === botIdx) {
                autoCreatedTrack = true;
                const newIdx = project.audioTrackCount;
                project.audioTrackCount += 1;
                const newLbl = document.createElement("div");
                newLbl.className = "track-label";
                newLbl.innerHTML = `<span class="track-label-main">${UI_ICONS.audio}<span>Audio ${newIdx + 1}</span></span>`;
                audioTrackLabels.appendChild(newLbl);

                const newLane = document.createElement("div");
                newLane.className = "track-lane";
                newLane.dataset.trackIndex = String(newIdx);
                audioTracksContainer.appendChild(newLane);

                c.trackIndex = newIdx;
                newLane.appendChild(el);
                el.classList.add("aud-bgm");
              }
            } else {
              for (const ln of lanes) {
                const r = ln.getBoundingClientRect();
                if (mv.clientY >= r.top && mv.clientY <= r.bottom) {
                  const newIdx = Number(ln.dataset.trackIndex);
                  if (!Number.isNaN(newIdx) && !lockedTracks.audio[newIdx] && (c.trackIndex ?? 0) !== newIdx) {
                    c.trackIndex = newIdx;
                    ln.appendChild(el);
                    el.classList.toggle("aud-bgm", newIdx > 0);
                  }
                  break;
                }
              }
            }
          }

          if (type !== "audio") schedulePreview();
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          showSnapGuide(null);
          // Rapikan otomatis: selalu sisakan 1 baris kosong di atas layer Panel terpakai biar siap di-drag lagi
          if (type === "image") {
            const maxUsed = project.imageClips.reduce((m, x) => Math.max(m, x.trackIndex ?? 0), 0);
            project.imageTrackCount = Math.max(1, maxUsed + 1);
          }
          if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
          renderTimeline();
          syncInspector();
          if (type !== "audio") renderPreview();
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

      laneEl.appendChild(el);
    }
  }

  textTrackLabels.innerHTML = "";
  textTracksContainer.innerHTML = "";
  for (let i = project.textTrackCount - 1; i >= 0; i--) {
    const isLocked = Boolean(lockedTracks.text[i]);
    const lbl = document.createElement("div");
    lbl.className = "track-label";
    const span = document.createElement("span");
    span.className = "track-label-main";
    span.innerHTML = `${UI_ICONS.text}<span>Teks ${i + 1}</span>`;
    const lockBtn = document.createElement("button");
    lockBtn.className = "track-lock-btn" + (isLocked ? " locked" : "");
    lockBtn.innerHTML = isLocked ? UI_ICONS.lock : UI_ICONS.unlock;
    lockBtn.title = isLocked ? "Buka kunci layer teks ini" : "Kunci layer teks biar nggak kegeser";
    lockBtn.addEventListener("click", () => {
      lockedTracks.text[i] = !lockedTracks.text[i];
      if (lockedTracks.text[i] && selected?.type === "text") {
        const curTxt = getSelectedClip();
        if (curTxt && (curTxt.trackIndex ?? 0) === i) {
          selected = null;
        }
      }
      for (const tid of Array.from(selectedTextIds)) {
        const tc = project.textClips.find(x => x.id === tid);
        if (tc && lockedTracks.text[tc.trackIndex ?? 0]) selectedTextIds.delete(tid);
      }
      syncInspector();
      renderTimeline();
    });
    lbl.appendChild(span);
    lbl.appendChild(lockBtn);
    textTrackLabels.appendChild(lbl);

    const lane = document.createElement("div");
    lane.className = "track-lane" + (isLocked ? " track-locked" : "");
    lane.dataset.trackIndex = String(i);
    textTracksContainer.appendChild(lane);

    const laneClips = project.textClips.filter(c => (c.trackIndex ?? 0) === i);
    renderLane(lane, laneClips, "text", i === 0 ? "txt-clip" : "txt-clip txt-overlay");
  }

  imageTrackLabels.innerHTML = "";
  imageTracksContainer.innerHTML = "";
  for (let i = project.imageTrackCount - 1; i >= 0; i--) {
    const laneClips = project.imageClips.filter(c => (c.trackIndex ?? 0) === i);
    const hasVideo = laneClips.some(c => c.mediaType === "video");
    const isLocked = Boolean(lockedTracks.image[i]);
    const isMuted = isTrackMuted("image", i);
    const lbl = document.createElement("div");
    lbl.className = "track-label";
    const span = document.createElement("span");
    span.className = "track-label-main";
    span.innerHTML = `${UI_ICONS.image}<span>Panel ${i + 1}</span>`;
    const actions = document.createElement("div");
    actions.className = "track-actions";
    if (hasVideo || isMuted) {
      const muteBtn = document.createElement("button");
      muteBtn.className = "track-mute-btn" + (isMuted ? " muted" : "");
      muteBtn.innerHTML = isMuted ? UI_ICONS.volumeOff : UI_ICONS.volumeOn;
      muteBtn.title = isMuted ? "Aktifkan audio video di layer ini" : "Mute audio video di layer ini";
      muteBtn.addEventListener("click", () => toggleTrackMute("image", i));
      actions.appendChild(muteBtn);
    }
    const lockBtn = document.createElement("button");
    lockBtn.className = "track-lock-btn" + (isLocked ? " locked" : "");
    lockBtn.innerHTML = isLocked ? UI_ICONS.lock : UI_ICONS.unlock;
    lockBtn.title = isLocked ? "Buka kunci layer ini" : "Kunci layer biar nggak kegeser";
    lockBtn.addEventListener("click", () => {
      lockedTracks.image[i] = !lockedTracks.image[i];
      if (lockedTracks.image[i]) {
        if (selected?.type === "image") {
          const curImg = getSelectedClip();
          if (curImg && (curImg.trackIndex ?? 0) === i) selected = null;
        }
        for (const iid of Array.from(selectedImageIds)) {
          const ic = project.imageClips.find(x => x.id === iid);
          if (ic && (ic.trackIndex ?? 0) === i) selectedImageIds.delete(iid);
        }
        syncInspector();
      }
      renderTimeline();
    });
    actions.appendChild(lockBtn);
    lbl.appendChild(span);
    lbl.appendChild(actions);
    imageTrackLabels.appendChild(lbl);

    const lane = document.createElement("div");
    lane.className = "track-lane" + (isLocked ? " track-locked" : "") + (isMuted ? " track-muted" : "");
    lane.dataset.trackIndex = String(i);
    imageTracksContainer.appendChild(lane);

    renderLane(lane, laneClips, "image", i === 0 ? "img-clip" : "img-clip img-overlay");
  }
  audioTrackLabels.innerHTML = "";
  audioTracksContainer.innerHTML = "";
  for (let i = 0; i < project.audioTrackCount; i++) {
    const isLocked = Boolean(lockedTracks.audio[i]);
    const isMuted = isTrackMuted("audio", i);
    const lbl = document.createElement("div");
    lbl.className = "track-label";
    const span = document.createElement("span");
    span.className = "track-label-main";
    span.innerHTML = `${i === 0 ? UI_ICONS.mic : UI_ICONS.audio}<span>Audio ${i + 1}</span>`;
    const actions = document.createElement("div");
    actions.className = "track-actions";
    const muteBtn = document.createElement("button");
    muteBtn.className = "track-mute-btn" + (isMuted ? " muted" : "");
    muteBtn.innerHTML = isMuted ? UI_ICONS.volumeOff : UI_ICONS.volumeOn;
    muteBtn.title = isMuted ? "Unmute track audio ini" : "Mute track audio ini";
    muteBtn.addEventListener("click", () => toggleTrackMute("audio", i));
    const lockBtn = document.createElement("button");
    lockBtn.className = "track-lock-btn" + (isLocked ? " locked" : "");
    lockBtn.innerHTML = isLocked ? UI_ICONS.lock : UI_ICONS.unlock;
    lockBtn.title = isLocked ? "Buka kunci track audio ini" : "Kunci track audio biar nggak kegeser";
    lockBtn.addEventListener("click", () => {
      lockedTracks.audio[i] = !lockedTracks.audio[i];
      if (lockedTracks.audio[i]) {
        if (selected?.type === "audio") {
          const curAud = getSelectedClip();
          if (curAud && (curAud.trackIndex ?? 0) === i) selected = null;
        }
        for (const aid of Array.from(selectedAudioIds)) {
          const ac = project.audioClips.find(x => x.id === aid);
          if (ac && (ac.trackIndex ?? 0) === i) selectedAudioIds.delete(aid);
        }
        syncInspector();
      }
      renderTimeline();
    });
    actions.appendChild(muteBtn);
    actions.appendChild(lockBtn);
    lbl.appendChild(span);
    lbl.appendChild(actions);
    audioTrackLabels.appendChild(lbl);

    const lane = document.createElement("div");
    lane.className = "track-lane" + (isLocked ? " track-locked" : "") + (isMuted ? " track-muted" : "");
    lane.dataset.trackIndex = String(i);
    audioTracksContainer.appendChild(lane);

    const laneClips = project.audioClips.filter(c => (c.trackIndex ?? 0) === i);
    renderLane(lane, laneClips, "audio", i === 0 ? "aud-clip" : "aud-clip aud-bgm");
  }
  updatePlayheadUI();
  syncFolderUsedBadges();
}

let previewRafId = 0;
function schedulePreview() {
  if (previewRafId) return;
  previewRafId = requestAnimationFrame(() => {
    previewRafId = 0;
    renderPreview();
  });
}

const playheadGrab = document.getElementById("playheadGrab");
function updatePlayheadUI() {
  const xPx = currentTime * pxPerSec;
  playhead.style.transform = `translate3d(${xPx}px, 0, 0)`;
  if (playheadGrab) playheadGrab.style.transform = `translate3d(${xPx}px, 0, 0)`;
  const curStr = formatTime(currentTime);
  if (playheadBadge) playheadBadge.textContent = curStr;
  timecodeDisplay.textContent = `${curStr} / ${formatTime(getTotalDuration())}`;
}

function seekFromMouseEvent(e, allowSnap = true, fastScrub = false) {
  const rect = timelineRuler.getBoundingClientRect();
  const x = Math.max(0, e.clientX - rect.left);
  const raw = x / pxPerSec;
  currentTime = (allowSnap && !e.altKey)
    ? snapTime(raw, null, false)
    : Number(raw.toFixed(2));
  updatePlayheadUI();
  if (fastScrub) {
    schedulePreview();
  } else {
    syncInspector();
    renderPreview();
  }
}

function startPlayheadScrub(e) {
  if (e.button !== 0) return;
  if (isPlaying) pausePlayback();
  seekFromMouseEvent(e, true, true);
  document.body.style.userSelect = "none";
  let isScrubbing = true;
  isScrubbingPlayhead = true;
  let lastEv = e;
  let dirtyMove = false;
  let loopRaf = 0;
  const EDGE_ZONE = 70;

  const tick = () => {
    if (!isScrubbing) return;
    let scrolled = false;
    if (lastEv) {
      const sr = timelineScroll.getBoundingClientRect();
      const maxScroll = Math.max(0, timelineScroll.scrollWidth - timelineScroll.clientWidth);
      if (lastEv.clientX > sr.right - EDGE_ZONE && timelineScroll.scrollLeft < maxScroll) {
        const dist = lastEv.clientX - (sr.right - EDGE_ZONE);
        const speed = Math.round(6 + Math.min(1.6, dist / EDGE_ZONE) * 26);
        timelineScroll.scrollLeft = Math.min(maxScroll, timelineScroll.scrollLeft + speed);
        scrolled = true;
      } else if (lastEv.clientX < sr.left + EDGE_ZONE && timelineScroll.scrollLeft > 0) {
        const dist = (sr.left + EDGE_ZONE) - lastEv.clientX;
        const speed = Math.round(6 + Math.min(1.6, dist / EDGE_ZONE) * 26);
        timelineScroll.scrollLeft = Math.max(0, timelineScroll.scrollLeft - speed);
        scrolled = true;
      }
      if (dirtyMove || scrolled) {
        dirtyMove = false;
        seekFromMouseEvent(lastEv, true, true);
      }
    }
    loopRaf = requestAnimationFrame(tick);
  };

  const onMove = mv => {
    lastEv = mv;
    dirtyMove = true;
  };
  const onUp = () => {
    isScrubbing = false;
    isScrubbingPlayhead = false;
    if (loopRaf) { cancelAnimationFrame(loopRaf); loopRaf = 0; }
    document.body.style.userSelect = "";
    showSnapGuide(null);
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    syncInspector();
    renderPreview();
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  loopRaf = requestAnimationFrame(tick);
}

timelineCanvas.addEventListener("mousedown", e => {
  if (e.target.closest(".tl-clip") || e.target.closest(".ruler") || e.target.closest(".playhead") || e.target.closest(".playhead-grab")) return;
  e.preventDefault();
  const marqueeBox = document.getElementById("tlMarqueeBox");
  const startClientX = e.clientX;
  const startClientY = e.clientY;
  const canvasRect = timelineCanvas.getBoundingClientRect();
  const startX = startClientX - canvasRect.left;
  const startY = startClientY - canvasRect.top;
  let isMarquee = false;
  let hitTextIds = [];
  let hitImageIds = [];
  let hitAudioIds = [];

  const updateMarquee = mv => {
    const dx = mv.clientX - startClientX;
    const dy = mv.clientY - startClientY;
    if (!isMarquee && Math.hypot(dx, dy) < 5) return;
    isMarquee = true;

    const scrollRect = timelineScroll.getBoundingClientRect();
    if (mv.clientX < scrollRect.left + 40) timelineScroll.scrollLeft = Math.max(0, timelineScroll.scrollLeft - 18);
    else if (mv.clientX > scrollRect.right - 40) timelineScroll.scrollLeft += 18;

    const curRect = timelineCanvas.getBoundingClientRect();
    const curX = mv.clientX - curRect.left;
    const curY = mv.clientY - curRect.top;
    const left = Math.min(startX, curX);
    const top = Math.min(startY, curY);
    const width = Math.abs(curX - startX);
    const height = Math.abs(curY - startY);

    if (marqueeBox) {
      marqueeBox.hidden = false;
      marqueeBox.style.left = `${left}px`;
      marqueeBox.style.top = `${top}px`;
      marqueeBox.style.width = `${width}px`;
      marqueeBox.style.height = `${height}px`;
    }

    // Hit-test kotak blok terhadap SEMUA klip (Teks, Panel, Audio) yang track-nya tidak dikunci
    const boxL = curRect.left + left;
    const boxR = boxL + width;
    const boxT = curRect.top + top;
    const boxB = boxT + height;
    hitTextIds = [];
    hitImageIds = [];
    hitAudioIds = [];

    timelineCanvas.querySelectorAll(".tl-clip").forEach(el => {
      const cType = el.dataset.type;
      const lane = el.closest(".track-lane");
      const laneIdx = lane && lane.dataset.trackIndex !== undefined ? Number(lane.dataset.trackIndex) : 0;
      const isLocked =
        (cType === "text" && Boolean(lockedTracks.text[laneIdx])) ||
        (cType === "image" && Boolean(lockedTracks.image[laneIdx])) ||
        (cType === "audio" && Boolean(lockedTracks.audio[laneIdx]));
      if (isLocked) return;

      const r = el.getBoundingClientRect();
      const overlaps = r.right >= boxL && r.left <= boxR && r.bottom >= boxT && r.top <= boxB;
      el.classList.toggle("multi-selected", overlaps);
      el.classList.toggle("selected", overlaps);
      if (overlaps && el.dataset.id) {
        if (cType === "text") hitTextIds.push(el.dataset.id);
        else if (cType === "image") hitImageIds.push(el.dataset.id);
        else if (cType === "audio") hitAudioIds.push(el.dataset.id);
      }
    });
  };

  const onUp = upEv => {
    window.removeEventListener("mousemove", updateMarquee);
    window.removeEventListener("mouseup", onUp);
    if (marqueeBox) marqueeBox.hidden = true;

    if (!isMarquee) {
      // Klik biasa di ruang kosong -> loncatin playhead & lepas blok
      const r = timelineRuler.getBoundingClientRect();
      const t = Math.max(0, (upEv.clientX - r.left) / pxPerSec);
      currentTime = Number(t.toFixed(2));
      clearAllMultiSelection();
      updatePlayheadUI();
      renderTimeline();
      renderPreview();
      return;
    }
    const totalHit = hitTextIds.length + hitImageIds.length + hitAudioIds.length;
    if (totalHit > 0) {
      setMultiClipSelection({ textIds: hitTextIds, imageIds: hitImageIds, audioIds: hitAudioIds });
      if (totalHit > 1) {
        const parts = [];
        if (hitImageIds.length) parts.push(`${hitImageIds.length} panel`);
        if (hitAudioIds.length) parts.push(`${hitAudioIds.length} audio`);
        if (hitTextIds.length) parts.push(`${hitTextIds.length} teks`);
        showToast(`${parts.join(" + ")} diblok! Bisa geser bareng, edit filter, atau tekan Delete.`);
      }
    } else {
      clearAllMultiSelection();
      renderTimeline();
    }
  };

  window.addEventListener("mousemove", updateMarquee);
  window.addEventListener("mouseup", onUp);
});

timelineRuler.addEventListener("mousedown", e => {
  startPlayheadScrub(e);
});
if (playhead) {
  playhead.addEventListener("mousedown", e => {
    e.stopPropagation();
    e.preventDefault();
    startPlayheadScrub(e);
  });
}
if (playheadGrab) {
  playheadGrab.addEventListener("mousedown", e => {
    e.stopPropagation();
    e.preventDefault();
    startPlayheadScrub(e);
  });
}

function setTimelineZoom(nextPx, anchorClientX = null) {
  const clamped = Math.max(10, Math.min(300, Math.round(nextPx)));
  if (clamped === pxPerSec) return;
  let anchorSec = null;
  let offsetInView = 0;
  if (anchorClientX !== null) {
    const rect = timelineScroll.getBoundingClientRect();
    offsetInView = anchorClientX - rect.left;
    anchorSec = (timelineScroll.scrollLeft + offsetInView) / pxPerSec;
  }
  pxPerSec = clamped;
  tlZoomSlider.value = String(clamped);
  renderTimeline();
  if (anchorSec !== null) {
    timelineScroll.scrollLeft = Math.max(0, anchorSec * pxPerSec - offsetInView);
  }
}

tlZoomSlider.addEventListener("input", () => {
  setTimelineZoom(Number(tlZoomSlider.value));
});

// v4.9.4: Scroll biasa = atas/bawah track; Shift + Scroll = kiri/kanan; Ctrl + Scroll = Zoom!
document.getElementById("timelineArea").addEventListener("wheel", e => {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    setTimelineZoom(pxPerSec * factor, e.clientX);
  } else if (e.shiftKey) {
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    timelineScroll.scrollLeft += delta;
  }
}, { passive: false });

// v4.9: Middle-Click Drag (tahan klik tengah) untuk geser/pan Timeline bebas
timelineScroll.addEventListener("mousedown", e => {
  if (e.button !== 1) return;
  e.preventDefault();
  const startX = e.clientX;
  const startScroll = timelineScroll.scrollLeft;
  timelineScroll.style.cursor = "grabbing";
  const onMove = mv => {
    timelineScroll.scrollLeft = Math.max(0, startScroll - (mv.clientX - startX));
  };
  const onUp = () => {
    timelineScroll.style.cursor = "";
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
});

// v4.9: Tombol Fit Timeline
const tlFitBtn = document.getElementById("tlFitBtn");
if (tlFitBtn) {
  tlFitBtn.addEventListener("click", () => {
    const dur = Math.max(5, getTotalDuration());
    const availW = Math.max(200, timelineScroll.clientWidth - 40);
    setTimelineZoom(availW / dur);
    timelineScroll.scrollLeft = 0;
  });
}

// --- Live Preview, Direct Drag/Scale & Smart Boundary Guides ---
let previewGuides = { vLines: [], hLines: [] };
let memberGuides = { vLines: [], hLines: [] };

function clampAndSnapMemberOverlay(cfg, rawCx, rawCy, W, H, disableSnap = false) {
  const s = W <= H ? (W / 1080) : Math.min(W / 1080, H / 1920);
  const margin = 38 * s; // 38px breathing margin di skala 1080x1920
  const b = window.YoraOutroEngine.getShortsOverlayBounds(cfg, W, H);
  const halfW = b.w / 2;
  const halfH = b.h / 2;
  const tol = 18 * s;
  const vLines = [];
  const hLines = [];

  let cx = rawCx;
  let cy = rawCy;

  // Horizontal X: bila pita full-width selebar layar, kunci di tengah agar tidak keluar frame
  const isFullW = b.w >= W - margin * 2 - 2;
  if (isFullW) {
    cx = W / 2;
  } else {
    if (!disableSnap) {
      const xSnaps = [
        { target: W / 2, guide: W / 2 },
        { target: margin + halfW, guide: margin },
        { target: W - margin - halfW, guide: W - margin }
      ];
      if (W < H) {
        xSnaps.push({ target: W * 0.85 - halfW, guide: W * 0.85 });
      }
      let best = null;
      for (const sn of xSnaps) {
        const d = Math.abs(cx - sn.target);
        if (d <= tol && (!best || d < best.d)) best = { d, ...sn };
      }
      if (best) {
        cx = best.target;
        vLines.push(best.guide);
      }
    }
    cx = Math.max(margin + halfW, Math.min(W - margin - halfW, cx));
  }

  // Vertical Y: selalu jaga jarak tepi atas & bawah + snap tengah / margin / Shorts Safe Zone
  if (!disableSnap) {
    const ySnaps = [
      { target: H / 2, guide: H / 2 },
      { target: margin + halfH, guide: margin },
      { target: H - margin - halfH, guide: H - margin }
    ];
    if (W < H) {
      ySnaps.push({ target: H * 0.08 + halfH, guide: H * 0.08 });
      ySnaps.push({ target: H * 0.80 - halfH, guide: H * 0.80 });
    }
    let best = null;
    for (const sn of ySnaps) {
      const d = Math.abs(cy - sn.target);
      if (d <= tol && (!best || d < best.d)) best = { d, ...sn };
    }
    if (best) {
      cy = best.target;
      hLines.push(best.guide);
    }
  }
  cy = Math.max(margin + halfH, Math.min(H - margin - halfH, cy));

  return {
    xPct: Number(((cx / W) * 100).toFixed(2)),
    yPct: Number(((cy / H) * 100).toFixed(2)),
    vLines,
    hLines
  };
}

function getSelectedImageBox() {
  if (!selected || selected.type !== "image") return null;
  const clip = getSelectedClip();
  if (!clip || isSpecialImageClip(clip) || currentTime < clip.start || currentTime >= clip.start + clip.duration) return null;
  const img = (clip.mediaType === "video" ? imageCache.get(getVideoCacheKey(clip)) : null) || imageCache.get(clip.url);
  const dim = getMediaDims(img);
  if (!dim.ready) return null;
  const localT = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
  const tr = window.YoraCurves.interpolateClipTransform(clip, localT);
  const cp = clip.crop;
  const srcW = (cp && cp.w > 0.01) ? dim.w * cp.w : dim.w;
  const srcH = (cp && cp.h > 0.01) ? dim.h * cp.h : dim.h;
  const fitScale = Math.min(project.width / srcW, project.height / srcH);
  const baseW = srcW * fitScale;
  const baseH = srcH * fitScale;
  const w = baseW * (tr.scaleX / 100);
  const h = baseH * (tr.scaleY / 100);
  const cx = project.width / 2 + tr.posX;
  const cy = project.height / 2 + tr.posY;
  return { clip, tr, baseW, baseH, w, h, cx, cy, left: cx - w / 2, top: cy - h / 2, right: cx + w / 2, bottom: cy + h / 2 };
}

function getSelectedTextBox() {
  if (!selected || selected.type !== "text") return null;
  const clip = getSelectedClip();
  if (!clip || currentTime < clip.start || currentTime >= clip.start + clip.duration) return null;
  const cx = project.width / 2 + (clip.posX || 0);
  const cy = project.height / 2 + (clip.posY ?? Math.round(project.height * 0.28));
  const lines = String(clip.text || "Teks").split("\n").length;
  const h = Math.max(80, lines * (clip.fontSize || 64) * 1.35);
  const w = project.width * 0.84;
  return { clip, cx, cy, w, h, left: cx - w / 2, top: cy - h / 2, right: cx + w / 2, bottom: cy + h / 2 };
}

function getPreviewViewportMetrics() {
  const ovRect = previewOverlay.getBoundingClientRect();
  const cvRect = previewCanvas.getBoundingClientRect();
  return {
    ovW: ovRect.width,
    ovH: ovRect.height,
    offX: cvRect.left - ovRect.left,
    offY: cvRect.top - ovRect.top,
    scaleX: cvRect.width / project.width,
    scaleY: cvRect.height / project.height,
    cvW: cvRect.width,
    cvH: cvRect.height
  };
}

function drawPreviewOverlay() {
  const m = getPreviewViewportMetrics();
  if (m.ovW <= 0 || m.ovH <= 0) return;
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.round(m.ovW * dpr);
  const targetH = Math.round(m.ovH * dpr);
  if (previewOverlay.width !== targetW || previewOverlay.height !== targetH) {
    previewOverlay.width = targetW;
    previewOverlay.height = targetH;
  }
  ovCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ovCtx.clearRect(0, 0, m.ovW, m.ovH);

  const toX = vx => m.offX + vx * m.scaleX;
  const toY = vy => m.offY + vy * m.scaleY;

  // Overlay Safe Zone YouTube Shorts (HANYA di #previewOverlay saat edit, tidak ikut ke-render di export MP4)
  if (showSafeZone && project.width < project.height && m.cvW > 40 && m.cvH > 40) {
    ovCtx.save();
    ovCtx.strokeStyle = "rgba(98, 196, 245, 0.52)";
    ovCtx.fillStyle = "rgba(18, 20, 24, 0.24)";
    ovCtx.lineWidth = 1;
    ovCtx.setLineDash([5, 4]);

    const topH = m.cvH * 0.08;
    const botH = m.cvH * 0.20;
    const rightW = m.cvW * 0.15;
    const rightTop = m.cvH * 0.42;
    const rightBot = m.cvH * 0.80;

    // Area atas (header Shorts)
    ovCtx.fillRect(m.offX, m.offY, m.cvW, topH);
    ovCtx.beginPath();
    ovCtx.moveTo(m.offX, m.offY + topH);
    ovCtx.lineTo(m.offX + m.cvW, m.offY + topH);
    ovCtx.stroke();

    // Area tombol kanan (Like / Comment / Share / Remix)
    ovCtx.fillRect(m.offX + m.cvW - rightW, m.offY + rightTop, rightW, rightBot - rightTop);
    ovCtx.strokeRect(m.offX + m.cvW - rightW, m.offY + rightTop, rightW, rightBot - rightTop);

    // Area bawah (Nama Channel / Judul / Audio)
    ovCtx.fillRect(m.offX, m.offY + m.cvH - botH, m.cvW, botH);
    ovCtx.beginPath();
    ovCtx.moveTo(m.offX, m.offY + m.cvH - botH);
    ovCtx.lineTo(m.offX + m.cvW, m.offY + m.cvH - botH);
    ovCtx.stroke();

    ovCtx.setLineDash([]);
    ovCtx.font = "600 10px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ovCtx.fillStyle = "rgba(229, 232, 238, 0.72)";
    ovCtx.textAlign = "left";
    ovCtx.textBaseline = "middle";
    ovCtx.fillText("Area Aman Atas", m.offX + 8, m.offY + topH / 2);
    ovCtx.fillText("Area Judul & Caption Shorts", m.offX + 8, m.offY + m.cvH - botH / 2);
    ovCtx.textAlign = "center";
    ovCtx.fillText("UI", m.offX + m.cvW - rightW / 2, m.offY + (rightTop + rightBot) / 2);
    ovCtx.restore();
  }

  if (isPlaying) return;

  // Panduan YouTube End Screen (HANYA di #previewOverlay saat edit, tidak pernah ikut ke-render MP4)
  if (window.YoraOutroEngine) {
    const activeOutro = project.imageClips
      .filter(c => c.mediaType === "outro" && currentTime >= c.start - 0.0005 && currentTime < c.start + c.duration - 0.0005)
      .sort((a, b) => (b.trackIndex ?? 0) - (a.trackIndex ?? 0))[0];
    if (activeOutro && activeOutro.outroConfig?.guide && activeOutro.outroConfig.guide !== "off") {
      ovCtx.save();
      ovCtx.translate(m.offX, m.offY);
      ovCtx.scale(m.scaleX, m.scaleY);
      window.YoraOutroEngine.drawEndScreenGuide(ovCtx, project.width, project.height, activeOutro.outroConfig.guide);
      ovCtx.restore();
    }

    // Kotak seleksi Member Overlay 9:16 (bisa di-drag langsung di preview!)
    const selClip = getSelectedClip();
    if (selClip && selClip.mediaType === "member_overlay" && currentTime >= selClip.start && currentTime < selClip.start + selClip.duration) {
      const b = window.YoraOutroEngine.getShortsOverlayBounds(selClip.outroConfig || {}, project.width, project.height);
      ovCtx.save();
      ovCtx.strokeStyle = "#62C4F5";
      ovCtx.lineWidth = 1.6;
      ovCtx.setLineDash([7, 5]);
      ovCtx.strokeRect(toX(b.x) - 3, toY(b.y) - 3, b.w * m.scaleX + 6, b.h * m.scaleY + 6);
      ovCtx.restore();
    }
  }

  // Garis bantu snap magnetik Member Overlay (#62C4F5)
  if (memberGuides.vLines.length > 0 || memberGuides.hLines.length > 0) {
    ovCtx.save();
    ovCtx.strokeStyle = "#62C4F5";
    ovCtx.lineWidth = 1.4;
    ovCtx.setLineDash([5, 4]);
    for (const vx of memberGuides.vLines) {
      const px = toX(vx);
      ovCtx.beginPath(); ovCtx.moveTo(px, m.offY); ovCtx.lineTo(px, m.offY + m.cvH); ovCtx.stroke();
    }
    for (const hy of memberGuides.hLines) {
      const py = toY(hy);
      ovCtx.beginPath(); ovCtx.moveTo(m.offX, py); ovCtx.lineTo(m.offX + m.cvW, py); ovCtx.stroke();
    }
    ovCtx.restore();
  }

  // Garis bantu snap magnetik (tengah & 4 pinggir batas layar)
  ovCtx.save();
  ovCtx.strokeStyle = "#22d3ee";
  ovCtx.lineWidth = 1.5;
  ovCtx.setLineDash([6, 4]);
  for (const vx of previewGuides.vLines) {
    const px = toX(vx);
    ovCtx.beginPath(); ovCtx.moveTo(px, m.offY); ovCtx.lineTo(px, m.offY + m.cvH); ovCtx.stroke();
  }
  for (const hy of previewGuides.hLines) {
    const py = toY(hy);
    ovCtx.beginPath(); ovCtx.moveTo(m.offX, py); ovCtx.lineTo(m.offX + m.cvW, py); ovCtx.stroke();
  }
  ovCtx.restore();

  const imgBox = getSelectedImageBox();
  if (imgBox) {
    const g = getImageOverlayGeometry(imgBox, m);

    ovCtx.save();
    ovCtx.strokeStyle = "#22d3ee";
    ovCtx.lineWidth = 1.8;
    ovCtx.beginPath();
    ovCtx.moveTo(g.tl.x, g.tl.y);
    ovCtx.lineTo(g.tr.x, g.tr.y);
    ovCtx.lineTo(g.br.x, g.br.y);
    ovCtx.lineTo(g.bl.x, g.bl.y);
    ovCtx.closePath();
    ovCtx.stroke();

    // 4 titik putih sudut tetap tampil utuh & ikut berputar
    for (const cn of [g.tl, g.tr, g.bl, g.br]) {
      ovCtx.fillStyle = "#ffffff";
      ovCtx.beginPath();
      ovCtx.arc(cn.x, cn.y, 6.5, 0, Math.PI * 2);
      ovCtx.fill();
      ovCtx.strokeStyle = "#06b6d4";
      ovCtx.lineWidth = 2;
      ovCtx.stroke();
    }

    // Handle Putar di tengah atas garis biru (di antara 2 titik putih atas)
    ovCtx.save();
    ovCtx.fillStyle = activeRotateDrag ? "#06b6d4" : "#0f172a";
    ovCtx.beginPath();
    ovCtx.arc(g.rot.x, g.rot.y, 10.5, 0, Math.PI * 2);
    ovCtx.fill();
    ovCtx.strokeStyle = "#22d3ee";
    ovCtx.lineWidth = 2;
    ovCtx.stroke();
    ovCtx.fillStyle = activeRotateDrag ? "#041e26" : "#ffffff";
    ovCtx.font = "bold 13px sans-serif";
    ovCtx.textAlign = "center";
    ovCtx.textBaseline = "middle";
    ovCtx.fillText("↻", g.rot.x, g.rot.y + 0.5);
    if (activeRotateDrag) {
      const degTxt = `${Math.round((imgBox.tr.rotate || 0) * 10) / 10}°`;
      ovCtx.font = "bold 11.5px sans-serif";
      const tw = ovCtx.measureText(degTxt).width + 12;
      const bx = g.rot.x - tw / 2;
      const by = g.rot.y + 16;
      ovCtx.fillStyle = "rgba(15, 23, 42, 0.92)";
      ovCtx.strokeStyle = "#22d3ee";
      ovCtx.lineWidth = 1.2;
      ovCtx.beginPath();
      ovCtx.roundRect(bx, by, tw, 20, 6);
      ovCtx.fill();
      ovCtx.stroke();
      ovCtx.fillStyle = "#e0f2fe";
      ovCtx.fillText(degTxt, g.rot.x, by + 10.5);
    }
    ovCtx.restore();
    // Gambar kotak tipis penanda area sensor (bisa langsung di-drag di Preview!)
    const censors = imgBox.clip.censors || [];
    for (const cs of censors) {
      if (cs.locked) continue;
      const cCenterX = toX(imgBox.cx + (cs.rx || 0) * imgBox.w);
      const cCenterY = toY(imgBox.cy + (cs.ry || 0) * imgBox.h);
      const cW = (cs.rw || 0.28) * imgBox.w * m.scaleX;
      const cH = (cs.rh || 0.18) * imgBox.h * m.scaleY;
      ovCtx.save();
      ovCtx.strokeStyle = "#f59e0b";
      ovCtx.lineWidth = 1.6;
      ovCtx.setLineDash([4, 3]);
      ovCtx.strokeRect(cCenterX - cW / 2, cCenterY - cH / 2, cW, cH);
      ovCtx.restore();
    }

    ovCtx.restore();
    return;
  }

  const txtBox = getSelectedTextBox();
  if (txtBox) {
    const x1 = toX(txtBox.left);
    const y1 = toY(txtBox.top);
    const x2 = toX(txtBox.right);
    const y2 = toY(txtBox.bottom);
    ovCtx.save();
    ovCtx.strokeStyle = "#a855f7";
    ovCtx.lineWidth = 1.8;
    ovCtx.setLineDash([6, 4]);
    ovCtx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ovCtx.restore();
  }
}

function renderPreview() {
  applyPreviewCanvasSize();
  if (!isExporting) syncVideosForPreview(currentTime, isPlaying);
  try {
    ctx.save();
    ctx.setTransform(previewScale, 0, 0, previewScale, 0, 0);
    window.YoraRenderer.renderFrame(ctx, project, imageCache, currentTime);
    ctx.restore();
  } catch (err) {
    console.error("[renderFrame]", err);
  }
  try {
    if (!isPlaying) drawPreviewOverlay();
  } catch (err) {
    console.error("[drawPreviewOverlay]", err);
  }
  updatePlayheadUI();
}

let previewZoomLevel = 1;
function setPreviewZoom(nextZ) {
  const z = Math.max(0.35, Math.min(2.0, Math.round(nextZ * 20) / 20));
  previewZoomLevel = z;
  previewCanvas.style.transform = Math.abs(z - 1) < 0.005 ? "" : `scale(${z})`;

  // Sinkronkan dropdown Preview Zoom (pakai opsi preset atau custom sementara)
  const presets = ["1", "0.8", "0.65", "0.5"];
  const match = presets.find(p => Math.abs(parseFloat(p) - z) < 0.015);
  let customOpt = previewZoomSelect.querySelector('option[data-custom="1"]');
  if (match) {
    if (customOpt) customOpt.remove();
    previewZoomSelect.value = match;
  } else {
    if (!customOpt) {
      customOpt = document.createElement("option");
      customOpt.dataset.custom = "1";
      previewZoomSelect.appendChild(customOpt);
    }
    customOpt.value = String(z);
    customOpt.textContent = `${Math.round(z * 100)}%`;
    previewZoomSelect.value = String(z);
  }
  requestAnimationFrame(drawPreviewOverlay);
  setTimeout(drawPreviewOverlay, 140);
}

previewZoomSelect.addEventListener("change", () => {
  setPreviewZoom(parseFloat(previewZoomSelect.value) || 1);
});

// Ctrl + Scroll di area Preview = zoom preview saja (bukan zoom seluruh halaman browser!)
if (previewStage) {
  previewStage.addEventListener("wheel", e => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.1 : -0.1;
      setPreviewZoom(previewZoomLevel + step);
    }
  }, { passive: false });
}

function clientToCanvasCoords(e) {
  const rect = previewCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * project.width,
    y: ((e.clientY - rect.top) / rect.height) * project.height
  };
}

let activeRotateDrag = false;

function getImageOverlayGeometry(box, m) {
  const cx = m.offX + box.cx * m.scaleX;
  const cy = m.offY + box.cy * m.scaleY;
  const hw = (box.w / 2) * m.scaleX;
  const hh = (box.h / 2) * m.scaleY;
  const rad = ((box.tr.rotate || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotPt = (dx, dy) => ({
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos
  });
  return {
    cx, cy, rad,
    tl: rotPt(-hw, -hh),
    tr: rotPt(hw, -hh),
    br: rotPt(hw, hh),
    bl: rotPt(-hw, hh),
    rot: rotPt(0, -hh)
  };
}

function isPointInImageBox(pt, box) {
  const rad = -((box.tr.rotate || 0) * Math.PI) / 180;
  const dx = pt.x - box.cx;
  const dy = pt.y - box.cy;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  return Math.abs(lx) <= box.w / 2 && Math.abs(ly) <= box.h / 2;
}

function hitTestImageCorner(e, box) {
  const ovRect = previewOverlay.getBoundingClientRect();
  const mx = e.clientX - ovRect.left;
  const my = e.clientY - ovRect.top;
  const m = getPreviewViewportMetrics();
  const g = getImageOverlayGeometry(box, m);
  if (Math.hypot(mx - g.rot.x, my - g.rot.y) <= 15) return "rotate";
  const corners = [
    { name: "tl", x: g.tl.x, y: g.tl.y },
    { name: "tr", x: g.tr.x, y: g.tr.y },
    { name: "bl", x: g.bl.x, y: g.bl.y },
    { name: "br", x: g.br.x, y: g.br.y }
  ];
  for (const cn of corners) {
    if (Math.hypot(mx - cn.x, my - cn.y) <= 13) return cn.name;
  }
  return null;
}

previewOverlay.addEventListener("dblclick", e => {
  if (isPlaying) return;
  const imgBox = getSelectedImageBox();
  if (imgBox && hitTestImageCorner(e, imgBox) === "rotate") {
    pushUndo();
    updateImageTransform({ rotate: 0 });
    syncInspector();
    showToast("Rotasi direset ke 0°");
  }
});

previewOverlay.addEventListener("mousemove", e => {
  if (isPlaying) { previewOverlay.style.cursor = "default"; return; }
  if (activeRotateDrag) { previewOverlay.style.cursor = "grabbing"; return; }
  const pt = clientToCanvasCoords(e);
  if (window.YoraOutroEngine) {
    const activeMember = project.imageClips
      .filter(c => c.mediaType === "member_overlay" && !lockedTracks.image[c.trackIndex ?? 0] && currentTime >= c.start && currentTime < c.start + c.duration)
      .sort((a, b) => (b.trackIndex ?? 0) - (a.trackIndex ?? 0))[0];
    if (activeMember) {
      const b = window.YoraOutroEngine.getShortsOverlayBounds(activeMember.outroConfig || {}, project.width, project.height);
      if (pt.x >= b.x - 10 && pt.x <= b.x + b.w + 10 && pt.y >= b.y - 10 && pt.y <= b.y + b.h + 10) {
        previewOverlay.style.cursor = "move";
        return;
      }
    }
  }
  const imgBox = getSelectedImageBox();
  if (imgBox) {
    const corner = hitTestImageCorner(e, imgBox);
    if (corner === "rotate") { previewOverlay.style.cursor = "grab"; return; }
    if (corner === "tl" || corner === "br") { previewOverlay.style.cursor = "nwse-resize"; return; }
    if (corner === "tr" || corner === "bl") { previewOverlay.style.cursor = "nesw-resize"; return; }
    if (isPointInImageBox(pt, imgBox)) {
      previewOverlay.style.cursor = "move"; return;
    }
  }
  const txtBox = getSelectedTextBox();
  if (txtBox && pt.x >= txtBox.left && pt.x <= txtBox.right && pt.y >= txtBox.top && pt.y <= txtBox.bottom) {
    previewOverlay.style.cursor = "move"; return;
  }
  previewOverlay.style.cursor = "default";
});

previewOverlay.addEventListener("mousedown", e => {
  if (isPlaying) return;
  const pt = clientToCanvasCoords(e);

  // Drag langsung posisi Member Overlay 9:16 di atas Preview utama
  if (window.YoraOutroEngine) {
    const activeMembers = project.imageClips
      .filter(c => c.mediaType === "member_overlay" && !lockedTracks.image[c.trackIndex ?? 0] && currentTime >= c.start && currentTime < c.start + c.duration)
      .sort((a, b) => (b.trackIndex ?? 0) - (a.trackIndex ?? 0));
    for (const mc of activeMembers) {
      const b = window.YoraOutroEngine.getShortsOverlayBounds(mc.outroConfig || {}, project.width, project.height);
      if (pt.x >= b.x - 10 && pt.x <= b.x + b.w + 10 && pt.y >= b.y - 10 && pt.y <= b.y + b.h + 10) {
        e.preventDefault();
        if (!mc.outroConfig || typeof mc.outroConfig !== "object") {
          mc.outroConfig = window.YoraOutroEngine.sanitizeConfig({}, "short");
        }
        selectClip("image", mc.id, true);
        const beforeDrag = captureSnapshot();
        const startPt = pt;
        const origX = Number(mc.outroConfig.shortsX ?? 50);
        const origY = Number(mc.outroConfig.shortsY ?? 70);
        const qX = document.getElementById("outroQuickXSlider");
        const qXV = document.getElementById("outroQuickXVal");
        const qY = document.getElementById("outroQuickYSlider");
        const qYV = document.getElementById("outroQuickYVal");
        const onMove = mv => {
          const cur = clientToCanvasCoords(mv);
          const rawCx = (origX / 100) * project.width + (cur.x - startPt.x);
          const rawCy = (origY / 100) * project.height + (cur.y - startPt.y);
          const res = clampAndSnapMemberOverlay(mc.outroConfig, rawCx, rawCy, project.width, project.height, Boolean(mv.altKey));
          mc.outroConfig.shortsX = res.xPct;
          mc.outroConfig.shortsY = res.yPct;
          memberGuides = { vLines: res.vLines, hLines: res.hLines };
          if (qX) qX.value = res.xPct;
          if (qXV) qXV.textContent = `${Math.round(res.xPct * 10) / 10}%`;
          if (qY) qY.value = res.yPct;
          if (qYV) qYV.textContent = `${Math.round(res.yPct * 10) / 10}%`;
          renderPreview();
        };
        const onUp = () => {
          memberGuides = { vLines: [], hLines: [] };
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
          renderPreview();
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return;
      }
    }
  }

  let imgBox = getSelectedImageBox();
  const hitCornerAlready = imgBox && hitTestImageCorner(e, imgBox);
  if (!hitCornerAlready) {
    // Cari panel paling atas (trackIndex terbesar) yang disentuh klik mouse
    const activeImgs = project.imageClips
      .filter(c => !lockedTracks.image[c.trackIndex ?? 0] && currentTime >= c.start && currentTime < c.start + c.duration)
      .sort((a, b) => (b.trackIndex ?? 0) - (a.trackIndex ?? 0));
    if (activeImgs.length > 0 && (!selected || selected.type !== "text")) {
      let picked = null;
      for (const cand of activeImgs) {
        if (isSpecialImageClip(cand)) continue;
        const img = cand.mediaType === "video"
          ? (imageCache.get(getVideoCacheKey(cand)) || imageCache.get(cand.url))
          : imageCache.get(cand.url);
        const dim = getMediaDims(img);
        if (!dim.w || !dim.h) continue;
        const lt = Math.max(0, Math.min(cand.duration, currentTime - cand.start));
        const tr = window.YoraCurves.interpolateClipTransform(cand, lt);
        const cp = cand.crop;
        const sw = (cp && cp.w > 0.01) ? dim.w * cp.w : dim.w;
        const sh = (cp && cp.h > 0.01) ? dim.h * cp.h : dim.h;
        const fs = Math.min(project.width / sw, project.height / sh);
        const w = sw * fs * (tr.scaleX / 100);
        const h = sh * fs * (tr.scaleY / 100);
        const cx = project.width / 2 + tr.posX;
        const cy = project.height / 2 + tr.posY;
        if (pt.x >= cx - w / 2 && pt.x <= cx + w / 2 && pt.y >= cy - h / 2 && pt.y <= cy + h / 2) {
          picked = cand;
          break;
        }
      }
      if (picked && (!selected || selected.id !== picked.id)) {
        selectClip("image", picked.id);
        imgBox = getSelectedImageBox();
      }
    }
  }

  if (imgBox) {
    // Cek dulu apakah klik kena salah satu area Sensor (Awan/Blur) di panel ini
    const censors = imgBox.clip.censors || [];
    for (let i = censors.length - 1; i >= 0; i--) {
      const cs = censors[i];
      if (cs.locked) continue;
      const cx = imgBox.cx + (cs.rx || 0) * imgBox.w;
      const cy = imgBox.cy + (cs.ry || 0) * imgBox.h;
      const cw = (cs.rw || 0.28) * imgBox.w;
      const ch = (cs.rh || 0.18) * imgBox.h;
      if (pt.x >= cx - cw / 2 && pt.x <= cx + cw / 2 && pt.y >= cy - ch / 2 && pt.y <= cy + ch / 2) {
        e.preventDefault();
        const beforeDrag = captureSnapshot();
        const startPt = pt;
        const origRx = cs.rx || 0;
        const origRy = cs.ry || 0;
        let dragRaf = 0;
        const onMove = mv => {
          const cur = clientToCanvasCoords(mv);
          cs.rx = Number((origRx + (cur.x - startPt.x) / Math.max(1, imgBox.w)).toFixed(4));
          cs.ry = Number((origRy + (cur.y - startPt.y) / Math.max(1, imgBox.h)).toFixed(4));
          if (!dragRaf) {
            dragRaf = requestAnimationFrame(() => {
              dragRaf = 0;
              renderPreview();
            });
          }
        };
        const onUp = () => {
          if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return;
      }
    }

    const corner = hitTestImageCorner(e, imgBox);
    const inside = isPointInImageBox(pt, imgBox);
    if (corner || inside) {
      e.preventDefault();
      const beforeDrag = captureSnapshot();
      const startPt = pt;
      const origPosX = imgBox.tr.posX;
      const origPosY = imgBox.tr.posY;
      const origScaleX = imgBox.tr.scaleX;
      const origScaleY = imgBox.tr.scaleY;
      const origRotate = imgBox.tr.rotate || 0;
      const startAngle = Math.atan2(startPt.y - imgBox.cy, startPt.x - imgBox.cx);
      const startDist = Math.max(20, Math.hypot(startPt.x - imgBox.cx, startPt.y - imgBox.cy));
      const snapPx = Math.max(18, project.width * 0.02);
      if (corner === "rotate") {
        activeRotateDrag = true;
        previewOverlay.style.cursor = "grabbing";
        drawPreviewOverlay();
      }

      const onMove = mv => {
        const cur = clientToCanvasCoords(mv);
        previewGuides = { vLines: [], hLines: [] };

        if (corner === "rotate") {
          const curAngle = Math.atan2(cur.y - imgBox.cy, cur.x - imgBox.cx);
          let deg = origRotate + ((curAngle - startAngle) * 180) / Math.PI;
          while (deg > 180) deg -= 360;
          while (deg < -180) deg += 360;
          if (mv.shiftKey) {
            deg = Math.round(deg / 15) * 15;
          } else if (!mv.altKey) {
            for (const snapDeg of [-180, -135, -90, -45, 0, 45, 90, 135, 180]) {
              if (Math.abs(deg - snapDeg) <= 3.5) { deg = snapDeg; break; }
            }
          }
          if (deg === -180) deg = 180;
          const rounded = Math.round(deg * 2) / 2;
          updateImageTransform({ rotate: rounded });
          syncInspector();
        } else if (corner) {
          const curDist = Math.max(10, Math.hypot(cur.x - imgBox.cx, cur.y - imgBox.cy));
          const ratio = curDist / startDist;
          let nextScaleX = Math.max(15, Math.min(400, origScaleX * ratio));
          let nextScaleY = Math.max(15, Math.min(400, origScaleY * ratio));

          if (!mv.altKey) {
            const fitWScale = (project.width / imgBox.baseW) * 100;
            const fitHScale = (project.height / imgBox.baseH) * 100;
            const tolPct = 3.5;
            if (Math.abs(nextScaleX - fitWScale) <= tolPct) {
              nextScaleX = fitWScale;
              if (imgBox.clip.uniformScale !== false) nextScaleY = fitWScale;
              previewGuides.vLines.push(0, project.width);
            } else if (Math.abs(nextScaleY - fitHScale) <= tolPct) {
              nextScaleY = fitHScale;
              if (imgBox.clip.uniformScale !== false) nextScaleX = fitHScale;
              previewGuides.hLines.push(0, project.height);
            } else if (Math.abs(nextScaleX - 100) <= 2.5) {
              nextScaleX = 100;
              if (imgBox.clip.uniformScale !== false) nextScaleY = 100;
            }
          }
          updateImageTransform({ scaleX: Math.round(nextScaleX), scaleY: Math.round(nextScaleY) });
          syncInspector();
        } else {
          let nextX = origPosX + (cur.x - startPt.x);
          let nextY = origPosY + (cur.y - startPt.y);

          if (!mv.altKey) {
            const halfW = imgBox.w / 2;
            const halfH = imgBox.h / 2;
            const cx = project.width / 2 + nextX;
            const cy = project.height / 2 + nextY;

            if (Math.abs(nextX) <= snapPx) {
              nextX = 0; previewGuides.vLines.push(project.width / 2);
            } else if (Math.abs((cx - halfW) - 0) <= snapPx) {
              nextX = halfW - project.width / 2; previewGuides.vLines.push(0);
            } else if (Math.abs((cx + halfW) - project.width) <= snapPx) {
              nextX = project.width / 2 - halfW; previewGuides.vLines.push(project.width);
            }

            if (Math.abs(nextY) <= snapPx) {
              nextY = 0; previewGuides.hLines.push(project.height / 2);
            } else if (Math.abs((cy - halfH) - 0) <= snapPx) {
              nextY = halfH - project.height / 2; previewGuides.hLines.push(0);
            } else if (Math.abs((cy + halfH) - project.height) <= snapPx) {
              nextY = project.height / 2 - halfH; previewGuides.hLines.push(project.height);
            }
          }
          updateImageTransform({ posX: Math.round(nextX), posY: Math.round(nextY) });
          syncInspector();
        }
      };

      const onUp = () => {
        activeRotateDrag = false;
        previewOverlay.style.cursor = "default";
        previewGuides = { vLines: [], hLines: [] };
        if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
        syncInspector();
        renderTimeline();
        renderPreview();
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      return;
    }
  }

  const txtBox = getSelectedTextBox();
  if (txtBox && pt.x >= txtBox.left && pt.x <= txtBox.right && pt.y >= txtBox.top && pt.y <= txtBox.bottom) {
    e.preventDefault();
    const beforeDrag = captureSnapshot();
    const startPt = pt;
    const origX = txtBox.clip.posX || 0;
    const origY = txtBox.clip.posY ?? Math.round(project.height * 0.28);
    const snapPx = Math.max(18, project.width * 0.02);

    const onMove = mv => {
      const cur = clientToCanvasCoords(mv);
      previewGuides = { vLines: [], hLines: [] };
      let nextX = origX + (cur.x - startPt.x);
      let nextY = origY + (cur.y - startPt.y);
      if (!mv.altKey) {
        if (Math.abs(nextX) <= snapPx) { nextX = 0; previewGuides.vLines.push(project.width / 2); }
        if (Math.abs(nextY) <= snapPx) { nextY = 0; previewGuides.hLines.push(project.height / 2); }
      }
      const rx = Math.round(nextX);
      const ry = Math.round(nextY);
      const batchTxts = selectedTextIds.size > 1 ? getSelectedTextClips() : [txtBox.clip];
      for (const tc of batchTxts) {
        tc.posX = rx;
        tc.posY = ry;
      }
      syncInspector();
      renderPreview();
    };
    const onUp = () => {
      previewGuides = { vLines: [], hLines: [] };
      if (captureSnapshot() !== beforeDrag) pushUndo(beforeDrag);
      renderPreview();
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }
});

function stopAllAudioNodes() {
  for (const n of playingAudioNodes) {
    try { n.stop(); } catch (_) {}
  }
  playingAudioNodes = [];
}

let playbackToken = 0;

async function startAudioFrom(offsetSec, token = null) {
  stopAllAudioNodes();
  if (project.audioClips.length === 0) return true;
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") await audioCtx.resume();
  if (token !== null && (token !== playbackToken || !isPlaying)) return false;

  const myToken = token !== null ? token : ++playbackToken;
  const pending = [];
  for (const clip of project.audioClips) {
    if (isTrackMuted("audio", clip.trackIndex ?? 0)) continue;
    const clipEnd = clip.start + clip.duration;
    if (clipEnd <= offsetSec) continue;
    try {
      const buf = await getAudioBuffer(clip.url);
      if (myToken !== playbackToken || !isPlaying) return false;
      pending.push({ clip, buf });
    } catch (_) {
      // Skip klip audio yang gagal dimuat agar playback tidak macet
    }
  }
  if (myToken !== playbackToken || !isPlaying) return false;
  const startBase = audioCtx.currentTime;
  for (const { clip, buf } of pending) {
    const src = audioCtx.createBufferSource();
    src.buffer = buf;

    const gain = audioCtx.createGain();
    const vol = Math.max(0, (clip.volume ?? 100) / 100);
    const when = startBase + Math.max(0, clip.start - offsetSec);
    const playOffset = Math.max(0, offsetSec - clip.start);
    const bufOffset = (clip.trimStart || 0) + playOffset;
    const playDur = Math.max(0.01, clip.duration - playOffset);

    // Volume + Fade In / Fade Out live di preview!
    gain.gain.setValueAtTime(vol, when);
    if (clip.fadeIn > 0 && playOffset < clip.fadeIn) {
      const remIn = clip.fadeIn - playOffset;
      gain.gain.setValueAtTime(vol * (playOffset / clip.fadeIn), when);
      gain.gain.linearRampToValueAtTime(vol, when + remIn);
    }
    if (clip.fadeOut > 0) {
      const fadeOutStart = when + Math.max(0, playDur - clip.fadeOut);
      gain.gain.setValueAtTime(vol, fadeOutStart);
      gain.gain.linearRampToValueAtTime(0.0001, when + playDur);
    }

    src.connect(gain);
    gain.connect(audioCtx.destination);
    src.start(when, bufOffset, playDur);
    playingAudioNodes.push(src);
  }
  return true;
}

async function startPlayback() {
  const total = getTotalDuration();
  if (currentTime >= total - 0.05) currentTime = 0;
  const token = ++playbackToken;
  isPlaying = true;
  ovCtx.clearRect(0, 0, previewOverlay.width, previewOverlay.height);
  playPauseBtn.innerHTML = UI_ICONS.pause;
  playStartTimeline = currentTime;
  const ok = await startAudioFrom(currentTime, token);
  if (!ok || token !== playbackToken || !isPlaying) return;
  playStartWall = performance.now();

  function loop() {
    if (!isPlaying || token !== playbackToken) return;
    currentTime = playStartTimeline + (performance.now() - playStartWall) / 1000;
    if (currentTime >= getTotalDuration()) {
      currentTime = getTotalDuration();
      renderPreview();
      pausePlayback();
      return;
    }
    renderPreview();
    rafId = requestAnimationFrame(loop);
  }
  rafId = requestAnimationFrame(loop);
}

function pausePlayback() {
  isPlaying = false;
  playPauseBtn.innerHTML = UI_ICONS.play;
  if (rafId) cancelAnimationFrame(rafId);
  stopAllAudioNodes();
  pauseAllVideos();
  syncInspector();
  drawPreviewOverlay();
}

playPauseBtn.addEventListener("click", () => (isPlaying ? pausePlayback() : startPlayback()));
if (quickFillBtn) quickFillBtn.addEventListener("click", fillSelectedImageToScreen);
if (quickMirrorBtn) quickMirrorBtn.addEventListener("click", toggleMirrorSelectedImage);

// --- Export MP4 WYSIWYG ke FFmpeg ---
// --- Export MP4 (Verifikasi 2x + Tombol Batal Export) ---
const exportConfirmModal = document.getElementById("exportConfirmModal");
const exportConfirmSummary = document.getElementById("exportConfirmSummary");
const exportConfirmWarn = document.getElementById("exportConfirmWarn");
const exportConfirmCancelBtn = document.getElementById("exportConfirmCancelBtn");
const exportConfirmStartBtn = document.getElementById("exportConfirmStartBtn");
const exportCancelBtn = document.getElementById("exportCancelBtn");

let exportCancelRequested = false;
let exportAbortCtrl = null;
let activeWebCodecsEncoder = null;

const WEBCODECS_CODECS = ["avc1.64002a", "avc1.4d002a", "avc1.42e02a"];

async function selectWebCodecsConfig(width, height, fps) {
  if (typeof window.VideoEncoder === "undefined" || typeof window.VideoFrame === "undefined") {
    return null;
  }
  const evenW = Math.max(2, width - (width % 2));
  const evenH = Math.max(2, height - (height % 2));
  const bitrate = fps >= 50 ? 24_000_000 : 18_000_000;
  for (const codec of WEBCODECS_CODECS) {
    const variants = [
      {
        codec,
        width: evenW,
        height: evenH,
        framerate: fps,
        bitrate,
        bitrateMode: "variable",
        hardwareAcceleration: "prefer-hardware",
        latencyMode: "quality",
        avc: { format: "annexb" }
      },
      {
        codec,
        width: evenW,
        height: evenH,
        framerate: fps,
        bitrate,
        bitrateMode: "variable",
        hardwareAcceleration: "prefer-hardware",
        avc: { format: "annexb" }
      },
      {
        codec,
        width: evenW,
        height: evenH,
        framerate: fps,
        bitrate,
        hardwareAcceleration: "prefer-hardware",
        avc: { format: "annexb" }
      }
    ];
    for (const cfg of variants) {
      try {
        const support = await window.VideoEncoder.isConfigSupported(cfg);
        if (support && support.supported) {
          const finalCfg = support.config || cfg;
          return {
            config: finalCfg,
            codec,
            bitrateMbps: Math.round((finalCfg.bitrate || bitrate) / 1_000_000),
            latencyMode: finalCfg.latencyMode || cfg.latencyMode || "default"
          };
        }
      } catch (_) {}
    }
  }
  return null;
}

function buildExportAudioTracks() {
  return [
    ...project.audioClips.filter(c => !isTrackMuted("audio", c.trackIndex ?? 0)),
    ...project.imageClips
      .filter(c => c.mediaType === "video" && c.hasAudio && !c.muted && !isTrackMuted("image", c.trackIndex ?? 0) && (c.volume ?? 100) > 0)
      .map(c => ({
        fileName: c.fileName || decodeURIComponent(String(c.url || "").split("/").pop().split("?")[0]),
        start: c.start,
        duration: c.duration,
        trimStart: c.trimStart || 0,
        volume: c.volume ?? 100,
        fadeIn: 0,
        fadeOut: 0
      }))
  ];
}

// Optimasi 60fps: skip seekVideoExact hanya jika selisih source time < 0.012s agar video klip tetap mulus 60fps penuh (step 0.0167s)
async function syncExportVideoClips(videoClips, t, videoSeekState) {
  if (!videoClips.length) return;
  for (const vc of videoClips) {
    if (exportCancelRequested) break;
    if (t >= vc.start - 0.0005 && t < vc.start + vc.duration - 0.0005) {
      const sourceT = Math.max(0, (vc.trimStart || 0) + (t - vc.start));
      const vid = preloadVideo(vc.url, getVideoCacheKey(vc));
      if (!vid) continue;
      const prev = videoSeekState.get(vc.id);
      const isSameDomClip = Boolean(prev && prev.vid === vid && vid._activeClipId === vc.id);
      const needsSeek =
        !isSameDomClip ||
        vid.readyState < 2 ||
        sourceT < prev.sourceT - 0.001 ||
        Math.abs(sourceT - prev.sourceT) >= 0.012;
      if (needsSeek) {
        vid._activeClipId = vc.id;
        await seekVideoExact(vid, sourceT, 5000, true);
        if (vid.readyState >= 2 && vid.videoWidth > 0) {
          snapshotVideoFrame(vid, 0);
          videoSeekState.set(vc.id, { vid, sourceT });
        }
      }
    }
  }
}

// Optimasi panel statis: return null (WAJIB redraw) jika ada video, teks, animasi, fadeIn/fadeOut aktif, atau gambar belum selesai load.
// Jika return string signature, redraw hanya di-skip bila signature IDENTIK dengan frame sebelumnya (daftar klip aktif & properti tidak berubah).
function getStaticFrameSignature(t) {
  const activeTexts = project.textClips.filter(c => t >= c.start - 0.0005 && t < c.start + c.duration - 0.0005);
  if (activeTexts.length > 0) return null;

  const activeImages = project.imageClips
    .filter(c => t >= c.start - 0.0005 && t < c.start + c.duration - 0.0005)
    .sort((a, b) => ((a.trackIndex ?? 0) - (b.trackIndex ?? 0)) || String(a.id).localeCompare(String(b.id)));

  const parts = [`S|${project.width}x${project.height}|${JSON.stringify(project.watermark || null)}`];
  for (const clip of activeImages) {
    if (isOutroClip(clip)) return null; // Outro & Member Overlay beranimasi tiap frame (Ken Burns, border FX, scroll, ticker, slot roll, floating)
    if (isWatermarkClip(clip)) {
      const ltWm = t - clip.start;
      const wmIn = Math.max(0, Number(clip.fadeIn) || 0);
      const wmOut = Math.max(0, Number(clip.fadeOut) || 0);
      if (wmIn > 0.005 && ltWm < wmIn) return null;
      if (wmOut > 0.005 && (clip.duration - ltWm) < wmOut) return null;
      parts.push(`WM:${clip.id}:${clip.trackIndex ?? 0}:${JSON.stringify(clip.watermarkConfig || null)}`);
      continue;
    }
    if (clip.mediaType === "video") return null;
    if (clip.microShake || clip.delayZoom || clip.coverPopAnim) return null;
    if (Array.isArray(clip.keyframes) && clip.keyframes.length > 0) return null;

    const localT = t - clip.start;
    const fIn = Math.max(0, Number(clip.fadeIn) || 0);
    const fOut = Math.max(0, Number(clip.fadeOut) || 0);
    if (fIn > 0.005 && localT < fIn) return null;
    if (fOut > 0.005 && (clip.duration - localT) < fOut) return null;

    const img = imageCache.get(clip.url);
    if (!img || !img.complete || img.naturalWidth === 0) return null;

    parts.push([
      clip.id,
      clip.trackIndex ?? 0,
      clip.url,
      clip.scaleX ?? 100,
      clip.scaleY ?? 100,
      clip.posX ?? 0,
      clip.posY ?? 0,
      clip.rotate ?? 0,
      clip.mirror ? 1 : 0,
      clip.blur || 0,
      clip.mangaFilter || "",
      clip.mangaFilterIntensity ?? "",
      clip.clearFilter ? 1 : 0,
      clip.clearIntensity ?? "",
      clip.frameShadow ? 1 : 0,
      clip.cornerRadius ?? "",
      JSON.stringify(clip.crop || null),
      JSON.stringify(clip.censors || null)
    ].join(":"));
  }
  return parts.join("|");
}

function hasAnnexBStartCode(u8) {
  return u8.length >= 4 && u8[0] === 0 && u8[1] === 0 && (u8[2] === 1 || (u8[2] === 0 && u8[3] === 1));
}

function waitEncoderDequeue(encoder, getErr) {
  return new Promise(resolve => {
    if (exportCancelRequested || getErr() || encoder.state !== "configured" || encoder.encodeQueueSize <= 8) {
      return resolve();
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { encoder.removeEventListener("dequeue", finish); } catch (_) {}
      resolve();
    };
    const timer = setTimeout(finish, 150);
    try { encoder.addEventListener("dequeue", finish, { once: true }); } catch (_) { finish(); }
  });
}

function openExportConfirm() {
  if (isExporting) return;
  if (project.imageClips.length === 0 && project.textClips.length === 0) {
    return showToast("Timeline masih kosong, tambahkan panel dulu bro!", true);
  }
  pausePlayback();
  const totalDuration = getTotalDuration();
  const fps = project.fps;
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
  const stats = [
    { label: "Resolusi", val: `${project.width} × ${project.height}` },
    { label: "Framerate", val: `${fps} fps` },
    { label: "Durasi Total", val: formatTime(totalDuration) },
    { label: "Estimasi Frame", val: `${totalFrames.toLocaleString("id-ID")} frame` },
    { label: "Panel / Video", val: `${project.imageClips.length} klip` },
    { label: "Teks / Audio", val: `${project.textClips.length} teks · ${project.audioClips.length} audio` }
  ];
  if (exportConfirmSummary) {
    exportConfirmSummary.innerHTML = stats
      .map(s => `<div class="export-stat-item"><span class="export-stat-label">${s.label}</span><span class="export-stat-val">${s.val}</span></div>`)
      .join("") +
      `<div class="export-stat-item" style="grid-column:1 / -1;border-top:1px solid rgba(56,189,248,0.16);padding-top:6px"><span class="export-stat-label">Mesin Render</span><span id="exportConfirmEngine" class="export-stat-val" style="color:#38BDF8;font-size:12px">Mendeteksi encoder GPU...</span></div>`;
    Promise.all([
      selectWebCodecsConfig(project.width, project.height, fps).catch(() => null),
      fetch("/api/export/info").then(r => r.ok ? r.json() : null).catch(() => null)
    ]).then(([wc, srvInfo]) => {
      const el = document.getElementById("exportConfirmEngine");
      if (!el || !exportConfirmModal || exportConfirmModal.hidden) return;
      const fbLabel = srvInfo?.ffmpegEncoder || "FFmpeg Fallback";
      el.textContent = wc
        ? `WebCodecs GPU (${wc.codec} · ${wc.bitrateMbps} Mbps · ${wc.latencyMode}) · Fallback: ${fbLabel}`
        : `FFmpeg Fallback: ${fbLabel}`;
    });
  }
  if (exportConfirmWarn) {
    const isLong = totalFrames >= 5000 || totalDuration >= 180;
    exportConfirmWarn.hidden = !isLong;
    if (isLong) {
      exportConfirmWarn.textContent = `Video cukup panjang (${formatTime(totalDuration)} / ${totalFrames.toLocaleString("id-ID")} frame). Proses render bisa makan waktu agak lama — tenang, nanti tetap bisa di-batalin lewat tombol "Batal Export".`;
    }
  }
  if (exportConfirmModal) {
    exportConfirmModal.hidden = false;
    setTimeout(() => exportConfirmCancelBtn?.focus(), 0);
  }
}

function closeExportConfirm() {
  if (exportConfirmModal) exportConfirmModal.hidden = true;
}

if (exportConfirmCancelBtn) exportConfirmCancelBtn.addEventListener("click", closeExportConfirm);
if (exportConfirmModal) {
  exportConfirmModal.addEventListener("click", e => {
    if (e.target === exportConfirmModal) closeExportConfirm();
  });
}
if (exportConfirmStartBtn) {
  exportConfirmStartBtn.addEventListener("click", () => {
    closeExportConfirm();
    startExportRender();
  });
}
if (exportCancelBtn) {
  exportCancelBtn.addEventListener("click", () => {
    if (!isExporting || exportCancelRequested) return;
    exportCancelRequested = true;
    exportCancelBtn.disabled = true;
    exportCancelBtn.textContent = "Membatalkan...";
    const statusEl = document.getElementById("exportStatus");
    if (statusEl) statusEl.textContent = "Membatalkan export & membersihkan file sementara...";
    if (activeWebCodecsEncoder) {
      try {
        if (activeWebCodecsEncoder.state !== "closed") activeWebCodecsEncoder.close();
      } catch (_) {}
      activeWebCodecsEncoder = null;
    }
    if (exportAbortCtrl) {
      try { exportAbortCtrl.abort(); } catch (_) {}
    }
  });
}

exportBtn.addEventListener("click", openExportConfirm);

async function runWebCodecsExport({ statusEl, barEl, totalDuration, fps, totalFrames, audioTracks, wcPick, exportCanvas, exportCtx, fastYield }) {
  const encTag = `WebCodecs GPU · ${wcPick.codec}`;
  statusEl.textContent = `Menyiapkan ${encTag}...`;
  const startRes = await fetch("/api/export/webcodecs/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: exportAbortCtrl.signal,
    body: JSON.stringify({
      width: wcPick.config.width,
      height: wcPick.config.height,
      fps,
      totalDuration,
      audioTracks
    })
  });
  const startData = await startRes.json();
  if (!startRes.ok) throw new Error(startData.error || "Gagal memulai sesi WebCodecs.");

  const CHUNK_FLUSH_BYTES = 3 * 1024 * 1024;
  const MAX_PENDING_BYTES = 8 * 1024 * 1024;
  let pendingChunks = [];
  let pendingBytes = 0;
  let inFlightBytes = 0;
  let uploadChain = Promise.resolve();
  let uploadError = null;
  let encoderError = null;
  let checkedFirstChunk = false;
  let encodedChunkCount = 0;
  let hasBFrames = false;
  let prevChunkTs = -1;

  function enqueueChunkUpload() {
    if (pendingBytes === 0) return;
    const chunksToSend = pendingChunks;
    const bytesToSend = pendingBytes;
    pendingChunks = [];
    pendingBytes = 0;
    inFlightBytes += bytesToSend;

    const merged = new Uint8Array(bytesToSend);
    let off = 0;
    for (const c of chunksToSend) {
      merged.set(c, off);
      off += c.length;
    }

    uploadChain = uploadChain.then(async () => {
      if (exportCancelRequested || uploadError || encoderError) return;
      const res = await fetch("/api/export/webcodecs/chunk", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        signal: exportAbortCtrl.signal,
        body: merged
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Gagal mengirim chunk H.264 ke server.");
      }
    }).catch(err => {
      if (!exportCancelRequested && !uploadError) uploadError = err;
    }).finally(() => {
      inFlightBytes = Math.max(0, inFlightBytes - bytesToSend);
    });
  }

  const encoder = new window.VideoEncoder({
    output: (chunk) => {
      if (exportCancelRequested || encoderError) return;
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      if (!checkedFirstChunk) {
        checkedFirstChunk = true;
        if (!hasAnnexBStartCode(buf)) {
          encoderError = new Error("Output WebCodecs bukan format H.264 Annex-B valid.");
          return;
        }
      }
      if (typeof chunk.timestamp === "number") {
        if (chunk.timestamp < prevChunkTs) hasBFrames = true;
        prevChunkTs = chunk.timestamp;
      }
      encodedChunkCount++;
      pendingChunks.push(buf);
      pendingBytes += buf.length;
      if (pendingBytes >= CHUNK_FLUSH_BYTES) {
        enqueueChunkUpload();
      }
    },
    error: (err) => {
      if (!exportCancelRequested) {
        encoderError = err || new Error("VideoEncoder mengalami error.");
      }
    }
  });
  activeWebCodecsEncoder = encoder;

  try {
    encoder.configure(wcPick.config);

    const videoClipsInProject = project.imageClips.filter(c => c.mediaType === "video");
    const videoSeekState = new Map();
    let lastStaticSig = null;

    for (let f = 0; f < totalFrames; f++) {
      if (exportCancelRequested) return { status: "cancelled" };
      if (encoderError) throw encoderError;
      if (uploadError) throw uploadError;

      const t = f / fps;
      await syncExportVideoClips(videoClipsInProject, t, videoSeekState);
      if (exportCancelRequested) return { status: "cancelled" };
      if (encoderError) throw encoderError;

      const staticSig = getStaticFrameSignature(t);
      if (staticSig === null || staticSig !== lastStaticSig) {
        window.YoraRenderer.renderFrame(exportCtx, project, imageCache, t);
        lastStaticSig = staticSig;
      }

      if (exportCancelRequested) return { status: "cancelled" };
      if (encoder.state !== "configured") {
        throw encoderError || new Error("VideoEncoder berhenti tak terduga.");
      }

      const timestamp = Math.round((f * 1_000_000) / fps);
      const duration = Math.round(((f + 1) * 1_000_000) / fps) - timestamp;
      const frame = new window.VideoFrame(exportCanvas, { timestamp, duration });
      try {
        encoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
      } finally {
        frame.close();
      }

      while (!exportCancelRequested && !encoderError && encoder.state === "configured" && encoder.encodeQueueSize > 8) {
        await waitEncoderDequeue(encoder, () => encoderError || uploadError);
      }
      if (inFlightBytes + pendingBytes >= MAX_PENDING_BYTES) {
        await uploadChain;
        if (uploadError) throw uploadError;
      }

      if ((f + 1) % 16 === 0 || f === totalFrames - 1) {
        const pct = Math.round(((f + 1) / totalFrames) * 100);
        barEl.style.width = `${pct}%`;
        statusEl.textContent = `Merender 1080p ${fps}fps [${encTag}] — frame ${f + 1} / ${totalFrames} (${pct}%)...`;
        if ((f + 1) % 32 === 0 || f === totalFrames - 1) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(exportCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
        }
        await fastYield();
      }
    }

    if (exportCancelRequested) return { status: "cancelled" };
    if (encoderError) throw encoderError;

    statusEl.textContent = `Finalisasi encoder GPU [${encTag}]...`;
    await encoder.flush();
    if (exportCancelRequested) return { status: "cancelled" };
    if (encoderError) throw encoderError;
    if (encodedChunkCount === 0) throw new Error("WebCodecs tidak menghasilkan frame H.264.");

    enqueueChunkUpload();
    await uploadChain;
    if (exportCancelRequested) return { status: "cancelled" };
    if (uploadError) throw uploadError;

    try {
      if (encoder.state !== "closed") encoder.close();
    } catch (_) {}
    activeWebCodecsEncoder = null;

    statusEl.textContent = "Muxing video & audio ke MP4 (tanpa re-encode)...";
    const finRes = await fetch("/api/export/webcodecs/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: exportAbortCtrl.signal,
      body: JSON.stringify({ hasBFrames })
    });
    const finData = await finRes.json();
    if (!finRes.ok) throw new Error(finData.error || "Gagal muxing MP4.");
    return { status: "ok", fileName: finData.fileName, encoderLabel: encTag };
  } finally {
    activeWebCodecsEncoder = null;
    try {
      if (encoder.state !== "closed") encoder.close();
    } catch (_) {}
  }
}

async function runLegacyJpegExport({ statusEl, barEl, totalDuration, fps, totalFrames, audioTracks, exportCanvas, exportCtx, fastYield }) {
  statusEl.textContent = "Menyalakan FFmpeg (mode fallback)...";
  const startRes = await fetch("/api/export/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: exportAbortCtrl.signal,
    body: JSON.stringify({
      width: project.width,
      height: project.height,
      fps,
      totalDuration,
      audioTracks
    })
  });
  const startData = await startRes.json();
  if (!startRes.ok) throw new Error(startData.error || "Gagal memulai FFmpeg.");
  const encLabel = startData.encoderLabel || "FFmpeg Fallback";
  const encTag = ` [${encLabel}]`;

  function canvasToJpegBytes(cv, q = 0.95) {
    const dataUrl = cv.toDataURL("image/jpeg", q);
    const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  const BATCH_SIZE = 8;
  let batchFrames = [];
  let batchTotalBytes = 0;
  let inFlightFlush = null;

  function packAndSendBatch(frames, totalBytes) {
    const merged = new Uint8Array(totalBytes + frames.length * 4);
    const view = new DataView(merged.buffer);
    let off = 0;
    for (const fr of frames) {
      view.setUint32(off, fr.length, false);
      off += 4;
      merged.set(fr, off);
      off += fr.length;
    }
    return fetch("/api/export/frames-batch", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      signal: exportAbortCtrl.signal,
      body: merged
    }).then(async frameRes => {
      if (!frameRes.ok) {
        const errJson = await frameRes.json().catch(() => ({}));
        throw new Error(errJson.error || "Gagal mengirim batch frame ke FFmpeg.");
      }
    });
  }

  const videoClipsInProject = project.imageClips.filter(c => c.mediaType === "video");
  const videoSeekState = new Map();
  let lastStaticSig = null;

  for (let f = 0; f < totalFrames; f++) {
    if (exportCancelRequested) return { status: "cancelled" };
    const t = f / fps;
    await syncExportVideoClips(videoClipsInProject, t, videoSeekState);
    if (exportCancelRequested) return { status: "cancelled" };

    const staticSig = getStaticFrameSignature(t);
    if (staticSig === null || staticSig !== lastStaticSig) {
      window.YoraRenderer.renderFrame(exportCtx, project, imageCache, t);
      lastStaticSig = staticSig;
    }

    const bytes = canvasToJpegBytes(exportCanvas, 0.95);
    batchFrames.push(bytes);
    batchTotalBytes += bytes.length;

    if (batchFrames.length >= BATCH_SIZE || f === totalFrames - 1) {
      if (inFlightFlush) await inFlightFlush;
      if (exportCancelRequested) return { status: "cancelled" };
      const framesToSend = batchFrames;
      const bytesToSend = batchTotalBytes;
      batchFrames = [];
      batchTotalBytes = 0;
      inFlightFlush = packAndSendBatch(framesToSend, bytesToSend);

      const pct = Math.round(((f + 1) / totalFrames) * 100);
      barEl.style.width = `${pct}%`;
      statusEl.textContent = `Merender 1080p ${fps}fps${encTag} — frame ${f + 1} / ${totalFrames} (${pct}%)...`;
      if ((f + 1) % 32 === 0 || f === totalFrames - 1) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(exportCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
      }
      await fastYield();
    }
  }
  if (exportCancelRequested) return { status: "cancelled" };
  if (inFlightFlush) await inFlightFlush;
  if (exportCancelRequested) return { status: "cancelled" };

  statusEl.textContent = "Menggabungkan audio & finalisasi MP4...";
  const finRes = await fetch("/api/export/finish", { method: "POST", signal: exportAbortCtrl.signal });
  const finData = await finRes.json();
  if (!finRes.ok) throw new Error(finData.error || "Gagal menyelesaikan MP4.");
  return { status: "ok", fileName: finData.fileName, encoderLabel: encLabel };
}

async function startExportRender() {
  if (isExporting) return;
  if (project.imageClips.length === 0 && project.textClips.length === 0) {
    return showToast("Timeline masih kosong, tambahkan panel dulu bro!", true);
  }
  pausePlayback();

  const modal = document.getElementById("exportModal");
  const statusEl = document.getElementById("exportStatus");
  const barEl = document.getElementById("exportBar");
  modal.hidden = false;
  barEl.style.width = "0%";
  if (exportCancelBtn) {
    exportCancelBtn.disabled = false;
    exportCancelBtn.textContent = "Batal Export";
  }

  isExporting = true;
  exportCancelRequested = false;
  exportAbortCtrl = new AbortController();
  let wakeLock = null;
  try {
    if (navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen").catch(() => null);
    }
    const totalDuration = getTotalDuration();
    const fps = project.fps;
    const totalFrames = Math.max(1, Math.ceil(totalDuration * fps));
    const audioTracks = buildExportAudioTracks();

    // Pastikan seluruh panel gambar, background outro, & font custom selesai dimuat sebelum frame 0 dirender
    const staticUrls = new Set();
    for (const c of project.imageClips) {
      if (c.mediaType === "video" || c.mediaType === "member_overlay" || c.mediaType === "watermark") continue;
      if (c.mediaType === "outro") {
        const bgUrl = getOutroBgUrl(c);
        if (bgUrl) staticUrls.add(bgUrl);
      } else if (c.url) {
        staticUrls.add(c.url);
      }
    }
    if (staticUrls.size > 0) {
      statusEl.textContent = "Memuat semua panel gambar & latar...";
      await Promise.all(Array.from(staticUrls).map(url => {
        const existing = imageCache.get(url);
        if (existing && existing.complete && existing.naturalWidth > 0) return Promise.resolve();
        const img = preloadImage(url);
        if (!img || (img.complete && img.naturalWidth > 0)) return Promise.resolve();
        return new Promise(resolve => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            img.removeEventListener("load", onLoad);
            img.removeEventListener("error", onErr);
            clearTimeout(timer);
            resolve();
          };
          const onLoad = () => finish();
          const onErr = () => {
            // Tunggu bila preloadImage sedang menjalankan retry URL (? stripped / /folder-file/)
            setTimeout(() => {
              if (!img._retrying) finish();
            }, 25);
          };
          const timer = setTimeout(finish, 4000);
          img.addEventListener("load", onLoad);
          img.addEventListener("error", onErr);
        });
      }));
      if (exportCancelRequested) return;
    }
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    // Dedicated offscreen canvas + MessageChannel yield: kebal throttling walau mouse diam total!
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = project.width;
    exportCanvas.height = project.height;
    const exportCtx = exportCanvas.getContext("2d", { alpha: false });
    exportCtx.imageSmoothingEnabled = true;
    exportCtx.imageSmoothingQuality = "high";

    const yieldChannel = new MessageChannel();
    const fastYield = () => new Promise(resolve => {
      yieldChannel.port1.onmessage = () => resolve();
      yieldChannel.port2.postMessage(null);
    });

    const ctxArgs = { statusEl, barEl, totalDuration, fps, totalFrames, audioTracks, exportCanvas, exportCtx, fastYield };
    let result = null;
    const wcPick = await selectWebCodecsConfig(project.width, project.height, fps);

    if (wcPick) {
      try {
        result = await runWebCodecsExport({ ...ctxArgs, wcPick });
      } catch (wcErr) {
        if (exportCancelRequested || wcErr?.name === "AbortError") {
          result = { status: "cancelled" };
        } else {
          console.warn("[WebCodecs Fallback]", wcErr);
          await fetch("/api/export/cancel", { method: "POST" }).catch(() => {});
          barEl.style.width = "0%";
          showToast(`WebCodecs gagal (${wcErr.message}), otomatis beralih ke FFmpeg fallback...`, false, 3200);
          result = await runLegacyJpegExport(ctxArgs);
        }
      }
    } else {
      showToast("Browser belum mendukung WebCodecs GPU, memakai FFmpeg fallback...", false, 2600);
      result = await runLegacyJpegExport(ctxArgs);
    }

    if (exportCancelRequested || result?.status === "cancelled") {
      const cancelRes = await fetch("/api/export/cancel", { method: "POST" }).catch(() => null);
      if (cancelRes && !cancelRes.ok) {
        showToast("Export dihentikan. Restart server kalau proses FFmpeg lama masih nyangkut.", true, 4000);
      } else {
        showToast("Export dibatalkan — file sementara udah dibersihin.");
      }
      return;
    }

    modal.hidden = true;
    showToast(`Berhasil Export [${result.encoderLabel}]: ${result.fileName}!`, false, 3800);
    fetch("/api/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "exports" })
    });
  } catch (err) {
    if (exportCancelRequested || err?.name === "AbortError") {
      const cancelRes = await fetch("/api/export/cancel", { method: "POST" }).catch(() => null);
      if (cancelRes && !cancelRes.ok) {
        showToast("Export dihentikan. Restart server kalau proses FFmpeg lama masih nyangkut.", true, 4000);
      } else {
        showToast("Export dibatalkan — file sementara udah dibersihin.");
      }
    } else {
      await fetch("/api/export/cancel", { method: "POST" }).catch(() => {});
      showToast(err.message, true);
    }
  } finally {
    isExporting = false;
    exportCancelRequested = false;
    exportAbortCtrl = null;
    if (activeWebCodecsEncoder) {
      try {
        if (activeWebCodecsEncoder.state !== "closed") activeWebCodecsEncoder.close();
      } catch (_) {}
      activeWebCodecsEncoder = null;
    }
    if (exportCancelBtn) {
      exportCancelBtn.disabled = false;
      exportCancelBtn.textContent = "Batal Export";
    }
    if (wakeLock) wakeLock.release().catch(() => {});
    modal.hidden = true;
    renderPreview();
  }
}

// --- Auto-lepas fokus Inspector saat klik ke Timeline / Preview / Playhead (v4.8.4) ---
document.addEventListener("mousedown", e => {
  const ae = document.activeElement;
  if (!ae || ae === document.body) return;
  if (e.target.closest("#inspectorPanel, .modal-backdrop")) return;
  if (typeof ae.blur === "function") ae.blur();
}, true);

// --- Shortcut Keyboard ---
window.addEventListener("keydown", e => {
  const ae = document.activeElement;
  const tag = ae?.tagName || "";
  const inputType = tag === "INPUT" ? String(ae.type || "text").toLowerCase() : "";
  const isTypingText = tag === "TEXTAREA" || (tag === "INPUT" && ["text", "search", "email", "url", "password"].includes(inputType));

  // Enter di input angka Inspector langsung lepas fokus biar siap pencet Spasi
  if (e.key === "Enter" && tag === "INPUT" && !isTypingText && ae.closest("#inspectorPanel")) {
    ae.blur();
    return;
  }

  // Escape menutup modal kurva / outro / konfirmasi export / crop
  if (typeof handleCropKeydown === "function" && handleCropKeydown(e)) {
    return;
  }
  const outroModalEl = document.getElementById("outroModal");
  if (e.key === "Escape" && outroModalEl && !outroModalEl.hidden) {
    e.preventDefault();
    if (typeof window.closeOutroModal === "function") window.closeOutroModal();
    return;
  }
  if (e.key === "Escape" && curveModal && !curveModal.hidden) {
    e.preventDefault();
    closeCurveModal(true);
    return;
  }
  if (e.key === "Escape" && exportConfirmModal && !exportConfirmModal.hidden) {
    e.preventDefault();
    closeExportConfirm();
    return;
  }

  // Blokir seluruh shortcut timeline selama ada modal terbuka
  const anyModalOpen = Array.from(document.querySelectorAll(".modal-backdrop")).some(el => !el.hidden);
  if (anyModalOpen) return;

  // Spasi selalu Play/Pause KECUALI sedang mengetik di kotak teks/textarea (di angka/checkbox/slider/select langsung Play!)
  if (e.code === "Space" && !isTypingText && !ae?.closest(".modal-backdrop") && !isExporting) {
    if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
    e.preventDefault();
    isPlaying ? pausePlayback() : startPlayback();
    return;
  }

  if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
  if (isExporting) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
    if (selected) { e.preventDefault(); copySelectedClip(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
    if (clipClipboard) { e.preventDefault(); pasteCopiedClip(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
    e.preventDefault();
    const textIds = project.textClips.filter(c => !lockedTracks.text[c.trackIndex ?? 0]).map(c => c.id);
    const imageIds = project.imageClips.filter(c => !lockedTracks.image[c.trackIndex ?? 0]).map(c => c.id);
    const audioIds = project.audioClips.filter(c => !lockedTracks.audio[c.trackIndex ?? 0]).map(c => c.id);
    const total = textIds.length + imageIds.length + audioIds.length;
    if (total > 0) {
      setMultiClipSelection({ textIds, imageIds, audioIds });
      const parts = [];
      if (imageIds.length) parts.push(`${imageIds.length} panel`);
      if (audioIds.length) parts.push(`${audioIds.length} audio`);
      if (textIds.length) parts.push(`${textIds.length} teks`);
      showToast(`Semua terpilih (${parts.join(" + ")})! Bisa geser bareng, edit filter, atau tekan Delete.`);
    }
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    setKeyframeAtPlayhead();
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "b") {
    e.preventDefault();
    splitSelectedClip();
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "q") {
    e.preventDefault();
    trimClipAtPlayhead("left");
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "w") {
    e.preventDefault();
    trimClipAtPlayhead("right");
  } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    if (isPlaying) pausePlayback();
    const step = e.shiftKey ? 0.25 : 0.04;
    const dir = e.key === "ArrowLeft" ? -1 : 1;
    currentTime = Math.max(0, Number((currentTime + dir * step).toFixed(2)));
    updatePlayheadUI();
    syncInspector();
    renderPreview();
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    if (isPlaying) pausePlayback();
    const pts = new Set([0]);
    for (const c of [...project.imageClips, ...project.textClips, ...project.audioClips]) {
      pts.add(Number(c.start.toFixed(2)));
      pts.add(Number((c.start + c.duration).toFixed(2)));
    }
    const sorted = Array.from(pts).sort((a, b) => a - b);
    if (e.key === "ArrowUp") {
      const prev = [...sorted].reverse().find(t => t < currentTime - 0.01);
      if (prev !== undefined) currentTime = prev;
    } else {
      const next = sorted.find(t => t > currentTime + 0.01);
      if (next !== undefined) currentTime = next;
    }
    updatePlayheadUI();
    syncInspector();
    renderPreview();
  } else if (e.key === "Delete" || e.key === "Backspace") {
    if (selected) {
      e.preventDefault();
      deleteSelectedClip();
    }
  }
});


// --- Resizable Panels (1 tata letak terpadu: Media kiri | Preview tengah | Inspektor kanan | Timeline bawah) ---
const timelineResizer = document.getElementById("timelineResizer");

window.addEventListener("resize", () => {
  applyWorkspaceCssVars();
  drawPreviewOverlay();
});

if (timelineResizer) {
  timelineResizer.addEventListener("mousedown", e => {
    e.preventDefault();
    timelineResizer.classList.add("dragging");
    const startY = e.clientY;
    const startH = workspaceLayout.long.tlH;
    const onMove = mv => {
      workspaceLayout.long.tlH = Math.round(startH + (startY - mv.clientY));
      applyWorkspaceCssVars();
      drawPreviewOverlay();
    };
    const onUp = () => {
      timelineResizer.classList.remove("dragging");
      saveWorkspaceLayout();
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
}

if (leftResizer) {
  leftResizer.addEventListener("mousedown", e => {
    e.preventDefault();
    leftResizer.classList.add("dragging");
    const startX = e.clientX;
    const startW = workspaceLayout.long.leftW;
    const onMove = mv => {
      workspaceLayout.long.leftW = Math.round(startW + (mv.clientX - startX));
      applyWorkspaceCssVars();
      drawPreviewOverlay();
    };
    const onUp = () => {
      leftResizer.classList.remove("dragging");
      saveWorkspaceLayout();
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
}

if (rightResizer) {
  rightResizer.addEventListener("mousedown", e => {
    e.preventDefault();
    rightResizer.classList.add("dragging");
    const startX = e.clientX;
    const startW = workspaceLayout.long.rightW;
    const onMove = mv => {
      workspaceLayout.long.rightW = Math.round(startW - (mv.clientX - startX));
      applyWorkspaceCssVars();
      drawPreviewOverlay();
    };
    const onUp = () => {
      rightResizer.classList.remove("dragging");
      saveWorkspaceLayout();
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
}

// --- Auto-Save & Restore Project ke Browser + Harddisk PC (autosave_project.json) ---
const PROJ_STORAGE_KEY = "yora_video_studio_project_v1";
const autoSaveBadge = document.getElementById("autoSaveBadge");
let lastSavedHash = "";
let isRestored = false;

function countClipsIn(p) {
  if (!p) return 0;
  return (p.imageClips?.length || 0) + (p.textClips?.length || 0) + (p.audioClips?.length || 0);
}

function buildProjectPayload() {
  return {
    width: project.width,
    height: project.height,
    fps: project.fps,
    imageTrackCount: project.imageTrackCount,
    textTrackCount: project.textTrackCount,
    audioTrackCount: project.audioTrackCount,
    imageClips: project.imageClips,
    textClips: project.textClips,
    audioClips: project.audioClips,
    mutedTracks: project.mutedTracks || { image: {}, audio: {} },
    watermark: project.watermark
  };
}

function saveProjectState(silent = true, forceDisk = false, allowClear = false, keepalive = false) {
  if (!isRestored && !forceDisk) return;
  try {
    const payload = buildProjectPayload();
    const str = JSON.stringify(payload);
    if (allowClear || countClipsIn(payload) > 0) {
      localStorage.setItem(PROJ_STORAGE_KEY, str);
    }
    if (forceDisk || str !== lastSavedHash) {
      lastSavedHash = str;
      fetch(allowClear ? "/api/project/save?clear=1" : "/api/project/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: str,
        keepalive
      }).then(() => {
        if (autoSaveBadge) autoSaveBadge.textContent = "Tersimpan";
      }).catch(() => {});
    }
    if (!silent) showToast("Project tersimpan aman di PC!");
  } catch (_) {}
}

async function restoreProjectState() {
  try {
    let diskSaved = null;
    let localSaved = null;
    try {
      const res = await fetch("/api/project/load");
      if (res.ok) {
        const data = await res.json();
        if (data && data.project) diskSaved = data.project;
      }
    } catch (_) {}
    try {
      const raw = localStorage.getItem(PROJ_STORAGE_KEY);
      if (raw) localSaved = JSON.parse(raw);
    } catch (_) {}

    // Pilih yang punya isi klip paling lengkap (jangan sampai file kosong menimpa proyek yang ada isinya!)
    const saved = countClipsIn(diskSaved) >= countClipsIn(localSaved)
      ? (diskSaved || localSaved)
      : (localSaved || diskSaved);
    if (!saved) return;
    if (saved.width && saved.height) setRatio(saved.width, saved.height);
    if (saved.fps === 30 || saved.fps === 60) {
      project.fps = saved.fps;
      if (fpsSelect) fpsSelect.value = String(project.fps);
    }
    project.imageClips = saved.imageClips || [];
    project.textClips = saved.textClips || [];
    project.audioClips = saved.audioClips || [];
    const maxUsedImg = project.imageClips.reduce((m, x) => Math.max(m, x.trackIndex ?? 0), 0);
    const maxUsedText = project.textClips.reduce((m, x) => Math.max(m, x.trackIndex ?? 0), 0);
    const maxUsedAud = project.audioClips.reduce((m, x) => Math.max(m, x.trackIndex ?? 0), 0);
    project.imageTrackCount = Math.max(saved.imageTrackCount || 1, maxUsedImg + 1);
    project.textTrackCount = Math.max(saved.textTrackCount || 1, maxUsedText + 1);
    project.audioTrackCount = Math.max(saved.audioTrackCount || 2, maxUsedAud + 1);
    project.mutedTracks = {
      image: (saved.mutedTracks?.image && typeof saved.mutedTracks.image === "object") ? { ...saved.mutedTracks.image } : {},
      audio: (saved.mutedTracks?.audio && typeof saved.mutedTracks.audio === "object") ? { ...saved.mutedTracks.audio } : {}
    };
    if (saved.watermark) project.watermark = { ...project.watermark, ...saved.watermark };
    syncWatermarkBtn();
    lastSavedHash = JSON.stringify(buildProjectPayload());
    for (const c of project.imageClips) {
      if (c.mediaType === "outro") preloadOutroClipAssets(c);
      else if (c.mediaType === "member_overlay" || c.mediaType === "watermark") continue;
      else if (c.mediaType === "video") preloadVideo(c.url, getVideoCacheKey(c));
      else preloadImage(c.url, c.name);
    }
    if (typeof window.recalcAllOutroDurations === "function") window.recalcAllOutroDurations();
    for (const a of project.audioClips) {
      getAudioBuffer(a.url).then(() => renderTimeline()).catch(() => {});
    }
    renderTimeline();
    renderPreview();
  } catch (_) {}
  finally {
    isRestored = true;
  }
}

document.getElementById("saveProjBtn").addEventListener("click", () => saveProjectState(false, true));
document.getElementById("clearProjBtn").addEventListener("click", async () => {
  if (!confirm("Kosongkan semua klip di timeline untuk mulai video baru?")) return;
  pausePlayback();
  pushUndo();
  project.imageClips = [];
  project.textClips = [];
  project.audioClips = [];
  project.imageTrackCount = 1;
  project.textTrackCount = 1;
  project.audioTrackCount = 2;
  project.mutedTracks = { image: {}, audio: {} };
  lockedTracks.text = {};
  lockedTracks.image = {};
  lockedTracks.audio = {};
  clearAllMultiSelection();
  selectedKfIdx = null;
  selected = null;
  currentTime = 0;
  // Eviksi seluruh cache gambar, audio, video DOM pool, & offscreen canvas agar RAM langsung lega
  imageCache.forEach(media => {
    if (media && media.tagName === "VIDEO") {
      try { media.pause(); media.removeAttribute("src"); media.load(); } catch (_) {}
      media._lastFrame = null;
    }
  });
  imageCache.clear();
  audioBuffers.clear();
  audioPeaks.clear();
  const vidPool = document.getElementById("hiddenVideoPool");
  if (vidPool) vidPool.innerHTML = "";
  if (window.YoraRenderer?.clearCaches) window.YoraRenderer.clearCaches();
  if (window.YoraOutroEngine?.clearCaches) window.YoraOutroEngine.clearCaches();
  saveProjectState(true, true, true);
  if (confirm("Sekalian bersihkan file audio/gambar lama di folder media/ biar harddisk lega?")) {
    await fetch("/api/media/clear", { method: "POST" }).catch(() => {});
    await refreshWorkspace();
    showToast("Timeline dikosongkan & folder media/ dibersihkan!");
  } else {
    showToast("Timeline dikosongkan!");
  }
  syncInspector();
  renderTimeline();
  renderPreview();
});

// Auto-save hemat berbasis perubahan (dirty flag + debounce 1,8 detik, 0% CPU saat diam)
let autoSaveTimer = null;
function scheduleAutoSave() {
  if (!isRestored || isExporting) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => saveProjectState(true), 1800);
}
["input", "change", "mouseup", "drop", "keyup"].forEach(ev => {
  document.addEventListener(ev, scheduleAutoSave, { passive: true, capture: true });
});
window.addEventListener("beforeunload", () => {
  try { if (folderEventSource) { folderEventSource.close(); folderEventSource = null; } } catch (_) {}
  saveProjectState(true, false, false, true);
});


// --- Watermark Channel (Font manga_temple) ---
const watermarkBtn = document.getElementById("watermarkBtn");
const watermarkModal = document.getElementById("watermarkModal");
const wmEnabledChk = document.getElementById("wmEnabledChk");
const wmTextInput = document.getElementById("wmTextInput");
const wmPosSelect = document.getElementById("wmPosSelect");
const wmSizeSlider = document.getElementById("wmSizeSlider");
const wmSizeVal = document.getElementById("wmSizeVal");
const wmOpacitySlider = document.getElementById("wmOpacitySlider");
const wmOpacityVal = document.getElementById("wmOpacityVal");

function syncWatermarkBtn() {
  if (!watermarkBtn) return;
  const wmCount = project.imageClips.filter(isWatermarkClip).length;
  const enabled = wmCount > 0 || Boolean(project.watermark?.enabled);
  watermarkBtn.classList.toggle("active-toggle", enabled);
  const titleText = wmCount > 0
    ? `Watermark aktif di Timeline (${wmCount} klip) — klik untuk atur atau tambah lagi`
    : (enabled ? "Watermark global aktif — klik untuk atur" : "Atur Watermark channel & masukkan ke Timeline");
  watermarkBtn.title = titleText;
  const lbl = watermarkBtn.querySelector("span");
  if (lbl) lbl.textContent = wmCount > 0 ? `WM (${wmCount})` : (enabled ? "WM ●" : "WM");
  else watermarkBtn.textContent = wmCount > 0 ? `WM (${wmCount})` : "WM";
  const hint = document.getElementById("wmTimelineHint");
  if (hint) hint.hidden = wmCount === 0;
}

function addWatermarkToTimeline() {
  const wm = project.watermark || {};
  const text = (wmTextInput ? wmTextInput.value : wm.text) || "NAMA CHANNEL";
  const position = (wmPosSelect ? wmPosSelect.value : wm.position) || "top-center";
  const fontSize = Number(wmSizeSlider ? wmSizeSlider.value : wm.fontSize) || 36;
  const opacity = Number(wmOpacitySlider ? wmOpacitySlider.value : wm.opacity) || 48;
  const fontFamily = wm.fontFamily || "manga_temple";

  // Simpan juga sebagai preset default watermark
  project.watermark = { enabled: false, text, fontFamily, position, fontSize, opacity };

  // Default durasi: 0s sampai sebelum Klip Outro pertama (bila ada), atau seluruh durasi video
  const firstOutro = project.imageClips
    .filter(c => c.mediaType === "outro")
    .sort((a, b) => (a.start || 0) - (b.start || 0))[0];
  const baseTotal = Math.max(5, getTotalDuration());
  const dur = firstOutro && firstOutro.start > 0.5
    ? Number(firstOutro.start.toFixed(2))
    : Number(baseTotal.toFixed(2));

  let trackIdx = Math.max(0, project.imageTrackCount - 1);
  const hasOverlap = (ti) => project.imageClips.some(x =>
    (x.trackIndex ?? 0) === ti && x.start < dur - 0.02 && (x.start + x.duration) > 0.02
  );
  while (hasOverlap(trackIdx) || Boolean(lockedTracks.image[trackIdx])) trackIdx += 1;
  if (trackIdx >= project.imageTrackCount) project.imageTrackCount = trackIdx + 1;

  pushUndo();
  const clip = {
    id: uid(),
    mediaType: "watermark",
    name: text.trim() || "Watermark",
    url: "",
    trackIndex: trackIdx,
    start: 0,
    duration: Math.max(0.5, dur),
    fadeIn: 0,
    fadeOut: 0,
    watermarkConfig: { text, fontFamily, position, fontSize, opacity }
  };
  project.imageClips.push(clip);
  if (watermarkModal) watermarkModal.hidden = true;
  selectClip("image", clip.id);
  syncWatermarkBtn();
  renderTimeline();
  renderPreview();
  saveProjectState(true);
  showToast(firstOutro && firstOutro.start > 0.5
    ? `Watermark ditambahkan ke Timeline (0s → ${dur.toFixed(1)}s, berhenti sebelum Outro)!`
    : `Watermark ditambahkan ke Timeline (0s → ${dur.toFixed(1)}s)!`);
}

function syncWatermarkInspectorUI(clip) {
  if (!clip || !isWatermarkClip(clip)) return;
  const wc = clip.watermarkConfig || (clip.watermarkConfig = {
    text: project.watermark?.text || "NAMA CHANNEL",
    fontFamily: project.watermark?.fontFamily || "manga_temple",
    position: project.watermark?.position || "top-center",
    fontSize: project.watermark?.fontSize || 36,
    opacity: project.watermark?.opacity ?? 48
  });
  document.getElementById("wmClipTextInput").value = wc.text || "";
  document.getElementById("wmClipPosSelect").value = wc.position || "top-center";
  document.getElementById("wmClipSizeSlider").value = wc.fontSize || 36;
  document.getElementById("wmClipSizeVal").textContent = `${wc.fontSize || 36}px`;
  document.getElementById("wmClipOpacitySlider").value = wc.opacity ?? 48;
  document.getElementById("wmClipOpacityVal").textContent = `${wc.opacity ?? 48}%`;
  const fIn = Number(clip.fadeIn || 0);
  const fOut = Number(clip.fadeOut || 0);
  document.getElementById("wmClipFadeInSlider").value = fIn;
  document.getElementById("wmClipFadeInVal").textContent = `${fIn.toFixed(2)}s`;
  document.getElementById("wmClipFadeOutSlider").value = fOut;
  document.getElementById("wmClipFadeOutVal").textContent = `${fOut.toFixed(2)}s`;

  const trSel = document.getElementById("wmClipTrackSelect");
  if (trSel) {
    trSel.innerHTML = "";
    for (let i = project.imageTrackCount - 1; i >= 0; i--) {
      const o = document.createElement("option");
      o.value = String(i);
      o.textContent = i === 0 ? "Panel 1 (Bawah)" : `Panel ${i + 1} (Atas)`;
      trSel.appendChild(o);
    }
    trSel.value = String(clip.trackIndex ?? 0);
  }
  const st = Number(clip.start || 0);
  const dr = Number(clip.duration || 0.1);
  document.getElementById("wmClipStartInput").value = st.toFixed(2);
  document.getElementById("wmClipDurInput").value = dr.toFixed(2);
  document.getElementById("wmClipEndInput").value = (st + dr).toFixed(2);
}
window.syncWatermarkInspectorUI = syncWatermarkInspectorUI;

document.getElementById("wmAddTimelineBtn")?.addEventListener("click", addWatermarkToTimeline);
document.getElementById("wmClipTextInput")?.addEventListener("input", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  c.watermarkConfig.text = e.target.value;
  c.name = e.target.value.trim() || "Watermark";
  renderTimeline();
  renderPreview();
});
document.getElementById("wmClipPosSelect")?.addEventListener("change", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  pushUndo();
  c.watermarkConfig.position = e.target.value;
  renderPreview();
});
document.getElementById("wmClipSizeSlider")?.addEventListener("input", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  const v = Number(e.target.value) || 36;
  c.watermarkConfig.fontSize = v;
  document.getElementById("wmClipSizeVal").textContent = `${v}px`;
  renderPreview();
});
document.getElementById("wmClipOpacitySlider")?.addEventListener("input", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  const v = Number(e.target.value) || 48;
  c.watermarkConfig.opacity = v;
  document.getElementById("wmClipOpacityVal").textContent = `${v}%`;
  renderPreview();
});
document.getElementById("wmClipFadeInSlider")?.addEventListener("input", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  const v = Math.max(0, parseFloat(e.target.value) || 0);
  c.fadeIn = v;
  document.getElementById("wmClipFadeInVal").textContent = `${v.toFixed(2)}s`;
  renderPreview();
});
document.getElementById("wmClipFadeOutSlider")?.addEventListener("input", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  const v = Math.max(0, parseFloat(e.target.value) || 0);
  c.fadeOut = v;
  document.getElementById("wmClipFadeOutVal").textContent = `${v.toFixed(2)}s`;
  renderPreview();
});
document.getElementById("wmClipTrackSelect")?.addEventListener("change", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  const targetIdx = Number(e.target.value) || 0;
  if (lockedTracks.image[targetIdx]) {
    e.target.value = String(c.trackIndex ?? 0);
    return showToast(`Panel ${targetIdx + 1} sedang terkunci!`, true);
  }
  pushUndo();
  c.trackIndex = targetIdx;
  renderTimeline();
  renderPreview();
});
document.getElementById("wmClipStartInput")?.addEventListener("change", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  pushUndo();
  c.start = Math.max(0, Number((parseFloat(e.target.value) || 0).toFixed(2)));
  syncWatermarkInspectorUI(c);
  renderTimeline();
  renderPreview();
});
document.getElementById("wmClipDurInput")?.addEventListener("change", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  pushUndo();
  c.duration = Math.max(0.1, Number((parseFloat(e.target.value) || 0.1).toFixed(2)));
  syncWatermarkInspectorUI(c);
  renderTimeline();
  renderPreview();
});
document.getElementById("wmClipEndInput")?.addEventListener("change", e => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  const nextEnd = Math.max((c.start || 0) + 0.1, parseFloat(e.target.value) || 0.1);
  pushUndo();
  c.duration = Number((nextEnd - (c.start || 0)).toFixed(2));
  syncWatermarkInspectorUI(c);
  renderTimeline();
  renderPreview();
});
document.getElementById("wmSpanFullBtn")?.addEventListener("click", () => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  pushUndo();
  const total = Math.max(1, getTotalDuration());
  c.start = 0;
  c.duration = Number(total.toFixed(2));
  syncWatermarkInspectorUI(c);
  renderTimeline();
  renderPreview();
  showToast(`Watermark membentang 0s → ${total.toFixed(1)}s!`);
});
document.getElementById("wmSpanUntilOutroBtn")?.addEventListener("click", () => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  const firstOutro = project.imageClips
    .filter(x => x.mediaType === "outro")
    .sort((a, b) => (a.start || 0) - (b.start || 0))[0];
  if (!firstOutro || firstOutro.start <= 0.1) {
    return showToast("Belum ada Klip Outro di Timeline.", true);
  }
  pushUndo();
  c.start = 0;
  c.duration = Number(firstOutro.start.toFixed(2));
  syncWatermarkInspectorUI(c);
  renderTimeline();
  renderPreview();
  showToast(`Watermark otomatis berhenti sebelum Outro (${c.duration.toFixed(1)}s)!`);
});
document.getElementById("dupWmClipBtn")?.addEventListener("click", () => {
  const c = getSelectedClip(); if (!isWatermarkClip(c)) return;
  pushUndo();
  const clone = JSON.parse(JSON.stringify(c));
  clone.id = uid();
  clone.start = Number((c.start + c.duration).toFixed(2));
  project.imageClips.push(clone);
  selectClip("image", clone.id);
  syncWatermarkBtn();
  renderTimeline();
  renderPreview();
});
document.getElementById("deleteWmClipBtn")?.addEventListener("click", () => {
  deleteSelectedClip();
  syncWatermarkBtn();
});

watermarkBtn.addEventListener("click", () => {
  const wm = project.watermark;
  wmEnabledChk.checked = Boolean(wm.enabled);
  wmTextInput.value = wm.text || "NAMA CHANNEL";
  wmPosSelect.value = wm.position || "top-center";
  wmSizeSlider.value = wm.fontSize || 36;
  wmSizeVal.textContent = `${wm.fontSize || 36}px`;
  wmOpacitySlider.value = wm.opacity ?? 48;
  wmOpacityVal.textContent = `${wm.opacity ?? 48}%`;
  watermarkModal.hidden = false;
});

function updateWatermarkFromUI() {
  const wm = project.watermark;
  wm.enabled = wmEnabledChk.checked;
  wm.text = wmTextInput.value;
  wm.position = wmPosSelect.value;
  wm.fontSize = Number(wmSizeSlider.value) || 26;
  wm.opacity = Number(wmOpacitySlider.value) || 30;
  wmSizeVal.textContent = `${wm.fontSize}px`;
  wmOpacityVal.textContent = `${wm.opacity}%`;
  syncWatermarkBtn();
  renderPreview();
}

wmEnabledChk.addEventListener("change", updateWatermarkFromUI);
wmTextInput.addEventListener("input", updateWatermarkFromUI);
wmPosSelect.addEventListener("change", updateWatermarkFromUI);
wmSizeSlider.addEventListener("input", updateWatermarkFromUI);
wmOpacitySlider.addEventListener("input", updateWatermarkFromUI);

document.getElementById("wmCloseBtn").addEventListener("click", () => {
  updateWatermarkFromUI();
  saveProjectState(true, true);
  watermarkModal.hidden = true;
  showToast(project.watermark.enabled ? "Watermark aktif!" : "Watermark dimatikan.");
});
watermarkModal.addEventListener("click", e => {
  if (e.target === watermarkModal) watermarkModal.hidden = true;
});

// Inisialisasi awal
refreshWorkspace().then(() => restoreProjectState());
renderTimeline();
renderPreview();


// --- Menu Dropdown (⋯) biar Topbar Rapi & Minimalis ---
const moreMenuBtn = document.getElementById("moreMenuBtn");
const moreMenuDrop = document.getElementById("moreMenuDrop");
if (moreMenuBtn && moreMenuDrop) {
  // Pindahkan ke body agar tidak pernah terpotong overflow/backdrop-filter topbar
  document.body.appendChild(moreMenuDrop);
  moreMenuBtn.addEventListener("click", e => {
    e.stopPropagation();
    const willShow = moreMenuDrop.hidden;
    moreMenuDrop.hidden = !willShow;
    if (willShow) {
      const r = moreMenuBtn.getBoundingClientRect();
      const dropW = moreMenuDrop.offsetWidth || 205;
      const dropH = moreMenuDrop.offsetHeight || 180;
      const preferLeft = r.left < window.innerWidth / 2 ? r.left : (r.right - dropW);
      const left = Math.max(8, Math.min(window.innerWidth - dropW - 8, preferLeft));
      const openUp = r.bottom > window.innerHeight * 0.5 || (window.innerHeight - r.bottom) < (dropH + 16);
      const top = openUp ? Math.max(8, r.top - dropH - 6) : (r.bottom + 6);
      moreMenuDrop.style.top = `${Math.round(top)}px`;
      moreMenuDrop.style.left = `${Math.round(left)}px`;
      moreMenuDrop.style.right = "auto";
    }
  });
  moreMenuDrop.addEventListener("click", () => { moreMenuDrop.hidden = true; });
  document.addEventListener("click", () => { moreMenuDrop.hidden = true; });
  window.addEventListener("resize", () => { moreMenuDrop.hidden = true; });
}

// --- Free Crop Gambar (Ringan 4-Strip Dimmer, 8 Handle, DblClick Full, Ratio Lock & Keyboard, Non-destruktif) ---
const cropModal = document.getElementById("cropModal");
const cropStage = document.getElementById("cropStage");
const cropImgEl = document.getElementById("cropImg");
const cropBoxEl = document.getElementById("cropBox");
const cropDimTop = document.getElementById("cropDimTop");
const cropDimBottom = document.getElementById("cropDimBottom");
const cropDimLeft = document.getElementById("cropDimLeft");
const cropDimRight = document.getElementById("cropDimRight");
const cropDimInfo = document.getElementById("cropDimInfo");
const cropRatioChips = Array.from(document.querySelectorAll(".crop-ratio-chip[data-cropratio]"));
const cropFullBtn = document.getElementById("cropFullBtn");
let cropState = null;
let cropRatioMode = "free"; // "free" | "16:9" | "9:16" | "1:1"

const CROP_RATIO_VALUES = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 };
let cropRafPending = false;
function scheduleDrawCrop() {
  if (cropRafPending) return;
  cropRafPending = true;
  requestAnimationFrame(() => {
    cropRafPending = false;
    renderCropBox();
  });
}

function setCropRatioMode(mode) {
  cropRatioMode = mode || "free";
  for (const ch of cropRatioChips) {
    ch.classList.toggle("active", ch.dataset.cropratio === cropRatioMode);
  }
}

function renderCropBox() {
  if (!cropState) return;
  const { img, box } = cropState;
  const l = box.x * 100;
  const t = box.y * 100;
  const w = box.w * 100;
  const h = box.h * 100;
  const r = Math.min(100, l + w);
  const b = Math.min(100, t + h);

  cropBoxEl.style.left = `${l.toFixed(3)}%`;
  cropBoxEl.style.top = `${t.toFixed(3)}%`;
  cropBoxEl.style.width = `${w.toFixed(3)}%`;
  cropBoxEl.style.height = `${h.toFixed(3)}%`;

  // 4 strip dimmer solid super ringan (gantikan box-shadow 9999px)
  if (cropDimTop) {
    cropDimTop.style.left = "0"; cropDimTop.style.right = "0";
    cropDimTop.style.top = "0"; cropDimTop.style.height = `${t.toFixed(3)}%`;
  }
  if (cropDimBottom) {
    cropDimBottom.style.left = "0"; cropDimBottom.style.right = "0";
    cropDimBottom.style.top = `${b.toFixed(3)}%`; cropDimBottom.style.bottom = "0";
  }
  if (cropDimLeft) {
    cropDimLeft.style.left = "0"; cropDimLeft.style.width = `${l.toFixed(3)}%`;
    cropDimLeft.style.top = `${t.toFixed(3)}%`; cropDimLeft.style.height = `${h.toFixed(3)}%`;
  }
  if (cropDimRight) {
    cropDimRight.style.left = `${r.toFixed(3)}%`; cropDimRight.style.right = "0";
    cropDimRight.style.top = `${t.toFixed(3)}%`; cropDimRight.style.height = `${h.toFixed(3)}%`;
  }

  const pxW = Math.round(box.w * img.naturalWidth);
  const pxH = Math.round(box.h * img.naturalHeight);
  const areaPct = Math.round(box.w * box.h * 100);
  cropDimInfo.textContent = `${pxW} × ${pxH} px • ${areaPct}%`;
}

function closeCropModal() {
  cropModal.hidden = true;
  cropStage.classList.remove("is-dragging");
  cropState = null;
  cropImgEl.src = ""; // Lepas RAM snapshot video / decoded image segera
}

function expandCropFull() {
  if (!cropState) return;
  cropState.box.x = 0;
  cropState.box.y = 0;
  cropState.box.w = 1;
  cropState.box.h = 1;
  setCropRatioMode("free");
  renderCropBox();
  showToast("Crop dilebarkan penuh (100%)", false, 900);
}

function fitCropBoxToRatio(targetPxRatio) {
  if (!cropState) return;
  const { img, box } = cropState;
  const natAR = img.naturalWidth / Math.max(1, img.naturalHeight);
  const normAR = targetPxRatio / natAR; // normW / normH
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let w = box.w;
  let h = w / normAR;
  if (h > 1) { h = 1; w = h * normAR; }
  if (w > 1) { w = 1; h = w / normAR; }
  box.w = Math.max(0.04, Math.min(1, w));
  box.h = Math.max(0.04, Math.min(1, h));
  box.x = Math.max(0, Math.min(1 - box.w, cx - box.w / 2));
  box.y = Math.max(0, Math.min(1 - box.h, cy - box.h / 2));
  renderCropBox();
}

function applyCropModal() {
  if (!cropState) return;
  pushUndo();
  const b = cropState.box;
  if (b.x <= 0.005 && b.y <= 0.005 && b.w >= 0.99 && b.h >= 0.99) {
    cropState.clip.crop = null;
  } else {
    cropState.clip.crop = {
      x: Number(b.x.toFixed(4)),
      y: Number(b.y.toFixed(4)),
      w: Number(b.w.toFixed(4)),
      h: Number(b.h.toFixed(4))
    };
  }
  closeCropModal();
  syncInspector();
  renderPreview();
  saveProjectState(true);
  showToast("Crop diterapkan", false, 900);
}

function handleCropKeydown(e) {
  if (!cropModal || cropModal.hidden || !cropState) return false;
  const k = e.key;
  if (k === "Escape") {
    e.preventDefault();
    closeCropModal();
    return true;
  }
  if (k === "Enter") {
    e.preventDefault();
    applyCropModal();
    return true;
  }
  if (k.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    expandCropFull();
    return true;
  }
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(k)) {
    e.preventDefault();
    const stepPx = e.shiftKey ? 10 : 2;
    const dx = k === "ArrowLeft" ? -stepPx : (k === "ArrowRight" ? stepPx : 0);
    const dy = k === "ArrowUp" ? -stepPx : (k === "ArrowDown" ? stepPx : 0);
    const b = cropState.box;
    const nx = dx / Math.max(1, cropState.img.naturalWidth);
    const ny = dy / Math.max(1, cropState.img.naturalHeight);
    b.x = Math.max(0, Math.min(1 - b.w, b.x + nx));
    b.y = Math.max(0, Math.min(1 - b.h, b.y + ny));
    scheduleDrawCrop();
    return true;
  }
  return false;
}

function openCropModal() {
  const clip = getSelectedClip();
  if (!clip || selected.type !== "image") return;
  setCropRatioMode("free");
  if (clip.mediaType === "video") {
    const vid = imageCache.get(getVideoCacheKey(clip)) || imageCache.get(clip.url);
    if (!vid || !vid.videoWidth || !vid.videoHeight) {
      return showToast("Geser playhead ke atas klip video dulu biar frame-nya termuat.", true);
    }
    // Downscale preview snapshot max 1280px agar buka modal instan & hemat RAM
    const scale = Math.min(1, 1280 / Math.max(vid.videoWidth, vid.videoHeight));
    const snap = document.createElement("canvas");
    snap.width = Math.max(16, Math.round(vid.videoWidth * scale));
    snap.height = Math.max(16, Math.round(vid.videoHeight * scale));
    snap.getContext("2d").drawImage(vid, 0, 0, snap.width, snap.height);
    cropImgEl.src = snap.toDataURL("image/jpeg", 0.85);
    const initBox = clip.crop ? { ...clip.crop } : { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
    if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
    cropState = { clip, img: { naturalWidth: vid.videoWidth, naturalHeight: vid.videoHeight }, box: initBox };
    cropModal.hidden = false;
    renderCropBox();
    return;
  }
  const img = imageCache.get(clip.url);
  if (!img || !img.complete || !img.naturalWidth) return showToast("Gambar belum selesai dimuat.", true);

  if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
  cropImgEl.src = img.src;
  const initBox = clip.crop ? { ...clip.crop } : { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
  cropState = { clip, img, box: initBox };
  cropModal.hidden = false;
  renderCropBox();
}

cropRatioChips.forEach(chip => {
  chip.addEventListener("click", () => {
    if (!cropState) return;
    const mode = chip.dataset.cropratio;
    setCropRatioMode(mode);
    if (CROP_RATIO_VALUES[mode]) fitCropBoxToRatio(CROP_RATIO_VALUES[mode]);
  });
});
if (cropFullBtn) cropFullBtn.addEventListener("click", expandCropFull);

// Klik 2x: pada sisi tertentu -> mentok ke tepi itu; pada kotak/area gambar -> lebar penuh 100%
cropStage.addEventListener("dblclick", e => {
  if (!cropState) return;
  e.preventDefault();
  const h = e.target?.dataset?.handle;
  const b = cropState.box;
  if (h === "t") { b.h += b.y; b.y = 0; setCropRatioMode("free"); renderCropBox(); return; }
  if (h === "b") { b.h = 1 - b.y; setCropRatioMode("free"); renderCropBox(); return; }
  if (h === "l") { b.w += b.x; b.x = 0; setCropRatioMode("free"); renderCropBox(); return; }
  if (h === "r") { b.w = 1 - b.x; setCropRatioMode("free"); renderCropBox(); return; }
  expandCropFull();
});

cropStage.addEventListener("pointerdown", e => {
  if (!cropState || e.button !== 0) return;
  e.preventDefault();
  const rect = cropStage.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  // Jangan langsung setPointerCapture agar click/dblclick pada edge handle tidak di-retarget ke cropStage
  let pointerCaptured = false;
  const downClientX = e.clientX;
  const downClientY = e.clientY;
  cropStage.classList.add("is-dragging");

  const toNorm = ev => ({
    nx: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
    ny: Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height))
  });

  const handleAttr = e.target?.dataset?.handle;
  let mode = "new";
  if (handleAttr) mode = handleAttr;
  else if (e.target === cropBoxEl) mode = "move";

  const p = toNorm(e);
  const b = cropState.box;
  const startX = p.nx;
  const startY = p.ny;
  const sb = { ...b };
  const natAR = cropState.img.naturalWidth / Math.max(1, cropState.img.naturalHeight);
  const startNormAR = sb.w / Math.max(0.001, sb.h);
  const minS = 0.04;
  const snapTolX = 8 / Math.max(1, rect.width);
  const snapTolY = 8 / Math.max(1, rect.height);
  const isCorner = ["tl", "tr", "bl", "br"].includes(mode);
  const isSingleEdge = ["t", "b", "l", "r"].includes(mode);

  const onMove = mv => {
    if (!pointerCaptured && Math.hypot(mv.clientX - downClientX, mv.clientY - downClientY) >= 2) {
      pointerCaptured = true;
      try { cropStage.setPointerCapture(e.pointerId); } catch (_) {}
    }
    const cur = toNorm(mv);
    const dx = cur.nx - startX;
    const dy = cur.ny - startY;

    if (mode === "move") {
      let nx = sb.x + dx;
      let ny = sb.y + dy;
      if (!mv.altKey) {
        if (Math.abs(nx) <= snapTolX) nx = 0;
        else if (Math.abs(nx + sb.w - 1) <= snapTolX) nx = 1 - sb.w;
        else if (Math.abs((nx + sb.w / 2) - 0.5) <= snapTolX) nx = 0.5 - sb.w / 2;
        if (Math.abs(ny) <= snapTolY) ny = 0;
        else if (Math.abs(ny + sb.h - 1) <= snapTolY) ny = 1 - sb.h;
        else if (Math.abs((ny + sb.h / 2) - 0.5) <= snapTolY) ny = 0.5 - sb.h / 2;
      }
      b.x = Math.max(0, Math.min(1 - sb.w, nx));
      b.y = Math.max(0, Math.min(1 - sb.h, ny));
    } else if (mode === "new") {
      let w = Math.max(minS, Math.abs(cur.nx - startX));
      let h = Math.max(minS, Math.abs(cur.ny - startY));
      if (CROP_RATIO_VALUES[cropRatioMode]) {
        const normAR = CROP_RATIO_VALUES[cropRatioMode] / natAR;
        if (w / normAR >= h) h = w / normAR;
        else w = h * normAR;
      }
      const x0 = cur.nx >= startX ? startX : startX - w;
      const y0 = cur.ny >= startY ? startY : startY - h;
      b.x = Math.max(0, Math.min(1 - minS, x0));
      b.y = Math.max(0, Math.min(1 - minS, y0));
      b.w = Math.max(minS, Math.min(1 - b.x, w));
      b.h = Math.max(minS, Math.min(1 - b.y, h));
    } else if (isSingleEdge) {
      if (cropRatioMode !== "free") setCropRatioMode("free");
      let x1 = sb.x, y1 = sb.y, x2 = sb.x + sb.w, y2 = sb.y + sb.h;
      let tx = cur.nx;
      let ty = cur.ny;
      if (!mv.altKey) {
        if (tx <= snapTolX) tx = 0; else if (tx >= 1 - snapTolX) tx = 1;
        if (ty <= snapTolY) ty = 0; else if (ty >= 1 - snapTolY) ty = 1;
      }
      if (mode === "l") x1 = Math.max(0, Math.min(x2 - minS, tx));
      if (mode === "r") x2 = Math.min(1, Math.max(x1 + minS, tx));
      if (mode === "t") y1 = Math.max(0, Math.min(y2 - minS, ty));
      if (mode === "b") y2 = Math.min(1, Math.max(y1 + minS, ty));
      b.x = x1; b.y = y1; b.w = x2 - x1; b.h = y2 - y1;
    } else if (isCorner) {
      const lockNormAR = CROP_RATIO_VALUES[cropRatioMode]
        ? (CROP_RATIO_VALUES[cropRatioMode] / natAR)
        : (mv.shiftKey ? startNormAR : null);

      const anchorX = mode.includes("l") ? sb.x + sb.w : sb.x;
      const anchorY = mode.includes("t") ? sb.y + sb.h : sb.y;
      let tx = cur.nx;
      let ty = cur.ny;
      if (!mv.altKey) {
        if (tx <= snapTolX) tx = 0; else if (tx >= 1 - snapTolX) tx = 1;
        if (ty <= snapTolY) ty = 0; else if (ty >= 1 - snapTolY) ty = 1;
      }
      const maxW = mode.includes("l") ? anchorX : (1 - anchorX);
      const maxH = mode.includes("t") ? anchorY : (1 - anchorY);
      let w = Math.max(minS, Math.min(maxW, Math.abs(tx - anchorX)));
      let h = Math.max(minS, Math.min(maxH, Math.abs(ty - anchorY)));
      if (lockNormAR) {
        if (w / lockNormAR >= h) h = w / lockNormAR;
        else w = h * lockNormAR;
        if (w > maxW) { w = maxW; h = w / lockNormAR; }
        if (h > maxH) { h = maxH; w = h * lockNormAR; }
      }
      b.w = Math.max(minS, w);
      b.h = Math.max(minS, h);
      b.x = mode.includes("l") ? (anchorX - b.w) : anchorX;
      b.y = mode.includes("t") ? (anchorY - b.h) : anchorY;
    }
    scheduleDrawCrop();
  };

  const onUp = () => {
    if (pointerCaptured) {
      try { cropStage.releasePointerCapture(e.pointerId); } catch (_) {}
    }
    cropStage.classList.remove("is-dragging");
    cropStage.removeEventListener("pointermove", onMove);
    cropStage.removeEventListener("pointerup", onUp);
    cropStage.removeEventListener("pointercancel", onUp);
  };
  cropStage.addEventListener("pointermove", onMove);
  cropStage.addEventListener("pointerup", onUp);
  cropStage.addEventListener("pointercancel", onUp);
});

cropModal.addEventListener("click", e => {
  if (e.target === cropModal) closeCropModal();
});
document.getElementById("cropImgBtn").addEventListener("click", openCropModal);
document.getElementById("cropCancelBtn").addEventListener("click", closeCropModal);
document.getElementById("cropResetBtn").addEventListener("click", () => {
  if (!cropState) return;
  pushUndo();
  cropState.clip.crop = null;
  closeCropModal();
  syncInspector();
  renderPreview();
  showToast("Crop dihapus", false, 900);
});
document.getElementById("cropApplyBtn").addEventListener("click", applyCropModal);

// Auto-refresh Folder Panel real-time via fs.watch SSE (0% polling saat diam!)
function pulseAutoSyncStatus(labelPrefix = "Tersinkron") {
  const dot = document.getElementById("folderAutoDot");
  const txt = document.getElementById("folderAutoText");
  if (dot) {
    dot.classList.add("pulse");
    setTimeout(() => dot.classList.remove("pulse"), 380);
  }
  if (txt) {
    const now = new Date();
    txt.textContent = `${labelPrefix} • ${now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
  }
}

let folderEventSource = null;
(function initFolderWatcherSSE() {
  if (typeof EventSource === "undefined") return;
  try {
    folderEventSource = new EventSource("/api/folder-events");
    folderEventSource.addEventListener("folder-changed", () => {
      if (!isPlaying && !isExporting) {
        refreshWorkspace(true);
        pulseAutoSyncStatus("Update baru");
      }
    });
    folderEventSource.onerror = () => {};
  } catch (_) {}
})();

window.addEventListener("focus", () => {
  if (!isPlaying && !isExporting) refreshWorkspace(true);
});


// --- Global Drag & Drop dari Folder PC (Gambar & Audio langsung masuk Timeline) ---
(() => {
  const dropOverlay = document.getElementById("dropOverlay");
  let dragDepth = 0;

  const IMG_EXT = /\.(png|jpe?g|jfif|pjpeg|pjp|webp|gif|bmp|avif)$/i;
  const AUD_EXT = /\.(mp3|wav|m4a|ogg|aac|flac|opus)$/i;

  function isFileDrag(e) {
    const dt = e.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    if (dt.items && dt.items.length > 0) {
      for (const it of dt.items) {
        if (it.kind === "file") return true;
      }
    }
    const types = Array.from(dt.types || []);
    return types.includes("Files") || types.includes("application/x-moz-file");
  }

  // Blokir default browser (buka tab baru) secara mutlak di capture phase
  document.addEventListener("dragenter", e => {
    e.preventDefault();
    e.stopPropagation();
    if (isFileDrag(e)) {
      dragDepth++;
      if (dropOverlay) dropOverlay.hidden = false;
    }
  }, true);

  document.addEventListener("dragover", e => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (isFileDrag(e) && dropOverlay && dropOverlay.hidden) {
      dropOverlay.hidden = false;
    }
  }, true);

  document.addEventListener("dragleave", e => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 || (e.clientX <= 0 && e.clientY <= 0)) {
      dragDepth = 0;
      if (dropOverlay) dropOverlay.hidden = true;
    }
  }, true);

  document.addEventListener("drop", async e => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth = 0;
    if (dropOverlay) dropOverlay.hidden = true;

    const rawFiles = Array.from(e.dataTransfer?.files || []);
    if (!rawFiles.length) return;

    const files = rawFiles.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );

    let imgCount = 0;
    let audCount = 0;
    let vidCount = 0;
    let skipCount = 0;
    const failMsgs = [];

    for (const file of files) {
      const isImg = (file.type && file.type.startsWith("image/")) || IMG_EXT.test(file.name);
      const isAud = (file.type && file.type.startsWith("audio/")) || AUD_EXT.test(file.name);
      const isVid = (file.type && file.type.startsWith("video/")) || VIDEO_EXT_RE.test(file.name);
      if (!isImg && !isAud && !isVid) {
        skipCount++;
        continue;
      }
      try {
        const res = await fetch(`/api/upload-media?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          body: file
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          failMsgs.push(data.error || `${file.name}: gagal diimpor (${res.status})`);
          continue;
        }
        if (isImg) {
          addImageClip({ name: data.displayName, url: data.url });
          imgCount++;
        } else if (isVid) {
          if (data.media?.videos) renderVideoList(data.media.videos);
          addVideoClip({ name: data.displayName || file.name, fileName: data.name, url: data.url, meta: data.videoMeta });
          vidCount++;
        } else if (isAud) {
          renderAudioList(data.media.audios || []);
          await addAudioClip({ name: data.name, url: data.url });
          audCount++;
        }
      } catch (err) {
        failMsgs.push(`${file.name}: ${err.message || "gagal upload"}`);
      }
    }

    if (imgCount > 0 || audCount > 0 || vidCount > 0) {
      await refreshWorkspace(true);
      saveProjectState(true);
      const parts = [];
      if (imgCount) parts.push(`${imgCount} gambar`);
      if (vidCount) parts.push(`${vidCount} video`);
      if (audCount) parts.push(`${audCount} audio`);
      if (failMsgs.length > 0) {
        showToast(`${parts.join(", ")} masuk Timeline (${failMsgs.length} gagal: ${failMsgs[0]})`, true, 4800);
      } else {
        showToast(`${parts.join(", ")} masuk Timeline!`, false, 1800);
      }
    } else if (failMsgs.length > 0) {
      showToast(`Gagal impor: ${failMsgs[0]}`, true, 4800);
    } else if (skipCount > 0) {
      showToast("Format file belum didukung (gunakan PNG/JPG/JFIF/WEBP/GIF/BMP/AVIF, MP4/WEBM/MOV, atau MP3/WAV/M4A).", true, 4200);
    }
  }, true);
})();

// --- Matikan Server Bersih (untuk Mode Silent Launcher tanpa CMD) ---
const shutdownServerBtn = document.getElementById("shutdownServerBtn");
if (shutdownServerBtn) {
  shutdownServerBtn.addEventListener("click", async () => {
    try { if (folderEventSource) { folderEventSource.close(); folderEventSource = null; } } catch (_) {}
    try { saveProjectState(true, true); } catch (_) {}
    try { await fetch("/api/shutdown", { method: "POST" }); } catch (_) {}
    document.body.innerHTML = `<div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:#0b0d12;color:#eef0f4;font-family:sans-serif;text-align:center;padding:24px"><div style="font-size:32px">⏻</div><h2 style="font-size:18px;font-weight:700">Yora Studio dimatikan dengan aman</h2><p style="font-size:13px;color:#8b93a6">Proyek terakhir sudah disimpan. Kamu boleh menutup jendela ini.</p></div>`;
    setTimeout(() => { try { window.close(); } catch (_) {} }, 350);
  });
}

// =====================================================================
// v4.8: AUTO-SUBTITLE (WHISPER LOKAL) + IMPORT .SRT + AUTO-RAPET + KARAOKE
// =====================================================================
(() => {
  const autoSubBtn = document.getElementById("autoSubBtn");
  const autoSubModal = document.getElementById("autoSubModal");
  const autoSubCloseBtn = document.getElementById("autoSubCloseBtn");
  const subTabWhisper = document.getElementById("subTabWhisper");
  const subTabSrt = document.getElementById("subTabSrt");
  const whisperStatusBox = document.getElementById("whisperStatusBox");
  const whisperGuideBox = document.getElementById("whisperGuideBox");
  const openWhisperFolderBtn = document.getElementById("openWhisperFolderBtn");
  const recheckWhisperBtn = document.getElementById("recheckWhisperBtn");
  const subAudioSelect = document.getElementById("subAudioSelect");
  const subLangSelect = document.getElementById("subLangSelect");
  const subScriptHint = document.getElementById("subScriptHint");
  const srtFileInput = document.getElementById("srtFileInput");
  const srtFileName = document.getElementById("srtFileName");
  const srtPasteInput = document.getElementById("srtPasteInput");
  const subMaxWords = document.getElementById("subMaxWords");
  const subFillGap = document.getElementById("subFillGap");
  const subKaraokeMode = document.getElementById("subKaraokeMode");
  const subKaraokeColor = document.getElementById("subKaraokeColor");
  const subAllCaps = document.getElementById("subAllCaps");
  const subReplaceOld = document.getElementById("subReplaceOld");
  const autoSubProgress = document.getElementById("autoSubProgress");
  const runAutoSubBtn = document.getElementById("runAutoSubBtn");
  const importSrtApplyBtn = document.getElementById("importSrtApplyBtn");

  if (!autoSubBtn || !autoSubModal) return;

  let loadedSrtContent = "";
  let whisperReady = false;

  function setSubTab(tab) {
    document.querySelectorAll(".sub-tab-btn").forEach(b => {
      b.classList.toggle("active", b.dataset.subtab === tab);
    });
    subTabWhisper.hidden = tab !== "whisper";
    subTabSrt.hidden = tab !== "srt";
    runAutoSubBtn.hidden = tab !== "whisper";
    importSrtApplyBtn.hidden = tab !== "srt";
  }

  document.querySelectorAll(".sub-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => setSubTab(btn.dataset.subtab));
  });

  function populateAudioSources() {
    subAudioSelect.innerHTML = "";
    const clips = (project.audioClips || []).slice().sort((a, b) => (a.trackIndex ?? 0) - (b.trackIndex ?? 0) || a.start - b.start);
    if (clips.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "— Belum ada audio VO di Timeline —";
      subAudioSelect.appendChild(opt);
      return;
    }
    clips.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.id;
      const trackLbl = (c.trackIndex ?? 0) === 0 ? "VO" : `Audio ${(c.trackIndex ?? 0) + 1}`;
      opt.textContent = `[${trackLbl}] ${c.name} (${c.start.toFixed(1)}s • ${c.duration.toFixed(1)}s)`;
      subAudioSelect.appendChild(opt);
    });
  }

  async function refreshWhisperStatus() {
    whisperStatusBox.className = "whisper-status";
    whisperStatusBox.textContent = "Memeriksa Whisper lokal...";
    try {
      const res = await fetch("/api/whisper/status");
      const info = await res.json();
      whisperReady = Boolean(info.ready);
      if (whisperReady) {
        whisperStatusBox.className = "whisper-status ok";
        whisperStatusBox.textContent = `Whisper lokal siap! (${info.exeName} • ${info.modelName})`;
        whisperGuideBox.hidden = true;
      } else {
        whisperStatusBox.className = "whisper-status warn";
        if (!info.hasExe && !info.hasModel) {
          whisperStatusBox.textContent = "Whisper lokal belum terpasang (butuh whisper-cli.exe + ggml-small.bin di folder whisper/).";
        } else if (!info.hasExe) {
          whisperStatusBox.textContent = `Model ${info.modelName} sudah ada, tinggal taruh whisper-cli.exe di folder whisper/.`;
        } else {
          whisperStatusBox.textContent = `${info.exeName} sudah ada, tinggal taruh file model (.bin, misal ggml-small.bin) di folder whisper/.`;
        }
        whisperGuideBox.hidden = false;
      }
    } catch (_) {
      whisperReady = false;
      whisperStatusBox.className = "whisper-status warn";
      whisperStatusBox.textContent = "Gagal memeriksa status Whisper.";
      whisperGuideBox.hidden = false;
    }
  }

  autoSubBtn.addEventListener("click", () => {
    populateAudioSources();
    autoSubProgress.hidden = true;
    autoSubModal.hidden = false;
    refreshWhisperStatus();
  });

  autoSubCloseBtn.addEventListener("click", () => {
    if (!runAutoSubBtn.disabled) autoSubModal.hidden = true;
  });
  autoSubModal.addEventListener("click", e => {
    if (e.target === autoSubModal && !runAutoSubBtn.disabled) autoSubModal.hidden = true;
  });

  openWhisperFolderBtn.addEventListener("click", async () => {
    await fetch("/api/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "whisper" })
    });
  });
  recheckWhisperBtn.addEventListener("click", refreshWhisperStatus);

  srtFileInput.addEventListener("change", async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    loadedSrtContent = await f.text();
    srtFileName.textContent = `${f.name}`;
    srtPasteInput.value = loadedSrtContent.slice(0, 1200) + (loadedSrtContent.length > 1200 ? "\n..." : "");
  });

  // --- Helper: Parse SRT ke daftar kata dengan timestamp ---
  function parseSrtTimeToSec(str) {
    const m = String(str || "").trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
    if (!m) return 0;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0").slice(0, 3)) / 1000;
  }

  function parseSrtToWords(srtText) {
    const clean = String(srtText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
    if (!clean) return [];
    const blocks = clean.split(/\n\s*\n/);
    const words = [];
    for (const blk of blocks) {
      const lines = blk.split("\n").map(l => l.trim()).filter(Boolean);
      const timeIdx = lines.findIndex(l => l.includes("-->"));
      if (timeIdx === -1) continue;
      const [sRaw, eRaw] = lines[timeIdx].split("-->");
      const start = parseSrtTimeToSec(sRaw);
      const end = Math.max(start + 0.12, parseSrtTimeToSec(eRaw));
      const cueText = lines.slice(timeIdx + 1).join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      const toks = cueText.split(/\s+/).filter(Boolean);
      if (!toks.length) continue;
      const totalWeight = toks.reduce((a, w) => a + Math.max(2, w.length), 0) || 1;
      let cursor = start;
      for (const tok of toks) {
        const dur = ((end - start) * Math.max(2, tok.length)) / totalWeight;
        words.push({
          text: tok,
          start: Number(cursor.toFixed(3)),
          end: Number((cursor + dur).toFixed(3))
        });
        cursor += dur;
      }
    }
    return words;
  }

  // --- Helper: Fuzzy koreksi kata pakai panduan naskah (buat SRT juga) ---
  function levenshteinClient(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return dp[m][n];
  }

  function applyScriptCorrections(words, scriptText) {
    if (!scriptText || !scriptText.trim()) return words;
    const rawTokens = scriptText.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9'-]{4,}/g) || [];
    const seen = new Map();
    for (const t of rawTokens) {
      const low = t.toLowerCase();
      if (!seen.has(low)) seen.set(low, t);
    }
    const vocab = Array.from(seen.values());
    if (!vocab.length) return words;
    return words.map(w => {
      const m = String(w.text || "").match(/^([^A-Za-z0-9]*)([A-Za-zÀ-ÖØ-öø-ÿ0-9'-]+)([^A-Za-z0-9]*)$/);
      if (!m || m[2].length < 4) return w;
      const [, pre, core, post] = m;
      const low = core.toLowerCase();
      for (const v of vocab) {
        if (v.toLowerCase() === low) return { ...w, text: pre + v + post };
      }
      let best = null, bestDist = 99;
      const maxD = core.length >= 6 ? 2 : 1;
      for (const v of vocab) {
        if (Math.abs(v.length - core.length) > maxD) continue;
        const d = levenshteinClient(low, v.toLowerCase());
        if (d > 0 && d <= maxD && d < bestDist) { bestDist = d; best = v; }
      }
      return best ? { ...w, text: pre + best + post } : w;
    });
  }

  // --- Mesin Inti: Pecah 2-3 kata + Auto-Rapet (Tutup Jeda) + Karaoke Word Timings ---
  function buildSubtitleClipsFromWords(rawWords, opts) {
    if (!Array.isArray(rawWords) || rawWords.length === 0) return [];
    const maxWords = Math.max(1, Number(opts.maxWords) || 3);
    const maxGapFill = Number(opts.fillGap ?? 0.8);
    const allCaps = opts.allCaps !== false;
    const karaokeMode = opts.karaokeMode || "color";
    const karaokeColor = opts.karaokeColor || "#facc15";

    // Kelompokkan kata menjadi potongan pendek yang ritmis
    const groups = [];
    let cur = [];
    let curChars = 0;

    for (let i = 0; i < rawWords.length; i++) {
      const w = rawWords[i];
      const prev = cur[cur.length - 1];
      const pauseBefore = prev ? (w.start - prev.end) : 0;
      const prevEndsSentence = prev ? /[.!?…]$/.test(prev.text) : false;
      const wouldExceedChars = cur.length > 0 && (curChars + 1 + w.text.length > 26);

      if (cur.length > 0 && (cur.length >= maxWords || prevEndsSentence || pauseBefore > 0.45 || wouldExceedChars)) {
        groups.push(cur);
        cur = [];
        curChars = 0;
      }
      cur.push(w);
      curChars += (cur.length > 1 ? 1 : 0) + w.text.length;
    }
    if (cur.length) groups.push(cur);

    // Ambil style dasar dari klip teks terakhir (atau default Shorts Yora)
    const sample = project.textClips.length ? project.textClips[project.textClips.length - 1] : null;
    const defaultFont = sample?.fontFamily || (fontSelect.options[0]?.value) || "sans-serif";
    const defaultSize = sample?.fontSize || (project.width > project.height ? 58 : 66);
    const defaultPosY = sample?.posY ?? Math.round(project.height * 0.24);

    const clips = groups.map(grp => {
      const clipStart = Math.max(0, Number(grp[0].start.toFixed(3)));
      const clipEnd = Math.max(clipStart + 0.14, Number(grp[grp.length - 1].end.toFixed(3)));
      const relWords = grp.map(w => {
        // Bersihkan koma/titik ujung biar subtitle Shorts lebih bersih, pertahankan ! dan ?
        let cleanTxt = String(w.text || "").replace(/[,;]+$/g, "");
        if (allCaps) cleanTxt = cleanTxt.toUpperCase();
        return {
          text: cleanTxt,
          start: Number(Math.max(0, w.start - clipStart).toFixed(3)),
          end: Number(Math.max(0.05, w.end - clipStart).toFixed(3))
        };
      });
      // Hapus titik ujung kalimat tunggal (bukan "...")
      if (relWords.length) {
        const last = relWords[relWords.length - 1];
        if (/[^.]\.$/.test(last.text)) last.text = last.text.slice(0, -1);
      }

      return {
        id: uid(),
        text: relWords.map(w => w.text).join(" "),
        start: clipStart,
        duration: Number((clipEnd - clipStart).toFixed(3)),
        fontFamily: defaultFont,
        fontSize: defaultSize,
        color: sample?.color || "#ffffff",
        strokeColor: sample?.strokeColor || "#000000",
        strokeWidth: sample?.strokeWidth ?? 10,
        shadowEnabled: sample ? sample.shadowEnabled !== false : true,
        shadowBlur: sample?.shadowBlur ?? 10,
        shadowOffsetY: sample?.shadowOffsetY ?? 4,
        shadowColor: sample?.shadowColor || "#000000",
        colorRanges: [],
        posX: sample?.posX || 0,
        posY: defaultPosY,
        miniZoom: true,
        animIn: 0.08,
        animOut: 0.06,
        karaokeMode,
        karaokeColor,
        words: relWords
      };
    });

    // AUTO-RAPET: Tutup jeda kosong antar klip otomatis biar nggak kedip-kedip!
    for (let i = 0; i < clips.length - 1; i++) {
      const a = clips[i];
      const b = clips[i + 1];
      const aEnd = a.start + a.duration;
      const gap = b.start - aEnd;
      if (gap < 0) {
        a.duration = Number(Math.max(0.1, b.start - a.start).toFixed(3));
      } else if (maxGapFill > 0 && gap <= maxGapFill) {
        a.duration = Number((b.start - a.start).toFixed(3));
      }
    }
    return clips;
  }

  function applyGeneratedClips(newClips, label) {
    if (!newClips.length) {
      showToast("Tidak ada kata subtitle yang terdeteksi.");
      return;
    }
    pushUndo();
    let targetTrack = 0;
    while (lockedTracks.text[targetTrack]) targetTrack += 1;
    if (targetTrack >= project.textTrackCount) project.textTrackCount = targetTrack + 1;
    for (const c of newClips) c.trackIndex = targetTrack;
    if (subReplaceOld.checked) {
      const keptLocked = project.textClips.filter(c => lockedTracks.text[c.trackIndex ?? 0]);
      project.textClips = [...keptLocked, ...newClips].sort((a, b) => a.start - b.start);
    } else {
      project.textClips.push(...newClips);
      project.textClips.sort((a, b) => a.start - b.start);
    }
    selectClip("text", newClips[0].id);
    currentTime = newClips[0].start + 0.05;
    renderTimeline();
    renderPreview();
    autoSubModal.hidden = true;
    showToast(`${newClips.length} klip subtitle (${label}) langsung masuk Timeline!`);
  }

  // --- Tombol: Generate via Whisper Lokal ---
  runAutoSubBtn.addEventListener("click", async () => {
    if (!whisperReady) {
      showToast("Pasang whisper-cli.exe & model .bin dulu di folder whisper/ (atau pakai tab Import .SRT).");
      return;
    }
    const audId = subAudioSelect.value;
    const audClip = (project.audioClips || []).find(c => c.id === audId);
    if (!audClip) {
      showToast("Masukkan audio VO ke Timeline dulu ya!");
      return;
    }

    runAutoSubBtn.disabled = true;
    autoSubProgress.hidden = false;
    autoSubProgress.textContent = "⏳ Memproses audio VO & menjalankan Whisper lokal... (tunggu 5–20 detik)";

    try {
      const res = await fetch("/api/auto-subtitle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: audClip.fileName,
          clipStart: audClip.start || 0,
          trimStart: audClip.trimStart || 0,
          duration: audClip.duration || 0,
          language: subLangSelect.value || "id",
          promptText: subScriptHint.value || ""
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Gagal membuat auto-subtitle.");
      }
      const clips = buildSubtitleClipsFromWords(data.words, {
        maxWords: Number(subMaxWords.value),
        fillGap: Number(subFillGap.value),
        allCaps: subAllCaps.checked,
        karaokeMode: subKaraokeMode.value,
        karaokeColor: subKaraokeColor.value
      });
      applyGeneratedClips(clips, `Whisper ${data.modelName || ""}`.trim());
    } catch (err) {
      autoSubProgress.textContent = `${err.message}`;
      showToast(`Auto-Subtitle gagal: ${err.message}`, true);
    } finally {
      runAutoSubBtn.disabled = false;
    }
  });

  // --- Tombol: Import .SRT ---
  importSrtApplyBtn.addEventListener("click", () => {
    const pasted = srtPasteInput.value || "";
    const isFilePreview = loadedSrtContent && pasted === (loadedSrtContent.slice(0, 1200) + (loadedSrtContent.length > 1200 ? "\n..." : ""));
    const rawSrt = (loadedSrtContent && (!pasted.trim() || isFilePreview)) ? loadedSrtContent : pasted;
    if (!rawSrt || !rawSrt.trim()) {
      showToast("Pilih file .SRT atau paste isi .SRT dulu!", true);
      return;
    }
    let words = parseSrtToWords(rawSrt);
    words = applyScriptCorrections(words, subScriptHint.value || "");
    const clips = buildSubtitleClipsFromWords(words, {
      maxWords: Number(subMaxWords.value),
      fillGap: Number(subFillGap.value),
      allCaps: subAllCaps.checked,
      karaokeMode: subKaraokeMode.value,
      karaokeColor: subKaraokeColor.value
    });
    applyGeneratedClips(clips, "Import .SRT");
  });
})();

// =====================================================================
// v5.6.0: OUTRO (16:9) & MEMBER OVERLAY (9:16) HYBRID CONTROLLER
// =====================================================================
(() => {
  const engine = window.YoraOutroEngine;
  if (!engine) return;

  const MEMBERS_LOCAL_KEY = "yora_global_members_v1";
  const addOutroBtn = document.getElementById("addOutroBtn");
  const openOutroModalBtn = document.getElementById("openOutroModalBtn");
  const outroModal = document.getElementById("outroModal");
  const previewCv = document.getElementById("outroPreviewCanvas");
  const previewCtx = previewCv ? previewCv.getContext("2d") : null;
  const playBtn = document.getElementById("outroPreviewPlayBtn");
  const timeSlider = document.getElementById("outroPreviewSlider");
  const timeReadout = document.getElementById("outroPreviewTime");
  const modalWarn = document.getElementById("outroModalWarn");
  const modalDurBadge = document.getElementById("outroModalDurBadge");

  const SVG_PLAY = '<svg class="ui-ico" viewBox="0 0 24 24"><polygon points="6,4 20,12 6,20" fill="currentColor" stroke="none"/></svg>';
  const SVG_PAUSE = '<svg class="ui-ico" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none"/></svg>';

  let modalClipId = null;
  let draftMode = "long";
  let draftConfig = null;
  let draftMembersText = "";
  let modalPlaying = false;
  let modalTime = 1.5;
  let modalLastTs = 0;
  let modalRaf = 0;

  function saveMembersLocal(arr) {
    try {
      localStorage.setItem(MEMBERS_LOCAL_KEY, JSON.stringify(arr));
    } catch (_) {}
  }

  let membersLoaded = false;
  let outroModalSession = 0;

  async function loadGlobalMembers() {
    let list = [];
    let loadedFromDisk = false;
    try {
      const res = await fetch("/api/members");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.members)) {
          list = engine.parseMembersList(data.members);
          loadedFromDisk = true;
        }
      }
    } catch (_) {}
    if (!loadedFromDisk) {
      try {
        const raw = localStorage.getItem(MEMBERS_LOCAL_KEY);
        if (raw) list = engine.parseMembersList(JSON.parse(raw));
      } catch (_) {}
    } else {
      // Selalu sinkronkan localStorage (termasuk saat sengaja dikosongkan ke []) agar member terhapus tidak muncul lagi
      saveMembersLocal(list);
    }
    membersLoaded = true;
    project.globalMembers = list;
    recalcAllOutroDurations();
    if (selected && isOutroClip(getSelectedClip())) syncInspector();
    renderPreview();
  }

  async function persistGlobalMembers(list) {
    const clean = engine.parseMembersList(list);
    project.globalMembers = clean;
    saveMembersLocal(clean);
    try {
      const res = await fetch("/api/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ members: clean })
      });
      if (!res.ok) throw new Error("Gagal menyimpan members.json");
    } catch (_) {
      showToast("Daftar member disimpan di browser (server offline).", true, 2400);
    }
  }

  function recalcAllOutroDurations() {
    let changed = false;
    const members = project.globalMembers || [];
    for (const c of project.imageClips) {
      if (!isOutroClip(c)) continue;
      const mode = c.mediaType === "member_overlay" ? "short" : "long";
      c.outroConfig = engine.sanitizeConfig(c.outroConfig || {}, mode);
      const nextDur = Math.max(0.5, Number(engine.getEffectiveDuration(c.outroConfig, members).toFixed(2)));
      if (Math.abs((Number(c.duration) || 0) - nextDur) >= 0.05) {
        c.duration = nextDur;
        changed = true;
      }
    }
    if (changed) {
      renderTimeline();
      renderPreview();
    }
    return changed;
  }
  window.recalcAllOutroDurations = recalcAllOutroDurations;

  function fillFontSelect(sel, selectedVal) {
    if (!sel) return;
    const prev = selectedVal || sel.value || "system";
    sel.innerHTML = "";
    const builtins = [
      ["system", "System (Default)"],
      ["sans", "Sans-Serif"],
      ["serif", "Serif"],
      ["rounded", "Rounded"],
      ["mono", "Monospace"]
    ];
    for (const [val, label] of builtins) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      sel.appendChild(opt);
    }
    if (Array.isArray(customFonts) && customFonts.length > 0) {
      const grp = document.createElement("optgroup");
      grp.label = "Font Lokal (fonts/)";
      for (const f of customFonts) {
        const opt = document.createElement("option");
        opt.value = f.name;
        opt.textContent = f.name;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }
    const exists = Array.from(sel.options).some(o => o.value === prev);
    sel.value = exists ? prev : "system";
  }

  function syncOutroFontSelects() {
    fillFontSelect(document.getElementById("omLongFontSelect"), draftConfig?.fontFamily || "system");
    fillFontSelect(document.getElementById("omShortsFontSelect"), draftConfig?.fontFamily || "system");
  }
  window.syncOutroFontSelects = syncOutroFontSelects;

  function addOutroOrMemberClip() {
    const isShort = project.width < project.height;
    pushUndo();
    const EPS = 0.02;

    if (isShort) {
      const cfg = engine.sanitizeConfig({}, "short");
      const dur = Math.max(2.5, Number(engine.getEffectiveDuration(cfg, project.globalMembers).toFixed(2)));
      const start = Number(Math.max(0, currentTime).toFixed(2));
      const end = start + dur;
      // Taruh otomatis di layer atas panel manga agar langsung transparan overlay di atas panel
      let trackIdx = Math.max(1, project.imageTrackCount - 1);
      const hasOverlap = (ti) => project.imageClips.some(x =>
        (x.trackIndex ?? 0) === ti && x.start < end - EPS && (x.start + x.duration) > start + EPS
      );
      while (hasOverlap(trackIdx) || Boolean(lockedTracks.image[trackIdx])) trackIdx += 1;
      if (trackIdx >= project.imageTrackCount) project.imageTrackCount = trackIdx + 1;

      const clip = {
        id: uid(),
        mediaType: "member_overlay",
        name: "Member Overlay",
        url: "",
        trackIndex: trackIdx,
        start,
        duration: dur,
        outroConfig: cfg
      };
      project.imageClips.push(clip);
      selectClip("image", clip.id);
      renderTimeline();
      renderPreview();
      showToast(`Member Overlay ditambahkan di Panel ${trackIdx + 1} (${dur.toFixed(1)}s).`);
      return;
    }

    // 16:9 Outro: tempel otomatis di ujung belakang timeline
    const cfg = engine.sanitizeConfig({}, "long");
    const dur = Math.max(4, Number(engine.getEffectiveDuration(cfg, project.globalMembers).toFixed(2)));
    const lastEnd = project.imageClips.reduce((m, x) => Math.max(m, (x.start || 0) + (x.duration || 0)), 0);
    const start = Number(Math.max(0, lastEnd).toFixed(2));
    let trackIdx = 0;
    while (Boolean(lockedTracks.image[trackIdx])) trackIdx += 1;
    if (trackIdx >= project.imageTrackCount) project.imageTrackCount = trackIdx + 1;

    const clip = {
      id: uid(),
      mediaType: "outro",
      name: "Outro 16:9",
      url: "",
      trackIndex: trackIdx,
      start,
      duration: dur,
      outroConfig: cfg
    };
    project.imageClips.push(clip);
    preloadOutroClipAssets(clip);
    currentTime = Number((start + Math.min(2.0, dur * 0.25)).toFixed(2));
    selectClip("image", clip.id);
    renderTimeline();
    renderPreview();
    showToast(`Klip Outro 16:9 ditambahkan di akhir (${dur.toFixed(1)}s).`);
  }

  if (addOutroBtn) addOutroBtn.addEventListener("click", addOutroOrMemberClip);

  // --- Slim Inspector Sync & Quick Controls ---
  function syncOutroInspectorUI(clip) {
    if (!clip || !isOutroClip(clip)) return;
    const isShort = clip.mediaType === "member_overlay";
    const cfg = engine.sanitizeConfig(clip.outroConfig || {}, isShort ? "short" : "long");
    clip.outroConfig = cfg;
    const members = project.globalMembers || [];
    const isAuto = engine.isAutoDurationActive(cfg);

    const titleEl = document.getElementById("outroInspTitle");
    if (titleEl) {
      const span = titleEl.querySelector("span");
      if (span) span.textContent = isShort ? "Member Overlay 9:16" : "Outro 16:9";
    }
    const badgeEl = document.getElementById("outroInspBadge");
    if (badgeEl) badgeEl.textContent = isAuto ? "Auto-Durasi" : "Manual";

    const memCountEl = document.getElementById("outroInspMemberCount");
    if (memCountEl) memCountEl.textContent = `${members.length} nama`;

    const durValEl = document.getElementById("outroInspDurVal");
    if (durValEl) durValEl.textContent = `${Number(clip.duration || 0).toFixed(1)} dtk`;

    const warnEl = document.getElementById("outroInspWarn");
    if (warnEl) {
      if (members.length === 0) {
        warnEl.textContent = "Daftar member masih kosong. Klik Atur Outro & Member untuk isi nama.";
        warnEl.hidden = false;
      } else {
        warnEl.hidden = true;
      }
    }

    const qSel = document.getElementById("outroQuickStyleSelect");
    const qLbl = document.getElementById("outroQuickStyleLbl");
    if (qSel && qLbl) {
      qSel.innerHTML = "";
      if (isShort) {
        qLbl.textContent = "Gaya";
        [["ticker", "Ticker (2-Phase)"], ["slot", "Mini Slot Roll"], ["floating", "Floating Credits"]].forEach(([v, t]) => {
          const o = document.createElement("option"); o.value = v; o.textContent = t; qSel.appendChild(o);
        });
        qSel.value = cfg.shortsStyle;
      } else {
        qLbl.textContent = "Layout";
        [["static1", "1 Kolom"], ["static2", "2 Kolom"], ["scroll", "Credit Scroll"]].forEach(([v, t]) => {
          const o = document.createElement("option"); o.value = v; o.textContent = t; qSel.appendChild(o);
        });
        qSel.value = cfg.listMode;
      }
    }

    const longBox = document.getElementById("outroQuickLongBox");
    const shortBox = document.getElementById("outroQuickShortsBox");
    if (longBox) longBox.hidden = isShort;
    if (shortBox) shortBox.hidden = !isShort;

    if (isShort) {
      const animSel = document.getElementById("outroQuickShortsAnim");
      if (animSel) animSel.value = cfg.shortsAnim || "fade-slide";
      document.getElementById("outroQuickXSlider").value = cfg.shortsX;
      document.getElementById("outroQuickXVal").textContent = `${Math.round(cfg.shortsX * 10) / 10}%`;
      document.getElementById("outroQuickYSlider").value = cfg.shortsY;
      document.getElementById("outroQuickYVal").textContent = `${Math.round(cfg.shortsY * 10) / 10}%`;
      document.getElementById("outroQuickScaleSlider").value = cfg.shortsScale;
      document.getElementById("outroQuickScaleVal").textContent = `${cfg.shortsScale}%`;
    } else {
      document.getElementById("outroQuickGuideChk").checked = cfg.guide !== "off";
    }

    const trackSel = document.getElementById("outroTrackSelect");
    if (trackSel) {
      trackSel.innerHTML = "";
      for (let i = project.imageTrackCount - 1; i >= 0; i--) {
        const o = document.createElement("option");
        o.value = String(i);
        o.textContent = i === 0 ? "Panel 1 (Bawah / Utama)" : `Panel ${i + 1} (Atas / Overlay)`;
        trackSel.appendChild(o);
      }
      trackSel.value = String(clip.trackIndex ?? 0);
    }
    const startInp = document.getElementById("outroStartInput");
    const durRo = document.getElementById("outroDurReadonly");
    if (startInp) startInp.value = Number(clip.start || 0).toFixed(2);
    if (durRo) durRo.value = Number(clip.duration || 0).toFixed(1);
  }
  window.syncOutroInspectorUI = syncOutroInspectorUI;

  document.getElementById("outroQuickShortsAnim")?.addEventListener("change", e => {
    const clip = getSelectedClip();
    if (!clip || clip.mediaType !== "member_overlay") return;
    pushUndo();
    clip.outroConfig.shortsAnim = e.target.value;
    clip.duration = Math.max(0.5, Number(engine.getEffectiveDuration(clip.outroConfig, project.globalMembers).toFixed(2)));
    syncOutroInspectorUI(clip);
    renderTimeline();
    renderPreview();
  });

  document.getElementById("outroQuickStyleSelect")?.addEventListener("change", e => {
    const clip = getSelectedClip();
    if (!clip || !isOutroClip(clip)) return;
    pushUndo();
    if (clip.mediaType === "member_overlay") {
      clip.outroConfig.shortsStyle = e.target.value;
    } else {
      clip.outroConfig.listMode = e.target.value;
    }
    clip.duration = Math.max(0.5, Number(engine.getEffectiveDuration(clip.outroConfig, project.globalMembers).toFixed(2)));
    syncOutroInspectorUI(clip);
    renderTimeline();
    renderPreview();
  });

  document.getElementById("outroQuickGuideChk")?.addEventListener("change", e => {
    const clip = getSelectedClip();
    if (!clip || clip.mediaType !== "outro") return;
    clip.outroConfig.guide = e.target.checked ? "1" : "off";
    drawPreviewOverlay();
  });

  const bindQuickSlider = (id, key, valId, fmt) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", () => {
      const clip = getSelectedClip();
      if (!clip || clip.mediaType !== "member_overlay") return;
      const v = parseFloat(el.value);
      clip.outroConfig[key] = v;
      const ve = document.getElementById(valId);
      if (ve) ve.textContent = fmt(v);
      renderPreview();
    });
  };
  bindQuickSlider("outroQuickXSlider", "shortsX", "outroQuickXVal", v => `${Math.round(v * 10) / 10}%`);
  bindQuickSlider("outroQuickYSlider", "shortsY", "outroQuickYVal", v => `${Math.round(v * 10) / 10}%`);
  bindQuickSlider("outroQuickScaleSlider", "shortsScale", "outroQuickScaleVal", v => `${Math.round(v)}%`);

  document.getElementById("outroTrackSelect")?.addEventListener("change", e => {
    const clip = getSelectedClip();
    if (!clip || !isOutroClip(clip)) return;
    const targetIdx = Number(e.target.value) || 0;
    if (lockedTracks.image[targetIdx]) {
      e.target.value = String(clip.trackIndex ?? 0);
      return showToast(`Panel ${targetIdx + 1} sedang terkunci!`, true);
    }
    pushUndo();
    clip.trackIndex = targetIdx;
    renderTimeline();
    renderPreview();
  });
  document.getElementById("outroStartInput")?.addEventListener("change", e => {
    const clip = getSelectedClip();
    if (!clip || !isOutroClip(clip)) return;
    pushUndo();
    clip.start = Math.max(0, Number((parseFloat(e.target.value) || 0).toFixed(2)));
    renderTimeline();
    renderPreview();
  });
  document.getElementById("dupOutroClipBtn")?.addEventListener("click", () => {
    const clip = getSelectedClip();
    if (!clip || !isOutroClip(clip)) return;
    pushUndo();
    const clone = JSON.parse(JSON.stringify(clip));
    clone.id = uid();
    clone.start = Number((clip.start + clip.duration).toFixed(2));
    project.imageClips.push(clone);
    selectClip("image", clone.id);
    renderTimeline();
    renderPreview();
    showToast("Klip diduplikat!");
  });
  document.getElementById("deleteOutroClipBtn")?.addEventListener("click", deleteSelectedClip);

  // --- Modal Editor Logic ---
  function getActiveTabPane(tab) {
    const map = {
      bg: "outroPaneBg",
      overlay: "outroPaneOverlay",
      member: "outroPaneMember",
      frame: "outroPaneFrame",
      pos: "outroPanePos"
    };
    return document.getElementById(map[tab]);
  }

  function activateOutroTab(tabName) {
    document.querySelectorAll("#outroModalTabs .sub-tab-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.outrotab === tabName);
    });
    ["bg", "overlay", "member", "frame", "pos"].forEach(k => {
      const pane = getActiveTabPane(k);
      if (pane) pane.hidden = k !== tabName;
    });
  }

  document.querySelectorAll("#outroModalTabs .sub-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => activateOutroTab(btn.dataset.outrotab));
  });

  function setChipGroupActive(containerId, attr, val) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.querySelectorAll(".outro-chip").forEach(b => {
      b.classList.toggle("active", String(b.dataset[attr]) === String(val));
    });
  }

  function refreshModalWarningsAndDur() {
    if (!draftConfig) return;
    const members = engine.parseMembersList(draftMembersText);
    const effDur = engine.getEffectiveDuration(draftConfig, members, previewCtx);
    const isAuto = engine.isAutoDurationActive(draftConfig);
    if (modalDurBadge) {
      modalDurBadge.textContent = `${isAuto ? "Auto-Durasi" : "Durasi"}: ${effDur.toFixed(1)} dtk`;
    }
    const memBadge = document.getElementById("omMemberCountBadge");
    if (memBadge) memBadge.textContent = `${members.length} member`;
    if (timeSlider) {
      timeSlider.max = String(effDur);
      if (modalTime > effDur) modalTime = 0;
      timeSlider.value = String(modalTime.toFixed(2));
    }
    if (timeReadout) timeReadout.textContent = `${modalTime.toFixed(1).padStart(4, "0")}s / ${effDur.toFixed(1)}s`;

    const manualRow = document.getElementById("omManualDurRow");
    const autoHint = document.getElementById("omAutoDurHint");
    if (draftMode === "long") {
      if (manualRow) manualRow.hidden = isAuto;
      if (autoHint) autoHint.hidden = !isAuto;
    }

    const warn = engine.checkOutroWarnings(draftConfig, members, previewCtx, 1920, 1080);
    if (modalWarn) {
      modalWarn.hidden = !warn.message;
      modalWarn.textContent = warn.message;
    }
  }

  function renderModalPreview() {
    if (!draftConfig || !previewCv || !previewCtx) return;
    const W = previewCv.width;
    const H = previewCv.height;
    previewCtx.save();
    previewCtx.setTransform(1, 0, 0, 1, 0, 0);
    previewCtx.clearRect(0, 0, W, H);
    const members = engine.parseMembersList(draftMembersText);

    if (draftMode === "short") {
      // Backdrop gelap agar keterbacaan overlay terlihat jelas di modal
      previewCtx.fillStyle = "#121418";
      previewCtx.fillRect(0, 0, W, H);
      const grad = previewCtx.createRadialGradient(W * 0.5, H * 0.4, 20, W * 0.5, H * 0.4, H * 0.55);
      grad.addColorStop(0, "rgba(42, 47, 59, 0.55)");
      grad.addColorStop(1, "rgba(18, 20, 24, 0.95)");
      previewCtx.fillStyle = grad;
      previewCtx.fillRect(0, 0, W, H);

      engine.renderMemberOverlayFrame(previewCtx, W, H, modalTime, draftConfig, members);
      const b = engine.getShortsOverlayBounds(draftConfig, W, H);
      previewCtx.strokeStyle = "rgba(98, 196, 245, 0.55)";
      previewCtx.setLineDash([5, 4]);
      previewCtx.lineWidth = 1.5;
      previewCtx.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      previewCtx.setLineDash([]);
    } else {
      const bgUrl = draftConfig.bgType === "custom" && draftConfig.bgUrl
        ? draftConfig.bgUrl
        : engine.DEFAULT_BG_URL;
      let bgImg = draftConfig.bgType === "solid" ? null : imageCache.get(bgUrl);
      if (draftConfig.bgType !== "solid" && !bgImg) {
        bgImg = preloadImage(bgUrl);
        if (bgImg && !bgImg.complete) {
          bgImg.addEventListener("load", () => { if (!outroModal.hidden) renderModalPreview(); }, { once: true });
        }
      }
      engine.renderOutroFrame(previewCtx, W, H, modalTime, draftConfig, members, bgImg, bgUrl);
      if (draftConfig.guide !== "off") {
        engine.drawEndScreenGuide(previewCtx, W, H, draftConfig.guide);
      }
    }
    previewCtx.restore();
  }

  function startModalLoop() {
    stopModalLoop();
    modalPlaying = true;
    modalLastTs = 0;
    if (playBtn) playBtn.innerHTML = SVG_PAUSE;
    const tick = (ts) => {
      if (!modalPlaying || !outroModal || outroModal.hidden) return;
      if (!modalLastTs) modalLastTs = ts;
      const dt = Math.min(0.1, (ts - modalLastTs) / 1000);
      modalLastTs = ts;
      const effDur = engine.getEffectiveDuration(draftConfig, engine.parseMembersList(draftMembersText), previewCtx);
      modalTime += dt;
      if (modalTime > effDur) modalTime = 0;
      if (timeSlider) timeSlider.value = String(modalTime.toFixed(2));
      if (timeReadout) timeReadout.textContent = `${modalTime.toFixed(1).padStart(4, "0")}s / ${effDur.toFixed(1)}s`;
      renderModalPreview();
      modalRaf = requestAnimationFrame(tick);
    };
    modalRaf = requestAnimationFrame(tick);
  }

  function stopModalLoop() {
    modalPlaying = false;
    if (modalRaf) {
      cancelAnimationFrame(modalRaf);
      modalRaf = 0;
    }
    if (playBtn) playBtn.innerHTML = SVG_PLAY;
  }

  function syncModalControls() {
    const c = draftConfig;
    const isShort = draftMode === "short";
    document.getElementById("outroModalTitle").textContent = isShort ? "Atur Member Overlay (9:16)" : "Atur Outro Membership (16:9)";
    document.querySelector('[data-outrotab="bg"]').hidden = isShort;
    document.querySelector('[data-outrotab="frame"]').hidden = isShort;
    document.querySelector('[data-outrotab="overlay"]').hidden = !isShort;
    document.querySelector('[data-outrotab="pos"]').hidden = !isShort;
    document.getElementById("omLongTextSection").hidden = isShort;

    document.getElementById("omMembersText").value = draftMembersText;
    syncOutroFontSelects();

    if (isShort) {
      previewCv.width = 540;
      previewCv.height = 960;
      setChipGroupActive("outroShortsStyleChips", "sstyle", c.shortsStyle);
      setChipGroupActive("omShortsAnimChips", "sanim", c.shortsAnim || "fade-slide");
      document.getElementById("omOptTicker").hidden = c.shortsStyle !== "ticker";
      document.getElementById("omOptSlot").hidden = c.shortsStyle !== "slot";
      document.getElementById("omOptFloating").hidden = c.shortsStyle !== "floating";
      document.getElementById("omShortsAccent").value = c.shortsAccent;
      document.getElementById("omShortsBullet").value = c.bullet;
      setChipGroupActive("omTickerWidthChips", "twidth", c.shortsTickerWidth);
      document.getElementById("omTickerIntro").value = c.shortsTickerIntro;
      document.getElementById("omTickerBadge").value = c.shortsTickerBadge;
      document.getElementById("omTickerSpeed").value = c.shortsTickerSpeed;
      document.getElementById("omTickerSpeedVal").textContent = String(c.shortsTickerSpeed);
      document.getElementById("omSlotTitle").value = c.shortsSlotTitle;
      document.getElementById("omSlotIntro").value = c.shortsSlotIntro;
      document.getElementById("omSlotDur").value = c.shortsSlotDur;
      document.getElementById("omSlotDurVal").textContent = `${c.shortsSlotDur.toFixed(1)}s`;
      document.getElementById("omFloatTitle").value = c.shortsFloatTitle;
      setChipGroupActive("omFloatCountChips", "fcount", c.shortsFloatCount);
      document.getElementById("omFloatDur").value = c.shortsFloatDur;
      document.getElementById("omFloatDurVal").textContent = `${c.shortsFloatDur.toFixed(1)}s`;
      document.getElementById("omShortsX").value = c.shortsX;
      document.getElementById("omShortsXVal").textContent = `${Math.round(c.shortsX * 10) / 10}%`;
      document.getElementById("omShortsY").value = c.shortsY;
      document.getElementById("omShortsYVal").textContent = `${Math.round(c.shortsY * 10) / 10}%`;
      document.getElementById("omShortsScale").value = c.shortsScale;
      document.getElementById("omShortsScaleVal").textContent = `${c.shortsScale}%`;
      previewCv.classList.add("is-draggable");
    } else {
      previewCv.width = 960;
      previewCv.height = 540;
      setChipGroupActive("outroBgTypeChips", "bgtype", c.bgType);
      const bgLbl = document.getElementById("outroBgNameLbl");
      if (bgLbl) {
        if (c.bgType === "custom" && c.bgName) {
          bgLbl.textContent = `Latar aktif: ${c.bgName}`;
          bgLbl.hidden = false;
        } else {
          bgLbl.hidden = true;
        }
      }
      document.getElementById("omBlur").value = c.blur;
      document.getElementById("omBlurVal").textContent = `${c.blur}px`;
      document.getElementById("omDim").value = c.dim;
      document.getElementById("omDimVal").textContent = `${c.dim}%`;
      document.getElementById("omScrim").value = c.scrim;
      document.getElementById("omScrimVal").textContent = `${c.scrim}%`;
      document.getElementById("omTint").value = c.tint;
      document.getElementById("omTintVal").textContent = `${c.tint}%`;
      document.getElementById("omZoom").value = c.zoom;
      document.getElementById("omZoomVal").textContent = `${c.zoom}%`;
      document.getElementById("omPanX").value = c.panX;
      document.getElementById("omPanXVal").textContent = `${c.panX}%`;
      document.getElementById("omPanY").value = c.panY;
      document.getElementById("omPanYVal").textContent = `${c.panY}%`;
      document.getElementById("omKenBurns").checked = Boolean(c.kenBurns);
      document.getElementById("omDuration").value = c.duration;
      document.getElementById("omDurationVal").textContent = `${c.duration}s`;
      document.getElementById("omFade").value = c.fade;
      document.getElementById("omFadeVal").textContent = `${c.fade.toFixed(1)}s`;
      document.getElementById("omFadeColor").value = c.fadeColor;
      document.getElementById("omFadeEase").checked = Boolean(c.fadeEase);

      setChipGroupActive("omListModeChips", "lmode", c.listMode);
      document.getElementById("omFontSize").value = c.fontSize;
      document.getElementById("omFontSizeVal").textContent = `${c.fontSize}px`;
      document.getElementById("omAutoFit").checked = Boolean(c.autoFit);
      document.getElementById("omScrollSpeedRow").hidden = c.listMode !== "scroll";
      document.getElementById("omScrollSpeed").value = c.scrollSpeed;
      document.getElementById("omScrollSpeedVal").textContent = String(c.scrollSpeed);
      document.getElementById("omTextAnim").value = c.textAnim;
      document.getElementById("omTextAlign").value = c.textAlign;
      document.getElementById("omLongBullet").value = c.bullet;
      document.getElementById("omShowEyebrow").checked = Boolean(c.showEyebrow);
      document.getElementById("omEyebrow").value = c.eyebrow;
      document.getElementById("omShowHeading").checked = Boolean(c.showHeading);
      document.getElementById("omHeading").value = c.heading;
      document.getElementById("omShowDivider").checked = Boolean(c.showDivider);
      document.getElementById("omShowFooter").checked = Boolean(c.showFooter);
      document.getElementById("omFooter").value = c.footer;

      setChipGroupActive("omBorderStyleChips", "bstyle", c.borderStyle);
      document.getElementById("omFxAlpha").value = c.fxAlpha;
      document.getElementById("omFxAlphaVal").textContent = `${c.fxAlpha}%`;
      document.getElementById("omFxSpeed").value = c.fxSpeed;
      document.getElementById("omFxSpeedVal").textContent = `${c.fxSpeed.toFixed(1)}x`;
      document.getElementById("omFxInset").value = c.fxInset;
      document.getElementById("omFxInsetVal").textContent = `${c.fxInset}px`;
      document.getElementById("omFxColor").value = c.fxColor;
      setChipGroupActive("omGuideChips", "guide", c.guide);
      previewCv.classList.toggle("is-draggable", c.bgType !== "solid" && c.zoom > 100);
    }
    refreshModalWarningsAndDur();
    renderModalPreview();
  }

  function openOutroModal() {
    const clip = getSelectedClip();
    if (!clip || !isOutroClip(clip) || !outroModal) return;
    if (!membersLoaded) {
      return showToast("Sebentar, masih memuat daftar member dari PC...", false, 1500);
    }
    pausePlayback();
    outroModalSession += 1;
    modalClipId = clip.id;
    draftMode = clip.mediaType === "member_overlay" ? "short" : "long";
    draftConfig = engine.sanitizeConfig(JSON.parse(JSON.stringify(clip.outroConfig || {})), draftMode);
    draftMembersText = (project.globalMembers || []).join("\n");
    modalTime = Math.min(2.0, Math.max(0, currentTime - clip.start));
    document.getElementById("outroAssetPicker").hidden = true;
    outroModal.hidden = false;
    syncModalControls();
    activateOutroTab(draftMode === "short" ? "overlay" : "bg");
    startModalLoop();
  }

  function closeOutroModal() {
    outroModalSession += 1;
    stopModalLoop();
    if (outroModal) outroModal.hidden = true;
    modalClipId = null;
    draftConfig = null;
  }
  window.closeOutroModal = closeOutroModal;

  if (openOutroModalBtn) openOutroModalBtn.addEventListener("click", openOutroModal);
  document.getElementById("outroModalCloseBtn")?.addEventListener("click", closeOutroModal);
  document.getElementById("outroModalCancelBtn")?.addEventListener("click", closeOutroModal);
  outroModal?.addEventListener("click", e => {
    if (e.target === outroModal) closeOutroModal();
  });

  if (playBtn) {
    playBtn.addEventListener("click", () => {
      if (modalPlaying) stopModalLoop(); else startModalLoop();
    });
  }
  if (timeSlider) {
    timeSlider.addEventListener("input", () => {
      stopModalLoop();
      modalTime = parseFloat(timeSlider.value) || 0;
      refreshModalWarningsAndDur();
      renderModalPreview();
    });
  }

  // Drag langsung di mini-preview modal (Shorts X/Y atau Pan BG 16:9)
  if (previewCv) {
    previewCv.addEventListener("mousedown", e => {
      if (!draftConfig) return;
      const rect = previewCv.getBoundingClientRect();
      const sx = previewCv.width / Math.max(1, rect.width);
      const sy = previewCv.height / Math.max(1, rect.height);
      const startX = e.clientX;
      const startY = e.clientY;
      if (draftMode === "short") {
        const origX = draftConfig.shortsX;
        const origY = draftConfig.shortsY;
        previewCv.classList.add("is-dragging");
        const onMove = mv => {
          const rawCx = (origX / 100) * previewCv.width + (mv.clientX - startX) * sx;
          const rawCy = (origY / 100) * previewCv.height + (mv.clientY - startY) * sy;
          const res = clampAndSnapMemberOverlay(draftConfig, rawCx, rawCy, previewCv.width, previewCv.height, Boolean(mv.altKey));
          draftConfig.shortsX = res.xPct;
          draftConfig.shortsY = res.yPct;
          document.getElementById("omShortsX").value = res.xPct;
          document.getElementById("omShortsXVal").textContent = `${Math.round(res.xPct * 10) / 10}%`;
          document.getElementById("omShortsY").value = res.yPct;
          document.getElementById("omShortsYVal").textContent = `${Math.round(res.yPct * 10) / 10}%`;
          renderModalPreview();
        };
        const onUp = () => {
          previewCv.classList.remove("is-dragging");
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      } else if (draftConfig.bgType !== "solid" && draftConfig.zoom > 100) {
        const origPX = draftConfig.panX;
        const origPY = draftConfig.panY;
        previewCv.classList.add("is-dragging");
        const onMove = mv => {
          draftConfig.panX = Math.max(-100, Math.min(100, Math.round(origPX + ((mv.clientX - startX) / Math.max(1, rect.width)) * 200)));
          draftConfig.panY = Math.max(-100, Math.min(100, Math.round(origPY + ((mv.clientY - startY) / Math.max(1, rect.height)) * 200)));
          document.getElementById("omPanX").value = draftConfig.panX;
          document.getElementById("omPanXVal").textContent = `${draftConfig.panX}%`;
          document.getElementById("omPanY").value = draftConfig.panY;
          document.getElementById("omPanYVal").textContent = `${draftConfig.panY}%`;
          renderModalPreview();
        };
        const onUp = () => {
          previewCv.classList.remove("is-dragging");
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      }
    });
  }

  // Helper bindings for modal sliders / inputs / chips
  const bindSlider = (id, key, valId, fmt, isFloat = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", () => {
      if (!draftConfig) return;
      const v = isFloat ? parseFloat(el.value) : Number(el.value);
      draftConfig[key] = v;
      const ve = document.getElementById(valId);
      if (ve) ve.textContent = fmt(v);
      if (key === "zoom") previewCv.classList.toggle("is-draggable", draftMode === "long" && draftConfig.bgType !== "solid" && v > 100);
      refreshModalWarningsAndDur();
      renderModalPreview();
    });
  };
  bindSlider("omBlur", "blur", "omBlurVal", v => `${v}px`, true);
  bindSlider("omDim", "dim", "omDimVal", v => `${v}%`);
  bindSlider("omScrim", "scrim", "omScrimVal", v => `${v}%`);
  bindSlider("omTint", "tint", "omTintVal", v => `${v}%`);
  bindSlider("omZoom", "zoom", "omZoomVal", v => `${v}%`);
  bindSlider("omPanX", "panX", "omPanXVal", v => `${v}%`);
  bindSlider("omPanY", "panY", "omPanYVal", v => `${v}%`);
  bindSlider("omDuration", "duration", "omDurationVal", v => `${v}s`);
  bindSlider("omFade", "fade", "omFadeVal", v => `${v.toFixed(1)}s`, true);
  bindSlider("omFontSize", "fontSize", "omFontSizeVal", v => `${v}px`);
  bindSlider("omScrollSpeed", "scrollSpeed", "omScrollSpeedVal", v => String(v));
  bindSlider("omFxAlpha", "fxAlpha", "omFxAlphaVal", v => `${v}%`);
  bindSlider("omFxSpeed", "fxSpeed", "omFxSpeedVal", v => `${v.toFixed(1)}x`, true);
  bindSlider("omFxInset", "fxInset", "omFxInsetVal", v => `${v}px`);
  bindSlider("omTickerSpeed", "shortsTickerSpeed", "omTickerSpeedVal", v => String(v));
  bindSlider("omSlotDur", "shortsSlotDur", "omSlotDurVal", v => `${v.toFixed(1)}s`, true);
  bindSlider("omFloatDur", "shortsFloatDur", "omFloatDurVal", v => `${v.toFixed(1)}s`, true);
  bindSlider("omShortsX", "shortsX", "omShortsXVal", v => `${Math.round(v * 10) / 10}%`, true);
  bindSlider("omShortsY", "shortsY", "omShortsYVal", v => `${Math.round(v * 10) / 10}%`, true);
  bindSlider("omShortsScale", "shortsScale", "omShortsScaleVal", v => `${v}%`);

  const bindCheck = (id, key) => {
    document.getElementById(id)?.addEventListener("change", e => {
      if (!draftConfig) return;
      draftConfig[key] = e.target.checked;
      refreshModalWarningsAndDur();
      renderModalPreview();
    });
  };
  bindCheck("omKenBurns", "kenBurns");
  bindCheck("omFadeEase", "fadeEase");
  bindCheck("omAutoFit", "autoFit");
  bindCheck("omShowEyebrow", "showEyebrow");
  bindCheck("omShowHeading", "showHeading");
  bindCheck("omShowDivider", "showDivider");
  bindCheck("omShowFooter", "showFooter");

  const bindInput = (id, key) => {
    document.getElementById(id)?.addEventListener("input", e => {
      if (!draftConfig) return;
      draftConfig[key] = e.target.value;
      refreshModalWarningsAndDur();
      renderModalPreview();
    });
  };
  bindInput("omFadeColor", "fadeColor");
  bindInput("omTextAnim", "textAnim");
  bindInput("omTextAlign", "textAlign");
  bindInput("omLongBullet", "bullet");
  bindInput("omShortsBullet", "bullet");
  bindInput("omEyebrow", "eyebrow");
  bindInput("omHeading", "heading");
  bindInput("omFooter", "footer");
  bindInput("omFxColor", "fxColor");
  bindInput("omShortsAccent", "shortsAccent");
  bindInput("omTickerIntro", "shortsTickerIntro");
  bindInput("omTickerBadge", "shortsTickerBadge");
  bindInput("omSlotTitle", "shortsSlotTitle");
  bindInput("omSlotIntro", "shortsSlotIntro");
  bindInput("omFloatTitle", "shortsFloatTitle");
  bindInput("omLongFontSelect", "fontFamily");
  bindInput("omShortsFontSelect", "fontFamily");

  const bindChips = (containerId, attr, key, cast = null, after = null) => {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.querySelectorAll(".outro-chip").forEach(btn => {
      btn.addEventListener("click", () => {
        if (!draftConfig) return;
        const val = cast ? cast(btn.dataset[attr]) : btn.dataset[attr];
        draftConfig[key] = val;
        setChipGroupActive(containerId, attr, val);
        if (after) after(val);
        refreshModalWarningsAndDur();
        renderModalPreview();
      });
    });
  };
  bindChips("outroBgTypeChips", "bgtype", "bgType", null, val => {
    if (val === "custom" && !draftConfig.bgUrl) document.getElementById("outroPickAssetBtn")?.click();
    previewCv.classList.toggle("is-draggable", val !== "solid" && draftConfig.zoom > 100);
  });
  bindChips("omListModeChips", "lmode", "listMode", null, val => {
    document.getElementById("omScrollSpeedRow").hidden = val !== "scroll";
  });
  bindChips("omBorderStyleChips", "bstyle", "borderStyle");
  bindChips("omGuideChips", "guide", "guide");
  bindChips("outroShortsStyleChips", "sstyle", "shortsStyle", null, val => {
    document.getElementById("omOptTicker").hidden = val !== "ticker";
    document.getElementById("omOptSlot").hidden = val !== "slot";
    document.getElementById("omOptFloating").hidden = val !== "floating";
  });
  bindChips("omShortsAnimChips", "sanim", "shortsAnim");
  bindChips("omTickerWidthChips", "twidth", "shortsTickerWidth");
  bindChips("omFloatCountChips", "fcount", "shortsFloatCount", v => Number(v));

  document.querySelectorAll("#outroPanePos [data-spos]").forEach(btn => {
    btn.addEventListener("click", () => {
      if (!draftConfig) return;
      const [px, py] = btn.dataset.spos.split(",").map(Number);
      draftConfig.shortsX = px;
      draftConfig.shortsY = py;
      document.getElementById("omShortsX").value = px;
      document.getElementById("omShortsXVal").textContent = `${px}%`;
      document.getElementById("omShortsY").value = py;
      document.getElementById("omShortsYVal").textContent = `${py}%`;
      renderModalPreview();
    });
  });

  // Upload Custom Background -> media/ via /api/upload-media
  document.getElementById("outroBgFileInput")?.addEventListener("change", async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !draftConfig) return;
    try {
      const res = await fetch(`/api/upload-media?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        body: file
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal upload background.");
      draftConfig.bgType = "custom";
      draftConfig.bgUrl = data.url;
      draftConfig.bgName = data.displayName || file.name;
      setChipGroupActive("outroBgTypeChips", "bgtype", "custom");
      const bgLbl = document.getElementById("outroBgNameLbl");
      if (bgLbl) { bgLbl.textContent = `Latar aktif: ${draftConfig.bgName}`; bgLbl.hidden = false; }
      const img = preloadImage(data.url);
      if (img) img.addEventListener("load", () => renderModalPreview(), { once: true });
      renderModalPreview();
      showToast("Background outro berhasil diupload!");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Quick-pick Background dari Aset Manga di folder aktif (HD otomatis diprioritaskan)
  document.getElementById("outroPickAssetBtn")?.addEventListener("click", () => {
    const picker = document.getElementById("outroAssetPicker");
    if (!picker) return;
    if (!picker.hidden) { picker.hidden = true; return; }
    picker.innerHTML = "";
    const items = Array.isArray(latestFolderItems) ? latestFolderItems : [];
    if (items.length === 0) {
      picker.innerHTML = '<p class="empty-hint" style="grid-column:1/-1;margin:6px">Belum ada panel di folder Aset Manga.</p>';
    } else {
      for (const it of items) {
        const key = typeof normalizeAssetKey === "function" ? normalizeAssetKey(it.url) : it.url;
        const useUrl = it.hdUrl || (typeof hdPanelMap !== "undefined" ? hdPanelMap.get(key) : null) || it.url;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "outro-asset-thumb" + (draftConfig?.bgUrl === useUrl ? " active" : "");
        btn.innerHTML = `<img src="${escapeHtml(useUrl)}" alt="" loading="lazy" /><span>${escapeHtml(it.name || "Panel")}</span>`;
        btn.addEventListener("click", () => {
          if (!draftConfig) return;
          draftConfig.bgType = "custom";
          draftConfig.bgUrl = useUrl;
          draftConfig.bgName = it.name || "Panel Manga";
          setChipGroupActive("outroBgTypeChips", "bgtype", "custom");
          const bgLbl = document.getElementById("outroBgNameLbl");
          if (bgLbl) { bgLbl.textContent = `Latar aktif: ${draftConfig.bgName}`; bgLbl.hidden = false; }
          picker.hidden = true;
          const img = preloadImage(useUrl);
          if (img) img.addEventListener("load", () => renderModalPreview(), { once: true });
          renderModalPreview();
        });
        picker.appendChild(btn);
      }
    }
    picker.hidden = false;
  });

  // Upload Custom Font -> fonts/ via /api/upload-font (permanen lintas refresh!)
  const handleFontUpload = async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !draftConfig) return;
    try {
      const res = await fetch(`/api/upload-font?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        body: file
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal upload font.");
      await loadCustomFonts(data.fonts || []);
      draftConfig.fontFamily = data.name;
      syncOutroFontSelects();
      refreshModalWarningsAndDur();
      renderModalPreview();
      showToast(`Font "${data.name}" disimpan ke folder fonts/!`);
    } catch (err) {
      showToast(err.message, true);
    }
  };
  document.getElementById("omFontUploadLong")?.addEventListener("change", handleFontUpload);
  document.getElementById("omFontUploadShorts")?.addEventListener("change", handleFontUpload);

  // Daftar Member Global Tools
  const omMembersEl = document.getElementById("omMembersText");
  omMembersEl?.addEventListener("input", e => {
    draftMembersText = e.target.value;
    refreshModalWarningsAndDur();
    renderModalPreview();
  });
  document.getElementById("omMemSortBtn")?.addEventListener("click", () => {
    const list = engine.parseMembersList(draftMembersText).sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
    draftMembersText = list.join("\n");
    omMembersEl.value = draftMembersText;
    refreshModalWarningsAndDur();
    renderModalPreview();
  });
  document.getElementById("omMemDedupBtn")?.addEventListener("click", () => {
    const seen = new Set();
    const uniq = [];
    for (const name of engine.parseMembersList(draftMembersText)) {
      const k = name.toLowerCase();
      if (!seen.has(k)) { seen.add(k); uniq.push(name); }
    }
    draftMembersText = uniq.join("\n");
    omMembersEl.value = draftMembersText;
    refreshModalWarningsAndDur();
    renderModalPreview();
  });
  document.getElementById("omMemCleanBtn")?.addEventListener("click", () => {
    draftMembersText = engine.parseMembersList(draftMembersText).join("\n");
    omMembersEl.value = draftMembersText;
    refreshModalWarningsAndDur();
    renderModalPreview();
  });
  document.getElementById("omMemFileInput")?.addEventListener("change", e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const list = String(reader.result || "").split(/\r?\n|,/).map(s => s.trim()).filter(Boolean);
      if (!list.length) return showToast("File teks kosong / tidak ada nama.", true);
      draftMembersText = list.join("\n");
      omMembersEl.value = draftMembersText;
      refreshModalWarningsAndDur();
      renderModalPreview();
      showToast(`${list.length} nama diimpor dari ${file.name}`);
    };
    reader.readAsText(file);
  });

  // Apply & Persist (tangkap snapshot draft SEBELUM await agar Batal/Escape di tengah save tidak merusak outroConfig)
  document.getElementById("outroModalApplyBtn")?.addEventListener("click", async () => {
    const clip = project.imageClips.find(c => c.id === modalClipId);
    if (!clip || !draftConfig) return closeOutroModal();
    if (!membersLoaded) {
      return showToast("Daftar member belum selesai dimuat, coba sebentar lagi.", true);
    }
    const mySession = outroModalSession;
    const savedMode = draftMode;
    const savedCfg = engine.sanitizeConfig(JSON.parse(JSON.stringify(draftConfig)), savedMode);
    const cleanMembers = engine.parseMembersList(draftMembersText);
    pushUndo();
    await persistGlobalMembers(cleanMembers);
    if (mySession !== outroModalSession) return;
    const latestClip = project.imageClips.find(c => c.id === clip.id);
    if (!latestClip) return closeOutroModal();
    latestClip.outroConfig = savedCfg;
    if (latestClip.mediaType === "outro") preloadOutroClipAssets(latestClip);
    recalcAllOutroDurations();
    engine.clearCaches();
    closeOutroModal();
    syncInspector();
    renderTimeline();
    renderPreview();
    saveProjectState(true);
    showToast(`Pengaturan & ${cleanMembers.length} member tersimpan!`);
  });

  // Load global members from members.json at startup
  loadGlobalMembers();
})();

// =====================================================================
// v4.9.1: SLEEK [ − | ANGKA | + ] STEPPER & DRAG-SCRUB DI INSPECTOR
// =====================================================================
(() => {
  const panel = document.getElementById("inspectorPanel");
  if (!panel) return;

  function stepDecimals(step) {
    const s = String(step);
    const dot = s.indexOf(".");
    return dot === -1 ? 0 : (s.length - dot - 1);
  }

  function applyStep(inp, deltaSteps) {
    const step = parseFloat(inp.step) || 1;
    const dec = stepDecimals(step);
    const cur = parseFloat(inp.value);
    const base = Number.isFinite(cur) ? cur : 0;
    let next = base + deltaSteps * step;
    if (inp.min !== "" && inp.min !== undefined) {
      const mn = parseFloat(inp.min);
      if (Number.isFinite(mn)) next = Math.max(mn, next);
    }
    if (inp.max !== "" && inp.max !== undefined) {
      const mx = parseFloat(inp.max);
      if (Number.isFinite(mx)) next = Math.min(mx, next);
    }
    inp.value = dec > 0 ? Number(next.toFixed(dec)) : Math.round(next);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function attachHoldButton(btn, inp, dir) {
    let holdTimer = null;
    let repInterval = null;
    const stop = () => {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (repInterval) { clearInterval(repInterval); repInterval = null; }
      window.removeEventListener("mouseup", stop);
      window.removeEventListener("mouseleave", stop);
      window.removeEventListener("blur", stop);
    };
    btn.addEventListener("mousedown", e => {
      e.preventDefault();
      e.stopPropagation();
      const mult = e.shiftKey ? 5 : 1;
      applyStep(inp, dir * mult);
      holdTimer = setTimeout(() => {
        repInterval = setInterval(() => applyStep(inp, dir * mult), 55);
      }, 320);
      window.addEventListener("mouseup", stop);
      window.addEventListener("mouseleave", stop);
      window.addEventListener("blur", stop);
    });
  }

  function attachDragScrub(targetEl, inp) {
    if (!targetEl || targetEl.dataset.scrubBound) return;
    targetEl.dataset.scrubBound = "1";
    targetEl.classList.add("scrub-label");
    targetEl.title = (targetEl.title ? targetEl.title + " • " : "") + "Tahan klik & geser kiri/kanan buat ubah angka";
    targetEl.addEventListener("mousedown", e => {
      if (e.button !== 0 || e.target.closest("input, button, select")) return;
      e.preventDefault();
      const startX = e.clientX;
      const startVal = parseFloat(inp.value) || 0;
      const step = parseFloat(inp.step) || 1;
      const dec = stepDecimals(step);
      let moved = false;
      const onMove = mv => {
        const dx = mv.clientX - startX;
        if (!moved && Math.abs(dx) < 3) return;
        moved = true;
        const mult = mv.shiftKey ? 5 : 1;
        const steps = Math.round(dx / 6) * mult;
        let next = startVal + steps * step;
        if (inp.min !== "" && inp.min !== undefined) {
          const mn = parseFloat(inp.min);
          if (Number.isFinite(mn)) next = Math.max(mn, next);
        }
        if (inp.max !== "" && inp.max !== undefined) {
          const mx = parseFloat(inp.max);
          if (Number.isFinite(mx)) next = Math.min(mx, next);
        }
        inp.value = dec > 0 ? Number(next.toFixed(dec)) : Math.round(next);
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (moved) inp.dispatchEvent(new Event("change", { bubbles: true }));
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });
  }

  panel.querySelectorAll('input[type="number"]').forEach(inp => {
    if (inp.disabled || inp.closest(".num-stepper")) return;
    const isCompact = inp.classList.contains("num-sm") || Boolean(inp.closest(".control-row"));
    const wrap = document.createElement("div");
    wrap.className = "num-stepper" + (isCompact ? " compact" : "");

    const btnMinus = document.createElement("button");
    btnMinus.type = "button";
    btnMinus.className = "num-step-btn";
    btnMinus.textContent = "−";
    btnMinus.tabIndex = -1;

    const btnPlus = document.createElement("button");
    btnPlus.type = "button";
    btnPlus.className = "num-step-btn";
    btnPlus.textContent = "+";
    btnPlus.tabIndex = -1;

    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(btnMinus);
    wrap.appendChild(inp);
    wrap.appendChild(btnPlus);

    attachHoldButton(btnMinus, inp, -1);
    attachHoldButton(btnPlus, inp, 1);

    // Attach Premiere-style drag-scrub on parent <label> or sibling label <span>
    const parentLabel = wrap.closest("label");
    if (parentLabel) {
      attachDragScrub(parentLabel, inp);
    } else {
      const ctrlRow = wrap.closest(".control-row");
      const lblSpan = ctrlRow ? ctrlRow.querySelector(":scope > span:first-child") : null;
      if (lblSpan) attachDragScrub(lblSpan, inp);
    }
  });
})();
