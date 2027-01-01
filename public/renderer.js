// Mesin render Canvas bersama: hasil Live Preview dan Export MP4 100% identik pixel-per-pixel
window.YoraRenderer = (() => {
  function getActiveWordRange(tc, localT) {
    const mode = tc.karaokeMode || "none";
    if (mode === "none") return null;
    const raw = String(tc.text || "");
    const wordTokens = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      wordTokens.push({ text: m[0], startIdx: m.index, endIdx: m.index + m[0].length });
    }
    if (wordTokens.length === 0) return null;

    let activeIdx = 0;
    const savedWords = Array.isArray(tc.words) ? tc.words : null;
    if (savedWords && savedWords.length === wordTokens.length) {
      activeIdx = 0;
      for (let i = 0; i < savedWords.length; i++) {
        const ws = Number(savedWords[i].start) || 0;
        if (localT >= ws - 0.015) activeIdx = i;
        else break;
      }
    } else {
      const dur = Math.max(0.05, Number(tc.duration) || 1);
      const weights = wordTokens.map(w => Math.max(2, w.text.length));
      const totalW = weights.reduce((a, b) => a + b, 0) || 1;
      let acc = 0;
      for (let i = 0; i < wordTokens.length; i++) {
        const wStart = (acc / totalW) * dur;
        acc += weights[i];
        if (localT >= wStart - 0.005) activeIdx = i;
      }
    }

    const tok = wordTokens[Math.max(0, Math.min(activeIdx, wordTokens.length - 1))];
    return {
      start: tok.startIdx,
      end: tok.endIdx,
      mode,
      color: tc.karaokeColor || "#facc15"
    };
  }

  // LRU Cache layout & pengukuran teks agar drawWrappedText tidak hitung ulang measureText tiap frame (v4.9.3)
  const textLayoutCache = new Map();
  const TEXT_LAYOUT_CACHE_MAX = 128;

  function buildTextLayoutKey(font, maxWidth, raw, baseColor, baseStroke, ranges, activeWord, visibleCharLimit) {
    let rangeKey = "";
    if (ranges.length > 0) {
      for (let i = 0; i < ranges.length; i++) {
        const r = ranges[i];
        rangeKey += `${r.start}-${r.end}:${r.color || ""}:${r.strokeColor || ""};`;
      }
    }
    const awKey = activeWord ? `${activeWord.start}-${activeWord.end}:${activeWord.mode || ""}:${activeWord.color || ""}` : "";
    const visKey = visibleCharLimit === Infinity ? "all" : String(visibleCharLimit);
    return `${font}|${Math.round(maxWidth)}|${baseColor}|${baseStroke}|${rangeKey}|${awKey}|${visKey}|${raw}`;
  }

  function getCachedTextLayout(ctx, raw, maxWidth, baseColor, baseStroke, ranges, activeWord, visibleCharLimit) {
    const key = buildTextLayoutKey(ctx.font, maxWidth, raw, baseColor, baseStroke, ranges, activeWord, visibleCharLimit);
    if (textLayoutCache.has(key)) {
      const hit = textLayoutCache.get(key);
      textLayoutCache.delete(key);
      textLayoutCache.set(key, hit);
      return hit;
    }

    // Bangun array karakter beserta warna teks, stroke, dan status karaoke aktif
    const chars = [];
    for (let i = 0; i < raw.length; i++) {
      let col = baseColor;
      let strk = baseStroke;
      let isActive = false;
      for (const r of ranges) {
        if (i >= r.start && i < r.end) {
          if (r.color) col = r.color;
          if (r.strokeColor) strk = r.strokeColor;
        }
      }
      if (activeWord && i >= activeWord.start && i < activeWord.end) {
        isActive = true;
        if (activeWord.mode === "color" || activeWord.mode === "pop") {
          col = activeWord.color || "#facc15";
        }
      }
      chars.push({ ch: raw[i], col, strk, isActive, visible: i < visibleCharLimit });
    }

    // Pecah per baris (newline) lalu word-wrap sambil mempertahankan gaya tiap karakter
    const paragraphs = [];
    let curPara = [];
    for (const c of chars) {
      if (c.ch === "\n") { paragraphs.push(curPara); curPara = []; }
      else curPara.push(c);
    }
    paragraphs.push(curPara);

    const lines = [];
    for (const para of paragraphs) {
      const tokens = [];
      let curTok = [];
      for (const c of para) {
        if (c.ch === " ") {
          if (curTok.length) { tokens.push(curTok); curTok = []; }
          tokens.push([c]);
        } else {
          curTok.push(c);
        }
      }
      if (curTok.length) tokens.push(curTok);

      let line = [];
      let lineText = "";
      for (const tok of tokens) {
        const tokText = tok.map(c => c.ch).join("");
        const testText = lineText + tokText;
        if (ctx.measureText(testText).width > maxWidth && line.length > 0 && tokText !== " ") {
          while (line.length && line[line.length - 1].ch === " ") line.pop();
          lines.push(line);
          line = [...tok];
          lineText = tokText;
        } else {
          if (line.length === 0 && tokText === " ") continue;
          line.push(...tok);
          lineText = testText;
        }
      }
      lines.push(line);
    }

    const measuredLines = [];
    for (const lineChars of lines) {
      const spans = [];
      for (const c of lineChars) {
        const last = spans[spans.length - 1];
        if (last && last.col === c.col && last.strk === c.strk && last.isActive === c.isActive && last.visible === c.visible) last.text += c.ch;
        else spans.push({ text: c.ch, col: c.col, strk: c.strk, isActive: c.isActive, visible: c.visible, w: 0 });
      }
      let fullLineStr = "";
      for (const sp of spans) {
        fullLineStr += sp.text;
        sp.w = ctx.measureText(sp.text).width;
      }
      const totalW = ctx.measureText(fullLineStr).width;
      measuredLines.push({ totalW, spans });
    }

    if (textLayoutCache.size >= TEXT_LAYOUT_CACHE_MAX) {
      const oldestKey = textLayoutCache.keys().next().value;
      textLayoutCache.delete(oldestKey);
    }
    textLayoutCache.set(key, measuredLines);
    return measuredLines;
  }

  function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, strokeWidth, baseColor, baseStroke, colorRanges, activeWord, visibleCharLimit = Infinity) {
    const raw = String(text || "");
    const ranges = Array.isArray(colorRanges) ? colorRanges : [];
    const measuredLines = getCachedTextLayout(ctx, raw, maxWidth, baseColor, baseStroke, ranges, activeWord, visibleCharLimit);

    const totalH = measuredLines.length * lineHeight;
    let curY = y - totalH / 2 + lineHeight / 2;
    const prevAlign = ctx.textAlign;
    ctx.textAlign = "left";
    const fontSizeEst = lineHeight / 1.22;

    for (const mLine of measuredLines) {
      let curX = x - mLine.totalW / 2;

      for (const sp of mLine.spans) {
        const spW = sp.w;
        if (!sp.visible) { curX += spW; continue; }
        if (sp.isActive && activeWord && activeWord.mode === "box") {
          ctx.save();
          ctx.shadowColor = "transparent";
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
          const padX = Math.max(8, Math.round(fontSizeEst * 0.18));
          const padY = Math.max(4, Math.round(fontSizeEst * 0.12));
          const boxH = fontSizeEst + padY * 2;
          roundedRectPath(ctx, curX - padX, curY - boxH / 2, spW + padX * 2, boxH, Math.round(fontSizeEst * 0.22));
          ctx.fillStyle = activeWord.color || "#facc15";
          ctx.fill();
          ctx.restore();
        }

        if (sp.isActive && activeWord && activeWord.mode === "pop") {
          ctx.save();
          ctx.translate(curX + spW / 2, curY);
          ctx.scale(1.13, 1.13);
          if (strokeWidth > 0) {
            ctx.strokeStyle = sp.strk;
            ctx.strokeText(sp.text, -spW / 2, 0);
          }
          ctx.fillStyle = sp.col;
          ctx.fillText(sp.text, -spW / 2, 0);
          ctx.restore();
        } else {
          if (strokeWidth > 0) {
            ctx.strokeStyle = sp.strk;
            ctx.strokeText(sp.text, curX, curY);
          }
          ctx.fillStyle = sp.col;
          ctx.fillText(sp.text, curX, curY);
        }
        curX += spW;
      }
      curY += lineHeight;
    }
    ctx.textAlign = prevAlign;
  }

  let cloudSprite = null;
  function getCloudSprite() {
    if (cloudSprite) return cloudSprite;
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d");
    const puffs = [
      { dx: 0, dy: 0, rx: 0.42, ry: 0.42 },
      { dx: -0.24, dy: 0.05, rx: 0.32, ry: 0.32 },
      { dx: 0.24, dy: 0.04, rx: 0.33, ry: 0.32 },
      { dx: -0.13, dy: -0.15, rx: 0.30, ry: 0.28 },
      { dx: 0.15, dy: -0.13, rx: 0.30, ry: 0.28 },
      { dx: 0, dy: 0.13, rx: 0.34, ry: 0.26 }
    ];
    for (const p of puffs) {
      const px = 128 + p.dx * 220;
      const py = 128 + p.dy * 220;
      const rad = Math.max(p.rx, p.ry) * 220;
      g.save();
      g.translate(px, py);
      g.scale((p.rx * 220) / rad, (p.ry * 220) / rad);
      const grad = g.createRadialGradient(0, 0, rad * 0.22, 0, 0, rad);
      grad.addColorStop(0, "rgba(255, 255, 255, 1)");
      grad.addColorStop(0.68, "rgba(255, 255, 255, 0.92)");
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, rad, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    cloudSprite = c;
    return c;
  }

  function drawAnimeCloud(ctx, cx, cy, cw, ch, opacity) {
    ctx.save();
    ctx.filter = "none";
    ctx.globalAlpha = opacity;
    ctx.drawImage(getCloudSprite(), cx - cw / 2, cy - ch / 2, cw, ch);
    ctx.restore();
  }

  // Cache offscreen khusus sensor Blur agar tidak hitung ctx.filter blur() live tiap frame (v4.9.3)
  const censorBlurCache = new Map();
  const CENSOR_BLUR_CACHE_MAX = 24;
  function getCensorBlurredCanvas(img, clipUrl, srcRect, blurPx, isVideo = false) {
    const key = `${clipUrl}|r=${srcRect.key}|b=${blurPx}`;
    if (!isVideo && censorBlurCache.has(key)) {
      const hit = censorBlurCache.get(key);
      censorBlurCache.delete(key);
      censorBlurCache.set(key, hit);
      return hit;
    }
    const scale = 0.5;
    const pad = Math.ceil(blurPx * 2 * scale);
    const w = Math.max(16, Math.round(srcRect.sw * scale));
    const h = Math.max(16, Math.round(srcRect.sh * scale));
    const c = document.createElement("canvas");
    c.width = w + pad * 2;
    c.height = h + pad * 2;
    const g = c.getContext("2d");
    g.filter = `blur(${(blurPx * scale).toFixed(1)}px)`;
    g.drawImage(img, srcRect.sx, srcRect.sy, srcRect.sw, srcRect.sh, pad, pad, w, h);
    const entry = { canvas: c, pad, w, h };
    if (!isVideo) {
      if (censorBlurCache.size >= CENSOR_BLUR_CACHE_MAX) {
        const oldest = censorBlurCache.keys().next().value;
        censorBlurCache.delete(oldest);
      }
      censorBlurCache.set(key, entry);
    }
    return entry;
  }

  function drawClipCensors(ctx, img, clipUrl, srcRect, drawW, drawH, censors, isVideo = false) {
    if (!censors || censors.length === 0) return;
    for (const cs of censors) {
      const cx = (cs.rx || 0) * drawW;
      const cy = (cs.ry || 0) * drawH;
      const cw = Math.max(20, (cs.rw || 0.26) * drawW);
      const ch = Math.max(20, (cs.rh || 0.18) * drawH);
      const op = cs.opacity ?? 0.96;

      if (cs.type === "blur") {
        const blurPx = Math.round(14 + op * 14);
        const cached = getCensorBlurredCanvas(img, clipUrl, srcRect, blurPx, isVideo);
        ctx.save();
        ctx.filter = "none";
        ctx.beginPath();
        ctx.ellipse(cx, cy, cw / 2, ch / 2, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(cached.canvas, cached.pad, cached.pad, cached.w, cached.h, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      } else if (cs.type === "mosaic") {
        ctx.save();
        ctx.filter = "none";
        ctx.beginPath();
        ctx.rect(cx - cw / 2, cy - ch / 2, cw, ch);
        ctx.clip();
        const blocks = 10;
        const bw = cw / blocks;
        const bh = ch / Math.max(4, Math.round(blocks * (ch / cw)));
        for (let bx = cx - cw / 2; bx < cx + cw / 2; bx += bw) {
          for (let by = cy - ch / 2; by < cy + ch / 2; by += bh) {
            const shade = 215 + Math.round(((Math.sin(bx * 0.3 + by * 0.7) + 1) * 0.5) * 35);
            ctx.fillStyle = `rgba(${shade},${shade},${shade},${op})`;
            ctx.fillRect(bx, by, bw + 0.5, bh + 0.5);
          }
        }
        ctx.restore();
      } else {
        drawAnimeCloud(ctx, cx, cy, cw, ch, op);
      }
    }
  }

  function getMediaSize(media) {
    if (!media) return { w: 0, h: 0 };
    if (media.tagName === "VIDEO") {
      return { w: media.videoWidth || 0, h: media.videoHeight || 0 };
    }
    if (media.tagName === "CANVAS") {
      return { w: media.width || 0, h: media.height || 0 };
    }
    return { w: media.naturalWidth || 0, h: media.naturalHeight || 0 };
  }

  function getCropSrcRect(img, clip) {
    const { w: nw, h: nh } = getMediaSize(img);
    const cp = clip.crop;
    if (!cp || cp.w <= 0.01 || cp.h <= 0.01) {
      return { sx: 0, sy: 0, sw: nw, sh: nh, key: "full" };
    }
    const sx = Math.max(0, Math.round(cp.x * nw));
    const sy = Math.max(0, Math.round(cp.y * nh));
    const sw = Math.max(16, Math.min(nw - sx, Math.round(cp.w * nw)));
    const sh = Math.max(16, Math.min(nh - sy, Math.round(cp.h * nh)));
    return { sx, sy, sw, sh, key: `${sx},${sy},${sw},${sh}` };
  }

  // Resolve mode filter manga: "ink" (Ink Clear), "navy" (Yora Navy #0B132B), atau "none"
  function getClipMangaFilter(clip) {
    if (!clip) return "none";
    if (clip.mediaType === "outro" || clip.mediaType === "member_overlay" || clip.mediaType === "watermark") return "none";
    if (clip.mangaFilter === "ink" || clip.mangaFilter === "navy" || clip.mangaFilter === "none") {
      return clip.mangaFilter;
    }
    if (clip.mediaType === "video") return "none";
    if (clip.clearFilter) return "ink";
    return "none";
  }

  // 256-entry LUT untuk Ink Clear (cat ulang tinta hitam pekat + jaga screentone halus) & Yora Navy (#0B132B dingin lembut)
  const lutCache = new Map();
  function getMangaFilterLuts(mode, strength) {
    const raw = Number(strength);
    const s = Math.max(0.2, Math.min(1.6, Number.isFinite(raw) ? raw : 1.0));
    const key = `${mode}_${s.toFixed(2)}`;
    if (lutCache.has(key)) return lutCache.get(key);

    const rLut = new Uint8ClampedArray(256);
    const gLut = new Uint8ClampedArray(256);
    const bLut = new Uint8ClampedArray(256);

    // Black-point crush (menarik tinta pudar 0..42 ke hitam pekat) & paper clean (236..255 ke putih bersih adem)
    const bp = 24 * s;          // batas bawah hitam pudar yg ditarik ke 0
    const wp = 255 - 8 * s;     // batas atas kertas kotor yg ditarik bersih
    const whiteCeil = mode === "navy" ? 245 : 249; // sedikit lembut biar gak silau di layar HP

    for (let i = 0; i < 256; i++) {
      // 1. Remap black-point & white-point secara mulus
      let t = (i - bp) / Math.max(1, wp - bp);
      if (t < 0) t = 0;
      if (t > 1) t = 1;

      // 2. Kurva tinta lembut: area gelap (<0.28) ditebalkan sedikit agar garis & rambut pekat, midtone screentone tetap utuh
      let inkVal = t;
      if (t < 0.35) {
        const u = t / 0.35;
        const curved = Math.pow(u, 1 + 0.32 * s);
        inkVal = curved * 0.35;
      } else {
        // Midtone & highlight tetap mulus dengan sedikit kontras S-curve sangat halus
        const u = (t - 0.35) / 0.65;
        inkVal = 0.35 + (u - 0.03 * s * Math.sin(u * Math.PI)) * 0.65;
      }

      const v = inkVal * whiteCeil;

      if (mode === "navy") {
        // Yora Navy (#0B132B): hitam tetap deep navy-black (#060A16), midtone & kertas jadi cool ice-slate adem (~45% lebih kalem dari biru berlebihan)
        const lumFactor = Math.pow(Math.max(0, Math.min(1, v / 255)), 0.85);
        const darkNavyLift = (1 - lumFactor) * 4 * s; // sentuhan dasar #0B132B sangat tipis di bayangan
        rLut[i] = Math.round(v - 13 * s * lumFactor + darkNavyLift * 0.35);
        gLut[i] = Math.round(v - 5 * s * lumFactor + darkNavyLift * 0.6);
        bLut[i] = Math.round(v + 6 * s * lumFactor + darkNavyLift * 1.4);
      } else {
        // Ink Clear: netral bersih, tinta hitam tegas kayak dicat ulang
        const iv = Math.round(v);
        rLut[i] = iv;
        gLut[i] = iv;
        bLut[i] = iv;
      }
    }

    const res = { rLut, gLut, bLut };
    lutCache.set(key, res);
    return res;
  }

  function applyMangaFilterLut(g, cw, ch, mode, strength) {
    const { rLut, gLut, bLut } = getMangaFilterLuts(mode, strength);
    const imgData = g.getImageData(0, 0, cw, ch);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      d[i]     = rLut[d[i]];
      d[i + 1] = gLut[d[i + 1]];
      d[i + 2] = bLut[d[i + 2]];
    }
    g.putImageData(imgData, 0, 0);
  }

  // Cache kanvas offscreen untuk gambar yang diberi Blur / Ink Clear / Yora Navy agar scrub playhead 60fps tanpa lag!
  const filteredCache = new Map();
  function getFilteredImage(img, clip, srcRect, totalBlur) {
    if (clip.mediaType === "video") return null; // Video bergerak tiap frame, bypass cache gambar statis
    const blurQ = Math.round(totalBlur * 2) / 2;
    const fMode = getClipMangaFilter(clip);
    const fStr = fMode !== "none" ? Number((clip.mangaFilterIntensity ?? clip.clearIntensity ?? 1.0).toFixed(1)) : 0;
    if (blurQ <= 0.05 && fMode === "none") return null;

    const key = `${clip.url}|r=${srcRect.key}|b=${blurQ}|f=${fMode}|fs=${fStr}`;
    if (filteredCache.has(key)) {
      const hit = filteredCache.get(key);
      filteredCache.delete(key);
      filteredCache.set(key, hit);
      return hit;
    }

    // Jika di-blur, render di skala 0.5x (visual identik & ringan); Ink Clear & Yora Navy tetap resolusi penuh
    let scale = blurQ >= 2 ? 0.5 : 1;
    const pad = Math.ceil(blurQ * 2 * scale);
    const w = Math.max(16, Math.round(srcRect.sw * scale));
    const h = Math.max(16, Math.round(srcRect.sh * scale));
    const c = document.createElement("canvas");
    c.width = w + pad * 2;
    c.height = h + pad * 2;
    const g = c.getContext("2d", fMode !== "none" ? { willReadFrequently: true } : undefined);

    g.filter = blurQ > 0.05 ? `blur(${(blurQ * scale).toFixed(1)}px)` : "none";
    g.drawImage(img, srcRect.sx, srcRect.sy, srcRect.sw, srcRect.sh, pad, pad, w, h);

    if (fMode !== "none") {
      try { applyMangaFilterLut(g, c.width, c.height, fMode, fStr); } catch (_) {}
    }

    if (filteredCache.size >= 20) {
      const firstKey = filteredCache.keys().next().value;
      filteredCache.delete(firstKey);
    }
    filteredCache.set(key, { canvas: c, pad, w, h });
    return { canvas: c, pad, w, h };
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    if (rad <= 0) {
      ctx.rect(x, y, w, h);
    } else {
      ctx.moveTo(x + rad, y);
      ctx.arcTo(x + w, y, x + w, y + h, rad);
      ctx.arcTo(x + w, y + h, x, y + h, rad);
      ctx.arcTo(x, y + h, x, y, rad);
      ctx.arcTo(x, y, x + w, y, rad);
    }
    ctx.closePath();
  }

  function renderFrame(ctx, project, imageCache, time) {
    const W = project.width;
    const H = project.height;

    // Latar belakang gelap bersih
    ctx.save();
    ctx.fillStyle = "#0a0b0e";
    ctx.fillRect(0, 0, W, H);

    // 1. Render semua klip gambar yang aktif pada detik `time`
    const activeImages = project.imageClips
      .filter(c => time >= c.start - 0.0005 && time < c.start + c.duration - 0.0005)
      .sort((a, b) => (a.trackIndex ?? 0) - (b.trackIndex ?? 0));
    for (const clip of activeImages) {
      if (clip.mediaType === "watermark") continue; // Dirender di pass 3 (di atas panel, outro, & subtitle)
      if (clip.mediaType === "outro" && window.YoraOutroEngine) {
        const oCfg = clip.outroConfig || {};
        const bgType = oCfg.bgType || "default";
        const bgUrl = bgType === "custom" && oCfg.bgUrl ? oCfg.bgUrl : window.YoraOutroEngine.DEFAULT_BG_URL;
        let bgImg = bgType === "solid" ? null : imageCache.get(bgUrl);
        if (bgType !== "solid" && !bgImg && window.preloadImage) {
          bgImg = window.preloadImage(bgUrl);
        }
        window.YoraOutroEngine.renderOutroFrame(
          ctx, W, H, Math.max(0, time - clip.start),
          oCfg, project.globalMembers || [], bgImg, bgUrl
        );
        continue;
      }
      if (clip.mediaType === "member_overlay" && window.YoraOutroEngine) {
        window.YoraOutroEngine.renderMemberOverlayFrame(
          ctx, W, H, Math.max(0, time - clip.start),
          clip.outroConfig || {}, project.globalMembers || []
        );
        continue;
      }
      const vKey = clip.mediaType === "video"
        ? (window.getVideoCacheKey ? window.getVideoCacheKey(clip, project) : `${clip.url}::${clip.trackIndex ?? 0}::0`)
        : clip.url;
      let img = imageCache.get(vKey) || imageCache.get(clip.url);
      if (clip.mediaType === "video") {
        if (!img && window.preloadVideo) img = window.preloadVideo(clip.url, vKey);
        if (!img) continue;
        if (img.readyState < 2 || img.videoWidth === 0) {
          if (img._lastFrame && img._lastFrame.width > 0 && img._lastFrameClipId === clip.id) {
            img = img._lastFrame;
          } else {
            continue;
          }
        }
      } else {
        if (!img && window.preloadImage) img = window.preloadImage(clip.url, clip.name);
        if (!img || !img.complete || img.naturalWidth === 0) continue;
      }

      const localT = time - clip.start;
      const tr = window.YoraCurves.interpolateClipTransform(clip, localT);

      // Efek "Ripple" / Micro-shake halus (kamera napas agar gambar gak terasa mati)
      let shakeX = 0, shakeY = 0, shakeRot = 0;
      if (clip.microShake) {
        const amt = (clip.microShakeIntensity ?? 1.0);
        // Gelombang multi-frekuensi sangat halus (~2-4px & 0.25 derajat)
        shakeX = (Math.sin(time * 1.9) * 2.4 + Math.cos(time * 3.1) * 1.2) * amt;
        shakeY = (Math.cos(time * 1.5) * 2.2 + Math.sin(time * 2.7) * 1.0) * amt;
        shakeRot = Math.sin(time * 1.3) * 0.22 * amt;
      }

      const remT = (clip.start + clip.duration) - time;

      // Transisi "Delay Zoom" Masuk & Keluar (snappy kayak Mini Zoom In & Out di Teks)
      let transScale = 1;
      let transBlur = 0;
      let animAlpha = 1;
      let animOffsetY = 0;
      if (clip.delayZoom) {
        const dzDur = Math.min(0.22, clip.duration * 0.4);
        if (dzDur > 0.02 && localT < dzDur) {
          const eased = window.YoraCurves.ease("Cubic Out", localT / dzDur);
          transScale *= (1.18 - 0.18 * eased);
          transBlur += (1 - eased) * 3.0;
        } else if (dzDur > 0.02 && remT < dzDur) {
          const eased = window.YoraCurves.ease("Cubic In", remT / dzDur);
          transScale *= (1.18 - 0.18 * eased);
          transBlur += (1 - eased) * 3.0;
        }
      }

      // Animasi Cover / Judul Manga (Pop-Up masuk saja, tanpa animasi keluar)
      if (clip.coverPopAnim) {
        const rawPop = Number(clip.coverPopDur ?? 0.35);
        const reqPop = Math.max(0.05, Number.isFinite(rawPop) ? rawPop : 0.35);
        const popIn = Math.min(reqPop, clip.duration * 0.85);
        if (popIn > 0.02 && localT < popIn) {
          const p = localT / popIn;
          const eased = window.YoraCurves.ease("Rebound Out", p);
          transScale *= (0.72 + 0.28 * eased);
          animOffsetY += (1 - window.YoraCurves.ease("Cubic Out", p)) * 42;
          animAlpha *= Math.min(1, p / 0.55);
        }
      }

      // Fade In & Fade Out terpisah untuk Panel Gambar / Video (v5.1.3)
      const fIn = Math.max(0, Number(clip.fadeIn) || 0);
      const fOut = Math.max(0, Number(clip.fadeOut) || 0);
      if (fIn > 0.005 && localT < fIn) {
        const effIn = Math.min(fIn, clip.duration);
        const p = Math.max(0, Math.min(1, localT / effIn));
        animAlpha *= window.YoraCurves.ease("Ease", p);
      }
      if (fOut > 0.005) {
        const rem = clip.duration - localT;
        const effOut = Math.min(fOut, clip.duration);
        if (rem < effOut) {
          const p = Math.max(0, Math.min(1, rem / effOut));
          animAlpha *= window.YoraCurves.ease("Ease", p);
        }
      }

      // Hitung ukuran fit awal ke canvas (mendukung Free Crop non-destruktif)
      const srcRect = getCropSrcRect(img, clip);
      const fitScale = Math.min(W / srcRect.sw, H / srcRect.sh);
      const drawW = srcRect.sw * fitScale;
      const drawH = srcRect.sh * fitScale;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, animAlpha));

      const totalBlur = (clip.blur || 0) + transBlur;
      const filtered = getFilteredImage(img, clip, srcRect, totalBlur);
      ctx.filter = "none";

      ctx.translate(W / 2 + tr.posX + shakeX, H / 2 + tr.posY + shakeY + animOffsetY);
      ctx.rotate(((tr.rotate + shakeRot) * Math.PI) / 180);

      const mirrorMul = clip.mirror ? -1 : 1;
      ctx.scale((tr.scaleX / 100) * transScale * mirrorMul, (tr.scaleY / 100) * transScale);
      const rad = clip.frameShadow ? (clip.cornerRadius ?? 10) : 0;

      // Bayangan hitam lembut & elegan di belakang panel (tanpa kena filter blur gambar)
      if (clip.frameShadow) {
        ctx.save();
        ctx.filter = "none";
        ctx.shadowColor = "rgba(0, 0, 0, 0.68)";
        ctx.shadowBlur = 42;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 14;
        ctx.fillStyle = "#000000";
        roundedRectPath(ctx, -drawW / 2, -drawH / 2, drawW, drawH, rad);
        ctx.fill();
        ctx.restore();
      }

      // Gambar panel + sensor (dipotong rapi mengikuti sudut melengkung jika aktif)
      ctx.save();
      if (rad > 0) {
        roundedRectPath(ctx, -drawW / 2, -drawH / 2, drawW, drawH, rad);
        ctx.clip();
      }
      if (filtered && filtered.canvas && filtered.w > 0 && filtered.h > 0) {
        ctx.drawImage(filtered.canvas, filtered.pad, filtered.pad, filtered.w, filtered.h, -drawW / 2, -drawH / 2, drawW, drawH);
      } else {
        if (clip.mediaType === "video" && totalBlur > 0.05) {
          ctx.filter = `blur(${totalBlur.toFixed(1)}px)`;
        }
        ctx.drawImage(img, srcRect.sx, srcRect.sy, srcRect.sw, srcRect.sh, -drawW / 2, -drawH / 2, drawW, drawH);
        if (clip.mediaType === "video" && totalBlur > 0.05) ctx.filter = "none";
      }
      drawClipCensors(ctx, img, clip.url, srcRect, drawW, drawH, clip.censors, clip.mediaType === "video");
      ctx.restore();

      // Stroke bingkai hitam tipis & tajam yang elegan di pinggir panel
      if (clip.frameShadow) {
        ctx.save();
        ctx.filter = "none";
        ctx.strokeStyle = "rgba(12, 14, 18, 0.92)";
        ctx.lineWidth = Math.max(3, Math.round(drawW * 0.0045));
        roundedRectPath(ctx, -drawW / 2, -drawH / 2, drawW, drawH, rad);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();

    }



    // 2. Render semua klip teks / subtitle yang aktif pada detik `time` (layer bawah ke atas)
    const activeTexts = project.textClips
      .filter(c => time >= c.start - 0.0005 && time < c.start + c.duration - 0.0005)
      .sort((a, b) => (a.trackIndex ?? 0) - (b.trackIndex ?? 0));
    for (const tc of activeTexts) {
      const localT = time - tc.start;
      const remT = (tc.start + tc.duration) - time;

      // Animasi default: Mini Zoom In (0.1s) & Zoom Out (0.1s) agar "nyambung" snappy ala CapCut
      let scale = 1;
      let alpha = 1;
      const animIn = tc.animIn ?? 0.1;
      const animOut = tc.animOut ?? 0.1;

      // Animasi Type 1 (Ketik Masuk >>>>> ala CapCut — masuk doang, keluar tetap sama!)
      let visibleCharLimit = Infinity;
      if (tc.type1Anim) {
        const rawLen = String(tc.text || "").length;
        const rawT1 = Number(tc.type1Dur ?? 0.35);
        const t1Dur = Math.max(0.05, Math.min(Number.isFinite(rawT1) ? rawT1 : 0.35, tc.duration * 0.85));
        if (rawLen > 0 && localT < t1Dur) {
          const p = Math.max(0, Math.min(1, localT / t1Dur));
          visibleCharLimit = Math.max(1, Math.ceil(p * rawLen));
        }
      }

      if (tc.miniZoom !== false) {
        if (!tc.type1Anim && animIn > 0 && localT < animIn) {
          const p = window.YoraCurves.ease("Cubic Out", localT / animIn);
          scale = 0.84 + 0.16 * p;
          alpha = Math.min(1, localT / (animIn * 0.6));
        } else if (animOut > 0 && remT < animOut) {
          const p = window.YoraCurves.ease("Cubic In", remT / animOut);
          scale = 0.84 + 0.16 * p;
          alpha = Math.min(1, remT / (animOut * 0.6));
        }
      }

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      const tx = W / 2 + (tc.posX || 0);
      const ty = H / 2 + (tc.posY ?? Math.round(H * 0.28));
      ctx.translate(tx, ty);
      ctx.scale(scale, scale);

      const fontSize = tc.fontSize || (W > H ? 58 : 64);
      const fontFamily = tc.fontFamily || "sans-serif";
      ctx.font = `700 ${fontSize}px "${fontFamily}", Impact, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";

      if (tc.shadowEnabled !== false) {
        ctx.shadowColor = tc.shadowColor || "#000000";
        ctx.shadowBlur = tc.shadowBlur ?? 10;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = tc.shadowOffsetY ?? 4;
      } else {
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
      }

      const strokeW = tc.strokeWidth ?? 10;
      if (strokeW > 0) {
        ctx.lineWidth = strokeW;
        ctx.strokeStyle = tc.strokeColor || "#000000";
      }
      ctx.fillStyle = tc.color || "#ffffff";

      const activeWord = getActiveWordRange(tc, localT);
      drawWrappedText(ctx, tc.text, 0, 0, W * 0.86, fontSize * 1.22, strokeW, tc.color || "#ffffff", tc.strokeColor || "#000000", tc.colorRanges, activeWord, visibleCharLimit);
      ctx.restore();
    }

    // 3. Render Watermark channel (prioritas klip Timeline; fallback ke global legacy bila belum ada klip watermark)
    function drawWatermarkOverlay(wm, alphaMul = 1) {
      if (!wm || !(wm.text || "").trim() || alphaMul <= 0.001) return;
      ctx.save();
      const wmSize = wm.fontSize || 36;
      const wmFont = wm.fontFamily || "MANGA TEMPLE";
      const padX = Math.round(W * 0.05);
      const padY = Math.round(H * 0.11);
      ctx.font = `700 ${wmSize}px "${wmFont}", "manga_temple", "MANGA TEMPLE", Impact, sans-serif`;
      const rawOp = Number(wm.opacity ?? 48);
      const baseOp = Math.max(0.05, Math.min(1, (Number.isFinite(rawOp) ? rawOp : 48) / 100));
      ctx.globalAlpha = Math.max(0, Math.min(1, baseOp * alphaMul));
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;

      let wx = W / 2, wy = padY;
      ctx.textAlign = "center";
      if (wm.position === "top-left") { wx = padX; wy = padY; ctx.textAlign = "left"; }
      else if (wm.position === "top-right") { wx = W - padX; wy = padY; ctx.textAlign = "right"; }
      else if (wm.position === "bottom-left") { wx = padX; wy = H - padY; ctx.textAlign = "left"; }
      else if (wm.position === "bottom-right") { wx = W - padX; wy = H - padY; ctx.textAlign = "right"; }
      else if (wm.position === "bottom-center") { wx = W / 2; wy = H - padY; ctx.textAlign = "center"; }

      ctx.lineWidth = Math.max(2.5, Number((wmSize * 0.14).toFixed(1)));
      ctx.strokeStyle = "#ffffff";
      ctx.strokeText(wm.text, wx, wy);
      ctx.fillStyle = "#0B132B";
      ctx.fillText(wm.text, wx, wy);
      ctx.restore();
    }

    const hasWatermarkClips = project.imageClips.some(c => c.mediaType === "watermark");
    if (hasWatermarkClips) {
      const activeWms = activeImages.filter(c => c.mediaType === "watermark");
      for (const wc of activeWms) {
        const localT = time - wc.start;
        let alphaMul = 1;
        const fIn = Math.max(0, Number(wc.fadeIn) || 0);
        const fOut = Math.max(0, Number(wc.fadeOut) || 0);
        if (fIn > 0.005 && localT < fIn) {
          alphaMul *= window.YoraCurves.ease("Ease", Math.max(0, Math.min(1, localT / Math.min(fIn, wc.duration))));
        }
        if (fOut > 0.005) {
          const rem = wc.duration - localT;
          const effOut = Math.min(fOut, wc.duration);
          if (rem < effOut) alphaMul *= window.YoraCurves.ease("Ease", Math.max(0, Math.min(1, rem / effOut)));
        }
        drawWatermarkOverlay(wc.watermarkConfig || project.watermark, alphaMul);
      }
    } else if (project.watermark && project.watermark.enabled && (project.watermark.text || "").trim()) {
      drawWatermarkOverlay(project.watermark, 1);
    }

    ctx.restore();
  }

  function clearCaches() {
    filteredCache.clear();
    censorBlurCache.clear();
    textLayoutCache.clear();
  }

  return { renderFrame, clearCaches };
})();
