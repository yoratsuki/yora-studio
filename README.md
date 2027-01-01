<div align="center">

# Yora Studio (v5.7.1)

**Editor video lokal ringan (zero-dependency Node.js + WebCodecs GPU + FFmpeg) khusus untuk workflow konten manga Shorts (9:16) dan Long-form (16:9).**

![Version](https://img.shields.io/badge/version-v5.7.1-62C4F5?style=for-the-badge)
![Engine](https://img.shields.io/badge/Render-WebCodecs_GPU_+_FFmpeg-0B132B?style=for-the-badge)
![Runtime](https://img.shields.io/badge/Node.js-18+-10b981?style=for-the-badge&logo=node.js&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-f59e0b?style=for-the-badge)

</div>

![Yora Studio Preview](preview.png)

## 🔗 Bagian dari Ekosistem Yora (Terintegrasi dengan Yora Reader)

Yora Studio dirancang **menyatu dengan Yora Reader** (`yora-manga-reader`):
- Jika folder project `yora-video-studio` diletakkan **sejajar** dengan `yora-manga-reader`, server akan otomatis mendeteksi dan memantau folder `../yora-manga-reader/import_panels` secara real-time (SSE).
- Panel yang di-crop/kirim dari **Yora Reader** langsung muncul di tab **📂 Panel** tanpa perlu upload ulang.
- Jika tidak menggunakan Yora Reader, folder `import_panels/` lokal akan dibuat otomatis dan path folder bisa diubah langsung dari UI.

## ✨ Fitur Utama

- **Mesin Render Export Ngebut (1080p 30/60 FPS)**:
  - **Utama**: WebCodecs GPU (`VideoEncoder` H.264 Annex-B) dengan streaming chunk bertahap ke server lalu muxing audio via FFmpeg **`-c:v copy`** (tanpa re-encode video).
  - **Fallback Otomatis**: Jika WebCodecs tidak tersedia/gagal, otomatis beralih ke pipeline JPEG → FFmpeg dengan auto-detect encoder GPU (`h264_amf` → `h264_nvenc` → `h264_qsv` → `libx264` CPU).
  - **Verifikasi 2x & Tombol Batal Export**: Modal ringkasan sebelum render dimulai, dan pembatalan aman kapan saja dengan pembersihan file sementara otomatis.
- **Soft Matte Minimalist UI & Dual Rasio (`v5.7.1`)**:
  - Langsung masuk ke editor tanpa popup awal — pilih **Video Panjang 16:9** atau **Video Pendek 9:16** kapan saja lewat pill switcher di Top Bar.
  - Menggunakan **1 tata letak terpadu** yang nyaman (Media kiri · Preview di tengah · Inspektor kanan · Timeline lebar penuh di bawah) untuk kedua rasio, panel resizable, dan toggle **Safe Zone Shorts** otomatis muncul di overlay editor saat memilih **9:16**.
- **Dual Aspect Ratio**: Switch cepat antara **9:16 (Shorts/Reels)** dan **16:9 (Long-Form 1080p)**.
- **Multi-Layer Timeline, Mute Track & Auto-Layer Paste**:
  - Mendukung banyak layer **Teks**, **Panel/Video**, dan **Audio** lengkap dengan tombol kunci per layer dan **Mute Track** untuk membisukan track audio maupun layer video di preview & export MP4 (tersimpan otomatis di proyek).
  - Paste klip (`Ctrl+V`) otomatis naik ke layer kosong di atasnya jika posisi playhead bertabrakan dengan klip lain atau layer terkunci.
- **2 Filter Tinta Manga**:
  - **Ink Clear**: Memekatkan tinta hitam manga agar tegas sambil menjaga kehalusan *screentone* abu-abu.
  - **Yora Navy (`#0B132B`)**: Ketegasan tinta setara *Ink Clear* dengan nuansa biru navy dingin lembut.
- **Import Video & Extract Audio**:
  - Masukkan klip video (`.mp4` / `.webm` / `.mov` / `.mkv`) langsung ke timeline, lengkap dengan kontrol volume, mute, dan **Pisahkan Audio (Extract)**.
  - Optimasi seek 60 FPS & snapshot frame penuh agar video resolusi tinggi bebas kelap-kelip hitam saat export.
- **Keyframe, Preset Curves Ala CapCut, & Custom Bezier Graph Editor**: Grid visual 14 kurva (`None` = `Linear`, `Ease`, `Cubic`, `Circular`, `Rebound`), kurva **per segmen keyframe**, dan grafik interaktif tarik 2 handle Bezier (`P1`, `P2`) dengan dukungan overshoot.
- **Animasi & Censor**: Transform langsung di canvas (drag, scale, rotate), micro-shake, delay zoom, cover pop-up, Fade In/Out, watermark, dan sensor (Blur/Mosaic/Cloud).
- **Watermark Timeline (`v5.7.0`)**: masukkan Watermark sebagai klip di Timeline (`⋯ → Watermark → + ke Timeline`) agar waktu muncul, berakhir, split, fade in/out, dan tombol cepat **0s → Akhir** / **Sampai Outro** bisa diatur bebas (tetap kompatibel dengan proyek lama).
- **Auto-Subtitle (Whisper Lokal) & AI Panel HD (`Waifu2x` / `Real-CUGAN`)**: 100% lokal/offline di PC.
- **Klip Outro `16:9` & Member Overlay `9:16` Native (`v5.6.0`)**:
  - Terintegrasi langsung di timeline & mesin render Canvas + WebCodecs GPU (tanpa export terpisah / green screen).
  - **Outro `16:9`**: upload background dari PC atau pilih cepat dari panel manga, efek Blur/Dim/Scrim/Tint/Zoom/Pan/Ken Burns, layout `1 Kolom`/`2 Kolom`/`Credit Scroll` + Auto-Fit, border FX (`mana`/`wind`/`both`), dan panduan YouTube End Screen khusus editor.
  - **Member Overlay `9:16`**: 3 gaya (`Ticker` 2-phase Docking, `Mini Slot Roll`, `Floating Credits` 1–3 nama/halaman), transparan native di atas panel manga, drag posisi langsung di preview, skala `40–150%`, zero fade in/out.
  - **Auto-Duration & Daftar Member Global**: disimpan lokal di `members.json` (gitignored) sehingga satu kali update berlaku untuk proyek `16:9` maupun `9:16`.

## 🚀 Kebutuhan & Cara Setup

### 1. Kebutuhan Wajib
- **[Node.js 18+](https://nodejs.org/)** — zero NPM dependencies (tidak perlu `npm install`).
- **[FFmpeg](https://ffmpeg.org/download.html)** (lengkap dengan `ffprobe`) — pastikan sudah terdaftar di `PATH` sistem.
- **Google Chrome / Microsoft Edge** (direkomendasikan untuk dukungan WebCodecs GPU).

### 2. Setup Opsional (Lokal / Tidak Ikut di Repo)
Karena ukuran file dan lisensi masing-masing, isi folder berikut di-ignore di git dan bisa lu isi sendiri:
- **Font Custom (`fonts/`)**: Taruh file font `.ttf`, `.otf`, atau `.woff2` sendiri di folder `fonts/` (bisa dibuka lewat menu `⋯ → Buka Folder Font`).
- **Whisper Lokal (`whisper/`)**: Untuk fitur Auto-Subtitle offline, unduh rilis Windows [`whisper.cpp`](https://github.com/ggml-org/whisper.cpp/releases) (`whisper-cli.exe` + file `.dll`) dan model seperti [`ggml-small.bin`](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin) lalu taruh di folder `whisper/`.
- **AI Panel HD (`tools/`)**: Unduh rilis portable Windows [`realcugan-ncnn-vulkan`](https://github.com/nihui/realcugan-ncnn-vulkan/releases) (disarankan untuk manga) atau [`waifu2x-ncnn-vulkan`](https://github.com/nihui/waifu2x-ncnn-vulkan/releases), lalu ekstrak ke dalam folder `tools/`.

### 3. Cara Menjalankan
- Klik dua kali **`Yora Studio.vbs`** (mode senyap tanpa jendela CMD) atau **`start.bat`** (bisa juga lewat `node server.js` lalu buka `http://localhost:3457`).
- Untuk membuat shortcut di Desktop dengan ikon resmi, jalankan **`Buat Shortcut Desktop.vbs`**.

## 📄 Lisensi

MIT License © 2026 Yora — lihat file [LICENSE](LICENSE).
