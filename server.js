const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { spawn, spawnSync, exec } = require("child_process");

const PORT = 3457;
const PUBLIC_DIR = path.join(__dirname, "public");
const FONTS_DIR = path.join(__dirname, "fonts");
const MEDIA_DIR = path.join(__dirname, "media");
const EXPORTS_DIR = path.join(__dirname, "exports");
const WHISPER_DIR = path.join(__dirname, "whisper");
const TOOLS_DIR = path.join(__dirname, "tools");
const HD_CACHE_DIR = path.join(__dirname, "hd_cache");
const CONFIG_PATH = path.join(__dirname, "config.json");
const AUTOSAVE_PATH = path.join(__dirname, "autosave_project.json");
const MEMBERS_PATH = path.join(__dirname, "members.json");

fs.mkdirSync(FONTS_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(EXPORTS_DIR, { recursive: true });
fs.mkdirSync(WHISPER_DIR, { recursive: true });
fs.mkdirSync(TOOLS_DIR, { recursive: true });
fs.mkdirSync(HD_CACHE_DIR, { recursive: true });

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
  ".jfif": "image/jpeg",
  ".pjpeg": "image/jpeg",
  ".pjp": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".m4v": "video/mp4",
  ".avi": "video/x-msvideo",
  ".ico": "image/x-icon"
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function sendRejectedJson(req, res, status, data, maxDrainBytes = 20 * 1024 * 1024) {
  const cl = Number(req.headers["content-length"] || 0);
  if (req.complete || (Number.isFinite(cl) && cl > maxDrainBytes)) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Connection": "close" });
    res.end(JSON.stringify(data));
    return;
  }
  let drained = 0;
  let responded = false;
  const finish = (closeConn = false) => {
    if (responded || res.headersSent) return;
    responded = true;
    const headers = { "Content-Type": "application/json; charset=utf-8" };
    if (closeConn) headers["Connection"] = "close";
    res.writeHead(status, headers);
    res.end(JSON.stringify(data));
  };
  req.on("data", chunk => {
    drained += chunk.length;
    if (drained > maxDrainBytes) finish(true);
  });
  req.once("end", () => finish(false));
  req.once("error", () => finish(true));
  req.resume();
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

function streamRequestToFile(req, destPath, maxBytes = 2 * 1024 * 1024 * 1024, limitLabel = "2 GB") {
  return new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(destPath);
    let size = 0;
    let settled = false;
    let oversized = false;
    const cleanupFile = () => {
      try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch (_) {}
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { req.unpipe(ws); } catch (_) {}
      try { ws.destroy(); } catch (_) {}
      cleanupFile();
      reject(err);
    };
    req.on("data", chunk => {
      if (settled || oversized) return;
      size += chunk.length;
      if (size > maxBytes) {
        oversized = true;
        const err = new Error(`Ukuran file melebihi batas ${limitLabel}.`);
        err.statusCode = 413;
        fail(err);
      }
    });
    req.on("aborted", () => fail(new Error("Upload dibatalkan sebelum selesai.")));
    req.on("close", () => {
      if (!settled && !req.complete) fail(new Error("Koneksi terputus saat upload."));
    });
    req.on("error", fail);
    ws.on("error", fail);
    ws.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve(size);
    });
    req.pipe(ws);
  });
}

function safeDecodeParam(raw) {
  try { return decodeURIComponent(raw); } catch (_) { return null; }
}

function atomicWriteJson(filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
    throw err;
  }
}

function isTrustedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const u = new URL(origin);
    const portStr = String(u.port || (u.protocol === "https:" ? 443 : 80));
    return (u.hostname === "127.0.0.1" || u.hostname === "localhost") && portStr === String(PORT);
  } catch (_) {
    return false;
  }
}

const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|pjpeg|pjp|webp|gif|bmp|avif)$/i;
const ALLOWED_MEDIA_UPLOAD_RE = /\.(png|jpe?g|jfif|pjpeg|pjp|webp|gif|bmp|avif|mp3|wav|m4a|aac|ogg|flac|mp4|webm|mov|mkv|m4v|avi)$/i;

async function readJsonBody(req) {
  const buf = await readRawBody(req);
  const raw = buf.toString("utf-8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (_) {
    const err = new Error("Payload JSON tidak valid.");
    err.statusCode = 400;
    throw err;
  }
}

function openFolderInOS(dirPath) {
  const cmd = process.platform === "win32" ? "explorer" : (process.platform === "darwin" ? "open" : "xdg-open");
  try {
    const child = spawn(cmd, [String(dirPath)], { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch (_) {}
}

function parseHdNoise(val) {
  if (val === null || val === undefined || val === "") return 1;
  const raw = Number(val);
  return Number.isFinite(raw) ? Math.max(-1, Math.min(3, Math.round(raw))) : 1;
}

function getHdCacheFileSet() {
  try {
    return new Set(fs.readdirSync(HD_CACHE_DIR).filter(f => /\.png$/i.test(f)));
  } catch (_) {
    return new Set();
  }
}

function findExistingHdUrl(sourcePath, hdSet = null, noise = 1) {
  try {
    if (!isRegularFile(sourcePath)) return null;
    const set = hdSet || getHdCacheFileSet();
    if (set.size === 0) return null;
    const n = parseHdNoise(noise);
    const st = fs.statSync(sourcePath);
    const base = path.parse(sourcePath).name.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64);
    const mtimeRounded = Math.round(st.mtimeMs);
    for (const eng of ["waifu2x", "realcugan"]) {
      const cacheFile = `${base}_${mtimeRounded}_${st.size}_${eng}_s2_n${n}.png`;
      if (!set.has(cacheFile)) continue;
      const outPath = path.join(HD_CACHE_DIR, cacheFile);
      if (isRegularFile(outPath) && fs.statSync(outPath).size > 0) {
        return `/hd-cache/${encodeURIComponent(cacheFile)}`;
      }
    }
  } catch (_) {}
  return null;
}

function listImagesInFolder(dirPath, noise = 1) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  const hdSet = getHdCacheFileSet();
  return fs.readdirSync(dirPath)
    .filter(f => IMAGE_EXT_RE.test(f))
    .map(name => {
      const fullPath = path.join(dirPath, name);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(fullPath).mtimeMs; } catch (_) {}
      const hdUrl = findExistingHdUrl(fullPath, hdSet, noise);
      return {
        name,
        mtimeMs,
        url: `/folder-file/${encodeURIComponent(name)}?t=${mtimeMs}`,
        hdUrl
      };
    })
    .sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map(({ name, url, hdUrl }) => (hdUrl ? { name, url, hdUrl } : { name, url }));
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

function listMediaFiles(noise = 1) {
  const files = fs.readdirSync(MEDIA_DIR)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const hdSet = getHdCacheFileSet();
  const images = [];
  const audios = [];
  const videos = [];
  for (const name of files) {
    if (IMAGE_EXT_RE.test(name)) {
      const hdUrl = findExistingHdUrl(path.join(MEDIA_DIR, name), hdSet, noise);
      const item = { name, url: `/media/${encodeURIComponent(name)}` };
      if (hdUrl) item.hdUrl = hdUrl;
      images.push(item);
    } else if (/\.(mp3|wav|ogg|m4a)$/i.test(name)) {
      audios.push({ name, url: `/media/${encodeURIComponent(name)}` });
    } else if (/\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(name)) {
      videos.push({ name, url: `/media/${encodeURIComponent(name)}` });
    }
  }
  return { images, audios, videos };
}

function isSafeFileName(name) {
  return Boolean(name && name !== "." && name !== "..");
}

function isRegularFile(filePath) {
  try { return fs.statSync(filePath).isFile(); } catch (_) { return false; }
}

function pipeFileStream(stream, res) {
  stream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(404);
      res.end("Not found");
    } else {
      try { res.end(); } catch (_) {}
    }
  });
  res.on("close", () => {
    if (!stream.destroyed) stream.destroy();
  });
  return stream.pipe(res);
}

