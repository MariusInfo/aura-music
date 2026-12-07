# Aura Music v2.5.0 — Suită Audio/Video 3D, Spotify Live Lossless 24-bit, Studio DSP, AI Stems & Firebase Social

<p align="center">
  <strong>Convertor Universal 4K/8K &amp; FLAC 24-bit • Music Player Hi-Res cu AI DJ Mix • Spotify Live Full Parity + Soloist Lossless 24-bit • Jam &amp; Friend Activity pe Firebase Cloud • Studio Efecte DSP 32-bit • Separare Voce AI pe GPU (DirectML) • 183 Realizări &amp; Wrapped Interactiv</strong>
</p>

<p align="center">
  <a href="https://github.com/MariusInfo/aura-music/releases/latest">
    <img src="https://img.shields.io/badge/Versiune-v2.5.0-10b981?style=for-the-badge" alt="Versiune v2.5.0" />
  </a>
  <a href="https://github.com/MariusInfo/aura-music/releases/latest/download/Aura-Music-Pro-Setup.exe">
    <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(64--bit)-0ea5e9?style=for-the-badge" alt="Windows 10/11 64-bit" />
  </a>
  <a href="https://mariusinfo.github.io/aura-music/">
    <img src="https://img.shields.io/badge/Web%20Studio-GitHub%20Pages-8b5cf6?style=for-the-badge" alt="Web Studio" />
  </a>
  <img src="https://img.shields.io/badge/Audio-FLAC%2024--bit%20%7C%20WASAPI%20%7C%20DirectML-f59e0b?style=for-the-badge" alt="Audio Hi-Res & GPU" />
</p>

**Aura Music** este o suită desktop & web completă construită pentru Windows 10/11 (Edge WebView2 + Python/FastAPI + FFmpeg + ONNX DirectML GPU) și browser (Web Studio). Îmbină într-o singură interfață modernă *Obsidian / Emerald* un **Convertor media multi-platformă**, un **Music Player Hi-Res** cu DJ Mix și Karaoke, un client **Spotify Live complet** (inclusiv **Lossless 24-bit Soloist**, **Jam & Friend Activity în Firebase Cloud** și **Wrapped Story interactiv**), un **Studio de Efecte DSP 3D**, un **Separator AI de Voce/Tobe/Bass/Melodie pe GPU**, un sistem de **183 de Realizări / LVL** și **sincronizare hibridă SQLite + Firebase Cloud**.

---

## Cuprins

