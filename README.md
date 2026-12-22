<div align="center">

# 🎬 Yora Studio

**A fast, zero-dependency local WYSIWYG video editor built for anime & manga storytelling (Shorts 9:16 & Long-Form 16:9).**

![Version](https://img.shields.io/badge/version-v4.7-06b6d4?style=for-the-badge)
![Engine](https://img.shields.io/badge/Render-Canvas_2D_+_FFmpeg-8b5cf6?style=for-the-badge)
![Runtime](https://img.shields.io/badge/Node.js-18+-10b981?style=for-the-badge&logo=node.js&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-f59e0b?style=for-the-badge)

</div>

![Yora Studio Preview](preview.png)

## ✨ Features

- **Dual Aspect Ratio**: Instant switch between **9:16 (Shorts/Reels)** and **16:9 (Long-Form 1080p)** at 30 or 60 FPS.
- **Direct On-Canvas Transform**: Drag to move with magnetic snap guides, corner handles to scale, interactive **top-center `↻` rotate handle** (0°/45°/90° snap + double-click reset), `Ctrl+Scroll` preview zoom, and 1-click Fit & Mirror.
- **Keyframe Animation & Easing Curves**: Multi-track timeline with custom easing curves, Pan/Zoom quick presets, Micro-Shake, Delay Zoom, and Cover Pop-Up animation.
- **Cached Fast Filters**: Lightweight **Sharpen (Unsharp Mask)**, Eye-Comfort Clear filter, Frame & Soft Drop Shadow, and draggable Censor Zones (Cloud, Blur, Mosaic) — 100% WYSIWYG between Live Preview and Export MP4.
- **Subtitle Engine**: Drop `.ttf`/`.otf` fonts into `fonts/`, style with outline, shadow, per-word color highlighting, and Mini-Zoom animations.
- **Zero NPM Dependencies**: Runs locally on Node.js 18+ with FFmpeg streaming pipe export and auto-save before exit.

## 🚀 Quick Start (Windows)

1. Install **[Node.js 18+](https://nodejs.org/)** and **[FFmpeg](https://ffmpeg.org/download.html)** (ensure `ffmpeg` is in your system `PATH`).
2. Download or clone this repository.
3. Double-click **`Yora Studio.vbs`** (silent desktop window) or run `node server.js` and open `http://localhost:3457`.

## 📄 License

MIT License © 2026 Yora