// === Helper: Streaming File dengan HTTP Range (206 Partial Content) agar <video> bisa di-scrub & seek mulus ===
function streamFileWithRange(req, res, filePath, contentType, extraHeaders = {}) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const baseHeaders = {
    "Accept-Ranges": "bytes",
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
    ...extraHeaders
  };
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1] && !m[2])) {
      res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${total}` });
      return res.end();
    }
    let start = 0;
    let end = total - 1;
    if (!m[1] && m[2]) {
      // Suffix range: bytes=-500 -> 500 bytes terakhir
      const suffix = parseInt(m[2], 10);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${total}` });
        return res.end();
      }
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = parseInt(m[1], 10);
      end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || start >= total) {
      res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${total}` });
      return res.end();
    }
    res.writeHead(206, {
      ...baseHeaders,
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": end - start + 1
    });
    if (req.method === "HEAD") return res.end();
    return pipeFileStream(fs.createReadStream(filePath, { start, end }), res);
  }
  res.writeHead(200, {
    ...baseHeaders,
    "Content-Length": total
  });
  if (req.method === "HEAD") return res.end();
  return pipeFileStream(fs.createReadStream(filePath), res);
}

// === Helper: Probe durasi & audio video via ffprobe ===
async function probeVideoFile(filePath) {
  try {
    const { stdout } = await runProcessAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,codec_name,pix_fmt,width,height",
      "-of", "json",
      filePath
    ]);
    const info = JSON.parse(stdout || "{}");
    const streams = Array.isArray(info.streams) ? info.streams : [];
    const vStream = streams.find(st => st.codec_type === "video");
    const aStream = streams.find(st => st.codec_type === "audio");
    const duration = Math.max(0.2, parseFloat(info.format?.duration) || 3.0);
    return {
      duration: Number(duration.toFixed(3)),
      width: Number(vStream?.width) || 1080,
      height: Number(vStream?.height) || 1920,
      codec: String(vStream?.codec_name || "").toLowerCase(),
      pixFmt: String(vStream?.pix_fmt || "").toLowerCase(),
      hasAudio: Boolean(aStream)
    };
  } catch (_) {
    return { duration: 3.0, width: 1080, height: 1920, codec: "", pixFmt: "", hasAudio: false };
  }
}

// === Helper: Deteksi Mesin AI Panel HD (Real-CUGAN / Waifu2x ncnn-vulkan) di folder tools/ ===
function detectAiUpscaler() {
  const files = findFilesRecursive(TOOLS_DIR, 3);
  const candidates = process.platform === "win32"
    ? [
        { engine: "realcugan", exe: "realcugan-ncnn-vulkan.exe", label: "Real-CUGAN Vulkan" },
        { engine: "waifu2x", exe: "waifu2x-ncnn-vulkan.exe", label: "Waifu2x Vulkan" }
      ]
    : [
        { engine: "realcugan", exe: "realcugan-ncnn-vulkan", label: "Real-CUGAN Vulkan" },
        { engine: "waifu2x", exe: "waifu2x-ncnn-vulkan", label: "Waifu2x Vulkan" }
      ];
  let found = null;
  for (const c of candidates) {
    const hit = files.find(f => path.basename(f).toLowerCase() === c.exe);
    if (hit) {
      found = { ...c, exePath: hit };
      break;
    }
  }
  let cachedCount = 0;
  try {
    cachedCount = fs.readdirSync(HD_CACHE_DIR).filter(f => /\.(png|jpe?g|webp)$/i.test(f)).length;
  } catch (_) {}
  return {
    ready: Boolean(found),
    engine: found ? found.engine : null,
    label: found ? found.label : null,
    exeName: found ? path.basename(found.exePath) : null,
    exePath: found ? found.exePath : null,
    toolsDir: TOOLS_DIR,
    cachedCount
  };
}

function getHdCacheFileName(sourcePath, engine, scale, noise) {
  const st = fs.statSync(sourcePath);
  const base = path.parse(sourcePath).name.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64);
  const sig = `${Math.round(st.mtimeMs)}_${st.size}_${engine}_s${scale}_n${noise}`;
  return `${base}_${sig}.png`;
}

function resolvePanelSourcePath(urlStr, fallbackName = "") {
  const cleanUrl = String(urlStr || "").split("?")[0];
  if (cleanUrl.startsWith("/folder-file/")) {
    const dec = safeDecodeParam(cleanUrl.slice("/folder-file/".length));
    if (dec !== null) {
      const safe = path.basename(dec);
      const p = path.join(config.panelsFolder, safe);
      if (isSafeFileName(safe) && isRegularFile(p)) return p;
    }
  } else if (cleanUrl.startsWith("/media/")) {
    const dec = safeDecodeParam(cleanUrl.slice("/media/".length));
    if (dec !== null) {
      const safe = path.basename(dec);
      const p = path.join(MEDIA_DIR, safe);
      if (isSafeFileName(safe) && isRegularFile(p)) return p;
    }
  }
  if (fallbackName) {
    const safe = path.basename(String(fallbackName));
    if (isSafeFileName(safe)) {
      const p1 = path.join(config.panelsFolder, safe);
      if (isRegularFile(p1)) return p1;
      const p2 = path.join(MEDIA_DIR, safe);
      if (isRegularFile(p2)) return p2;
    }
  }
  return null;
}



// === Whisper Lokal Auto-Subtitle Helper (Zero-Dependency) ===
function findFilesRecursive(dir, maxDepth = 2, depth = 0) {
  if (!dir || !fs.existsSync(dir) || depth > maxDepth) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile()) results.push(full);
    else if (entry.isDirectory() && depth < maxDepth) {
      results.push(...findFilesRecursive(full, maxDepth, depth + 1));
    }
  }
  return results;
}

function detectWhisperSetup() {
  const files = findFilesRecursive(WHISPER_DIR, 2);
  const exeNames = process.platform === "win32"
    ? ["whisper-cli.exe", "main.exe", "whisper.exe"]
    : ["whisper-cli", "main", "whisper"];
  let exePath = null;
  for (const want of exeNames) {
    const hit = files.find(f => path.basename(f).toLowerCase() === want);
    if (hit) { exePath = hit; break; }
  }
  const bins = files.filter(f => /\.bin$/i.test(f) && !path.basename(f).startsWith("_tmp_"));
  const rankModel = (p) => {
    const n = path.basename(p).toLowerCase();
    if (n.includes("large")) return 1;
    if (n.includes("medium")) return 2;
    if (n.includes("small")) return 3;
    if (n.includes("base")) return 4;
    if (n.includes("tiny")) return 5;
    return 6;
  };
  bins.sort((a, b) => rankModel(a) - rankModel(b));
  const modelPath = bins[0] || null;
  return {
    ready: Boolean(exePath && modelPath),
    hasExe: Boolean(exePath),
    hasModel: Boolean(modelPath),
    exeName: exePath ? path.basename(exePath) : null,
    modelName: modelPath ? path.basename(modelPath) : null,
    exePath,
    modelPath,
    whisperDir: WHISPER_DIR
  };
}

function runProcessAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", d => { stdout += d.toString(); });
    proc.stderr.on("data", d => { stderr += d.toString(); });
    proc.on("error", err => reject(err));
    proc.on("close", code => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(cmd)} gagal (kode ${code}): ${(stderr || stdout).slice(-500)}`));
    });
  });
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function buildVocabFromScript(scriptText) {
  if (!scriptText || !scriptText.trim()) return [];
  const rawTokens = scriptText.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9'-]{3,}/g) || [];
  const seen = new Map();
  for (const tok of rawTokens) {
    const low = tok.toLowerCase();
    if (!seen.has(low)) seen.set(low, tok);
  }
  return Array.from(seen.values());
}

