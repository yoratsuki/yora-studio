// 14 Preset Curves ala CapCut (None = Linear) + Custom Cubic-Bezier Solver & interpolasi keyframe Transform
window.YoraCurves = (() => {
  const c1 = 1.70158;
  const c3 = c1 + 1;

  const CURVES = {
    "None": t => t, // Ala CapCut: hapus easing -> kembali ke gerak lurus (Linear)
    "Linear": t => t,
    "Ease In": t => 1 - Math.cos((t * Math.PI) / 2),
    "Quad In": t => t * t,
    "Cubic In": t => t * t * t,
    "Ease Out": t => Math.sin((t * Math.PI) / 2),
    "Quad Out": t => 1 - (1 - t) * (1 - t),
    "Cubic Out": t => 1 - Math.pow(1 - t, 3),
    "Ease": t => -(Math.cos(Math.PI * t) - 1) / 2,
    "Quad Ease": t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
    "Cubic Ease": t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    "Circular Ease": t => (t < 0.5
      ? (1 - Math.sqrt(1 - Math.pow(2 * t, 2))) / 2
      : (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1) / 2),
    "Rebound In": t => c3 * t * t * t - c1 * t * t,
    "Rebound Out": t => 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
  };

  // Estimasi 2-handle Cubic Bezier [x1, y1, x2, y2] untuk tombol "Muat dari Preset" di tab Custom
  const PRESET_BEZIER = {
    "None": [0, 0, 1, 1],
    "Linear": [0, 0, 1, 1],
    "Ease In": [0.47, 0, 0.745, 0.715],
    "Quad In": [0.55, 0.085, 0.68, 0.53],
    "Cubic In": [0.55, 0.055, 0.675, 0.19],
    "Ease Out": [0.39, 0.575, 0.565, 1],
    "Quad Out": [0.25, 0.46, 0.45, 0.94],
    "Cubic Out": [0.215, 0.61, 0.355, 1],
    "Ease": [0.445, 0.05, 0.55, 0.95],
    "Quad Ease": [0.455, 0.03, 0.515, 0.955],
    "Cubic Ease": [0.645, 0.045, 0.355, 1],
    "Circular Ease": [0.785, 0.135, 0.15, 0.86],
    "Rebound In": [0.6, -0.28, 0.735, 0.045],
    "Rebound Out": [0.175, 0.885, 0.32, 1.275]
  };

  function numOr(val, fallback) {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }

  function clampBezier(arr) {
    if (!Array.isArray(arr) || arr.length !== 4) return [0.42, 0, 0.58, 1];
    const x1 = Math.max(0, Math.min(1, numOr(arr[0], 0)));
    const y1 = Math.max(-0.5, Math.min(1.5, numOr(arr[1], 0)));
    const x2 = Math.max(0, Math.min(1, numOr(arr[2], 1)));
    const y2 = Math.max(-0.5, Math.min(1.5, numOr(arr[3], 1)));
    return [x1, y1, x2, y2];
  }

  function evalCubicBezier(x1, y1, x2, y2, t) {
    const tNum = Number(t);
    const clampedT = Number.isFinite(tNum) ? Math.max(0, Math.min(1, tNum)) : 0;
    if (clampedT <= 0) return 0;
    if (clampedT >= 1) return 1;
    const cx1 = Math.max(0, Math.min(1, numOr(x1, 0)));
    const cy1 = Math.max(-0.5, Math.min(1.5, numOr(y1, 0)));
    const cx2 = Math.max(0, Math.min(1, numOr(x2, 1)));
    const cy2 = Math.max(-0.5, Math.min(1.5, numOr(y2, 1)));
    if (Math.abs(cx1 - cy1) < 1e-6 && Math.abs(cx2 - cy2) < 1e-6) return clampedT;

    const sampleX = (u) => ((3 * cx1 - 3 * cx2 + 1) * u + (3 * cx2 - 6 * cx1)) * u * u + 3 * cx1 * u;
    const sampleY = (u) => ((3 * cy1 - 3 * cy2 + 1) * u + (3 * cy2 - 6 * cy1)) * u * u + 3 * cy1 * u;
    const sampleDX = (u) => (3 * (3 * cx1 - 3 * cx2 + 1) * u + 2 * (3 * cx2 - 6 * cx1)) * u + 3 * cx1;

    let u = clampedT;
    for (let i = 0; i < 6; i++) {
      const err = sampleX(u) - clampedT;
      if (Math.abs(err) < 1e-5) return sampleY(u);
      const dx = sampleDX(u);
      if (Math.abs(dx) < 1e-6) break;
      const next = u - err / dx;
      if (next < 0 || next > 1) break;
      u = next;
    }

    // Fallback binary search agar selalu akurat meski lereng sangat curam
    let lo = 0;
    let hi = 1;
    u = clampedT;
    for (let i = 0; i < 14; i++) {
      const x = sampleX(u);
      if (Math.abs(x - clampedT) < 1e-5) break;
      if (x < clampedT) lo = u;
      else hi = u;
      u = (lo + hi) * 0.5;
    }
    return sampleY(u);
  }

  function ease(name, t, customBezier = null) {
    const tNum = Number(t);
    const clamped = Number.isFinite(tNum) ? Math.max(0, Math.min(1, tNum)) : 0;
    if (name === "Custom" && Array.isArray(customBezier) && customBezier.length === 4) {
      return evalCubicBezier(customBezier[0], customBezier[1], customBezier[2], customBezier[3], clamped);
    }
    const fn = CURVES[name] || CURVES["Linear"];
    return fn(clamped);
  }

  function sampleCurve(name, customBezier = null, steps = 40) {
    const count = Math.max(4, steps);
    const pts = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      pts.push({ t, y: ease(name, t, customBezier) });
    }
    return pts;
  }

  function interpolateClipTransform(clip, localTime) {
    const base = {
      scaleX: clip.scaleX ?? 100,
      scaleY: clip.scaleY ?? 100,
      posX: clip.posX ?? 0,
      posY: clip.posY ?? 0,
      rotate: clip.rotate ?? 0
    };
    const kfs = clip.keyframes || [];
    if (kfs.length === 0) return base;

    const sorted = [...kfs].sort((a, b) => a.time - b.time);
    if (localTime <= sorted[0].time) return { ...sorted[0] };
    if (localTime >= sorted[sorted.length - 1].time) return { ...sorted[sorted.length - 1] };

    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (localTime >= a.time && localTime <= b.time) {
        const span = Math.max(0.0001, b.time - a.time);
        const rawT = (localTime - a.time) / span;
        const segCurve = b.curve || clip.curve || "Ease";
        const segBezier = segCurve === "Custom"
          ? (Array.isArray(b.customBezier) && b.customBezier.length === 4
              ? b.customBezier
              : (b.curve ? null : clip.customBezier))
          : null;
        const e = ease(segCurve, rawT, segBezier);
        return {
          scaleX: a.scaleX + (b.scaleX - a.scaleX) * e,
          scaleY: a.scaleY + (b.scaleY - a.scaleY) * e,
          posX: a.posX + (b.posX - a.posX) * e,
          posY: a.posY + (b.posY - a.posY) * e,
          rotate: a.rotate + (b.rotate - a.rotate) * e
        };
      }
    }
    return base;
  }

  return {
    NAMES: Object.keys(CURVES),
    PRESET_BEZIER,
    clampBezier,
    evalCubicBezier,
    sampleCurve,
    ease,
    interpolateClipTransform
  };
})();
