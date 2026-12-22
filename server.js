const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { spawn, exec } = require("child_process");

const PORT = 3457;
const PUBLIC_DIR = path.join(__dirname, "public");
const FONTS_DIR = path.join(__dirname, "fonts");
const MEDIA_DIR = path.join(__dirname, "media");
const EXPORTS_DIR = path.join(__dirname, "exports");
const CONFIG_PATH = path.join(__dirname, "config.json");
const AUTOSAVE_PATH = path.join(__dirname, "autosave_project.json");

fs.mkdirSync(FONTS_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(EXPORTS_DIR, { recursive: true });

// Deteksi otomatis folder import_panels jika berada sejajar dengan folder yora-manga-reader
function getDefaultPanelsFolder() {
  const sibling = path.resolve(__dirname, "..", "yora-manga-reader", "import_panels");
  if (fs.existsSync(sibling)) return sibling;
  const local = path.join(__dirname, "import_panels");
  fs.mkdirSync(local, { recursive: true });
  return local;
}

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
    }
  } catch (_) {}
  return { panelsFolder: getDefaultPanelsFolder() };
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf-8");
}

let config = loadConfig();
if (!config.panelsFolder || !fs.existsSync(config.panelsFolder)) {
  config.panelsFolder = getDefaultPanelsFolder();
  saveConfig(config);
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4"
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readRawBody(req, maxBytes = 100 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Ukuran file terlalu besar."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const buf = await readRawBody(req);
  const raw = buf.toString("utf-8");
  return raw ? JSON.parse(raw) : {};
}

function openFolderInOS(dirPath) {
  if (process.platform === "win32") exec(`explorer "${dirPath}"`);
  else if (process.platform === "darwin") exec(`open "${dirPath}"`);
  else exec(`xdg-open "${dirPath}"`);
}

function listImagesInFolder(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath)
    .filter(f => /\.(png|jpe?g|webp|gif)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map(name => ({
      name,
      url: `/folder-file/${encodeURIComponent(name)}?t=${fs.statSync(path.join(dirPath, name)).mtimeMs}`
    }));
}

function listCustomFonts() {
  return fs.readdirSync(FONTS_DIR)
    .filter(f => /\.(ttf|otf|woff2?)$/i.test(f))
    .map(file => ({
      name: path.parse(file).name.replace(/[-_]+/g, " "),
      file,
      url: `/fonts/${encodeURIComponent(file)}`
    }));
}

function listMediaFiles() {
  const files = fs.readdirSync(MEDIA_DIR)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const images = [];
  const audios = [];
  for (const name of files) {
    if (/\.(png|jpe?g|webp|gif)$/i.test(name)) {
      images.push({ name, url: `/media/${encodeURIComponent(name)}` });
    } else if (/\.(mp3|wav|ogg|m4a)$/i.test(name)) {
      audios.push({ name, url: `/media/${encodeURIComponent(name)}` });
    }
  }
  return { images, audios };
}


// === State Sesi Export FFmpeg (Streaming Frame Pipe) ===
let activeExport = null;

// --- Real-time Folder Watcher (fs.watch + SSE, 0% polling sia-sia) ---
const folderSseClients = new Set();
let folderWatcher = null;
let folderWatchTimer = null;

function broadcastFolderChange() {
  for (const res of folderSseClients) {
    try { res.write(`event: folder-changed\ndata: {"ts":${Date.now()}}\n\n`); } catch (_) {}
  }
}

function attachFolderWatcher(dirPath) {
  if (folderWatcher) {
    try { folderWatcher.close(); } catch (_) {}
    folderWatcher = null;
  }
  if (!dirPath || !fs.existsSync(dirPath)) return;
  try {
    folderWatcher = fs.watch(dirPath, { persistent: false }, () => {
      clearTimeout(folderWatchTimer);
      folderWatchTimer = setTimeout(broadcastFolderChange, 220);
    });
    folderWatcher.on("error", () => {});
  } catch (_) {}
}
attachFolderWatcher(config.panelsFolder);

function buildFfmpegArgs({ width, height, fps, totalDuration, audioTracks, outputPath }) {
  const args = [
    "-y",
    "-f", "image2pipe",
    "-vcodec", "mjpeg",
    "-framerate", String(fps),
    "-i", "-"
  ];

  const validAudios = (audioTracks || []).filter(a => {
    const p = path.join(MEDIA_DIR, path.basename(a.fileName || ""));
    return fs.existsSync(p);
  });

  for (const a of validAudios) {
    args.push("-i", path.join(MEDIA_DIR, path.basename(a.fileName)));
  }

  if (validAudios.length > 0) {
    const filterParts = [];
    const mixLabels = [];
    validAudios.forEach((a, idx) => {
      const inputIdx = idx + 1;
      const delayMs = Math.max(0, Math.round((a.start || 0) * 1000));
      const vol = Math.max(0, (a.volume ?? 100) / 100);
      const dur = Math.max(0.1, a.duration || totalDuration);
      const fadeIn = Math.max(0, Math.min(a.fadeIn || 0, dur / 2));
      const fadeOut = Math.max(0, Math.min(a.fadeOut || 0, dur / 2));

      const trimStart = Math.max(0, a.trimStart || 0);
      const chain = [
        `atrim=start=${trimStart.toFixed(3)}:duration=${dur.toFixed(3)}`,
        "asetpts=PTS-STARTPTS",
        "aformat=sample_rates=48000:channel_layouts=stereo"
      ];
      if (vol !== 1) chain.push(`volume=${vol.toFixed(3)}`);
      if (fadeIn > 0) chain.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
      if (fadeOut > 0) {
        const stOut = Math.max(0, dur - fadeOut);
        chain.push(`afade=t=out:st=${stOut.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
      }
      if (delayMs > 0) chain.push(`adelay=${delayMs}|${delayMs}`);

      const label = `a${idx}`;
      filterParts.push(`[${inputIdx}:a]${chain.join(",")}[${label}]`);
      mixLabels.push(`[${label}]`);
    });

    const masterLimiter = "alimiter=limit=0.95:attack=5:release=50:level=disabled";
    if (mixLabels.length === 1) {
      filterParts.push(`${mixLabels[0]}${masterLimiter}[aout]`);
    } else {
      filterParts.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:normalize=0,${masterLimiter}[aout]`);
    }

    args.push("-filter_complex", filterParts.join(";"));
    args.push("-map", "0:v", "-map", "[aout]");
    args.push("-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2");
  } else {
    args.push("-map", "0:v");
  }

  args.push(
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-preset", "fast",
    "-crf", "18",
    "-movflags", "+faststart",
    "-shortest",
    outputPath
  );
  return args;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = reqUrl.pathname;

    // --- API: Info folder, daftar panel, media, & font ---
    if (pathname === "/api/ping" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, app: "Yora Studio" });
    }

    if (pathname === "/api/shutdown" && req.method === "POST") {
      sendJson(res, 200, { ok: true });
      setTimeout(() => {
        try { server.close(() => process.exit(0)); } catch (_) { process.exit(0); }
        setTimeout(() => process.exit(0), 600);
      }, 150);
      return;
    }

    if (pathname === "/api/folder-events" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-store",
        "Connection": "keep-alive"
      });
      res.write(`event: connected\ndata: {"ok":true}\n\n`);
      folderSseClients.add(res);
      const keepAlive = setInterval(() => {
        try { res.write(": ping\n\n"); } catch (_) {}
      }, 25000);
      req.on("close", () => {
        clearInterval(keepAlive);
        folderSseClients.delete(res);
      });
      return;
    }

    if (pathname === "/api/workspace" && req.method === "GET") {
      return sendJson(res, 200, {
        panelsFolder: config.panelsFolder,
        folderImages: listImagesInFolder(config.panelsFolder),
        media: listMediaFiles(),
        fonts: listCustomFonts(),
        exportsFolder: EXPORTS_DIR,
        fontsFolder: FONTS_DIR
      });
    }


    // --- API: Hapus gambar dari Folder Panel atau Media ---
    if (pathname === "/api/delete-panel" && req.method === "POST") {
      const body = await readJsonBody(req);
      const urlStr = String(body.url || "");
      let targetDir = null;
      let rawName = "";
      if (urlStr.startsWith("/panel-file/")) {
        targetDir = config.panelsFolder;
        rawName = decodeURIComponent(urlStr.slice("/panel-file/".length));
      } else if (urlStr.startsWith("/media/")) {
        targetDir = MEDIA_DIR;
        rawName = decodeURIComponent(urlStr.slice("/media/".length));
      } else if (body.name) {
        targetDir = config.panelsFolder;
        rawName = String(body.name);
      }
      if (!targetDir || !rawName) {
        return sendJson(res, 400, { error: "Target file tidak valid." });
      }
      const safeName = path.basename(rawName);
      const fullPath = path.join(targetDir, safeName);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        fs.unlinkSync(fullPath);
      }
      return sendJson(res, 200, {
        ok: true,
        folderImages: listImagesInFolder(config.panelsFolder),
        media: listMediaFiles()
      });
    }

    // --- API: Ganti folder browser panel ---
    if (pathname === "/api/set-folder" && req.method === "POST") {
      const body = await readJsonBody(req);
      const nextPath = (body.path || "").trim().replace(/^["']|["']$/g, "");
      if (!nextPath || !fs.existsSync(nextPath) || !fs.statSync(nextPath).isDirectory()) {
        return sendJson(res, 400, { error: "Folder tidak ditemukan di PC. Pastikan alamat foldernya benar." });
      }
      config.panelsFolder = nextPath;
      saveConfig(config);
      attachFolderWatcher(config.panelsFolder);
      return sendJson(res, 200, {
        panelsFolder: config.panelsFolder,
        folderImages: listImagesInFolder(config.panelsFolder)
      });
    }

    // --- API: Upload media (Audio atau Gambar tambahan) ---
    if (pathname === "/api/upload-media" && req.method === "POST") {
      const rawName = decodeURIComponent(reqUrl.searchParams.get("name") || "file.bin");
      const safeName = path.basename(rawName).replace(/[<>:"/\\|?*]+/g, "_");
      const buf = await readRawBody(req);
      if (buf.length === 0) return sendJson(res, 400, { error: "File kosong." });
      const finalName = `${Date.now()}_${safeName}`;
      fs.writeFileSync(path.join(MEDIA_DIR, finalName), buf);
      return sendJson(res, 200, {
        name: finalName,
        displayName: safeName,
        url: `/media/${encodeURIComponent(finalName)}`,
        media: listMediaFiles()
      });
    }

    // --- API: Auto-Save & Load Project ke File PC (tahan mati listrik & clear cache) ---
    if (pathname === "/api/project/save" && req.method === "POST") {
      const body = await readJsonBody(req);
      const allowClear = reqUrl.searchParams.get("clear") === "1";
      const incomingCount = (body.imageClips?.length || 0) + (body.textClips?.length || 0) + (body.audioClips?.length || 0);
      if (!allowClear && incomingCount === 0 && fs.existsSync(AUTOSAVE_PATH)) {
        try {
          const prev = JSON.parse(fs.readFileSync(AUTOSAVE_PATH, "utf8"));
          const prevCount = (prev.imageClips?.length || 0) + (prev.textClips?.length || 0) + (prev.audioClips?.length || 0);
          if (prevCount > 0) {
            return sendJson(res, 200, { ok: true, skippedEmptyOverwrite: true });
          }
        } catch (_) {}
      }
      fs.writeFileSync(AUTOSAVE_PATH, JSON.stringify(body, null, 2), "utf8");
      return sendJson(res, 200, { ok: true, savedAt: new Date().toISOString() });
    }
    if (pathname === "/api/project/load" && req.method === "GET") {
      if (!fs.existsSync(AUTOSAVE_PATH)) return sendJson(res, 200, { project: null });
      try {
        const data = JSON.parse(fs.readFileSync(AUTOSAVE_PATH, "utf8"));
        return sendJson(res, 200, { project: data });
      } catch (_) {
        return sendJson(res, 200, { project: null });
      }
    }

    // --- API: Bersihkan file lama di folder media/ biar harddisk tetap lega ---
    if (pathname === "/api/media/clear" && req.method === "POST") {
      let deleted = 0;
      if (fs.existsSync(MEDIA_DIR)) {
        for (const f of fs.readdirSync(MEDIA_DIR)) {
          try { fs.unlinkSync(path.join(MEDIA_DIR, f)); deleted++; } catch (_) {}
        }
      }
      return sendJson(res, 200, { ok: true, deleted });
    }

    // --- API: Buka folder di Windows Explorer ---
    if (pathname === "/api/open-folder" && req.method === "POST") {
      const body = await readJsonBody(req);
      const map = {
        panels: config.panelsFolder,
        exports: EXPORTS_DIR,
        fonts: FONTS_DIR
      };
      const target = map[body.target] || EXPORTS_DIR;
      openFolderInOS(target);
      return sendJson(res, 200, { opened: target });
    }


    // --- API: Export MP4 via FFmpeg Pipe ---
    if (pathname === "/api/export/start" && req.method === "POST") {
      if (activeExport) {
        try { activeExport.proc.kill("SIGKILL"); } catch (_) {}
        activeExport = null;
      }
      const body = await readJsonBody(req);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const outName = `yora_video_${stamp}.mp4`;
      const outputPath = path.join(EXPORTS_DIR, outName);

      const args = buildFfmpegArgs({
        width: body.width || 1080,
        height: body.height || 1920,
        fps: body.fps || 30,
        totalDuration: body.totalDuration || 5,
        audioTracks: body.audioTracks || [],
        outputPath
      });

      const proc = spawn("ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });
      let stderrLog = "";
      proc.stderr.on("data", d => { stderrLog += d.toString(); });

      const donePromise = new Promise((resolve, reject) => {
        proc.on("error", err => reject(new Error(`FFmpeg gagal dijalankan: ${err.message}`)));
        proc.on("close", code => {
          if (code === 0) resolve({ ok: true, fileName: outName, outputPath });
          else reject(new Error(`FFmpeg error (kode ${code}): ${stderrLog.slice(-400)}`));
        });
      });

      activeExport = { proc, donePromise, outName, outputPath };
      return sendJson(res, 200, { ok: true, fileName: outName });
    }

    if (pathname === "/api/export/frames-batch" && req.method === "POST") {
      if (!activeExport) return sendJson(res, 400, { error: "Tidak ada sesi export aktif." });
      const buf = await readRawBody(req, 80 * 1024 * 1024);
      let offset = 0;
      let count = 0;
      while (offset + 4 <= buf.length) {
        const len = buf.readUInt32BE(offset);
        offset += 4;
        if (len <= 0 || offset + len > buf.length) break;
        const chunk = buf.subarray(offset, offset + len);
        offset += len;
        const ok = activeExport.proc.stdin.write(chunk);
        if (!ok) {
          await new Promise((resolve) => {
            const st = activeExport.proc.stdin;
            const done = () => {
              st.removeListener("drain", done);
              st.removeListener("close", done);
              st.removeListener("error", done);
              resolve();
            };
            st.once("drain", done);
            st.once("close", done);
            st.once("error", done);
          });
        }
        count++;
      }
      return sendJson(res, 200, { ok: true, count });
    }

    if (pathname === "/api/export/frame" && req.method === "POST") {
      if (!activeExport) return sendJson(res, 400, { error: "Tidak ada sesi export aktif." });
      const buf = await readRawBody(req, 20 * 1024 * 1024);
      const ok = activeExport.proc.stdin.write(buf);
      if (!ok) {
        await new Promise((resolve) => {
          const st = activeExport.proc.stdin;
          const done = () => {
            st.removeListener("drain", done);
            st.removeListener("close", done);
            st.removeListener("error", done);
            resolve();
          };
          st.once("drain", done);
          st.once("close", done);
          st.once("error", done);
        });
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/export/finish" && req.method === "POST") {
      if (!activeExport) return sendJson(res, 400, { error: "Tidak ada sesi export aktif." });
      const session = activeExport;
      activeExport = null;
      session.proc.stdin.end();
      const result = await session.donePromise;
      return sendJson(res, 200, result);
    }

    // --- Static: File dari folder panel terpilih ---
    if (pathname.startsWith("/folder-file/")) {
      const safeName = path.basename(decodeURIComponent(pathname.slice("/folder-file/".length)));
      const filePath = path.join(config.panelsFolder, safeName);
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        return fs.createReadStream(filePath).pipe(res);
      }
      res.writeHead(404);
      return res.end("Not found");
    }

    // --- Static: Media & Fonts ---
    if (pathname.startsWith("/media/")) {
      const safeName = path.basename(decodeURIComponent(pathname.slice("/media/".length)));
      const filePath = path.join(MEDIA_DIR, safeName);
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        return fs.createReadStream(filePath).pipe(res);
      }
      res.writeHead(404);
      return res.end("Not found");
    }

    if (pathname.startsWith("/fonts/")) {
      const safeName = path.basename(decodeURIComponent(pathname.slice("/fonts/".length)));
      const filePath = path.join(FONTS_DIR, safeName);
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        return fs.createReadStream(filePath).pipe(res);
      }
      res.writeHead(404);
      return res.end("Not found");
    }

    // --- Static: UI Public ---
    const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const safeFile = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
    const fullPath = path.join(PUBLIC_DIR, safeFile);
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "no-store, no-cache, must-revalidate"
      });
      return fs.createReadStream(fullPath).pipe(res);
    }

    res.writeHead(404);
    res.end("Not Found");
  } catch (err) {
    console.error("[ERROR]", err.message);
    sendJson(res, 500, { error: err.message || "Terjadi kesalahan di server." });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n  Yora Studio v4.5 aktif di: http://localhost:${PORT}`);
  console.log(`  Folder Panel Aktif : ${config.panelsFolder}`);
  console.log(`  Folder Fonts       : ${FONTS_DIR}`);
  console.log(`  Folder Exports     : ${EXPORTS_DIR}\n`);
});