function correctWordWithVocab(word, vocab) {
  if (!vocab.length) return word;
  const m = word.match(/^([^A-Za-z0-9]*)([A-Za-zÀ-ÖØ-öø-ÿ0-9'-]+)([^A-Za-z0-9]*)$/);
  if (!m) return word;
  const [, pre, core, post] = m;
  const low = core.toLowerCase();
  if (core.length < 4) return word;
  for (const v of vocab) {
    if (v.toLowerCase() === low) return pre + v + post;
  }
  let best = null;
  let bestDist = 99;
  const maxAllowed = core.length >= 6 ? 2 : 1;
  for (const v of vocab) {
    if (Math.abs(v.length - core.length) > maxAllowed) continue;
    const d = levenshtein(low, v.toLowerCase());
    if (d > 0 && d <= maxAllowed && d < bestDist) {
      bestDist = d;
      best = v;
    }
  }
  return best ? (pre + best + post) : word;
}

function parseWhisperJsonToWords(jsonObj, offsetStart = 0, scriptText = "") {
  const vocab = buildVocabFromScript(scriptText);
  const words = [];
  const segs = Array.isArray(jsonObj?.transcription) ? jsonObj.transcription : [];
  for (const seg of segs) {
    const tokens = Array.isArray(seg.tokens) ? seg.tokens : [];
    const usableTokens = tokens.filter(t => {
      const txt = String(t.text || "");
      if (!txt || /^\[.*\]$/.test(txt.trim())) return false;
      return true;
    });

    const hasTokenOffsets = usableTokens.some(t => t.offsets && typeof t.offsets.from === "number" && typeof t.offsets.to === "number" && t.offsets.to > t.offsets.from);
    if (hasTokenOffsets) {
      let curWord = "";
      let wStart = null;
      let wEnd = null;
      const flush = () => {
        const cleaned = curWord.trim();
        if (cleaned) {
          const s = Number((offsetStart + (wStart ?? 0) / 1000).toFixed(3));
          const e = Number((offsetStart + Math.max((wStart ?? 0) + 60, (wEnd ?? (wStart ?? 0) + 120)) / 1000).toFixed(3));
          words.push({ text: correctWordWithVocab(cleaned, vocab), start: s, end: e });
        }
        curWord = "";
        wStart = null;
        wEnd = null;
      };

      for (const tk of usableTokens) {
        const raw = String(tk.text || "");
        const from = tk.offsets?.from ?? seg.offsets?.from ?? 0;
        const to = tk.offsets?.to ?? seg.offsets?.to ?? from + 100;
        if (/^\s/.test(raw) && curWord.trim()) {
          flush();
        }
        const parts = raw.split(/\s+/).filter(Boolean);
        if (parts.length > 1) {
          if (curWord.trim()) flush();
          const totalLen = parts.reduce((a, p) => a + Math.max(1, p.length), 0);
          let cursor = from;
          for (const p of parts) {
            const dur = Math.max(60, Math.round(((to - from) * Math.max(1, p.length)) / totalLen));
            const s = Number((offsetStart + cursor / 1000).toFixed(3));
            const e = Number((offsetStart + (cursor + dur) / 1000).toFixed(3));
            words.push({ text: correctWordWithVocab(p, vocab), start: s, end: e });
            cursor += dur;
          }
        } else {
          if (wStart === null) wStart = from;
          wEnd = Math.max(wEnd ?? to, to);
          curWord += raw;
        }
      }
      flush();
    } else {
      // Fallback: seg-level offsets split proportionally across words
      const segText = String(seg.text || "").trim();
      const segWords = segText.split(/\s+/).filter(Boolean);
      const from = (seg.offsets?.from ?? 0) / 1000;
      const to = Math.max(from + 0.15, (seg.offsets?.to ?? (from * 1000 + 500)) / 1000);
      const totalChars = segWords.reduce((a, w) => a + Math.max(2, w.length), 0) || 1;
      let cursor = from;
      for (const w of segWords) {
        const dur = ((to - from) * Math.max(2, w.length)) / totalChars;
        words.push({
          text: correctWordWithVocab(w, vocab),
          start: Number((offsetStart + cursor).toFixed(3)),
          end: Number((offsetStart + cursor + dur).toFixed(3))
        });
        cursor += dur;
      }
    }
  }
  return words;
}


// === Auto-Detect Hardware Encoder FFmpeg untuk Fallback JPEG Pipe: AMF -> NVENC -> QSV -> libx264 ===
const BASE_BT709_VF = "hqdn3d=0.9:0.9:0:0,scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=lanczos";
const ENCODER_CANDIDATES = [
  {
    codec: "h264_amf",
    label: "AMD AMF GPU (h264_amf)",
    probeArgs: [
      "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "color=c=black:s=1280x720:d=0.1:r=30",
      "-frames:v", "2",
      "-c:v", "h264_amf", "-usage", "transcoding", "-quality", "quality",
      "-rc", "cqp", "-qp_i", "16", "-qp_p", "16",
      "-pix_fmt", "yuv420p", "-f", "null", "-"
    ],
    args: [
      "-vf", `${BASE_BT709_VF},format=yuv420p`,
      "-c:v", "h264_amf",
      "-usage", "transcoding",
      "-quality", "quality",
      "-rc", "cqp",
      "-qp_i", "16",
      "-qp_p", "16",
      "-profile:v", "high",
      "-pix_fmt", "yuv420p",
      "-color_range", "tv",
      "-colorspace", "bt709",
      "-color_primaries", "bt709",
      "-color_trc", "bt709"
    ]
  },
  {
    codec: "h264_nvenc",
    label: "NVIDIA NVENC GPU (h264_nvenc)",
    probeArgs: [
      "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "color=c=black:s=1280x720:d=0.1:r=30",
      "-frames:v", "2",
      "-c:v", "h264_nvenc", "-preset", "p4", "-pix_fmt", "yuv420p", "-f", "null", "-"
    ],
    args: [
      "-vf", `${BASE_BT709_VF},format=yuv420p`,
      "-c:v", "h264_nvenc",
      "-preset", "p4",
      "-tune", "hq",
      "-rc", "vbr",
      "-cq", "19",
      "-b:v", "0",
      "-profile:v", "high",
      "-pix_fmt", "yuv420p",
      "-color_range", "tv",
      "-colorspace", "bt709",
      "-color_primaries", "bt709",
      "-color_trc", "bt709"
    ]
  },
  {
    codec: "h264_qsv",
    label: "Intel QSV GPU (h264_qsv)",
    probeArgs: [
      "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "color=c=black:s=1280x720:d=0.1:r=30",
      "-frames:v", "2",
      "-c:v", "h264_qsv", "-pix_fmt", "nv12", "-f", "null", "-"
    ],
    args: [
      "-vf", `${BASE_BT709_VF},format=nv12`,
      "-c:v", "h264_qsv",
      "-preset", "medium",
      "-global_quality", "19",
      "-pix_fmt", "nv12",
      "-color_range", "tv",
      "-colorspace", "bt709",
      "-color_primaries", "bt709",
      "-color_trc", "bt709"
    ]
  },
  {
    codec: "libx264",
    label: "CPU x264 Manga Smooth",
    probeArgs: null,
    args: [
      "-vf", `${BASE_BT709_VF},format=yuv420p`,
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-tune", "animation",
      "-crf", "16",
      "-profile:v", "high",
      "-pix_fmt", "yuv420p",
      "-color_range", "tv",
      "-colorspace", "bt709",
      "-color_primaries", "bt709",
      "-color_trc", "bt709"
    ]
  }
];

function detectFfmpegEncoder() {
  const probeResults = [];
  let chosen = ENCODER_CANDIDATES[ENCODER_CANDIDATES.length - 1];
  for (const cand of ENCODER_CANDIDATES) {
    if (!cand.probeArgs) {
      probeResults.push({ codec: cand.codec, ok: true, fallback: true });
      break;
    }
    try {
      const res = spawnSync("ffmpeg", cand.probeArgs, { timeout: 6000, stdio: "ignore" });
      const ok = !res.error && res.status === 0;
      probeResults.push({ codec: cand.codec, ok });
      if (ok) {
        chosen = cand;
        break;
      }
    } catch (_) {
      probeResults.push({ codec: cand.codec, ok: false });
    }
  }
  return { encoder: chosen, probeResults };
}

const { encoder: MASTER_ENCODER, probeResults: ENCODER_PROBE_RESULTS } = detectFfmpegEncoder();

// Bersihkan file temp .h264 stale (> 1 jam) di os.tmpdir() agar tidak nyampah
function cleanupStaleTmpH264() {
  try {
    const tmpDir = os.tmpdir();
    const now = Date.now();
    for (const name of fs.readdirSync(tmpDir)) {
      if (!name.startsWith("yora_tmp_export_") || !name.endsWith(".h264")) continue;
      const full = path.join(tmpDir, name);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs > 60 * 60 * 1000) fs.unlinkSync(full);
      } catch (_) {}
    }
  } catch (_) {}
}
cleanupStaleTmpH264();

function safeUnlinkFile(filePath) {
  if (!filePath) return Promise.resolve(false);
  return new Promise(resolve => {
    const tryDel = (retryLeft) => {
      try {
        if (!fs.existsSync(filePath)) return resolve(false);
        fs.unlinkSync(filePath);
        return resolve(true);
      } catch (err) {
        if (retryLeft > 0 && (err.code === "EBUSY" || err.code === "EPERM")) {
          setTimeout(() => tryDel(retryLeft - 1), 150);
        } else {
          resolve(false);
        }
      }
    };
    tryDel(2);
  });
}

// === State Sesi Export FFmpeg (WebCodecs Annex-B atau Fallback JPEG Pipe) ===
let activeExport = null;

async function cleanupExportSession(session, { removePartialOutput = true } = {}) {
  if (!session) return { deletedOutput: false, deletedTemp: false };
  session.cancelled = true;
  if (session.ws && !session.ws.destroyed && !session.ws.writableEnded) {
    await new Promise(resolve => {
      const done = () => { clearTimeout(t); resolve(); };
      const t = setTimeout(done, 800);
      session.ws.once("close", done);
      try { session.ws.destroy(); } catch (_) { done(); }
    });
  }
  if (session.proc && !session.exited) {
    if (session.proc.stdin) {
      try { session.proc.stdin.destroy(); } catch (_) {}
    }
    try { session.proc.kill("SIGKILL"); } catch (_) {}
    await new Promise(resolve => {
      if (session.exited) return resolve();
      const timer = setTimeout(resolve, 1500);
      if (session.donePromise) {
        session.donePromise.catch(() => {}).finally(() => {
          clearTimeout(timer);
          resolve();
        });
      } else {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  const deletedTemp = session.tempH264Path ? await safeUnlinkFile(session.tempH264Path) : false;
  const deletedOutput = removePartialOutput && session.outputPath ? await safeUnlinkFile(session.outputPath) : false;
  return { deletedTemp, deletedOutput };
}

// --- Real-time Folder Watcher (fs.watch + SSE, 0% polling sia-sia) ---
const folderSseClients = new Set();
let folderWatcher = null;
let folderWatchTimer = null;

function broadcastFolderChange() {
  for (const res of Array.from(folderSseClients)) {
    try {
      res.write(`event: folder-changed\ndata: {"ts":${Date.now()}}\n\n`);
    } catch (_) {
      folderSseClients.delete(res);
    }
  }
}

function attachFolderWatcher(dirPath) {
  if (folderWatchTimer) {
    clearTimeout(folderWatchTimer);
    folderWatchTimer = null;
  }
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
    folderWatcher.on("error", () => {
      folderWatcher = null;
    });
  } catch (_) {}
}
attachFolderWatcher(config.panelsFolder);

function buildAudioFilterArgs({ audioTracks, totalDuration }) {
  const args = [];
  const validAudios = (audioTracks || []).filter(a => {
    const safe = path.basename(a.fileName || "");
    if (!isSafeFileName(safe)) return false;
    const p = path.join(MEDIA_DIR, safe);
    return isRegularFile(p);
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
  return args;
}

function buildFfmpegArgs({ fps, totalDuration, audioTracks, outputPath }) {
  const safeFps = Math.max(1, Number(fps) || 30);
  const safeDur = Math.max(0.1, Number(totalDuration) || 5).toFixed(3);
  const args = [
    "-y",
    "-f", "image2pipe",
    "-c:v", "mjpeg",
    "-framerate", String(safeFps),
    "-i", "-"
  ];
  args.push(...buildAudioFilterArgs({ audioTracks, totalDuration }));
  args.push(
    ...MASTER_ENCODER.args,
    "-movflags", "+faststart",
    "-t", safeDur,
    outputPath
  );
  return args;
}

function buildMuxFfmpegArgs({ h264Path, fps, totalDuration, audioTracks, outputPath, hasBFrames = false }) {
  const safeFps = Math.max(1, Number(fps) || 30);
  const safeDur = Math.max(0.1, Number(totalDuration) || 5).toFixed(3);
  const args = [
    "-y",
    "-fflags", "+genpts",
    "-f", "h264",
    "-r", String(safeFps),
    "-i", h264Path
  ];
  args.push(...buildAudioFilterArgs({ audioTracks, totalDuration }));
  args.push("-c:v", "copy");
  if (!hasBFrames) {
    // Raw Annex-B tidak membawa timestamp container; setts menjaga PTS/DTS exact CFR & pakai -t agar audio pendek tidak memotong video
    args.push("-bsf:v", `setts=ts=N/(${safeFps}*TB)`);
  }
  args.push("-movflags", "+faststart", "-t", safeDur, outputPath);
  return args;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = reqUrl.pathname;

    // CSRF / Origin guard untuk semua API mutasi lokal
    if (pathname.startsWith("/api/") && req.method === "POST" && !isTrustedOrigin(req)) {
      return sendJson(res, 403, { error: "Origin request tidak diizinkan." });
    }

    // --- API: Info folder, daftar panel, media, & font ---
    if (pathname === "/api/ping" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, app: "Yora Studio" });
    }

    if (pathname === "/api/shutdown" && req.method === "POST") {
      sendJson(res, 200, { ok: true });
      const pending = activeExport;
      activeExport = null;
      setTimeout(async () => {
        if (pending) {
          try { await cleanupExportSession(pending, { removePartialOutput: true }); } catch (_) {}
        }
        try { server.close(() => process.exit(0)); } catch (_) { process.exit(0); }
        setTimeout(() => process.exit(0), 600);
      }, 100);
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
        try {
          res.write(": ping\n\n");
        } catch (_) {
          clearInterval(keepAlive);
          folderSseClients.delete(res);
        }
      }, 25000);
      req.on("close", () => {
        clearInterval(keepAlive);
        folderSseClients.delete(res);
      });
      return;
    }

    if (pathname === "/api/workspace" && req.method === "GET") {
      const noise = parseHdNoise(reqUrl.searchParams.get("noise"));
      return sendJson(res, 200, {
        panelsFolder: config.panelsFolder,
        folderImages: listImagesInFolder(config.panelsFolder, noise),
        media: listMediaFiles(noise),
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
      if (urlStr.startsWith("/folder-file/")) {
        targetDir = config.panelsFolder;
        rawName = decodeURIComponent(urlStr.split("?")[0].slice("/folder-file/".length));
      } else if (urlStr.startsWith("/media/")) {
        targetDir = MEDIA_DIR;
        rawName = decodeURIComponent(urlStr.split("?")[0].slice("/media/".length));
      } else if (body.name) {
        targetDir = config.panelsFolder;
        rawName = String(body.name);
      }
      if (!targetDir || !rawName) {
        return sendJson(res, 400, { error: "Target file tidak valid." });
      }
      const safeName = path.basename(rawName);
      if (!isSafeFileName(safeName)) {
        return sendJson(res, 400, { error: "Nama file tidak valid." });
      }
      const fullPath = path.join(targetDir, safeName);
      if (isRegularFile(fullPath)) {
        fs.unlinkSync(fullPath);
      }
      const noise = parseHdNoise(body.noise);
      return sendJson(res, 200, {
        ok: true,
        folderImages: listImagesInFolder(config.panelsFolder, noise),
        media: listMediaFiles(noise)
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
      const noise = parseHdNoise(body.noise);
      return sendJson(res, 200, {
        panelsFolder: config.panelsFolder,
        folderImages: listImagesInFolder(config.panelsFolder, noise)
      });
    }

    // --- API: Upload media (Audio, Gambar, atau Video Jadi seperti Outro) ---
    if (pathname === "/api/upload-media" && req.method === "POST") {
      const rawName = reqUrl.searchParams.get("name") || "file.bin";
      const uploadMode = reqUrl.searchParams.get("mode") || "";
      const safeName = path.basename(rawName).replace(/[<>:"/\\|?*]+/g, "_");
      if (!ALLOWED_MEDIA_UPLOAD_RE.test(safeName)) {
        return sendRejectedJson(req, res, 400, {
          error: `Format file "${safeName}" tidak didukung. Gunakan PNG/JPG/JFIF/WEBP/GIF/BMP/AVIF, MP4/WEBM/MOV/MKV, atau MP3/WAV/M4A.`
        });
      }
      const finalName = `${Date.now()}_${crypto.randomBytes(2).toString("hex")}_${safeName}`;
      const fullOut = path.join(MEDIA_DIR, finalName);
      const writtenBytes = await streamRequestToFile(req, fullOut, 2 * 1024 * 1024 * 1024, "2 GB");
      if (writtenBytes === 0) {
        try { fs.unlinkSync(fullOut); } catch (_) {}
        return sendJson(res, 400, { error: "File kosong." });
      }
      const isVideo = /\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(safeName);
      let outNameFinal = finalName;
      let videoMeta = isVideo ? await probeVideoFile(fullOut) : null;
      if (isVideo && videoMeta && uploadMode !== "audio") {
        const extLow = path.extname(safeName).toLowerCase();
        const webSafeCodec = ["h264", "vp8", "vp9", "av1"].includes(videoMeta.codec);
        const webSafePix = !videoMeta.pixFmt || videoMeta.pixFmt === "yuv420p";
        const webSafeCont = extLow === ".mp4" || extLow === ".webm";
        if (!webSafeCodec || !webSafePix || !webSafeCont) {
          // Otomatis remux/konversi cepat ke H.264 yuv420p +faststart (buang track subtitle/attachment MKV agar tidak gagal)
          const fixedName = `${Date.now()}_${path.parse(safeName).name}_web.mp4`;
          const fixedPath = path.join(MEDIA_DIR, fixedName);
          const canFastRemux = videoMeta.codec === "h264" && webSafePix;
          let converted = false;
          if (canFastRemux) {
            try {
              await runProcessAsync("ffmpeg", [
                "-y", "-i", fullOut,
                "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
                "-c:v", "copy",
                "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
                "-movflags", "+faststart",
                fixedPath
              ]);
              converted = fs.existsSync(fixedPath) && fs.statSync(fixedPath).size > 0;
            } catch (remuxErr) {
              console.warn("[UPLOAD VIDEO REMUX FALLBACK]", remuxErr.message);
            }
          }
          if (!converted) {
            try {
              await runProcessAsync("ffmpeg", [
                "-y", "-i", fullOut,
                "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-g", "30", "-keyint_min", "30",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
                "-movflags", "+faststart",
                fixedPath
              ]);
              converted = fs.existsSync(fixedPath) && fs.statSync(fixedPath).size > 0;
            } catch (convErr) {
              console.warn("[UPLOAD VIDEO CONVERT]", convErr.message);
              await safeUnlinkFile(fixedPath);
              await safeUnlinkFile(fullOut);
              return sendJson(res, 500, { error: `Gagal memproses video ${safeName}: ${convErr.message}` });
            }
          }
          if (converted) {
            try { fs.unlinkSync(fullOut); } catch (_) {}
            outNameFinal = fixedName;
            videoMeta = await probeVideoFile(fixedPath);
          }
        }
      }
      return sendJson(res, 200, {
        name: outNameFinal,
        displayName: safeName,
        url: `/media/${encodeURIComponent(outNameFinal)}`,
        isVideo,
        videoMeta,
        media: listMediaFiles()
      });
    }

    // --- API: Cek metadata file video yang sudah ada di media/ ---
    if (pathname === "/api/probe-media" && req.method === "GET") {
      const safeFile = path.basename(reqUrl.searchParams.get("name") || "");
      const fullPath = path.join(MEDIA_DIR, safeFile);
      if (!isSafeFileName(safeFile) || !isRegularFile(fullPath)) {
        return sendJson(res, 404, { error: "File video tidak ditemukan di folder media/." });
      }
      const meta = await probeVideoFile(fullPath);
      return sendJson(res, 200, { ok: true, name: safeFile, meta });
    }

    // --- API: Ekstrak Audio dari File Video di media/ via FFmpeg ---
    if (pathname === "/api/extract-audio" && req.method === "POST") {
      const body = await readJsonBody(req);
      const safeFile = path.basename(String(body.fileName || ""));
      const srcPath = path.join(MEDIA_DIR, safeFile);
      if (!isSafeFileName(safeFile) || !isRegularFile(srcPath)) {
        return sendJson(res, 400, { error: "File video tidak ditemukan di folder media/." });
      }
      const meta = await probeVideoFile(srcPath);
      if (!meta.hasAudio) {
        return sendJson(res, 400, { error: "Video ini tidak memiliki track audio." });
      }
      const cleanBase = path.parse(safeFile).name.replace(/^\d+_/, "").replace(/[<>:"/\\|?*]+/g, "_");
      const outName = `${Date.now()}_${cleanBase}_audio.m4a`;
      const outPath = path.join(MEDIA_DIR, outName);
      const ffArgs = ["-y"];
      const trimStart = Math.max(0, Number(body.trimStart) || 0);
      const duration = Number(body.duration) || 0;
      if (trimStart > 0) ffArgs.push("-ss", trimStart.toFixed(3));
      ffArgs.push("-i", srcPath);
      if (duration > 0.1) ffArgs.push("-t", duration.toFixed(3));
      ffArgs.push("-vn", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2", outPath);
      await runProcessAsync("ffmpeg", ffArgs);
      if (body.deleteSource) {
        try { fs.unlinkSync(srcPath); } catch (_) {}
      }
      return sendJson(res, 200, {
        ok: true,
        name: outName,
        displayName: `${cleanBase}_audio.m4a`,
        url: `/media/${encodeURIComponent(outName)}`,
        media: listMediaFiles()
      });
    }

    // --- API: Hapus file media dari folder media/ ---
    if (pathname === "/api/delete-media" && req.method === "POST") {
      const body = await readJsonBody(req);
      const safeFile = path.basename(String(body.fileName || ""));
      if (!safeFile || safeFile === ".gitkeep") {
        return sendJson(res, 400, { error: "Nama file tidak valid." });
      }
      const fullPath = path.join(MEDIA_DIR, safeFile);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        fs.unlinkSync(fullPath);
      }
      return sendJson(res, 200, { ok: true, media: listMediaFiles() });
    }

    // --- API: Status & Proses AI Panel HD (Waifu2x / Real-CUGAN ncnn-vulkan) ---
    if (pathname === "/api/upscale/status" && req.method === "GET") {
      const info = detectAiUpscaler();
      return sendJson(res, 200, {
        ready: info.ready,
        engine: info.engine,
        label: info.label,
        exeName: info.exeName,
        toolsDir: info.toolsDir,
        cachedCount: info.cachedCount
      });
    }

    if (pathname === "/api/upscale/panel" && req.method === "POST") {
      const info = detectAiUpscaler();
      if (!info.ready) {
        return sendJson(res, 400, {
          error: "Mesin Waifu2x / Real-CUGAN belum ditemukan di folder tools/. Taruh waifu2x-ncnn-vulkan atau realcugan-ncnn-vulkan ke folder tools/.",
          toolsDir: info.toolsDir
        });
      }
      const body = await readJsonBody(req);
      const srcPath = resolvePanelSourcePath(body.url, body.name);
      if (!srcPath) {
        return sendJson(res, 400, { error: "File gambar panel tidak ditemukan." });
      }
      const scale = Number(body.scale) === 4 ? 4 : 2;
      const noise = parseHdNoise(body.noise);
      const cacheFile = getHdCacheFileName(srcPath, info.engine, scale, noise);
      const outPath = path.join(HD_CACHE_DIR, cacheFile);
      if (isRegularFile(outPath) && fs.statSync(outPath).size > 0) {
        return sendJson(res, 200, {
          ok: true,
          cached: true,
          engine: info.label,
          hdUrl: `/hd-cache/${encodeURIComponent(cacheFile)}`
        });
      }
      const uArgs = ["-i", srcPath, "-o", outPath, "-s", String(scale), "-n", String(noise), "-f", "png"];
      try {
        await runProcessAsync(info.exePath, uArgs, { cwd: path.dirname(info.exePath) });
      } catch (err) {
        await safeUnlinkFile(outPath);
        throw err;
      }
      if (!isRegularFile(outPath) || fs.statSync(outPath).size === 0) {
        await safeUnlinkFile(outPath);
        throw new Error("Proses AI HD selesai tapi file hasil tidak terbentuk.");
      }
      return sendJson(res, 200, {
        ok: true,
        cached: false,
        engine: info.label,
        hdUrl: `/hd-cache/${encodeURIComponent(cacheFile)}`
      });
    }

    // --- API: Auto-Save & Load Project ke File PC (tahan mati listrik & clear cache) ---
    if (pathname === "/api/project/save" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return sendJson(res, 400, { error: "Data proyek tidak valid." });
      }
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
      atomicWriteJson(AUTOSAVE_PATH, body);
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

    // --- API: Daftar Member Global (dipakai bersama di Outro 16:9 & Shorts 9:16) ---
    if (pathname === "/api/members" && req.method === "GET") {
      if (!fs.existsSync(MEMBERS_PATH)) {
        return sendJson(res, 200, { members: [], updatedAt: null });
      }
      try {
        const data = JSON.parse(fs.readFileSync(MEMBERS_PATH, "utf8"));
        const members = Array.isArray(data.members)
          ? data.members.map(s => String(s ?? "").trim()).filter(Boolean).slice(0, 2000)
          : [];
        return sendJson(res, 200, { members, updatedAt: data.updatedAt || null });
      } catch (_) {
        return sendJson(res, 200, { members: [], updatedAt: null });
      }
    }
    if (pathname === "/api/members" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (!body || typeof body !== "object" || (!Array.isArray(body.members) && typeof body.members !== "string")) {
        return sendJson(res, 400, { error: "Payload members wajib berupa array atau teks." });
      }
      const rawList = Array.isArray(body.members)
        ? body.members
        : body.members.split(/\r?\n/);
      const members = rawList
        .map(s => String(s ?? "").trim().slice(0, 200))
        .filter(Boolean)
        .slice(0, 2000);
      const updatedAt = new Date().toISOString();
      atomicWriteJson(MEMBERS_PATH, { members, updatedAt });
      return sendJson(res, 200, { ok: true, members, updatedAt });
    }

    // --- API: Upload custom font (.ttf/.otf/.woff/.woff2) ke folder fonts/ lokal ---
    if (pathname === "/api/upload-font" && req.method === "POST") {
      const rawName = reqUrl.searchParams.get("name") || "font.ttf";
      const safeBase = path.basename(rawName).replace(/[<>:"/\\|?*]+/g, "_");
      const ext = path.extname(safeBase).toLowerCase();
      if (!/\.(ttf|otf|woff2?)$/i.test(ext)) {
        return sendJson(res, 400, { error: "Format font tidak didukung. Gunakan .ttf, .otf, .woff, atau .woff2." });
      }
      const stem = path.parse(safeBase).name.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "CustomFont";
      const finalFile = `${stem}${ext}`;
      const fullOut = path.join(FONTS_DIR, finalFile);
      const written = await streamRequestToFile(req, fullOut, 25 * 1024 * 1024, "25 MB");
      if (written === 0) {
        await safeUnlinkFile(fullOut);
        return sendJson(res, 400, { error: "File font kosong." });
      }
      const displayName = path.parse(finalFile).name.replace(/[-_]+/g, " ");
      return sendJson(res, 200, {
        ok: true,
        name: displayName,
        file: finalFile,
        url: `/fonts/${encodeURIComponent(finalFile)}`,
        fonts: listCustomFonts()
      });
    }

    // --- API: Bersihkan file lama di folder media/ biar harddisk tetap lega ---
    if (pathname === "/api/media/clear" && req.method === "POST") {
      let deleted = 0;
      if (fs.existsSync(MEDIA_DIR)) {
        for (const f of fs.readdirSync(MEDIA_DIR)) {
          if (f === ".gitkeep") continue;
          const p = path.join(MEDIA_DIR, f);
          if (!isRegularFile(p)) continue;
          try { fs.unlinkSync(p); deleted++; } catch (_) {}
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
        fonts: FONTS_DIR,
        whisper: WHISPER_DIR,
        tools: TOOLS_DIR
      };
      const target = map[body.target] || EXPORTS_DIR;
      openFolderInOS(target);
      return sendJson(res, 200, { opened: target });
    }



    // --- API: Cek Status Whisper Lokal ---
    if (pathname === "/api/whisper/status" && req.method === "GET") {
      const info = detectWhisperSetup();
      return sendJson(res, 200, {
        ready: info.ready,
        hasExe: info.hasExe,
        hasModel: info.hasModel,
        exeName: info.exeName,
        modelName: info.modelName,
        whisperDir: info.whisperDir
      });
    }

    // --- API: Auto-Subtitle via Whisper Lokal (Word-Level Timestamps) ---
    if (pathname === "/api/auto-subtitle" && req.method === "POST") {
      const setup = detectWhisperSetup();
      if (!setup.ready) {
        return sendJson(res, 400, {
          error: !setup.hasExe
            ? "whisper-cli.exe belum ditemukan di folder whisper/."
            : "File model Whisper (.bin, misal ggml-small.bin) belum ditemukan di folder whisper/."
        });
      }
      const body = await readJsonBody(req);
      const safeAudio = path.basename(String(body.fileName || ""));
      const audioPath = path.join(MEDIA_DIR, safeAudio);
      if (!isSafeFileName(safeAudio) || !isRegularFile(audioPath)) {
        return sendJson(res, 400, { error: "File audio VO tidak ditemukan di folder media/." });
      }

      const clipStart = Math.max(0, Number(body.clipStart) || 0);
      const trimStart = Math.max(0, Number(body.trimStart) || 0);
      const rawDur = Number(body.duration) || 0;
      const duration = rawDur > 0 ? Math.max(0.2, rawDur) : 0;
      const language = String(body.language || "id").replace(/[^a-z]/gi, "") || "id";
      const promptText = String(body.promptText || "").trim();

      const stamp = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const tmpWav = path.join(WHISPER_DIR, `_tmp_vo_${stamp}.wav`);
      const tmpOutBase = path.join(WHISPER_DIR, `_tmp_sub_${stamp}`);
      const tmpJson = `${tmpOutBase}.json`;

      try {
        // 1. Konversi potongan audio VO ke WAV 16kHz mono PCM
        const ffArgs = ["-y"];
        if (trimStart > 0) ffArgs.push("-ss", trimStart.toFixed(3));
        ffArgs.push("-i", audioPath);
        if (duration > 0.2) ffArgs.push("-t", duration.toFixed(3));
        ffArgs.push("-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", tmpWav);
        await runProcessAsync("ffmpeg", ffArgs);

        // 2. Jalankan whisper-cli lokal dengan output JSON full (word/token timestamps)
        const threads = String(Math.max(2, Math.min(8, os.cpus().length || 4)));
        const wArgs = [
          "-m", setup.modelPath,
          "-f", tmpWav,
          "-l", language,
          "-t", threads,
          "-ojf",
          "-of", tmpOutBase
        ];
        if (promptText) {
          const cleanPrompt = promptText.replace(/\s+/g, " ").slice(0, 750);
          wArgs.push("--prompt", cleanPrompt);
        }
        await runProcessAsync(setup.exePath, wArgs, { cwd: path.dirname(setup.exePath) });

        if (!fs.existsSync(tmpJson)) {
          throw new Error("Whisper selesai tapi file output JSON tidak terbentuk.");
        }
        const rawJson = JSON.parse(fs.readFileSync(tmpJson, "utf-8"));
        const words = parseWhisperJsonToWords(rawJson, clipStart, promptText);
        return sendJson(res, 200, {
          ok: true,
          words,
          count: words.length,
          modelName: setup.modelName
        });
      } finally {
        try { if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav); } catch (_) {}
        try { if (fs.existsSync(tmpJson)) fs.unlinkSync(tmpJson); } catch (_) {}
      }
    }

    // --- API: Info Encoder Export Aktif ---
    if (pathname === "/api/export/info" && req.method === "GET") {
      return sendJson(res, 200, {
        ffmpegEncoder: MASTER_ENCODER.label,
        codec: MASTER_ENCODER.codec,
        probeResults: ENCODER_PROBE_RESULTS
      });
    }

    // --- API: Export MP4 Utama — WebCodecs H.264 Annex-B Stream -> FFmpeg Mux (-c:v copy) ---
    if (pathname === "/api/export/webcodecs/start" && req.method === "POST") {
      if (activeExport) {
        const old = activeExport;
        activeExport = null;
        await cleanupExportSession(old, { removePartialOutput: true });
      }
      const body = await readJsonBody(req);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const rand = crypto.randomBytes(4).toString("hex");
      const outName = `yora_video_${stamp}_${rand.slice(0, 4)}.mp4`;
      const outputPath = path.join(EXPORTS_DIR, outName);
      const tempH264Path = path.join(os.tmpdir(), `yora_tmp_export_${Date.now()}_${rand}.h264`);
      const ws = fs.createWriteStream(tempH264Path);
      const sessionObj = {
        mode: "webcodecs",
        ws,
        wsError: null,
        tempH264Path,
        bytesWritten: 0,
        proc: null,
        donePromise: null,
        outName,
        outputPath,
        fps: Math.max(1, Number(body.fps) || 30),
        totalDuration: Math.max(0.1, Number(body.totalDuration) || 5),
        audioTracks: Array.isArray(body.audioTracks) ? body.audioTracks : [],
        exited: false,
        exitError: null,
        cancelled: false,
        getStderr: () => ""
      };
      ws.on("error", err => { sessionObj.wsError = err.message; });
      activeExport = sessionObj;
      return sendJson(res, 200, {
        ok: true,
        mode: "webcodecs",
        fileName: outName,
        fallbackEncoderLabel: MASTER_ENCODER.label
      });
    }

    if (pathname === "/api/export/webcodecs/chunk" && req.method === "POST") {
      if (!activeExport || activeExport.mode !== "webcodecs" || activeExport.cancelled) {
        return sendJson(res, 400, { error: "Tidak ada sesi export WebCodecs aktif." });
      }
      const session = activeExport;
      const raw = await readRawBody(req, 64 * 1024 * 1024);
      if (session.cancelled || activeExport !== session) {
        return sendJson(res, 409, { error: "Export dibatalkan." });
      }
      if (session.wsError) {
        throw new Error(`Gagal menulis file temp H.264: ${session.wsError}`);
      }
      if (raw.length > 0) {
        const ws = session.ws;
        if (ws.destroyed || ws.writableEnded) {
          throw new Error("Stream temp H.264 sudah tertutup.");
        }
        if (!ws.write(raw)) {
          await new Promise((resolve, reject) => {
            const onDrain = () => { cleanup(); resolve(); };
            const onErr = (err) => { cleanup(); reject(err); };
            const onClose = () => { cleanup(); reject(new Error("Stream temp H.264 tertutup saat menulis.")); };
            const cleanup = () => {
              ws.removeListener("drain", onDrain);
              ws.removeListener("error", onErr);
              ws.removeListener("close", onClose);
            };
            ws.once("drain", onDrain);
            ws.once("error", onErr);
            ws.once("close", onClose);
          });
        }
        session.bytesWritten += raw.length;
      }
      return sendJson(res, 200, { ok: true, chunkBytes: raw.length, totalBytes: session.bytesWritten });
    }

    if (pathname === "/api/export/webcodecs/finish" && req.method === "POST") {
      if (!activeExport || activeExport.mode !== "webcodecs") {
        return sendJson(res, 400, { error: "Tidak ada sesi export WebCodecs aktif." });
      }
      const session = activeExport;
      const finBody = await readJsonBody(req).catch(() => ({}));
      const hasBFrames = Boolean(finBody?.hasBFrames);
      try {
        if (session.ws && !session.ws.destroyed && !session.ws.writableEnded) {
          await new Promise((resolve, reject) => {
            const onFinish = () => { cleanup(); resolve(); };
            const onErr = (err) => { cleanup(); reject(err); };
            const onClose = () => { cleanup(); resolve(); };
            const cleanup = () => {
              session.ws.removeListener("finish", onFinish);
              session.ws.removeListener("error", onErr);
              session.ws.removeListener("close", onClose);
            };
            session.ws.once("finish", onFinish);
            session.ws.once("error", onErr);
            session.ws.once("close", onClose);
            session.ws.end();
          });
        }
        if (session.cancelled || activeExport !== session) {
          return sendJson(res, 409, { error: "Export dibatalkan." });
        }
        if (session.wsError) {
          throw new Error(`Gagal menulis stream H.264: ${session.wsError}`);
        }
        if (!session.bytesWritten || !fs.existsSync(session.tempH264Path)) {
          throw new Error("Data stream H.264 kosong.");
        }

        const args = buildMuxFfmpegArgs({
          h264Path: session.tempH264Path,
          fps: session.fps,
          totalDuration: session.totalDuration,
          audioTracks: session.audioTracks,
          outputPath: session.outputPath,
          hasBFrames
        });

        const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
        let stderrLog = "";
        proc.stderr.on("data", d => {
          stderrLog += d.toString();
          if (stderrLog.length > 8192) stderrLog = stderrLog.slice(-8192);
        });
        session.proc = proc;
        session.getStderr = () => stderrLog;
        const donePromise = new Promise((resolve, reject) => {
          proc.on("error", err => {
            session.exited = true;
            session.exitError = `FFmpeg mux gagal dijalankan: ${err.message}`;
            reject(new Error(session.exitError));
          });
          proc.on("close", code => {
            session.exited = true;
            if (code === 0) {
              resolve({ ok: true, fileName: session.outName, outputPath: session.outputPath, mode: "webcodecs" });
            } else {
              session.exitError = `FFmpeg mux error (kode ${code}): ${stderrLog.slice(-400)}`;
              reject(new Error(session.exitError));
            }
          });
        });
        donePromise.catch(() => {});
        session.donePromise = donePromise;

        const result = await donePromise;
        if (activeExport === session) activeExport = null;
        await safeUnlinkFile(session.tempH264Path);
        return sendJson(res, 200, result);
      } catch (err) {
        if (activeExport === session) activeExport = null;
        await cleanupExportSession(session, { removePartialOutput: true });
        if (session.cancelled) {
          return sendJson(res, 409, { error: "Export dibatalkan." });
        }
        throw err;
      }
    }

    // --- API: Export MP4 Fallback via FFmpeg Pipe (JPEG 95 -> GPU/CPU Auto-Detect) ---
    if (pathname === "/api/export/start" && req.method === "POST") {
      if (activeExport) {
        const old = activeExport;
        activeExport = null;
        await cleanupExportSession(old, { removePartialOutput: true });
      }
      const body = await readJsonBody(req);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const rand = crypto.randomBytes(2).toString("hex");
      const outName = `yora_video_${stamp}_${rand}.mp4`;
      const outputPath = path.join(EXPORTS_DIR, outName);

      const args = buildFfmpegArgs({
        fps: body.fps || 30,
        totalDuration: body.totalDuration || 5,
        audioTracks: body.audioTracks || [],
        outputPath
      });

      const proc = spawn("ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });
      proc.stdin.on("error", () => {}); // Cegah crash EPIPE jika FFmpeg berhenti lebih awal
      let stderrLog = "";
      proc.stderr.on("data", d => {
        stderrLog += d.toString();
        if (stderrLog.length > 8192) stderrLog = stderrLog.slice(-8192);
      });

      const sessionObj = {
        mode: "jpeg",
        proc,
        donePromise: null,
        outName,
        outputPath,
        exited: false,
        exitError: null,
        cancelled: false,
        getStderr: () => stderrLog
      };

      const donePromise = new Promise((resolve, reject) => {
        proc.on("error", err => {
          sessionObj.exited = true;
          sessionObj.exitError = `FFmpeg gagal dijalankan: ${err.message}`;
          reject(new Error(sessionObj.exitError));
        });
        proc.on("close", code => {
          sessionObj.exited = true;
          if (code === 0) {
            resolve({ ok: true, fileName: outName, outputPath });
          } else {
            sessionObj.exitError = `FFmpeg error (kode ${code}): ${stderrLog.slice(-400)}`;
            reject(new Error(sessionObj.exitError));
          }
        });
      });
      donePromise.catch(() => {}); // Cegah UnhandledPromiseRejection membunuh Node server!
      sessionObj.donePromise = donePromise;

      activeExport = sessionObj;
      return sendJson(res, 200, { ok: true, mode: "jpeg", fileName: outName, encoderLabel: MASTER_ENCODER.label });
    }

    if (pathname === "/api/export/frames-batch" && req.method === "POST") {
      if (!activeExport || activeExport.mode !== "jpeg" || activeExport.cancelled) {
        return sendJson(res, 400, { error: "Tidak ada sesi export JPEG aktif." });
      }
      const session = activeExport;
      const raw = await readRawBody(req, 120 * 1024 * 1024);
      if (session.cancelled || activeExport !== session || !session.proc?.stdin) {
        return sendJson(res, 409, { error: "Export dibatalkan." });
      }
      const stdin = session.proc.stdin;
      const waitDrain = () => new Promise((resolve) => {
        const done = () => {
          stdin.removeListener("drain", done);
          stdin.removeListener("close", done);
          stdin.removeListener("error", done);
          resolve();
        };
        stdin.once("drain", done);
        stdin.once("close", done);
        stdin.once("error", done);
      });

      let pos = 0;
      let count = 0;
      while (pos + 4 <= raw.length) {
        const frameLen = raw.readUInt32BE(pos);
        pos += 4;
        if (frameLen <= 0 || pos + frameLen > raw.length) break;
        const slice = raw.subarray(pos, pos + frameLen);
        pos += frameLen;
        if (session.cancelled || activeExport !== session) {
          return sendJson(res, 409, { error: "Export dibatalkan." });
        }
        if (session.exited || stdin.destroyed || stdin.writableEnded) {
          throw new Error(session.exitError || `FFmpeg berhenti mendadak: ${session.getStderr().slice(-300)}`);
        }
        if (!stdin.write(slice)) {
          await waitDrain();
        }
        count++;
      }
      return sendJson(res, 200, { ok: true, count });
    }

    if (pathname === "/api/export/finish" && req.method === "POST") {
      if (!activeExport || activeExport.mode !== "jpeg") return sendJson(res, 400, { error: "Tidak ada sesi export JPEG aktif." });
      const session = activeExport;
      try {
        if (session.proc?.stdin && !session.proc.stdin.destroyed && !session.proc.stdin.writableEnded) {
          session.proc.stdin.end();
        }
        const result = await session.donePromise;
        if (activeExport === session) activeExport = null;
        return sendJson(res, 200, result);
      } catch (err) {
        if (activeExport === session) activeExport = null;
        await cleanupExportSession(session, { removePartialOutput: true });
        if (session.cancelled) {
          return sendJson(res, 409, { error: "Export dibatalkan." });
        }
        throw err;
      }
    }

    if (pathname === "/api/export/cancel" && req.method === "POST") {
      if (!activeExport) return sendJson(res, 200, { ok: true, alreadyIdle: true });
      const session = activeExport;
      activeExport = null;
      const { deletedTemp, deletedOutput } = await cleanupExportSession(session, { removePartialOutput: true });
      return sendJson(res, 200, { ok: true, cancelled: true, deleted: deletedOutput, deletedTemp, fileName: session.outName });
    }

    // --- Static: File dari folder panel terpilih ---
    if (pathname.startsWith("/folder-file/")) {
      const safeName = path.basename(decodeURIComponent(pathname.slice("/folder-file/".length)));
      const filePath = path.join(config.panelsFolder, safeName);
      if (isSafeFileName(safeName) && isRegularFile(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        return pipeFileStream(fs.createReadStream(filePath), res);
      }
      res.writeHead(404);
      return res.end("Not found");
    }

    // --- Static: HD Cache (AI Panel HD) ---
    if (pathname.startsWith("/hd-cache/")) {
      const dec = safeDecodeParam(pathname.slice("/hd-cache/".length));
      if (dec === null) { res.writeHead(400); return res.end("Bad request"); }
      const safeName = path.basename(dec);
      const filePath = path.join(HD_CACHE_DIR, safeName);
      if (isSafeFileName(safeName) && isRegularFile(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "image/png",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=86400"
        });
        return pipeFileStream(fs.createReadStream(filePath), res);
      }
      res.writeHead(404);
      return res.end("Not found");
    }

    // --- Static: Media & Fonts (dengan dukungan HTTP Range 206 untuk Video Scrubbing) ---
    if (pathname.startsWith("/media/")) {
      const dec = safeDecodeParam(pathname.slice("/media/".length));
      if (dec === null) { res.writeHead(400); return res.end("Bad request"); }
      const safeName = path.basename(dec);
      const filePath = path.join(MEDIA_DIR, safeName);
      if (isSafeFileName(safeName) && ALLOWED_MEDIA_UPLOAD_RE.test(safeName) && isRegularFile(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        return streamFileWithRange(req, res, filePath, MIME_TYPES[ext] || "application/octet-stream");
      }
      res.writeHead(404);
      return res.end("Not found");
    }

    if (pathname.startsWith("/fonts/")) {
      const dec = safeDecodeParam(pathname.slice("/fonts/".length));
      if (dec === null) { res.writeHead(400); return res.end("Bad request"); }
      const safeName = path.basename(dec);
      const filePath = path.join(FONTS_DIR, safeName);
      if (isSafeFileName(safeName) && /\.(ttf|otf|woff2?)$/i.test(safeName) && isRegularFile(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "X-Content-Type-Options": "nosniff"
        });
        return pipeFileStream(fs.createReadStream(filePath), res);
      }
      res.writeHead(404);
      return res.end("Not found");
    }

    // --- Static: UI Public ---
    const rawRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const decRel = safeDecodeParam(rawRel);
    if (decRel === null) { res.writeHead(400); return res.end("Bad request"); }
    const safeFile = path.normalize(decRel).replace(/^(\.\.(\/|\\|$))+/, "");
    const fullPath = path.resolve(PUBLIC_DIR, safeFile);
    if (fullPath.startsWith(PUBLIC_DIR + path.sep) && isRegularFile(fullPath)) {
      const ext = path.extname(fullPath).toLowerCase();
      const isAssetStatic = ext === ".ico" || safeFile.startsWith(`assets${path.sep}`);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": isAssetStatic ? "public, max-age=86400" : "no-store, no-cache, must-revalidate"
      });
      return pipeFileStream(fs.createReadStream(fullPath), res);
    }

    res.writeHead(404);
    res.end("Not Found");
  } catch (err) {
    console.error("[ERROR]", err.message);
    if (!res.headersSent) {
      sendJson(res, err.statusCode || 500, { error: err.message || "Terjadi kesalahan di server." });
    } else {
      try { res.end(); } catch (_) {}
    }
  }
});

server.requestTimeout = 0;
server.headersTimeout = 0;
server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n  Yora Studio v5.7.3 aktif di: http://localhost:${PORT}`);
  console.log("  Primary Export     : WebCodecs GPU (VideoEncoder H.264 Annex-B -> FFmpeg -c:v copy)");
  console.log(`  Fallback Encoder   : ${MASTER_ENCODER.label} [${MASTER_ENCODER.codec}]`);
  console.log(`  Probe Encoder      : ${ENCODER_PROBE_RESULTS.map(p => `${p.codec}=${p.ok ? "OK" : "SKIP"}`).join(", ")}`);
  console.log(`  Folder Panel Aktif : ${config.panelsFolder}`);
  console.log(`  Folder Fonts       : ${FONTS_DIR}`);
  console.log(`  Folder Exports     : ${EXPORTS_DIR}\n`);
});