1. [Descărcare & Instalare (Windows + Web)](#descărcare--instalare-windows--web)
2. [Experiența Nativă Windows 11 & Performanță](#experiența-nativă-windows-11--performanță)
3. [Toate Cele 9 Secțiuni ale Aplicației](#toate-cele-9-secțiuni-ale-aplicației)
   - [1. Convertor (Studio Conversie 3D)](#1-convertor-studio-conversie-3d)
   - [2. Explore & Top (16 Clasamente Live Spotify & YouTube)](#2-explore--top-16-clasamente-live-spotify--youtube)
   - [3. Music Player (Hi-Res Local Audio/Video & AI DJ Mix)](#3-music-player-hi-res-local-audiovideo--ai-dj-mix)
   - [4. Spotify Live (Full Feature Parity, Lossless 24-bit, Jam & Wrapped)](#4-spotify-live-full-feature-parity-lossless-24-bit-jam--wrapped)
   - [5. Studio Efecte DSP 3D (48 kHz / 32-bit Float)](#5-studio-efecte-dsp-3d-48-khz--32-bit-float)
   - [6. Separare Voce AI (UVR5 MDX-Net GPU DirectML)](#6-separare-voce-ai-uvr5-mdx-net-gpu-directml)
   - [7. Căutare Multi-Engine](#7-căutare-multi-engine)
   - [8. Descărcări (Queue Manager Live)](#8-descărcări-queue-manager-live)
   - [9. Bibliotecă Salvată](#9-bibliotecă-salvată)
4. [Module Globale & Funcții Transversale](#module-globale--funcții-transversale)
   - [Full-Screen Cinema Now Playing & Spectru WASAPI](#full-screen-cinema-now-playing--spectru-wasapi)
   - [Centru de Realizări, LVL & Măiestrie (183 Trofee)](#centru-de-realizări-lvl--măiestrie-183-trofee)
   - [Aura Cloud & Bază de Date Hibridă (SQLite + Firebase)](#aura-cloud--bază-de-date-hibridă-sqlite--firebase)
   - [Command Palette (`Ctrl+K`) & Setări Avansate](#command-palette-ctrlk--setări-avansate)
   - [Web Studio Mode (GitHub Pages + Bridge Desktop)](#web-studio-mode-github-pages--bridge-desktop)
5. [Scurtături de Tastatură](#scurtături-de-tastatură)
6. [Arhitectura Tehnică & Structura Proiectului](#arhitectura-tehnică--structura-proiectului)
7. [Rulare din Codul Sursă & Build (Dezvoltatori)](#rulare-din-codul-sursă--build-dezvoltatori)

---

## Descărcare & Instalare (Windows + Web)

Nu ai nevoie de Python, FFmpeg instalat manual sau linii de comandă — totul este împachetat gata de utilizare:

| Variantă | Link Direct | Descriere |
| :--- | :--- | :--- |
| **Installer Windows (`.exe`)** *(Recomandat)* | [**Descarcă `Aura-Music-Pro-Setup.exe`**](https://github.com/MariusInfo/aura-music/releases/latest/download/Aura-Music-Pro-Setup.exe) | Installer clasic Inno Setup pentru Windows 10/11 (64-bit), pași simpli **Next → Next → Install**. Creează scurtătură pe Desktop și în Start Menu, fără a obliga drepturi de Administrator. Include sistem de actualizare integrat. |
| **Versiune Portabilă (`.zip`)** | [**Descarcă `Aura-Music-Pro-Portable-Win64.zip`**](https://github.com/MariusInfo/aura-music/releases/latest/download/Aura-Music-Pro-Portable-Win64.zip) | Fără instalare — dezarhivezi oriunde pe PC sau pe un stick USB și pornești direct `Aura Music.exe`. |
| **Web Studio în Browser** | [**Deschide `mariusinfo.github.io/aura-music`**](https://mariusinfo.github.io/aura-music/) | Rulează instant în browser (Music Player local, Studio Efecte DSP, Export MP3/WAV, Karaoke & Preview). Se conectează automat la aplicația desktop când `Aura Music.exe` este pornit pe PC. |
| **Toate Versiunile (Releases)** | [**GitHub Releases**](https://github.com/MariusInfo/aura-music/releases) | Arhiva tuturor versiunilor și notele de lansare. |

> **Notă Windows SmartScreen:** Deoarece aplicația este open-source și nu folosește un certificat comercial plătit Microsoft, la prima lansare Windows poate afișa fereastra *„Windows protected your PC”*. Apasă **More info** (*Mai multe informații*) → **Run anyway** (*Executare oricum*).

---

## Experiența Nativă Windows 11 & Performanță

Aura Music este construit ca o aplicație desktop nativă Windows, cu integrări Win32 / DWM dedicate:

- **Boot Splash Instant (stil Fortnite / Easy Anti-Cheat)** (`app/boot_splash.py`):
  - Apare instant la lansare sub forma unui card Win32 glass antialiasat (supersampling 2×) cu bară de progres live și status în timp real.
  - În timpul afișării splash-ului, aplicația pornește serverul local, **pre-încarcă în paralel Spotify Live** (Home, playlist-uri, piese recente) și **sincronizează contul Google / Firebase Cloud**, astfel încât fereastra principală se deschide complet încărcată, fără ecrane goale.
- **Fereastră Frameless 3D & Chrome Nativ Windows 11** (`app/window_chrome.py`):
  - Bară de titlu integrată cu butoane native Minimize / Maximize / Close, suport **Windows 11 Snap Layouts**, colțuri rotunjite, mod întunecat DWM și **scrollbars custom** pe tematica Obsidian/Emerald.
- **Controale Media în Taskbar Preview** (`app/taskbar_media.py`):
  - La hover peste iconița Aura Music din bara de task-uri Windows, ai butoane directe **Anterior / Play-Pauză / Următor** sincronizate cu redarea activă.
- **Mod Eco RAM & Monitor Live de Memorie** (`app/webview_memory.py`):
  - Afișează consumul real de RAM al aplicației + proceselor WebView2.
  - Activarea modului **Eco RAM** reduce consumul de memorie prin curățarea agresivă a Working Set-ului, eliberarea sesiunilor ONNX/DirectML când AI Stems e inactiv și optimizarea efectelor vizuale.
- **Sistem de Actualizare Interactiv (Downloads Wizard)** (`app/updater.py`):
  - Verifică automat GitHub Releases la pornire și din *Setări*.
  - La actualizare, descarcă installer-ul direct în folderul real **Downloads** al PC-ului (detectat prin Win32 `SHGetKnownFolderPath`), eliberează mutex-ul de instanță unică și pornește wizard-ul normal **Next → Next → Install** (fără instalare silențioasă ascunsă).
- **Protecție Single-Instance + Port Stabil (`127.0.0.1:8765`)**:
  - Previne instanțele duplicate (aduce în prim-plan fereastra deja deschisă) și păstrează originea stabilă a WebView2 pentru sesiunea Firebase Auth și IndexedDB.

---

## Toate Cele 9 Secțiuni ale Aplicației

### 1. Convertor (Studio Conversie 3D)

Secțiunea principală de descărcare și conversie universală, cu interfață Bento 3D, **Drag & Drop** pentru link-uri sau fișiere și analiză instantă a sursei:

- **Platforme suportate:** YouTube (până la 4K/8K & Audio Hi-Res), Spotify (melodii, albume, playlist-uri), SoundCloud, TikTok, Instagram Reels, Apple Music, Deezer și Bandcamp.
- **Fidelity Signal Meter & Estimare Dimensiune Live:** afișează nivelul de fidelitate (până la *Studio Master 24-bit*) și dimensiunea estimată a fișierului înainte de descărcare.
- **Mod Audio Hi-Fi:**
  - **6 formate audio:** `MP3 (CBR / V0)`, `M4A (AAC)`, `FLAC (16-bit CD / 24-bit Hi-Res Lossless)`, `WAV (PCM 16/24-bit)`, `OPUS (Ultra eficient)` și `OGG (Vorbis)`.
  - **Bitrate & Calitate:** `64`, `96`, `128`, `160`, `192`, `256`, `320 kbps`, `V0` sau `16-bit / 24-bit Lossless`.
  - **Control tehnic:** Frecvență eșantionare (`Auto`, `44.1 kHz CD`, `48 kHz Studio`, `32 kHz Compact`) și Canale (`Stereo 2.0`, `Mono 1.0`).
- **Mod Video 4K / 8K:**
  - **3 formate video:** `MP4 (4K/8K universal)`, `MKV (Matroska Master)`, `WEBM (AV1/VP9)`.
  - **Rezoluții:** `144p`, `240p`, `360p`, `480p`, `720p HD`, `1080p Full HD`, `1440p 2K QHD`, `2160p 4K Ultra HD` și `8K` (când sursa dispune).
  - **Opțiuni video:** Limită FPS (`Până la 60 FPS` / `Maxim 30 FPS`), Audio în Video (`128 / 192 / 256 / 320 kbps`), switch **Compatibilitate H.264**, Subtitrări (`Fără`, `Încorporează RO + EN`, `Încorporează EN`, `Salvează .SRT separat`).
- **Metadate & Mastering automat:**
  - Copertă HD încorporată + opțiune salvare poză `.jpg` separată.
  - Tag-uri complete (`Artist`, `Album`, `An`, `Gen`, `BPM`, `ISRC`), versuri sincronizate `.lrc` încorporate sau fișier `.lrc` separat.
  - **Normalizare volum `-14 LUFS` (Loudnorm)**, generare automată playlist `.m3u8` pentru albume/colecții și **Sync Playlist** (sare automat peste piesele deja descărcate).
- **Efecte Audio & Preview Live direct din Convertor:**
  - Aplică și ascultă în timp real efecte înainte să salvezi piesa: `Original`, `Slowed+Reverb`, `Super Slowed`, `Nightcore`, `8D Audio`, `Underwater`, `Lo-Fi Vinyl`, `Bass Boost` + slidere fine (`Speed`, `Reverb`, `Pitch`, `Bass`, `8D Pan`, `Underwater`).
- **Descărcare colecții (Albume & Playlist-uri):** selecție individuală a pieselor din listă și descărcare paralelă configurabilă (`2 / 3 / 4` piese simultan).

---

### 2. Explore & Top (16 Clasamente Live Spotify & YouTube)

Descoperă muzica momentului cu 16 clasamente live actualizate automat (cu cache inteligent de 15 minute), redare rapidă și descărcare cu 1 click:

- **9 Clasamente Oficiale Spotify:**
  - *Top 50 — România*, *Top 50 — Global*, *Top Songs România (Weekly)*, *Viral Hits & TikTok*, *Today's Top Hits*, *RapCaviar • Trap & Hip-Hop*, *Phonk & Drift Slowed*, *Mint • Dance & Club*, *Beast Mode • Gym*.
- **7 Clasamente & Feed-uri Live YouTube:**
  - *Trending Hits România*, *România Radio Top 40*, *YouTube Top 100 Songs*, *Top 100 Videoclipuri 4K*, *România Top 100 Oficial*, *În Tendințe România Acum*, *TikTok Viral & Slowed*.

---

### 3. Music Player (Hi-Res Local Audio/Video & AI DJ Mix)

Player complet pentru fișiere și foldere locale din PC (audio Hi-Res și video), împărțit într-o scenă centrală interactivă și panou de coadă:

- **3 Moduri ale Scenei:**
  1. **Acum Redă:** copertă mare cu disc **Vinyl 3D animat** care se rotește în ritmul redării, badge de calitate (`FLAC • 24-BIT HI-RES`, `MP3 320` etc.), **Visualizer Spectru Simetric 60fps** și player **Video** integrat pentru clipuri `.mp4/.mkv/.webm`.
  2. **Versuri (Karaoke Live `.lrc`):** afișare sincronizată cu evidențiere linie cu linie și **click pe orice vers pentru salt instant** la acel moment din piesă.
  3. **Efecte Live DSP:** 9 preset-uri instant (`Original`, `Slowed+Reverb`, `Super Slowed`, `Nightcore`, `8D Audio`, `Underwater`, `Lo-Fi Vinyl`, `Bass Boost`, `Vocal Clarity`), 8 slidere în timp real (`Speed`, `Reverb Hall`, `Pitch ±12`, `Bass Boost`, `8D Auto-Pan`, `Underwater`, `Lo-Fi Vinyl`, `Preamp 20–200%`) și buton A/B (`DSP: Original / Activ`).
- **Motor de Volum Perceptual + 200% Overdrive Boost:**
  - Curba logaritmică de volum calibrată în decibeli (`dB`) cu indicator flotant (`%` + `dB`), scroll cu rotița mouse-ului, dublu-click pentru `100% / 50%` și **Overdrive Boost până la `200% (+12 dB)`**.
- **AI DJ Mix (`app/dj_engine.py`):**
  - Analizează automat **BPM** și **Camelot Key** pentru piese, oferă **Ordonare Armonică DJ** a listei de redare și **Crossfade DJ (`4s / 6s / 8s`)** pentru tranziții fluide, plus Smart Shuffle.
- **Gestionare Listă & Flux Rapid:**
  - Adăugare `+ Melodii` sau `+ Folder` întreg, căutare instantă, filtre (`Toate`, `Audio`, `Video`, `Versuri`), butoane rapide `Studio FX`, `Stems AI` și `Full-Screen Now Playing (Shift+F)`.

---

### 4. Spotify Live (Full Feature Parity, Lossless 24-bit, Jam & Wrapped)

Experiență completă de client Spotify integrată direct în Aura Music, conectată prin **Spotify OAuth PKCE**, **Web Playback SDK** și motorul dedicat **Aura Lossless 24-bit (Spotify Soloist)**:

- **Redare Dual-Engine (Web Playback SDK + Aura Lossless 24-bit Soloist):**
  - Redare nativă direct din contul tău Spotify Premium + suport **Aura Lossless 24-bit** (`app/librespot_engine.py`) cu izolare de proces Win32 Job Object, selecție dispozitive Spotify Connect și bypass hardware transparent când EQ/Normalizarea sunt oprite.
- **Navigare completă cu Istoric:**
  - Stivă `Back / Forward` (`<` și `>` în bara de sus), scurtături `Alt + ←` / `Alt + →` și suport pentru butoanele laterale ale mouse-ului.
- **Ecran „Acasă” (Home) autentic:**
  - Filtre rapide (`Toate`, `Muzică`, `Podcast-uri`), grid rapid de 6–8 carduri cu buton Play la hover și carusele orizontale HD (`640×640` / `300×300`) pentru *Ascultate recent*, *Top Artiști*, *Albume salvate*, *Mixuri / Recomandate* și *Lansări noi*.
- **Pagină Dedicată de Artist:**
  - Hero banner verificat cu poză HD, urmăritori, butoane **Redă Tot**, **Follow / Following**, **Start Radio**, **Mix** și **Descarcă în Convertor**.
  - **Top piese populare**, **Discografie completă** filtrabilă (*Toate*, *Albume*, *Single-uri & EP*, *Apariții*, *Playlist-uri Oficiale* create de artist/Spotify — fără spam comunitar) și secțiunea **Fani ai acestui artist ascultă și**.
- **Pagină Dedicată de Album:**
  - Copertă HD, tip lansare, artiști clickable, an, număr piese, durată totală, label/copyright, grupare pe discuri (multi-disc), **Salvează în bibliotecă**, **Shuffle** și **Descarcă în Convertor**.
- **Feed „What's New” (Clopoțel):**
  - Notificare cu bulină verde pentru cele mai noi albume și single-uri ale artiștilor urmăriți, filtrate pe `Muzică` / `Podcast-uri`.
- **Management Complet Bibliotecă & Playlist-uri (CRUD):**
  - Căutare live în sidebar, tab-uri rapide (`Playlist-uri`, `Artiști`, `Albume`), creare playlist nou și **foldere locale** pentru organizare vizuală.
  - Editare detalii playlist (titlu, descriere, Public/Privat), **upload copertă custom** din PC (cu redimensionare și compresie automată JPEG sub 256 KB), ștergere / unfollow cu confirmare.
  - **UX Tabel Pro:** filtrare live în playlist, multi-selecție (`Ctrl+Click`, `Shift+Click`, `Ctrl+A`), reordonare piese prin Drag & Drop și **Meniu Contextual Click-Dreapta** (*Redă*, *Adaugă în coadă*, *Adaugă în playlist*, *Start Radio*, *Artist*, *Album*, *Credite piesă*, *Like*, *Descarcă în Convertor*, *Copiază link*).
- **Versuri Sincronizate Karaoke & Panou „Acum Redă”:**
  - Panou lateral dedicat cu artwork HD, credite, coadă live și versuri sincronizate karaoke.
- **Pro Audio Engine (`static/audio_pro_engine.js`):**
  - **Crossfade Dual-Deck (`0–12s`)** cu curbe equal-power, **Gapless Playback** (pre-încărcare automată cu ~10s înainte de finalul piesei), **Normalizare volum** (`Quiet / Normal / Loud` cu `DynamicsCompressorNode`) și **Egalizator 10 Benzi (`32 Hz – 16 kHz`, `±12 dB`)** cu 7 preset-uri (`Flat`, `Bass Boost`, `Trap / Hip-Hop`, `Electronic`, `Vocal`, `Rock`, `Late Night`).
- **Floating Always-On-Top Mini-Player:**
  - Fereastră compactă flotantă (deasupra celorlalte aplicații) cu artwork, titlu, bară de progres, Like și controale Play/Pause/Prev/Next.
- **Jam & Friend Activity pe Firebase Cloud (Spark Plan Free):**
  - **Sistem de Prieteni (Firestore):** cod unic personal (`AURA-XXXX`) cu buton *Copiază*, adăugare prieteni după cod, secțiune *Cereri primite* cu badge și butoane `Acceptă / Refuză`, eliminare prieten.
  - **Friend Activity Live (Realtime Database + `onDisconnect()`):** arată în timp real prietenii online, piesa ascultată în acel moment (artwork, titlu, artist, status Play/Pause) și dacă sunt într-un Jam. Include toggle **Sesiune Privată**.
  - **Sesiuni Jam Sincronizate în Cloud:** generezi un cod scurt de cameră Jam, prietenii se conectează instant și ascultă sincronizat (Play/Pause, Seek, schimbare piesă și coadă comună), optimizat strict pentru traficul gratuit Spark Plan (fără scrieri pe `timeupdate`).
- **Raport Săptămânal & Spotify Wrapped Interactiv (Story Mode):**
  - Monitorizare automată a ascultărilor cu rapoarte săptămânale și arhive lunare stocate în SQLite + Cloud.
  - **Wrapped Story** în 7 capitole animate, cu 5 teme vizuale (*Thermal Infrared*, *Holographic Chrome*, *Acid Neon Grain*, *Midnight Aurora*, *Retro Analog Vinyl*), narratori selectabili (*Dry Wit / Ironist*, *Cinematic Hype*), fundal audio ambient, vizualizare Canvas interactivă și **export imagine Share**.

---

### 5. Studio Efecte DSP 3D (48 kHz / 32-bit Float)

Stație dedicată de remix și mastering audio cu motor sincronizat între previzualizarea live Web Audio și randarea finală FFmpeg:

- **Pipeline 48 kHz • 32-bit Float DSP** cu impuls de reverb de sală de concert generat (`2.6s`, 48 kHz) și loop analogic Lo-Fi Vinyl (`6.0s`, 48 kHz).
- **9 Preset-uri Studio integrate:** `Slowed+Reverb`, `Super Slowed`, `Nightcore`, `8D Audio`, `Underwater`, `Lo-Fi Vinyl`, `Bass Boost`, `Hall Reverb`, `Vocal Clarity` + **salvare preset-uri personalizate** (`+ Salvează Preset`).
- **8 Controale continue cu buton individual de reset:**
  - `Speed (0.50x – 2.00x)`, `Hall Reverb (0 – 100%)`, `Pitch (-12 → +12 semitonuri cu switch ON/OFF)`, `Sub-Bass (0 – 100%)`, `8D Auto-Pan (0 – 100%)`, `Underwater Low-Pass (0 – 100%)`, `Lo-Fi Vinyl (0 – 100%)`, `Volum Master (10 – 200%)`.
- **Egalizator Parametric 5 Benzi** cu fadere verticale de studio (`60 Hz`, `250 Hz`, `1 kHz`, `4 kHz`, `12 kHz`, `-12 dB → +12 dB`).
- **Waveform interactiv**, comutator A/B `DSP: Activ / Bypass`, salt direct la `Separă Vocea AI` și **export individual sau în masă (`Exportă Tot`)** în:
  - `FLAC 24-bit Lossless`, `FLAC 16-bit CD`, `WAV 24-bit Studio`, `MP3 320 / 256 / 192 kbps`, `M4A 256 kbps AAC`, `OPUS 160 kbps`, cu opțiuni *Loudnorm (-14 LUFS)* și *Adaugă în Bibliotecă*.

---

### 6. Separare Voce AI (UVR5 MDX-Net GPU DirectML)

Workstation neural local pentru extragerea canalelor individuale din orice melodie, accelerat pe placa video Windows (**DirectML GPU — NVIDIA, AMD sau Intel**, cu fallback automat pe CPU):

- **Modele AI verificate (UVR5 MDX-Net ONNX)** descărcate automat la prima rulare:
  - `UVR-MDX-NET-Voc_FT.onnx` (Voce / Acapella), `kuielab_b_drums.onnx` (Tobe), `kuielab_b_bass.onnx` (Bass).
- **2 Moduri de Separare:**
  - **2 Canale (Rapid):** *Voce (Acapella)* + *Instrumental (Karaoke)*.
  - **4 Canale Studio:** *Voce* + *Tobe* + *Bass* + *Melodie (Other)*.
- **Mixer Multi-Canal Live:**
  - Waveform interactiv, redare sincronizată a tuturor canalelor, fadere individuale de volum, butoane **Solo / Mute** pe fiecare canal.
- **Export flexibil:**
  - Salvează canalele separat (`WAV 16-bit Lossless`, `FLAC 24-bit Hi-Res`, `MP3 320 kbps`) sau exportă un **Mix Custom** cu echilibrul de volum ales de tine (`FLAC Lossless`, `WAV Studio`, `MP3 320k`).
  - Eliberează automat memoria VRAM/RAM a sesiunilor ONNX după procesare sau în modul Eco RAM.

---

### 7. Căutare Multi-Engine

Bară dedicată de căutare rapidă pe surse muzicale multiple, cu rezultate îmbogățite (copertă HD, artist, durată), previzualizare rapidă și acțiuni cu 1 click pentru analiză, descărcare în Convertor sau redare.

---

### 8. Descărcări (Queue Manager Live)

Centrul de monitorizare în timp real (via WebSocket `/ws`) al tuturor descărcărilor și conversiilor active sau finalizate:

- Indicator progres procentual, viteză live, timp estimat (ETA) și stadiul exact (Descărcare, Conversie FFmpeg, Metadate, Finalizat).
- Controale rapide: **Anulează** individual sau **Anulează Tot**, **Reîncearcă Eșuate**, **Redă acum** în Music Player și **Arată în folder** (Windows Explorer).

---

### 9. Bibliotecă Salvată

Managerul local al tuturor fișierelor audio/video descărcate sau exportate prin Aura Music:

- Căutare instantă, filtrare, afișare format/dimensiune/metadate și redare cu 1 click în Music Player.
- Trimitere directă a oricărei piese în **Studio Efecte DSP** sau **Separare Voce AI**, deschidere în Explorer și ștergere sigură.

---

## Module Globale & Funcții Transversale

### Full-Screen Cinema Now Playing & Spectru WASAPI

Apasă **`Shift + F`** (sau butonul din player) pentru a intra în modul cinematografic pe tot ecranul (`static/fullscreen_now.js` + `app/wasapi_spectrum.py`):

- **5 Moduri Vizuale 60fps:** `Aurora`, `Waves`, `Vinyl`, `Neon` și `Minimal`.
- **Captură Spectru Nativ Windows WASAPI Loopback** (via WebSocket `/ws/spectrum`): barele de frecvență reacționează în timp real la sunetul real al sistemului — inclusiv când redai prin **Spotify Soloist Lossless 24-bit**!
- Panou retractabil de **Versuri Sincronizate**, controale complete de transport, volum cu **200% Boost** și scurtături dedicate (`Space`, `←/→`, `F`, `Esc`).

### Centru de Realizări, LVL & Măiestrie (183 Trofee)

Sistem complet de progresie și personalizare integrat în aplicație (`app/achievements_engine.py` + `static/achievements.js`), cu **5 tab-uri** (*Trofee*, *Misiuni Zilnice*, *Recompense & Teme*, *Statistici Wrapped*, *Sunete & Backup*):

- **183 de Realizări** în 7 categorii (*Convertor*, *Music Player*, *Studio Efecte*, *Separare AI*, *Spotify & Top*, *Măiestrie*, *Secrete*) și 5 niveluri de raritate (*Bronz*, *Argint*, *Aur*, *Platină*, *Mitic*).
- **10 Ranguri de Măiestrie** pe bază de XP și Nivel: *Novice Listener (Lv.1)* → *Beat Explorer (Lv.3)* → *Track Collector (Lv.6)* → *Hi-Fi Enthusiast (Lv.10)* → *Audiophile Pro (Lv.15)* → *DSP Alchemist (Lv.22)* → *AI Stem Architect (Lv.30)* → *Harmonic Virtuoso (Lv.40)* → *Master of Sound (Lv.50)* → *Aura Legend (Lv.65)*.
- **3 Misiuni Zilnice** + contor **Streak** de zile consecutive + **Showcase** pentru fixarea a 3 trofee favorite.
- **12 Teme Vizuale Deblocabile** (ex. *Aura Reactivă*, *Cyberpunk Neon*, *24K Gold Mastering*, *Sakura Lo-Fi*, *Emerald Neural*, *Mythic Prismatic animat*) & **16 Insigne de Profil**.
- Căutare, filtrare după status (*Deblocate / În Progres / Blocate*), sortare (*Raritate / XP / Aproape de finalizare*), efecte sonore de trofeu și export/import backup.

### Aura Cloud & Bază de Date Hibridă (SQLite + Firebase)

Datele tale sunt păstrate rapid local și sincronizate în siguranță în Cloud (`app/database.py` + `static/firebase_cloud.js`):

- **Local:** bază de date **SQLite (WAL mode)** pentru viteză instantă offline (istoric conversii, realizări, preset-uri FX, statistici Spotify, rapoarte săptămânale & arhive Wrapped).
- **Cloud (opțional, Firebase Auth + Firestore):** autentificare cu **Google** (prin browser-ul nativ al sistemului cu punte automată către aplicația desktop), **Email & Parolă** sau **Mod Vizitator**.
- Sincronizare automată chiar în timpul **Boot Splash-ului** la pornire, plus export/import și restaurare din Cloud Vault.

### Command Palette (`Ctrl+K`) & Setări Avansate

- **Quick Search (`Ctrl + K`):** salt instant între secțiuni, piese, playlist-uri și acțiuni fără să ridici mâinile de pe tastatură.
- **Setări Avansate (`#settingsModal`):**
  - **Organizare Subfoldere:** *Flat*, *Albume / Playlist-uri*, *Per Artist*, *Artist / Album / Melodie*.
  - **Șabloane Nume Fișier:** `Artist - Titlu`, `01. Artist - Titlu`, `Doar Titlu`.
  - **Viteză Descărcare Playlist:** `2` (Standard), `3` (Rapid) sau `4` (Turbo) piese în paralel.
  - **Cookies & Platforme Restricționate:** conectare Instagram, import `cookies.txt` sau citire cookies din *Firefox, Edge, Chrome, Brave, Opera*.
  - **Opțiuni Automate:** *Sync Playlist*, generare `.m3u8`, salvare `.lrc` separat, *Spotify Autoplay*, *Sesiune Privată Firebase Social* și verificare/descărcare manuală actualizări.

### Web Studio Mode (GitHub Pages + Bridge Desktop)

Varianta web de pe [**mariusinfo.github.io/aura-music**](https://mariusinfo.github.io/aura-music/) (`static/web_engine.js`) funcționează direct în browser fără instalare (Music Player local, Studio DSP live cu export MP3/WAV, Karaoke & Preview), iar atunci când detectează `Aura Music.exe` pornit pe PC, activează automat **Desktop Bridge** pentru descărcări integrale, FLAC 24-bit și AI Stems pe GPU.

---

## Scurtături de Tastatură

| Scurtătură | Acțiune |
| :--- | :--- |
| `Ctrl + K` | Deschide **Quick Search / Command Palette** |
| `Ctrl + B` | Restrânge / Extinde bara laterală (Sidebar) |
| `Shift + F` | Deschide / Închide **Full-Screen Cinema Now Playing** |
| `F11` | Comută fereastra aplicației în modul Fullscreen |
| `M` | Mute / Unmute rapid |
| `Space` | Play / Pauză (în Full-Screen Now Playing) |
| `←` / `→` | Salt înapoi / înainte în piesă (în Full-Screen Now Playing) |
| `F` | Schimbă modul vizual (`Aurora / Waves / Vinyl / Neon / Minimal`) în Full-Screen |
| `Alt + ←` / `Alt + →` | Navigare **Înapoi / Înainte** în istoricul Spotify Live (și butoanele laterale mouse) |
| `Ctrl + A` / `Ctrl+Click` / `Shift+Click` | Multi-selecție piese în tabelele Spotify Live |
| `Scroll` pe bara de volum | Reglaj fin volum (`Shift + Scroll` pentru precizie maximă; peste 100% activează **Boost +12 dB**) |
| `Dublu-click` pe procent volum | Salt rapid între `100%` și `50%` |
| `Esc` | Închide modalul activ, Full-Screen sau anulează selecția |

---

## Arhitectura Tehnică & Structura Proiectului

```text
aura-music/
├── app/                              # Backend Python 3.12 (FastAPI + pywebview + Win32)
│   ├── desktop_app.py                # Lansator desktop WinForms/WebView2, Single-Instance Mutex & --self-test
│   ├── boot_splash.py                # Boot Splash Win32 nativ supersampled 2x (stil Fortnite / EAC)
│   ├── window_chrome.py              # Fereastră frameless Windows 11, DWM dark mode & Snap Layouts
│   ├── taskbar_media.py              # Butoane media native în Taskbar Thumbnail Preview
│   ├── webview_memory.py             # Monitor RAM live & optimizator Eco RAM pentru WebView2
│   ├── server.py                     # API FastAPI principal (120+ rute REST & WebSockets /ws, /ws/spectrum)
│   ├── converter_engine.py           # Motor descărcare & conversie paralelă (yt-dlp + FFmpeg + Deno)
│   ├── metadata_engine.py            # Rezolvare metadate, Artwork HD, versuri .lrc & tag-uri ID3/FLAC/MP4
│   ├── audio_fx.py                   # Pipeline DSP FFmpeg (Reverb IR 2.6s, Lo-Fi Vinyl 6s, 8D, EQ 5 benzi)
│   ├── stem_engine.py                # Separare AI UVR5 MDX-Net ONNX accelerată pe GPU DirectML
│   ├── dj_engine.py                  # Analiză BPM / Camelot Key & ordonare armonică AI DJ Mix
│   ├── explore_engine.py             # 16 clasamente live Spotify & YouTube cu cache automat
│   ├── spotify_oauth.py              # Client Spotify API OAuth PKCE, discografii, playlist CRUD & cache boot
│   ├── spotify_parity_api.py         # Router REST dedicat Spotify Parity (Home, Artist, Album, What's New, Radio)
│   ├── librespot_engine.py           # Motor Aura Lossless 24-bit (Spotify Soloist) cu Win32 Job Object
│   ├── spotify_stats_engine.py       # Motor statistici săptămânale & arhive Spotify Wrapped
│   ├── mini_player_window.py         # Fereastră desktop flotantă Always-On-Top Mini-Player
│   ├── wasapi_spectrum.py            # Captură spectru audio nativă Windows WASAPI Loopback
│   ├── achievements_engine.py        # Sistem 183 Realizări, XP, 10 Ranguri, 12 Teme, 16 Insigne & Daily Quests
│   ├── database.py                   # Bază de date SQLite (WAL) pentru persistență hibridă locală
│   ├── updater.py                    # Verificare GitHub Releases & descărcare interactivă în Windows Downloads
│   ├── paths.py & version.py         # Căi portabile/frozen & versionare centralizată (v2.5.0)
│
├── static/                           # Frontend Vanilla HTML5 / CSS3 / ES Modules + Web Audio API
│   ├── index.html & styles.css       # Interfața principală 3D Obsidian/Emerald + 9 view-uri & modale
│   ├── app.js                        # Controler principal UI, Convertor, Player, FX Studio, Stems & Volum Boost
│   ├── spotify_live.js               # Client Spotify Live complet (Home, Artist, Album, What's New, CRUD)
│   ├── spotify_parity.css            # Stiluri Spotify Parity, panouri Social/Jam & custom scrollbars
│   ├── spotify_context_menu.js       # Meniu contextual Pro click-dreapta
│   ├── spotify_lyrics_view.js        # Versuri sincronizate Karaoke & panou Acum Redă
│   ├── spotify_miniplayer.js         # Controler Mini-Player + miniplayer.html
│   ├── audio_pro_engine.js           # Dual-Deck Crossfade (0–12s), Gapless, Normalizare & EQ 10 benzi
│   ├── fullscreen_now.js & .css      # Full-Screen Cinema Now Playing (5 vizualizatoare + WASAPI)
│   ├── firebase_config.js            # Configurare proiect Firebase (Firestore + Realtime Database)
│   ├── firebase_cloud.js             # Sincronizare Aura Cloud (Google/Email Auth + Vault Firestore)
│   ├── firebase_social_service.js    # Serviciu Prieteni, Prezență Live (onDisconnect) & Sesiuni Jam în Cloud
│   ├── spotify_jam.js                # Interfață și sincronizare player pentru Jam & Friend Activity
│   ├── achievements.js               # UI Centru Realizări, animații deblocare trofee & teme dinamice
│   ├── spotify_wrapped.js & wrapped/ # Experiență Wrapped Story (7 capitole, 5 teme, narratori, share export)
│   ├── web_engine.js                 # Motor standalone Web Studio (GitHub Pages + Bridge Desktop)
│   └── google-auth.html              # Punte nativă autentificare Google Sign-In pentru desktop
│
├── .github/workflows/
│   ├── release-windows.yml           # CI/CD Windows: PyInstaller + Self-Test + Inno Setup + GitHub Releases
│   └── pages.yml                     # CI/CD Deploy automat Web Studio pe GitHub Pages
├── installer.iss                     # Script compilare Inno Setup (`Aura-Music-Pro-Setup.exe`)
├── firebase-rules-social.txt         # Reguli de securitate Firestore & Realtime Database pentru Jam/Friends
├── firestore.rules                   # Reguli Firestore pentru Aura Cloud Vault
└── requirements.txt                  # Dependențe Python 3.12
```

---

## Rulare din Codul Sursă & Build (Dezvoltatori)

### Cerințe
- **Windows 10 / 11 (64-bit)** (Edge WebView2 este preinstalat)
- **Python 3.12+**
- **FFmpeg / FFprobe** în `.runtime/bin/` (pentru conversii, DSP și AI Stems)

### Pornire locală
```bash
pip install -r requirements.txt
pip install "yt-dlp[default]"
python -m app.desktop_app
```

### Self-Test automat (verificare backend & dependențe)
```bash
python -m app.desktop_app --self-test
```

### Build automat Windows Installer & Release prin GitHub Actions
Orice tag `v*` (de exemplu `v2.5.0`) împins pe GitHub declanșează automat workflow-ul [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml), care:
1. Instalează Python 3.12, dependențele și descarcă **FFmpeg**, **FFprobe** și **Deno**.
2. Compilează `Aura Music.exe` cu **PyInstaller** și execută `--self-test`.
3. Generează **`Aura-Music-Pro-Setup.exe`** (Inno Setup) și **`Aura-Music-Pro-Portable-Win64.zip`**.
4. Publică automat ambele arhive în **GitHub Releases**.

### Configurare Firebase Social (opțional pentru fork-uri proprii)
Dacă îți găzduiești propriul proiect Firebase (Spark Plan gratuit), configurează cheile web în `static/firebase_config.js` (inclusiv `databaseURL` pentru Realtime Database) și publică regulile din `firebase-rules-social.txt` în Firebase Console → **Firestore Rules** și **Realtime Database Rules**.
