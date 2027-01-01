// Mesin render & kalkulasi Auto-Duration untuk Klip Outro (16:9) & Member Overlay (9:16)
// Zero-DOM, deterministik terhadap localTimeSec (100% identik antara Preview & Export WebCodecs 60 FPS GPU)
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.YoraOutroEngine = api;
})(typeof window !== "undefined" ? window : globalThis, () => {
  const DEFAULT_BG_URL = "/assets/outro-default-bg.jpg";

  const FONT_STACKS = {
    system: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    sans: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", Cambria, serif',
    rounded: '"Segoe UI Rounded", "Trebuchet MS", "Nunito", system-ui, sans-serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Courier New", monospace'
  };

  const DEFAULT_LONG_CONFIG = {
    mode: "long",
    bgType: "default", // "default" | "solid" | "custom"
    bgUrl: "",
    bgName: "",
    blur: 0,
    dim: 22,
    scrim: 68,
    tint: 18,
    zoom: 100,
    panX: 0,
    panY: 0,
    kenBurns: true,

    listMode: "static1", // "static1" | "static2" | "scroll"
    fontSize: 30,
    autoFit: true,
    scrollSpeed: 38,
    textAnim: "fade", // "none" | "fade" | "slide"
    textAlign: "left", // "left" | "center"
    bullet: "✦",
    fontFamily: "system",
    showEyebrow: true,
    eyebrow: "MEMBERSHIP",
    showHeading: true,
    heading: "Makasih udah nemenin bercerita",
    showDivider: true,
    showFooter: true,
    footer: "NAMA CHANNEL",

    borderStyle: "mana", // "none" | "mana" | "wind" | "both"
    fxAlpha: 60,
    fxSpeed: 0.7,
    fxInset: 36,
    fxColor: "#62C4F5",
    guide: "1", // "off" | "1" | "2"

    duration: 19,
    fade: 1.0,
    fadeColor: "#121418",
    fadeEase: true
  };

  const DEFAULT_SHORT_CONFIG = {
    mode: "short",
    shortsStyle: "ticker", // "ticker" | "slot" | "floating"
    shortsAnim: "fade-slide", // "fade-slide" | "fade-pop" | "fade" | "none"
    shortsX: 50,
    shortsY: 70,
    shortsScale: 100,
    shortsAccent: "#62C4F5",
    bullet: "✦",
    fontFamily: "system",

    shortsTickerWidth: "full", // "full" | "compact"
    shortsTickerIntro: "Terima kasih untuk semua",
    shortsTickerBadge: "MEMBERSHIP",
    shortsTickerSpeed: 300,

    shortsSlotTitle: "MEMBER SHOUTOUT",
    shortsSlotIntro: "Terima kasih dukungannya!",
    shortsSlotDur: 2.2,

    shortsFloatTitle: "Makasih buat semua member:",
    shortsFloatCount: 2, // 1 | 2 | 3
    shortsFloatDur: 2.8
  };

  // --- Utilities ---
  function clampNum(val, min, max, fallback) {
    const n = typeof val === "number" ? val : parseFloat(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function sanitizeHex(val, fallback) {
    if (typeof val !== "string") return fallback;
    const s = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    }
    return fallback;
  }

  function pickEnum(val, allowed, fallback) {
    return allowed.indexOf(val) !== -1 ? val : fallback;
  }

  function hexToRgba(hex, alpha) {
    const c = sanitizeHex(hex, "#62C4F5").slice(1);
    const r = parseInt(c.slice(0, 2), 16);
    const g = parseInt(c.slice(2, 4), 16);
    const b = parseInt(c.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function parseMembersList(input) {
    if (Array.isArray(input)) {
      return input.map(s => String(s ?? "").trim()).filter(Boolean);
    }
    return String(input ?? "")
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
  }

  function sanitizeConfig(raw, modeHint) {
    const src = (raw && typeof raw === "object") ? raw : {};
    const mode = modeHint === "short" || src.mode === "short" ? "short" : "long";
    if (mode === "short") {
      const d = DEFAULT_SHORT_CONFIG;
      return {
        mode: "short",
        shortsStyle: pickEnum(src.shortsStyle, ["ticker", "slot", "floating"], d.shortsStyle),
        shortsAnim: pickEnum(src.shortsAnim, ["fade-slide", "fade-pop", "fade", "none"], d.shortsAnim),
        shortsX: clampNum(src.shortsX, 0, 100, d.shortsX),
        shortsY: clampNum(src.shortsY, 0, 100, d.shortsY),
        shortsScale: Math.round(clampNum(src.shortsScale, 40, 150, d.shortsScale)),
        shortsAccent: sanitizeHex(src.shortsAccent, d.shortsAccent),
        bullet: typeof src.bullet === "string" ? src.bullet.slice(0, 4) : d.bullet,
        fontFamily: typeof src.fontFamily === "string" && src.fontFamily.trim() ? src.fontFamily.trim() : d.fontFamily,

        shortsTickerWidth: pickEnum(src.shortsTickerWidth, ["full", "compact"], d.shortsTickerWidth),
        shortsTickerIntro: typeof src.shortsTickerIntro === "string" ? src.shortsTickerIntro : d.shortsTickerIntro,
        shortsTickerBadge: typeof src.shortsTickerBadge === "string" ? src.shortsTickerBadge : d.shortsTickerBadge,
        shortsTickerSpeed: Math.round(clampNum(src.shortsTickerSpeed, 100, 480, d.shortsTickerSpeed)),

        shortsSlotTitle: typeof src.shortsSlotTitle === "string" ? src.shortsSlotTitle : d.shortsSlotTitle,
        shortsSlotIntro: typeof src.shortsSlotIntro === "string" ? src.shortsSlotIntro : d.shortsSlotIntro,
        shortsSlotDur: clampNum(src.shortsSlotDur, 1.2, 5.0, d.shortsSlotDur),

        shortsFloatTitle: typeof src.shortsFloatTitle === "string" ? src.shortsFloatTitle : d.shortsFloatTitle,
        shortsFloatCount: Math.round(clampNum(src.shortsFloatCount, 1, 3, d.shortsFloatCount)),
        shortsFloatDur: clampNum(src.shortsFloatDur, 1.5, 6.0, d.shortsFloatDur)
      };
    }

    const d = DEFAULT_LONG_CONFIG;
    return {
      mode: "long",
      bgType: pickEnum(src.bgType, ["default", "solid", "custom"], d.bgType),
      bgUrl: typeof src.bgUrl === "string" ? src.bgUrl : d.bgUrl,
      bgName: typeof src.bgName === "string" ? src.bgName : d.bgName,
      blur: clampNum(src.blur, 0, 24, d.blur),
      dim: clampNum(src.dim, 0, 85, d.dim),
      scrim: clampNum(src.scrim, 0, 95, d.scrim),
      tint: clampNum(src.tint, 0, 65, d.tint),
      zoom: clampNum(src.zoom, 100, 180, d.zoom),
      panX: clampNum(src.panX, -100, 100, d.panX),
      panY: clampNum(src.panY, -100, 100, d.panY),
      kenBurns: typeof src.kenBurns === "boolean" ? src.kenBurns : d.kenBurns,

      listMode: pickEnum(src.listMode, ["static1", "static2", "scroll"], d.listMode),
      fontSize: Math.round(clampNum(src.fontSize, 16, 44, d.fontSize)),
      autoFit: typeof src.autoFit === "boolean" ? src.autoFit : d.autoFit,
      scrollSpeed: Math.round(clampNum(src.scrollSpeed, 14, 90, d.scrollSpeed)),
      textAnim: pickEnum(src.textAnim, ["none", "fade", "slide"], d.textAnim),
      textAlign: pickEnum(src.textAlign, ["left", "center"], d.textAlign),
      bullet: typeof src.bullet === "string" ? src.bullet.slice(0, 4) : d.bullet,
      fontFamily: typeof src.fontFamily === "string" && src.fontFamily.trim() ? src.fontFamily.trim() : d.fontFamily,
      showEyebrow: typeof src.showEyebrow === "boolean" ? src.showEyebrow : d.showEyebrow,
      eyebrow: typeof src.eyebrow === "string" ? src.eyebrow : d.eyebrow,
      showHeading: typeof src.showHeading === "boolean" ? src.showHeading : d.showHeading,
      heading: typeof src.heading === "string" ? src.heading : d.heading,
      showDivider: typeof src.showDivider === "boolean" ? src.showDivider : d.showDivider,
      showFooter: typeof src.showFooter === "boolean" ? src.showFooter : d.showFooter,
      footer: typeof src.footer === "string" ? src.footer : d.footer,

      borderStyle: pickEnum(src.borderStyle, ["none", "mana", "wind", "both"], d.borderStyle),
      fxAlpha: Math.round(clampNum(src.fxAlpha, 15, 100, d.fxAlpha)),
      fxSpeed: clampNum(src.fxSpeed, 0.2, 2.0, d.fxSpeed),
      fxInset: Math.round(clampNum(src.fxInset, 18, 68, d.fxInset)),
      fxColor: sanitizeHex(src.fxColor, d.fxColor),
      guide: pickEnum(src.guide, ["off", "1", "2"], d.guide),

      duration: Math.round(clampNum(src.duration, 8, 30, d.duration)),
      fade: clampNum(src.fade, 0, 2.5, d.fade),
      fadeColor: sanitizeHex(src.fadeColor, d.fadeColor),
      fadeEase: typeof src.fadeEase === "boolean" ? src.fadeEase : d.fadeEase
    };
  }

  function getFontCss(weight, px, fontFamily) {
    const fam = String(fontFamily || "system").trim();
    let stack = FONT_STACKS.system;
    if (FONT_STACKS[fam]) {
      stack = FONT_STACKS[fam];
    } else if (fam && fam !== "custom") {
      stack = `"${fam.replace(/"/g, "")}", ${FONT_STACKS.system}`;
    }
    return `${weight} ${px}px ${stack}`;
  }

  function createFallbackMeasureCtx() {
    if (typeof document !== "undefined") {
      return document.createElement("canvas").getContext("2d");
    }
    return {
      font: "",
      measureText(str) {
        const m = /(\d+(?:\.\d+)?)px/.exec(this.font || "");
        const px = m ? parseFloat(m[1]) : 24;
        return { width: String(str || "").length * px * 0.54 };
      }
    };
  }

  let sharedMeasureCtx = null;
  function getMeasureCtx(opt) {
    if (opt && typeof opt.measureText === "function") return opt;
    if (!sharedMeasureCtx) sharedMeasureCtx = createFallbackMeasureCtx();
    return sharedMeasureCtx;
  }

  // --- Keyed LRU Offscreen Caches (menghindari thrashing antar preview utama, modal, & export) ---
  function setLru(map, key, val, max) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > max) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
    return val;
  }

  const bgBlurCacheMap = new Map(); // max 6
  const textCacheMap = new Map(); // max 6
  const scrollCacheMap = new Map(); // max 4
  const slotRollCacheMap = new Map(); // max 4

  function clearCaches() {
    bgBlurCacheMap.clear();
    textCacheMap.clear();
    scrollCacheMap.clear();
    slotRollCacheMap.clear();
  }

  function getOffscreen(map, key, w, h, max) {
    if (typeof document === "undefined") return null;
    const hit = map.get(key);
    if (hit) {
      map.delete(key);
      map.set(key, hit);
      if (hit.canvas.width !== w || hit.canvas.height !== h) {
        hit.canvas.width = w;
        hit.canvas.height = h;
      }
      return hit;
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const entry = { canvas, ctx: canvas.getContext("2d") };
    return setLru(map, key, entry, max);
  }

  // --- Drawing Math Helpers ---
  function roundRectPath(c, x, y, w, h, r) {
    const cr = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + cr, y);
    c.lineTo(x + w - cr, y);
    c.quadraticCurveTo(x + w, y, x + w, y + cr);
    c.lineTo(x + w, y + h - cr);
    c.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
    c.lineTo(x + cr, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - cr);
    c.lineTo(x, y + cr);
    c.quadraticCurveTo(x, y, x + cr, y);
    c.closePath();
  }

  function pointOnRoundedRect(x, y, w, h, r, p) {
    const cr = Math.max(0, Math.min(r, w / 2, h / 2));
    const sw = Math.max(0, w - 2 * cr);
    const sh = Math.max(0, h - 2 * cr);
    const arc = 0.5 * Math.PI * cr;
    const perim = 2 * sw + 2 * sh + 4 * arc;
    if (perim <= 0) return { x, y };

    let d = (((p % 1) + 1) % 1) * perim;
    if (d <= sw) return { x: x + cr + d, y };
    d -= sw;
    if (d <= arc) {
      const a = -Math.PI / 2 + (d / cr);
      return { x: x + w - cr + Math.cos(a) * cr, y: y + cr + Math.sin(a) * cr };
    }
    d -= arc;
    if (d <= sh) return { x: x + w, y: y + cr + d };
    d -= sh;
    if (d <= arc) {
      const a = d / cr;
      return { x: x + w - cr + Math.cos(a) * cr, y: y + h - cr + Math.sin(a) * cr };
    }
    d -= arc;
    if (d <= sw) return { x: x + w - cr - d, y: y + h };
    d -= sw;
    if (d <= arc) {
      const a = Math.PI / 2 + (d / cr);
      return { x: x + cr + Math.cos(a) * cr, y: y + h - cr + Math.sin(a) * cr };
    }
    d -= arc;
    if (d <= sh) return { x, y: y + h - cr - d };
    d -= sh;
    const a = Math.PI + (cr > 0 ? Math.min(arc, d) / cr : 0);
    return { x: x + cr + Math.cos(a) * cr, y: y + cr + Math.sin(a) * cr };
  }

  function fitTextWithEllipsis(c, text, maxW) {
    if (!text || maxW <= 0) return { text: "", truncated: false };
    if (c.measureText(text).width <= maxW) return { text, truncated: false };
    const ell = "…";
    const ellW = c.measureText(ell).width;
    if (ellW >= maxW) return { text: ell, truncated: true };
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (c.measureText(text.slice(0, mid)).width + ellW <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return { text: text.slice(0, Math.max(1, lo)).trimEnd() + ell, truncated: true };
  }

  function wrapTextLines(c, text, maxW, maxLines) {
    const clean = String(text || "").trim();
    if (!clean) return [];
    const words = clean.split(/\s+/);
    const lines = [];
    let cur = "";
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const next = cur ? cur + " " + w : w;
      if (c.measureText(next).width <= maxW || !cur) {
        cur = next;
      } else {
        lines.push(cur);
        cur = w;
        if (lines.length === maxLines - 1) {
          lines.push(fitTextWithEllipsis(c, words.slice(i).join(" "), maxW).text);
          return lines;
        }
      }
    }
    if (cur) lines.push(fitTextWithEllipsis(c, cur, maxW).text);
    return lines;
  }

  function easeOutCubic(x) {
    const t = Math.min(1, Math.max(0, x));
    return 1 - Math.pow(1 - t, 3);
  }

  function easeInOutCubic(x) {
    const t = Math.min(1, Math.max(0, x));
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutBackSoft(x) {
    const t = Math.min(1, Math.max(0, x));
    const c1 = 1.35;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  const SHORTS_ANIM_DUR = 0.4;

  // --- Auto-Duration Engine (Rumus Asli Yora Outro Studio v1.2) ---
  function isAutoDurationActive(config) {
    if (!config) return false;
    return config.mode === "short" || (config.mode !== "short" && config.listMode === "scroll");
  }

  function computeShortsTickerAutoDuration(rawConfig, rawMembers, optMeasureCtx) {
    const cfg = sanitizeConfig(rawConfig, "short");
    const members = parseMembersList(rawMembers);
    const mCtx = getMeasureCtx(optMeasureCtx);
    const stripW = cfg.shortsTickerWidth === "full" ? 1080 : 940;
    const introText = (cfg.shortsTickerIntro || "").trim();
    const bulletChar = cfg.bullet || "";
    const speed = Math.max(40, cfg.shortsTickerSpeed);
    const exitPad = cfg.shortsAnim === "none" ? 0 : SHORTS_ANIM_DUR;

    mCtx.font = getFontCss("600", 26, cfg.fontFamily);
    const introW = introText ? mCtx.measureText(introText).width : 0;
    const gapIntro = introText ? 20 : 0;
    const startBadgeX = stripW + 18 + introW + gapIntro;
    const tDock = startBadgeX / speed;

    if (members.length === 0) {
      return Math.max(4, Math.round((tDock + 1.5 + exitPad) * 10) / 10);
    }

    const gapAfterBadge = 36;
    const memberGap = 46;
    mCtx.font = getFontCss("500", 27, cfg.fontFamily);
    const bulletW = bulletChar ? (mCtx.measureText(bulletChar).width + 12) : 0;
    const totalMembersW = members.reduce((acc, name) => acc + bulletW + mCtx.measureText(name).width + memberGap, 0) - memberGap;
    const dur = tDock + (gapAfterBadge + totalMembersW) / speed + 0.35 + exitPad;
    return Math.max(4, Math.round(dur * 10) / 10);
  }

  function getEffectiveDuration(rawConfig, rawMembers, optMeasureCtx) {
    const cfg = sanitizeConfig(rawConfig, rawConfig?.mode);
    const members = parseMembersList(rawMembers);
    if (cfg.mode === "short") {
      const animPad = cfg.shortsAnim === "none" ? 0 : (SHORTS_ANIM_DUR * 2);
      if (cfg.shortsStyle === "slot") {
        const intro = (cfg.shortsSlotIntro || "").trim();
        const memberHold = Math.max(1.2, cfg.shortsSlotDur);
        const rollDur = Math.min(0.45, memberHold * 0.28);
        const introSpan = intro ? (1.5 + rollDur) : 0;
        if (members.length === 0) return Math.max(3, Math.round((introSpan + 1.5 + animPad) * 10) / 10);
        return Math.max(3, Math.round((introSpan + members.length * memberHold + animPad) * 10) / 10);
      }
      if (cfg.shortsStyle === "floating") {
        const perPage = Math.max(1, Math.min(3, cfg.shortsFloatCount));
        const pageDur = Math.max(1.5, cfg.shortsFloatDur);
        if (members.length === 0) return Math.round((3 + animPad) * 10) / 10;
        const pagesCount = Math.ceil(members.length / perPage);
        return Math.max(2.5, Math.round((pagesCount * pageDur + animPad) * 10) / 10);
      }
      return computeShortsTickerAutoDuration(cfg, members, optMeasureCtx);
    }

    if (cfg.listMode === "scroll") {
      if (members.length === 0) return 8;
      const fontPx = Math.round(cfg.fontSize);
      const lineH = Math.round(fontPx * 1.72);
      const totalH = members.length * lineH + 72;
      const speed = Math.max(14, cfg.scrollSpeed);
      const minDur = Math.max(6, cfg.fade * 2 + 4);
      return Math.max(minDur, Math.round((totalH / speed) * 10) / 10);
    }
    return cfg.duration;
  }

  // --- Outro 16:9 Helpers ---
  function getCachedBgSource(img, bgKey, W, H, blurVal) {
    const imgW = img.naturalWidth || img.width || 0;
    const imgH = img.naturalHeight || img.height || 0;
    const blurPx = (blurVal / 1080) * H;
    if (blurPx <= 0.1 || imgW <= 0 || imgH <= 0 || typeof document === "undefined") {
      return { src: img, sx: 0, sy: 0, sw: imgW, sh: imgH };
    }

    const key = `${bgKey}_${imgW}x${imgH}_${W}x${H}_${blurPx.toFixed(1)}`;
    const hit = bgBlurCacheMap.get(key);
    if (hit) {
      bgBlurCacheMap.delete(key);
      bgBlurCacheMap.set(key, hit);
      return hit;
    }

    let targetW = W;
    let targetH = Math.max(1, Math.round(targetW * (imgH / imgW)));
    const pad = Math.ceil(blurPx * 3);
    // Clamp sisi maksimum canvas agar panel manga vertikal super tinggi tidak melewati batas Chromium / OOM
    const maxCacheSide = 4096;
    const rawCacheW = targetW + pad * 2;
    const rawCacheH = targetH + pad * 2;
    const clampScale = Math.min(1, maxCacheSide / Math.max(1, rawCacheW, rawCacheH));
    const effPad = Math.max(0, Math.round(pad * clampScale));
    targetW = Math.max(16, Math.round(targetW * clampScale));
    targetH = Math.max(16, Math.round(targetH * clampScale));
    const cacheW = targetW + effPad * 2;
    const cacheH = targetH + effPad * 2;
    const effBlurPx = blurPx * clampScale;

    const canvas = document.createElement("canvas");
    canvas.width = cacheW;
    canvas.height = cacheH;
    const bCtx = canvas.getContext("2d");
    bCtx.fillStyle = "#121418";
    bCtx.fillRect(0, 0, cacheW, cacheH);
    bCtx.imageSmoothingEnabled = true;
    bCtx.imageSmoothingQuality = "high";

    const coverScale = Math.max(cacheW / imgW, cacheH / imgH);
    const cw = imgW * coverScale;
    const ch = imgH * coverScale;
    const cx = (cacheW - cw) / 2;
    const cy = (cacheH - ch) / 2;

    if (typeof bCtx.filter === "string") {
      bCtx.filter = `blur(${effBlurPx.toFixed(1)}px)`;
      bCtx.drawImage(img, cx, cy, cw, ch);
      bCtx.filter = "none";
    } else {
      const factor = Math.max(2, Math.min(20, Math.round(effBlurPx * 0.9)));
      const tiny = document.createElement("canvas");
      tiny.width = Math.max(8, Math.round(cacheW / factor));
      tiny.height = Math.max(8, Math.round(cacheH / factor));
      const tCtx = tiny.getContext("2d");
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = "high";
      tCtx.drawImage(img, cx / factor, cy / factor, cw / factor, ch / factor);
      bCtx.drawImage(tiny, 0, 0, cacheW, cacheH);
    }

    return setLru(bgBlurCacheMap, key, { src: canvas, sx: effPad, sy: effPad, sw: targetW, sh: targetH }, 6);
  }

  function getBgGeometry(cfg, img, W, H, t, effDur) {
    const imgW = img.naturalWidth || img.width || 1;
    const imgH = img.naturalHeight || img.height || 1;
    const progress = effDur > 0 ? Math.min(1, Math.max(0, t / effDur)) : 0;
    const kbScale = cfg.kenBurns ? (1 + progress * 0.045) : 1;
    const userZoom = (cfg.zoom / 100) * kbScale;
    const scale = Math.max(W / imgW, H / imgH) * userZoom;
    const dw = imgW * scale;
    const dh = imgH * scale;
    const maxPanX = Math.max(0, (dw - W) / 2);
    const maxPanY = Math.max(0, (dh - H) / 2);
    const dx = (W - dw) / 2 + (cfg.panX / 100) * maxPanX;
    const dy = (H - dh) / 2 + (cfg.panY / 100) * maxPanY;
    return { dx, dy, dw, dh, maxPanX, maxPanY };
  }

  function drawOutroBackground(c, cfg, bgImg, bgKey, W, H, t, effDur) {
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    // Fallback matte gelap lembut (#0B132B -> #121418) bila solid atau file default belum tersedia
    c.fillStyle = "#0B132B";
    c.fillRect(0, 0, W, H);

    const hasImg = cfg.bgType !== "solid" && bgImg && (bgImg.complete !== false) && (bgImg.naturalWidth || bgImg.width) > 0;
    if (hasImg) {
      c.save();
      const srcObj = getCachedBgSource(bgImg, bgKey || "bg", W, H, cfg.blur);
      const geo = getBgGeometry(cfg, bgImg, W, H, t, effDur);
      c.drawImage(srcObj.src, srcObj.sx, srcObj.sy, srcObj.sw, srcObj.sh, geo.dx, geo.dy, geo.dw, geo.dh);
      c.restore();
    } else {
      const g = c.createRadialGradient(W * 0.25, H * 0.25, 20, W * 0.25, H * 0.25, W * 0.85);
      g.addColorStop(0, "rgba(38, 68, 138, 0.26)");
      g.addColorStop(0.6, "rgba(18, 20, 24, 0.65)");
      g.addColorStop(1, "rgba(11, 19, 43, 0.92)");
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }

    if (cfg.dim > 0) {
      c.fillStyle = `rgba(10, 12, 16, ${cfg.dim / 100})`;
      c.fillRect(0, 0, W, H);
    }

    if (cfg.tint > 0) {
      c.fillStyle = `rgba(11, 19, 43, ${cfg.tint / 100})`;
      c.fillRect(0, 0, W, H);
    }

    if (cfg.scrim > 0) {
      const scrim = c.createLinearGradient(0, 0, W * 0.68, 0);
      const a = cfg.scrim / 100;
      scrim.addColorStop(0, `rgba(18, 20, 24, ${Math.min(0.95, a * 1.05)})`);
      scrim.addColorStop(0.55, `rgba(18, 20, 24, ${a * 0.72})`);
      scrim.addColorStop(1, "rgba(18, 20, 24, 0)");
      c.fillStyle = scrim;
      c.fillRect(0, 0, W, H);
    }
  }

  function drawOuterFrameEffects(c, cfg, W, H, t) {
    if (cfg.borderStyle === "none") return;

    const scale = W / 1920;
    const inset = cfg.fxInset * scale;
    const alpha = cfg.fxAlpha / 100;
    const speed = cfg.fxSpeed;
    const col = cfg.fxColor;
    const cornerR = 18 * scale;
    const rx = inset;
    const ry = inset;
    const rw = W - inset * 2;
    const rh = H - inset * 2;

    c.save();

    if (cfg.borderStyle === "mana" || cfg.borderStyle === "both") {
      roundRectPath(c, rx, ry, rw, rh, cornerR);
      c.strokeStyle = hexToRgba(col, 0.22 * alpha);
      c.lineWidth = 1.5 * scale;
      c.stroke();

      const pulses = [0, 0.5];
      const layers = 14;
      const trailLen = 0.14;
      const steps = 36;
      for (const offset of pulses) {
        const head = (t * 0.045 * speed + offset) % 1;
        for (let l = layers; l >= 1; l--) {
          const frac = l / layers;
          const segLen = trailLen * frac;
          const subSteps = Math.max(4, Math.round(steps * frac));
          c.beginPath();
          for (let i = 0; i <= subSteps; i++) {
            const p = head - (i / subSteps) * segLen;
            const pt = pointOnRoundedRect(rx, ry, rw, rh, cornerR, p);
            if (i === 0) c.moveTo(pt.x, pt.y);
            else c.lineTo(pt.x, pt.y);
          }
          c.strokeStyle = hexToRgba(col, (0.095 + (1 - frac) * 0.085) * alpha);
          c.lineWidth = (1.4 + (1 - frac) * 2.2) * scale;
          c.lineCap = "round";
          c.lineJoin = "round";
          c.stroke();
        }
        const hp = pointOnRoundedRect(rx, ry, rw, rh, cornerR, head);
        const orb = c.createRadialGradient(hp.x, hp.y, 0, hp.x, hp.y, 18 * scale);
        orb.addColorStop(0, hexToRgba("#E5E8EE", 0.78 * alpha));
        orb.addColorStop(0.35, hexToRgba(col, 0.45 * alpha));
        orb.addColorStop(1, hexToRgba(col, 0));
        c.fillStyle = orb;
        c.beginPath();
        c.arc(hp.x, hp.y, 18 * scale, 0, Math.PI * 2);
        c.fill();
      }
    }

    if (cfg.borderStyle === "wind" || cfg.borderStyle === "both") {
      const drawEdgeLine = (yPos) => {
        const lg = c.createLinearGradient(rx, 0, rx + rw, 0);
        lg.addColorStop(0, hexToRgba(col, 0));
        lg.addColorStop(0.18, hexToRgba(col, 0.28 * alpha));
        lg.addColorStop(0.82, hexToRgba(col, 0.28 * alpha));
        lg.addColorStop(1, hexToRgba(col, 0));
        c.strokeStyle = lg;
        c.lineWidth = 1.2 * scale;
        c.beginPath();
        c.moveTo(rx, yPos);
        c.lineTo(rx + rw, yPos);
        c.stroke();
      };
      if (cfg.borderStyle === "wind") {
        drawEdgeLine(ry);
        drawEdgeLine(ry + rh);
      }

      const ribbons = [
        { yBase: ry + 10 * scale, amp: 12 * scale, freq: 0.0042, speedMul: 1.0, phase: 0.4, dir: 1 },
        { yBase: ry + rh - 10 * scale, amp: 14 * scale, freq: 0.0036, speedMul: 0.85, phase: 2.6, dir: -1 },
        { yBase: ry + 26 * scale, amp: 8 * scale, freq: 0.0055, speedMul: 1.25, phase: 4.1, dir: 1 }
      ];
      ribbons.forEach((rb, idx) => {
        const cycle = ((t * 0.14 * speed * rb.speedMul + idx * 0.37) % 1.4) - 0.2;
        const centerX = rb.dir > 0 ? cycle * W : (1 - cycle) * W;
        const ribbonW = W * 0.42;
        const xStart = centerX - ribbonW / 2;
        const steps = 40;
        for (let s = 0; s < steps; s++) {
          const u1 = s / steps;
          const u2 = (s + 1) / steps;
          const uMid = (u1 + u2) / 2;
          const x1 = xStart + u1 * ribbonW;
          const x2 = xStart + u2 * ribbonW;
          const y1 = rb.yBase + Math.sin((x1 / scale) * rb.freq + t * 1.4 * speed + rb.phase) * rb.amp;
          const y2 = rb.yBase + Math.sin((x2 / scale) * rb.freq + t * 1.4 * speed + rb.phase) * rb.amp;
          const bell = Math.sin(uMid * Math.PI);
          const a = Math.pow(bell, 1.8) * (idx === 2 ? 0.28 : 0.48) * alpha;
          c.beginPath();
          c.moveTo(x1, y1);
          c.lineTo(x2, y2);
          c.strokeStyle = hexToRgba(col, a);
          c.lineWidth = (1.1 + bell * 2.1) * scale;
          c.lineCap = "butt";
          c.stroke();
        }
      });
    }

    c.restore();
  }

  function computeLayoutMetrics(cfg, W, H) {
    const scale = W / 1920;
    const padX = Math.max(cfg.fxInset + 56, 110) * scale;
    const topY = Math.max(cfg.fxInset + 88, 140) * scale;
    const footerY = H - Math.max(cfg.fxInset + 48, 86) * scale;
    let safeRight = W - padX;
    if (cfg.guide === "1") safeRight = W * 0.55;
    else if (cfg.guide === "2") safeRight = W * 0.455;
    const areaW = Math.max(300 * scale, safeRight - padX);
    const anchorX = cfg.textAlign === "center" ? padX + areaW / 2 : padX;
    return { scale, padX, topY, footerY, areaW, anchorX };
  }

  function drawBulletAndText(c, cfg, name, x, y, maxW, fontPx, alphaMul) {
    const isCenter = cfg.textAlign === "center";
    const bulletChar = cfg.bullet || "";
    c.font = getFontCss("500", fontPx, cfg.fontFamily);
    if (bulletChar) {
      const bw = c.measureText(bulletChar).width;
      const gap = Math.round(fontPx * 0.44);
      const totalBullet = bw + gap;
      const availTextW = Math.max(40, maxW - totalBullet);
      const fit = fitTextWithEllipsis(c, name, availTextW);
      const nameW = c.measureText(fit.text).width;
      const startX = isCenter ? (x - (totalBullet + nameW) / 2) : x;
      c.textAlign = "left";
      c.fillStyle = hexToRgba(cfg.fxColor, 0.85 * alphaMul);
      c.fillText(bulletChar, startX, y);
      c.fillStyle = `rgba(229, 232, 238, ${0.96 * alphaMul})`;
      c.fillText(fit.text, startX + totalBullet, y);
      return fit.truncated;
    }
    const fit = fitTextWithEllipsis(c, name, maxW);
    c.textAlign = isCenter ? "center" : "left";
    c.fillStyle = `rgba(229, 232, 238, ${0.96 * alphaMul})`;
    c.fillText(fit.text, x, y);
    return fit.truncated;
  }

  function computeStaticFit(c, cfg, members, baseFontPx, areaW, listAreaH, scale) {
    const minPx = Math.max(12, Math.round(14 * scale));
    const colGap = cfg.listMode === "static2" ? (areaW / 2) : areaW;
    const colMaxW = cfg.listMode === "static2" ? Math.max(120 * scale, colGap - 28 * scale) : areaW;
    const rowsNeeded = cfg.listMode === "static2" ? Math.ceil(members.length / 2) : members.length;

    const testFit = (px) => {
      const lh = Math.round(px * 1.66);
      const fitsVert = rowsNeeded === 0 || ((rowsNeeded - 1) * lh + px <= listAreaH + 8 * scale);
      if (!fitsVert) return false;
      c.font = getFontCss("500", px, cfg.fontFamily);
      const bulletExtra = cfg.bullet ? (c.measureText(cfg.bullet).width + px * 0.44) : 0;
      for (let i = 0; i < members.length; i++) {
        if (c.measureText(members[i]).width + bulletExtra > colMaxW) return false;
      }
      return true;
    };

    let chosenPx = baseFontPx;
    if (cfg.autoFit && members.length > 0) {
      while (chosenPx > minPx && !testFit(chosenPx)) chosenPx -= 1;
    }
    return { fontPx: chosenPx, lineH: Math.round(chosenPx * 1.66), colGap, colMaxW };
  }

  function drawHeaderAndFooter(c, cfg, m, animAlpha, animOffsetY) {
    const scale = m.scale;
    const isCenter = cfg.textAlign === "center";
    c.save();
    c.textAlign = isCenter ? "center" : "left";
    c.textBaseline = "alphabetic";
    c.shadowColor = "rgba(8, 10, 14, 0.78)";
    c.shadowBlur = 14 * scale;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 2 * scale;

    let cursorY = m.topY + animOffsetY;

    if (cfg.showEyebrow && (cfg.eyebrow || "").trim()) {
      c.fillStyle = hexToRgba(cfg.fxColor, 0.92 * animAlpha);
      c.font = getFontCss("600", Math.round(24 * scale), cfg.fontFamily);
      const fit = fitTextWithEllipsis(c, cfg.eyebrow.trim(), m.areaW);
      c.fillText(fit.text, m.anchorX, cursorY);
      cursorY += 56 * scale;
    }

    if (cfg.showHeading && (cfg.heading || "").trim()) {
      c.fillStyle = `rgba(229, 232, 238, ${animAlpha})`;
      const headPx = Math.round(46 * scale);
      c.font = getFontCss("700", headPx, cfg.fontFamily);
      const lines = wrapTextLines(c, cfg.heading, m.areaW, 2);
      lines.forEach((line, idx) => {
        c.fillText(line, m.anchorX, cursorY + idx * (headPx * 1.18));
      });
      cursorY += (lines.length - 1) * (headPx * 1.18) + 28 * scale;
    }

    if (cfg.showDivider) {
      c.shadowBlur = 0;
      const divW = Math.min(260 * scale, m.areaW);
      const divX = isCenter ? m.anchorX - divW / 2 : m.padX;
      const divGrad = c.createLinearGradient(divX, 0, divX + divW, 0);
      if (isCenter) {
        divGrad.addColorStop(0, hexToRgba(cfg.fxColor, 0));
        divGrad.addColorStop(0.5, hexToRgba(cfg.fxColor, 0.78 * animAlpha));
        divGrad.addColorStop(1, hexToRgba(cfg.fxColor, 0));
      } else {
        divGrad.addColorStop(0, hexToRgba(cfg.fxColor, 0.78 * animAlpha));
        divGrad.addColorStop(1, hexToRgba(cfg.fxColor, 0));
      }
      c.fillStyle = divGrad;
      c.fillRect(divX, cursorY, divW, 3 * scale);
      cursorY += 44 * scale;
    } else {
      cursorY += 20 * scale;
    }

    if (cfg.showFooter && (cfg.footer || "").trim()) {
      c.shadowBlur = 10 * scale;
      c.fillStyle = `rgba(195, 204, 218, ${0.74 * animAlpha})`;
      c.font = getFontCss("500", Math.round(23 * scale), cfg.fontFamily);
      const fit = fitTextWithEllipsis(c, cfg.footer.trim(), m.areaW);
      c.fillText(fit.text, m.anchorX, m.footerY + animOffsetY * 0.5);
    }

    c.restore();
    return cursorY - animOffsetY;
  }

  function renderStaticTextLayer(c, cfg, members, W, H, animP) {
    const m = computeLayoutMetrics(cfg, W, H);
    const scale = m.scale;
    const headAlpha = cfg.textAnim === "none" ? 1 : easeOutCubic(animP / 0.55);
    const headOffsetY = cfg.textAnim === "slide" ? (1 - headAlpha) * 18 * scale : 0;

    const listTop = drawHeaderAndFooter(c, cfg, m, headAlpha, headOffsetY);
    const listBottom = (cfg.showFooter && (cfg.footer || "").trim()) ? (m.footerY - 52 * scale) : (H - Math.max(cfg.fxInset + 36, 70) * scale);
    const listAreaH = Math.max(100 * scale, listBottom - listTop);
    const baseFontPx = Math.round(cfg.fontSize * scale);
    const fit = computeStaticFit(c, cfg, members, baseFontPx, m.areaW, listAreaH, scale);

    c.save();
    c.shadowColor = "rgba(8, 10, 14, 0.85)";
    c.shadowBlur = 12 * scale;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 2 * scale;
    c.textBaseline = "alphabetic";

    if (members.length === 0) {
      c.font = getFontCss("500", Math.round(24 * scale), cfg.fontFamily);
      c.textAlign = cfg.textAlign === "center" ? "center" : "left";
      c.fillStyle = `rgba(143, 152, 168, ${0.72 * headAlpha})`;
      c.fillText("Belum ada daftar member", m.anchorX, listTop + Math.round(28 * scale));
      c.restore();
      return;
    }

    if (cfg.listMode === "static2") {
      const half = Math.ceil(members.length / 2);
      members.forEach((name, idx) => {
        const colIdx = idx < half ? 0 : 1;
        const rowIdx = idx < half ? idx : idx - half;
        const colBaseX = m.padX + colIdx * fit.colGap;
        const x = cfg.textAlign === "center" ? colBaseX + fit.colGap / 2 - 6 * scale : colBaseX;
        const yBase = listTop + fit.fontPx + rowIdx * fit.lineH;
        if (yBase <= listBottom + 8 * scale) {
          const delay = Math.min(0.45, idx * 0.04);
          const itemP = cfg.textAnim === "none" ? 1 : easeOutCubic((animP - 0.12 - delay) / 0.45);
          if (itemP > 0.01) {
            const offsetY = cfg.textAnim === "slide" ? (1 - itemP) * 16 * scale : 0;
            drawBulletAndText(c, cfg, name, x, yBase + offsetY, fit.colMaxW, fit.fontPx, itemP);
          }
        }
      });
    } else {
      members.forEach((name, idx) => {
        const yBase = listTop + fit.fontPx + idx * fit.lineH;
        if (yBase <= listBottom + 8 * scale) {
          const delay = Math.min(0.45, idx * 0.05);
          const itemP = cfg.textAnim === "none" ? 1 : easeOutCubic((animP - 0.12 - delay) / 0.45);
          if (itemP > 0.01) {
            const offsetY = cfg.textAnim === "slide" ? (1 - itemP) * 16 * scale : 0;
            drawBulletAndText(c, cfg, name, m.anchorX, yBase + offsetY, m.areaW, fit.fontPx, itemP);
          }
        }
      });
    }
    c.restore();
  }

  function drawScrollTextLayer(c, cfg, members, W, H, t, animP) {
    const m = computeLayoutMetrics(cfg, W, H);
    const scale = m.scale;
    const headAlpha = cfg.textAnim === "none" ? 1 : easeOutCubic(animP / 0.55);
    const headOffsetY = cfg.textAnim === "slide" ? (1 - headAlpha) * 18 * scale : 0;

    const listTop = drawHeaderAndFooter(c, cfg, m, headAlpha, headOffsetY);
    const listBottom = (cfg.showFooter && (cfg.footer || "").trim()) ? (m.footerY - 46 * scale) : (H - Math.max(cfg.fxInset + 36, 70) * scale);
    const listAreaH = Math.max(100 * scale, listBottom - listTop);

    if (members.length === 0) {
      c.save();
      c.font = getFontCss("500", Math.round(24 * scale), cfg.fontFamily);
      c.textAlign = cfg.textAlign === "center" ? "center" : "left";
      c.fillStyle = `rgba(143, 152, 168, ${0.72 * headAlpha})`;
      c.fillText("Belum ada daftar member", m.anchorX, listTop + Math.round(28 * scale));
      c.restore();
      return;
    }

    // Skala kanonik 1920x1080 agar durasi & posisi scroll selalu sinkron di semua resolusi
    const refFontPx = Math.round(cfg.fontSize);
    const refLineH = Math.round(refFontPx * 1.72);
    const refTotalH = members.length * refLineH + 72;
    const fontPx = Math.round(refFontPx * scale);
    const lineH = refLineH * scale;
    const totalH = refTotalH * scale;

    const padLeft = Math.ceil(20 * scale);
    const padRight = Math.ceil(20 * scale);
    const boxW = Math.ceil(m.areaW + padLeft + padRight);
    const boxH = Math.ceil(listAreaH);
    const scEntry = getOffscreen(scrollCacheMap, `${W}x${H}_${boxW}x${boxH}`, boxW, boxH, 4);
    if (!scEntry) return;
    const sCtx = scEntry.ctx;

    sCtx.save();
    sCtx.setTransform(1, 0, 0, 1, 0, 0);
    sCtx.clearRect(0, 0, boxW, boxH);
    sCtx.shadowColor = "rgba(8, 10, 14, 0.85)";
    sCtx.shadowBlur = 12 * scale;
    sCtx.shadowOffsetX = 0;
    sCtx.shadowOffsetY = 2 * scale;
    sCtx.textBaseline = "alphabetic";

    const topStartPad = 56 * scale;
    const offset = (t * cfg.scrollSpeed * scale) % totalH;
    const copies = Math.min(20, Math.ceil((boxH + topStartPad) / Math.max(1, totalH)) + 2);
    const localAnchorX = cfg.textAlign === "center" ? padLeft + m.areaW / 2 : padLeft;

    for (let cp = 0; cp < copies; cp++) {
      for (let idx = 0; idx < members.length; idx++) {
        const y = topStartPad + fontPx + cp * totalH + idx * lineH - offset;
        if (y > -lineH && y < boxH + lineH) {
          drawBulletAndText(sCtx, cfg, members[idx], localAnchorX, y, m.areaW, fontPx, 1);
        }
      }
    }

    sCtx.shadowBlur = 0;
    sCtx.globalCompositeOperation = "destination-in";
    const mask = sCtx.createLinearGradient(0, 0, 0, boxH);
    const fadeFrac = Math.min(0.28, (54 * scale) / Math.max(1, boxH));
    mask.addColorStop(0, "rgba(0,0,0,0)");
    mask.addColorStop(fadeFrac, "rgba(0,0,0,1)");
    mask.addColorStop(1 - fadeFrac, "rgba(0,0,0,1)");
    mask.addColorStop(1, "rgba(0,0,0,0)");
    sCtx.fillStyle = mask;
    sCtx.fillRect(0, 0, boxW, boxH);
    sCtx.restore();

    c.save();
    c.globalAlpha = cfg.textAnim === "none" ? 1 : easeOutCubic((animP - 0.1) / 0.5);
    c.drawImage(scEntry.canvas, m.padX - padLeft, listTop);
    c.restore();
  }

  function getTextCacheKey(cfg, members, W, H) {
    return [
      W, H, members.join("\n"), cfg.listMode, cfg.fontSize, cfg.autoFit,
      cfg.textAnim, cfg.textAlign, cfg.bullet, cfg.fontFamily,
      cfg.showEyebrow, cfg.eyebrow, cfg.showHeading, cfg.heading,
      cfg.showDivider, cfg.showFooter, cfg.footer,
      cfg.fxColor, cfg.fxInset, cfg.guide
    ].join("|");
  }

  function drawTypographyAndMembers(c, cfg, members, W, H, t) {
    const animDur = 1.2;
    const animP = cfg.textAnim === "none" ? 1 : Math.min(1, Math.max(0, t / animDur));

    if (cfg.listMode === "scroll") {
      drawScrollTextLayer(c, cfg, members, W, H, t, animP);
      return;
    }

    if (animP >= 1 && typeof document !== "undefined") {
      const key = getTextCacheKey(cfg, members, W, H);
      const hit = getOffscreen(textCacheMap, key, W, H, 6);
      if (hit && hit._renderedKey !== key) {
        hit.ctx.clearRect(0, 0, W, H);
        renderStaticTextLayer(hit.ctx, cfg, members, W, H, 1);
        hit._renderedKey = key;
      }
      if (hit) {
        c.drawImage(hit.canvas, 0, 0);
        return;
      }
    }
    renderStaticTextLayer(c, cfg, members, W, H, animP);
  }

  function drawFadeOverlay(c, cfg, W, H, t, effDur) {
    if (cfg.fade <= 0 || effDur <= 0) return;
    // Clamp fade maksimum setengah durasi agar fade-in & fade-out tidak saling tumpang tindih
    const effFade = Math.min(Math.max(0, cfg.fade), effDur / 2);
    if (effFade <= 0.001) return;
    let alpha = 0;
    if (t < effFade) {
      alpha = 1 - (t / effFade);
    } else if (t > effDur - effFade) {
      alpha = (t - (effDur - effFade)) / effFade;
    }
    alpha = Math.min(1, Math.max(0, alpha));
    if (cfg.fadeEase) alpha = alpha * alpha * (3 - 2 * alpha);
    if (alpha > 0.001) {
      c.fillStyle = hexToRgba(cfg.fadeColor || "#121418", alpha);
      c.fillRect(0, 0, W, H);
    }
  }

  // --- Pure Warning Checker (tanpa mutasi DOM) ---
  function checkOutroWarnings(rawConfig, rawMembers, optMeasureCtx, W = 1920, H = 1080) {
    const cfg = sanitizeConfig(rawConfig, rawConfig?.mode);
    const members = parseMembersList(rawMembers);
    if (cfg.mode === "short") {
      return {
        hiddenCount: 0,
        truncatedCount: 0,
        emptyMembers: members.length === 0,
        message: members.length === 0 ? "Daftar member masih kosong. Isi minimal 1 nama agar animasi penuh." : ""
      };
    }

    if (members.length === 0) {
      return {
        hiddenCount: 0,
        truncatedCount: 0,
        emptyMembers: true,
        message: "Daftar member masih kosong."
      };
    }

    const mCtx = getMeasureCtx(optMeasureCtx);
    const m = computeLayoutMetrics(cfg, W, H);
    const scale = m.scale;

    let headY = m.topY;
    if (cfg.showEyebrow && (cfg.eyebrow || "").trim()) headY += 56 * scale;
    if (cfg.showHeading && (cfg.heading || "").trim()) {
      mCtx.font = getFontCss("700", Math.round(46 * scale), cfg.fontFamily);
      const lines = wrapTextLines(mCtx, cfg.heading, m.areaW, 2);
      headY += (lines.length - 1) * (Math.round(46 * scale) * 1.18) + 28 * scale;
    }
    headY += cfg.showDivider ? 44 * scale : 20 * scale;

    const listBottom = (cfg.showFooter && (cfg.footer || "").trim()) ? (m.footerY - 52 * scale) : (H - Math.max(cfg.fxInset + 36, 70) * scale);
    const listAreaH = Math.max(100 * scale, listBottom - headY);

    let hiddenCount = 0;
    let truncatedCount = 0;

    if (cfg.listMode === "scroll") {
      const fontPx = Math.round(cfg.fontSize * scale);
      mCtx.font = getFontCss("500", fontPx, cfg.fontFamily);
      const bulletExtra = cfg.bullet ? (mCtx.measureText(cfg.bullet).width + Math.round(fontPx * 0.44)) : 0;
      const availW = Math.max(40, m.areaW - bulletExtra);
      for (const name of members) {
        if (mCtx.measureText(name).width > availW) truncatedCount++;
      }
    } else {
      const fit = computeStaticFit(mCtx, cfg, members, Math.round(cfg.fontSize * scale), m.areaW, listAreaH, scale);
      mCtx.font = getFontCss("500", fit.fontPx, cfg.fontFamily);
      const bulletExtra = cfg.bullet ? (mCtx.measureText(cfg.bullet).width + Math.round(fit.fontPx * 0.44)) : 0;
      const colW = cfg.listMode === "static2" ? fit.colMaxW : m.areaW;
      const availW = Math.max(40, colW - bulletExtra);
      const half = Math.ceil(members.length / 2);
      members.forEach((name, idx) => {
        const rowIdx = cfg.listMode === "static2" ? (idx < half ? idx : idx - half) : idx;
        const yBase = headY + fit.fontPx + rowIdx * fit.lineH;
        if (yBase > listBottom + 8 * scale) hiddenCount++;
        else if (mCtx.measureText(name).width > availW) truncatedCount++;
      });
    }

    const parts = [];
    if (hiddenCount > 0) parts.push(`${hiddenCount} nama terpotong`);
    if (truncatedCount > 0) parts.push(`${truncatedCount} nama dipersingkat (...)`);
    return {
      hiddenCount,
      truncatedCount,
      emptyMembers: false,
      message: parts.length ? `${parts.join(" • ")}${cfg.listMode !== "scroll" ? ". Coba Auto-Fit, 2 Kolom, atau Credit Scroll." : "."}` : ""
    };
  }

  // --- Guide YouTube End Screen (HANYA untuk overlay editor & mini-preview modal, TIDAK PERNAH dipanggil saat Export!) ---
  function drawEndScreenGuide(c, W, H, guideMode) {
    if (!guideMode || guideMode === "off") return;
    const scale = W / 1920;
    c.save();
    c.setLineDash([14 * scale, 10 * scale]);
    c.lineWidth = 2.5 * scale;
    c.strokeStyle = "rgba(98, 196, 245, 0.58)";
    c.fillStyle = "rgba(18, 20, 24, 0.28)";

    const drawCard = (x, y, w, h, label) => {
      roundRectPath(c, x, y, w, h, 18 * scale);
      c.fill();
      c.stroke();
      c.save();
      c.setLineDash([]);
      c.fillStyle = "rgba(229, 232, 238, 0.85)";
      c.font = getFontCss("600", Math.max(11, Math.round(23 * scale)), "system");
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(label, x + w / 2, y + h / 2);
      c.restore();
    };

    const drawSub = (cx, cy, r) => {
      c.beginPath();
      c.arc(cx, cy, r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.save();
      c.setLineDash([]);
      c.fillStyle = "rgba(229, 232, 238, 0.85)";
      c.font = getFontCss("600", Math.max(10, Math.round(21 * scale)), "system");
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("Subscribe", cx, cy);
      c.restore();
    };

    if (guideMode === "1") {
      const cw = W * 0.34;
      const ch = cw * 9 / 16;
      const cx = W * 0.58;
      const cy = H * 0.25;
      drawCard(cx, cy, cw, ch, "Slot Video (Panduan Editor)");
      drawSub(cx + cw / 2, cy + ch + 125 * scale, 82 * scale);
    } else if (guideMode === "2") {
      const cw = W * 0.32;
      const ch = cw * 9 / 16;
      const cx = W * 0.60;
      drawCard(cx, H * 0.14, cw, ch, "Slot Video 1");
      drawCard(cx, H * 0.54, cw, ch, "Slot Video 2 / Playlist");
      drawSub(W * 0.51, H * 0.72, 72 * scale);
    }
    c.restore();
  }

  // --- Shorts Overlay 9:16 Pure Bounds & Renderers (Zero Fade In/Out, Transparan Native) ---
  function getShortsScaleFactor(W, H) {
    return W <= H ? (W / 1080) : Math.min(W / 1080, H / 1920);
  }

  function getShortsOverlayBounds(rawConfig, W, H) {
    const cfg = sanitizeConfig(rawConfig, "short");
    const s = getShortsScaleFactor(W, H);
    const sc = (cfg.shortsScale / 100) * s;
    const cx = (cfg.shortsX / 100) * W;
    const cy = (cfg.shortsY / 100) * H;
    let bw = 940;
    let bh = 74;

    if (cfg.shortsStyle === "slot") {
      bw = 620;
      bh = 136;
    } else if (cfg.shortsStyle === "floating") {
      const title = (cfg.shortsFloatTitle || "").trim();
      const perPage = Math.max(1, Math.min(3, cfg.shortsFloatCount));
      bw = 540;
      bh = (title ? 36 : 0) + perPage * 44 + (title ? 8 : 0);
    } else {
      const isFull = cfg.shortsTickerWidth === "full";
      bw = isFull ? (W / Math.max(0.001, sc)) : 940;
      bh = 74;
    }

    const w = bw * sc;
    const h = bh * sc;
    return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, baseW: bw, baseH: bh, scale: sc };
  }

  function drawShortsTicker(c, cfg, members, W, H, t) {
    const s = getShortsScaleFactor(W, H);
    const sc = (cfg.shortsScale / 100) * s;
    const cx = (cfg.shortsX / 100) * W;
    const cy = (cfg.shortsY / 100) * H;
    const isFull = cfg.shortsTickerWidth === "full";
    const stripW = isFull ? Math.max(320, W / Math.max(0.001, sc)) : 940;
    const stripH = 74;
    const cornerR = isFull ? 0 : 14;
    const accent = cfg.shortsAccent;

    const introText = (cfg.shortsTickerIntro || "").trim();
    const badgeText = ((cfg.shortsTickerBadge || "MEMBERSHIP").trim()) || "MEMBERSHIP";
    const bulletChar = cfg.bullet || "";
    const speed = Math.max(40, cfg.shortsTickerSpeed);

    c.save();
    c.translate(cx, cy);
    c.scale(sc, sc);
    c.translate(-stripW / 2, -stripH / 2);

    if (!isFull) {
      c.save();
      roundRectPath(c, 0, 0, stripW, stripH, cornerR);
      c.shadowColor = "rgba(0, 0, 0, 0.45)";
      c.shadowBlur = 22;
      c.shadowOffsetY = 8;
      c.fillStyle = "rgba(20, 23, 30, 0.84)";
      c.fill();
      c.restore();
    }

    c.save();
    roundRectPath(c, 0, 0, stripW, stripH, cornerR);
    c.clip();

    // Latar matte gelap translucent selaras UI Yora Studio
    c.fillStyle = "rgba(20, 23, 30, 0.84)";
    c.fillRect(0, 0, stripW, stripH);

    // Hairline atas halus
    c.fillStyle = "rgba(255, 255, 255, 0.12)";
    c.fillRect(0, 0, stripW, 1.5);

    c.textBaseline = "middle";
    c.textAlign = "left";
    const midY = stripH / 2 - 1;

    c.font = getFontCss("600", 26, cfg.fontFamily);
    const introW = introText ? c.measureText(introText).width : 0;
    const gapIntro = introText ? 20 : 0;

    c.font = getFontCss("700", 24, cfg.fontFamily);
    const badgePadX = 24;
    const rawBadgeW = c.measureText(badgeText).width + badgePadX * 2;
    const badgeW = Math.min(stripW * 0.48, Math.max(96, rawBadgeW));
    const badgeTextFit = fitTextWithEllipsis(c, badgeText, badgeW - badgePadX * 2).text;
    const gapAfterBadge = 36;
    const memberGap = 46;

    c.font = getFontCss("500", 27, cfg.fontFamily);
    const bulletW = bulletChar ? (c.measureText(bulletChar).width + 12) : 0;
    const items = members.map(name => ({ name, w: bulletW + c.measureText(name).width }));

    const refW = isFull ? 1080 : stripW;
    const startBadgeX = refW + 18 + introW + gapIntro;
    const tDock = startBadgeX / speed;
    const isDocked = t >= tDock;
    const badgeX = isDocked ? 0 : (startBadgeX - speed * t);
    const introX = badgeX - gapIntro - introW;

    const drawMemberMarquee = (startX, clipLeft) => {
      c.save();
      c.beginPath();
      c.rect(clipLeft, 0, stripW - clipLeft, stripH);
      c.clip();
      c.font = getFontCss("500", 27, cfg.fontFamily);
      if (items.length === 0) {
        c.fillStyle = "rgba(143, 152, 168, 0.85)";
        c.fillText("Belum ada daftar member", Math.max(clipLeft + 24, startX), midY);
        c.restore();
        return;
      }
      let cursorX = startX;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (cursorX + it.w >= clipLeft - 20 && cursorX <= stripW + 20) {
          if (bulletChar) {
            c.fillStyle = hexToRgba(accent, 0.9);
            c.fillText(bulletChar, cursorX, midY);
            c.fillStyle = "#E5E8EE";
            c.fillText(it.name, cursorX + bulletW, midY);
          } else {
            c.fillStyle = "#E5E8EE";
            c.fillText(it.name, cursorX, midY);
          }
        }
        cursorX += it.w + memberGap;
        if (cursorX > stripW + memberGap) break;
      }
      c.restore();
    };

    const drawBadgeBlock = (bx, dockedBlend) => {
      c.fillStyle = `rgba(34, 38, 47, ${0.9 + 0.06 * dockedBlend})`;
      c.fillRect(bx, 0, badgeW, stripH);

      if (dockedBlend > 0.01) {
        const sg = c.createLinearGradient(bx + badgeW, 0, bx + badgeW + 26, 0);
        sg.addColorStop(0, `rgba(10, 12, 16, ${0.58 * dockedBlend})`);
        sg.addColorStop(1, "rgba(10, 12, 16, 0)");
        c.fillStyle = sg;
        c.fillRect(bx + badgeW, 0, 26, stripH);
      }

      c.fillStyle = hexToRgba(accent, 0.78);
      c.fillRect(bx + badgeW - 2.5, 0, 2.5, stripH);

      c.font = getFontCss("700", 24, cfg.fontFamily);
      c.textAlign = "center";
      c.fillStyle = accent;
      c.fillText(badgeTextFit, bx + badgeW / 2, midY);
      c.textAlign = "left";
    };

    if (!isDocked) {
      if (introText) {
        c.font = getFontCss("600", 26, cfg.fontFamily);
        c.fillStyle = "rgba(229, 232, 238, 0.94)";
        c.fillText(introText, introX, midY);
      }
      drawMemberMarquee(badgeX + badgeW + gapAfterBadge, 0);
      drawBadgeBlock(badgeX, 0.2);
    } else {
      const scrollDist = (t - tDock) * speed;
      drawMemberMarquee(badgeW + gapAfterBadge - scrollDist, badgeW);
      const dockBlend = Math.min(1, (t - tDock) / 0.2);
      drawBadgeBlock(0, 0.2 + 0.8 * dockBlend);
    }

    const lineGrad = c.createLinearGradient(0, 0, stripW, 0);
    lineGrad.addColorStop(0, hexToRgba(accent, 0.92));
    lineGrad.addColorStop(0.7, hexToRgba(accent, 0.55));
    lineGrad.addColorStop(1, hexToRgba(accent, 0.22));
    c.fillStyle = lineGrad;
    c.fillRect(0, stripH - 3, stripW, 3);
    c.restore();

    if (!isFull) {
      roundRectPath(c, 0, 0, stripW, stripH, cornerR);
      c.strokeStyle = "rgba(255, 255, 255, 0.12)";
      c.lineWidth = 1.5;
      c.stroke();
    }
    c.restore();
  }

  function drawShortsSlotRoll(c, cfg, members, W, H, t) {
    const s = getShortsScaleFactor(W, H);
    const sc = (cfg.shortsScale / 100) * s;
    const cx = (cfg.shortsX / 100) * W;
    const cy = (cfg.shortsY / 100) * H;
    const cardW = 620;
    const cardH = 136;
    const cornerR = 16;
    const accent = cfg.shortsAccent;

    const title = (cfg.shortsSlotTitle || "").trim();
    const intro = (cfg.shortsSlotIntro || "").trim();
    const bulletChar = cfg.bullet || "";
    const memberHold = Math.max(1.2, cfg.shortsSlotDur);
    const rollDur = Math.min(0.45, memberHold * 0.28);
    const introHold = 1.5;

    let curItem = { text: "", isMember: false };
    let nextItem = null;
    let rollFrac = 0;

    if (members.length === 0) {
      curItem = { text: intro || "Belum ada daftar member", isMember: false };
    } else if (intro && t < introHold + rollDur) {
      curItem = { text: intro, isMember: false };
      nextItem = { text: members[0], isMember: true };
      if (t > introHold) rollFrac = easeInOutCubic((t - introHold) / rollDur);
    } else {
      const tMembers = Math.max(0, intro ? (t - (introHold + rollDur)) : t);
      const idx = Math.min(members.length - 1, Math.floor(tMembers / memberHold));
      const within = tMembers - idx * memberHold;
      curItem = { text: members[idx], isMember: true };
      if (members.length > 1 && idx < members.length - 1 && within > memberHold - rollDur) {
        nextItem = { text: members[idx + 1], isMember: true };
        rollFrac = easeInOutCubic((within - (memberHold - rollDur)) / rollDur);
      }
    }

    c.save();
    c.translate(cx, cy);
    c.scale(sc, sc);
    c.translate(-cardW / 2, -cardH / 2);

    c.save();
    roundRectPath(c, 0, 0, cardW, cardH, cornerR);
    c.shadowColor = "rgba(0, 0, 0, 0.48)";
    c.shadowBlur = 24;
    c.shadowOffsetY = 8;
    c.fillStyle = "rgba(20, 23, 30, 0.84)";
    c.fill();
    c.restore();

    c.save();
    roundRectPath(c, 0, 0, cardW, cardH, cornerR);
    c.clip();

    c.fillStyle = accent;
    c.fillRect(0, 0, 5, cardH);

    const topSheen = c.createLinearGradient(0, 0, cardW, 0);
    topSheen.addColorStop(0, hexToRgba(accent, 0.12));
    topSheen.addColorStop(1, "rgba(20, 23, 30, 0)");
    c.fillStyle = topSheen;
    c.fillRect(5, 0, cardW - 5, 48);

    const padX = 34;
    const innerW = cardW - padX * 2;
    c.textAlign = "left";
    c.textBaseline = "middle";
    if (title) {
      c.font = getFontCss("700", 20, cfg.fontFamily);
      c.fillStyle = accent;
      c.fillText(fitTextWithEllipsis(c, title, innerW).text, padX, 34);
    }

    const viewH = 56;
    const viewY = title ? 58 : Math.round((cardH - viewH) / 2);
    const rollDist = viewH * 1.18;
    const srEntry = getOffscreen(slotRollCacheMap, `${cardW}x${viewH}`, cardW, viewH, 4);
    if (srEntry) {
      const srCtx = srEntry.ctx;
      srCtx.save();
      srCtx.setTransform(1, 0, 0, 1, 0, 0);
      srCtx.clearRect(0, 0, cardW, viewH);
      srCtx.textAlign = "left";
      srCtx.textBaseline = "middle";

      const drawSlotLine = (item, offsetY) => {
        const y = viewH / 2 + offsetY;
        srCtx.font = getFontCss(item.isMember ? "600" : "500", item.isMember ? 31 : 26, cfg.fontFamily);
        if (item.isMember && bulletChar) {
          const bw = srCtx.measureText(bulletChar).width + 12;
          const fit = fitTextWithEllipsis(srCtx, item.text, Math.max(40, innerW - bw));
          srCtx.fillStyle = hexToRgba(accent, 0.9);
          srCtx.fillText(bulletChar, padX, y);
          srCtx.fillStyle = "#E5E8EE";
          srCtx.fillText(fit.text, padX + bw, y);
        } else {
          const fit = fitTextWithEllipsis(srCtx, item.text, innerW);
          srCtx.fillStyle = item.isMember ? "#E5E8EE" : "rgba(210, 216, 228, 0.9)";
          srCtx.fillText(fit.text, padX, y);
        }
      };

      drawSlotLine(curItem, -rollFrac * rollDist);
      if (nextItem) drawSlotLine(nextItem, (1 - rollFrac) * rollDist);

      srCtx.globalCompositeOperation = "destination-in";
      const mask = srCtx.createLinearGradient(0, 0, 0, viewH);
      mask.addColorStop(0, "rgba(0,0,0,0)");
      mask.addColorStop(0.24, "rgba(0,0,0,1)");
      mask.addColorStop(0.76, "rgba(0,0,0,1)");
      mask.addColorStop(1, "rgba(0,0,0,0)");
      srCtx.fillStyle = mask;
      srCtx.fillRect(0, 0, cardW, viewH);
      srCtx.restore();

      c.save();
      c.beginPath();
      c.rect(0, viewY, cardW, viewH);
      c.clip();
      c.drawImage(srEntry.canvas, 0, viewY);
      c.restore();
    }
    c.restore();

    roundRectPath(c, 0, 0, cardW, cardH, cornerR);
    c.strokeStyle = "rgba(255, 255, 255, 0.12)";
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }

  function drawShortsFloating(c, cfg, members, W, H, t) {
    const s = getShortsScaleFactor(W, H);
    const sc = (cfg.shortsScale / 100) * s;
    const cx = (cfg.shortsX / 100) * W;
    const cy = (cfg.shortsY / 100) * H;
    const accent = cfg.shortsAccent;
    const title = (cfg.shortsFloatTitle || "").trim();
    const bulletChar = cfg.bullet || "";
    const perPage = Math.max(1, Math.min(3, cfg.shortsFloatCount));
    const pageDur = Math.max(1.5, cfg.shortsFloatDur);
    const fadeW = Math.min(0.45, pageDur * 0.25);

    const pages = [];
    for (let i = 0; i < members.length; i += perPage) pages.push(members.slice(i, i + perPage));

    let activePage = [];
    let pageAlpha = 1;
    let liftY = 0;
    let barRows = 0;
    if (pages.length > 0) {
      const totalDur = pages.length * pageDur;
      const clampedT = Math.min(Math.max(0, t), Math.max(0, totalDur - 0.001));
      const pIdx = Math.min(pages.length - 1, Math.floor(clampedT / pageDur));
      const within = clampedT - pIdx * pageDur;
      activePage = pages[pIdx];
      barRows = activePage.length;
      if (pages.length > 1) {
        if (pIdx > 0 && within < fadeW) {
          const tIn = within / fadeW;
          const u = easeOutCubic(tIn);
          const prevCount = pages[pIdx - 1].length;
          barRows = prevCount + (activePage.length - prevCount) * easeInOutCubic(0.5 + tIn * 0.5);
          pageAlpha = u;
          liftY = (1 - u) * 8;
        } else if (pIdx < pages.length - 1 && within > pageDur - fadeW) {
          const tOut = (within - (pageDur - fadeW)) / fadeW;
          const u = easeOutCubic((pageDur - within) / fadeW);
          const nextCount = pages[pIdx + 1].length;
          barRows = activePage.length + (nextCount - activePage.length) * easeInOutCubic(tOut * 0.5);
          pageAlpha = u;
          liftY = -(1 - u) * 6;
        }
      }
    }

    const blockW = 540;
    const titleH = title ? 36 : 0;
    const rowH = 44;
    const blockH = titleH + perPage * rowH + (title ? 8 : 0);
    const startY = titleH + (title ? 8 : 0) + rowH / 2;
    const barTop = title ? 6 : 7;
    const barBottom = activePage.length > 0
      ? (startY + Math.max(0, barRows - 1) * rowH + 14)
      : (title ? 30 : barTop);
    const barH = Math.max(12, barBottom - barTop);

    c.save();
    c.translate(cx, cy);
    c.scale(sc, sc);
    c.translate(-blockW / 2, -blockH / 2);

    c.shadowColor = "rgba(0, 0, 0, 0.85)";
    c.shadowBlur = 14;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 2;

    if (title || activePage.length > 0) {
      c.fillStyle = accent;
      roundRectPath(c, 0, barTop, 4.5, barH, 2.5);
      c.fill();
    }

    const textX = 24;
    const maxTextW = blockW - textX - 10;
    c.textAlign = "left";
    c.textBaseline = "middle";

    if (title) {
      c.font = getFontCss("600", 23, cfg.fontFamily);
      c.fillStyle = hexToRgba(accent, 0.96);
      c.fillText(fitTextWithEllipsis(c, title, maxTextW).text, textX, 18);
    }

    if (activePage.length > 0) {
      c.globalAlpha = pageAlpha;
      c.font = getFontCss("600", 30, cfg.fontFamily);
      const bw = bulletChar ? (c.measureText(bulletChar).width + 12) : 0;
      activePage.forEach((name, idx) => {
        const y = startY + idx * rowH + liftY;
        if (bulletChar) {
          const fit = fitTextWithEllipsis(c, name, Math.max(40, maxTextW - bw));
          c.fillStyle = hexToRgba(accent, 0.95);
          c.fillText(bulletChar, textX, y);
          c.fillStyle = "#E5E8EE";
          c.fillText(fit.text, textX + bw, y);
        } else {
          const fit = fitTextWithEllipsis(c, name, maxTextW);
          c.fillStyle = "#E5E8EE";
          c.fillText(fit.text, textX, y);
        }
      });
    } else if (!title) {
      c.font = getFontCss("500", 24, cfg.fontFamily);
      c.fillStyle = "rgba(143, 152, 168, 0.85)";
      c.fillText("Belum ada daftar member", textX, startY);
    }
    c.restore();
  }

  // --- Public Render Entry Points (Zero Guide, Zero DOM Mutation) ---
  function renderOutroFrame(ctx, W, H, localTimeSec, rawConfig, rawMembers, bgImg, bgKey) {
    const cfg = sanitizeConfig(rawConfig, "long");
    const members = parseMembersList(rawMembers);
    const effDur = getEffectiveDuration(cfg, members, ctx);
    const t = Math.max(0, Math.min(Number(localTimeSec) || 0, effDur));
    ctx.save();
    drawOutroBackground(ctx, cfg, bgImg, bgKey || (cfg.bgType === "custom" ? cfg.bgUrl : "default"), W, H, t, effDur);
    drawOuterFrameEffects(ctx, cfg, W, H, t);
    drawTypographyAndMembers(ctx, cfg, members, W, H, t);
    drawFadeOverlay(ctx, cfg, W, H, t, effDur);
    ctx.restore();
  }

  function renderMemberOverlayFrame(ctx, W, H, localTimeSec, rawConfig, rawMembers) {
    const cfg = sanitizeConfig(rawConfig, "short");
    const members = parseMembersList(rawMembers);
    const effDur = getEffectiveDuration(cfg, members, ctx);
    const t = Math.max(0, Math.min(Number(localTimeSec) || 0, effDur));
    const s = getShortsScaleFactor(W, H);
    const animType = cfg.shortsAnim || "fade-slide";
    const useAnim = animType !== "none" && effDur > 0.2;
    const inDur = useAnim ? Math.min(SHORTS_ANIM_DUR, effDur * 0.45) : 0;
    const outDur = useAnim ? Math.min(SHORTS_ANIM_DUR, effDur * 0.45) : 0;

    let alpha = 1;
    let offsetY = 0;
    let scaleMul = 1;

    if (useAnim) {
      let pIn = 1;
      let pOut = 1;
      if (inDur > 0 && t < inDur) {
        const u = Math.max(0, Math.min(1, t / inDur));
        pIn = easeOutCubic(u);
        if (animType === "fade-pop") scaleMul *= 0.86 + 0.14 * easeOutBackSoft(u);
        if (animType === "fade-slide") offsetY += (1 - pIn) * 28 * s;
      }
      if (outDur > 0 && t > effDur - outDur) {
        const u = Math.max(0, Math.min(1, (effDur - t) / outDur));
        pOut = easeOutCubic(u);
        if (animType === "fade-pop") scaleMul *= 0.9 + 0.1 * pOut;
        if (animType === "fade-slide") offsetY += (1 - pOut) * 22 * s;
      }
      alpha = Math.max(0, Math.min(1, pIn * pOut));
    }

    if (alpha <= 0.002) return;

    // Untuk slot & floating, tahan waktu baca nama selama animasi entrance berjalan agar durasi baca tidak terpotong
    const contentT = cfg.shortsStyle === "ticker" ? t : Math.max(0, t - inDur);
    const b = getShortsOverlayBounds(cfg, W, H);

    ctx.save();
    ctx.globalAlpha = alpha;
    if (Math.abs(offsetY) > 0.01 || Math.abs(scaleMul - 1) > 0.0005) {
      ctx.translate(b.cx, b.cy + offsetY);
      ctx.scale(scaleMul, scaleMul);
      ctx.translate(-b.cx, -b.cy);
    }
    if (cfg.shortsStyle === "slot") {
      drawShortsSlotRoll(ctx, cfg, members, W, H, contentT);
    } else if (cfg.shortsStyle === "floating") {
      drawShortsFloating(ctx, cfg, members, W, H, contentT);
    } else {
      drawShortsTicker(ctx, cfg, members, W, H, contentT);
    }
    ctx.restore();
  }

  return {
    DEFAULT_BG_URL,
    FONT_STACKS,
    DEFAULT_LONG_CONFIG,
    DEFAULT_SHORT_CONFIG,
    sanitizeConfig,
    sanitizeHex,
    parseMembersList,
    isAutoDurationActive,
    getEffectiveDuration,
    computeShortsTickerAutoDuration,
    getShortsOverlayBounds,
    checkOutroWarnings,
    drawEndScreenGuide,
    renderOutroFrame,
    renderMemberOverlayFrame,
    clearCaches
  };
});
