// Semua 13 Preset Curves ala CapCut + interpolasi keyframe Transform
window.YoraCurves = (() => {
  const c1 = 1.70158;
  const c3 = c1 + 1;

  const CURVES = {
    "None": t => (t < 1 ? 0 : 1),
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

  function ease(name, t) {
    const clamped = Math.max(0, Math.min(1, t));
    const fn = CURVES[name] || CURVES["Linear"];
    return fn(clamped);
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
        const e = ease(b.curve || clip.curve || "Ease", rawT);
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
    ease,
    interpolateClipTransform
  };
})();
