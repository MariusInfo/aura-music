# Aura Music — Convertor Universal 3D, Music Player, Spotify Live, Studio Efecte DSP & AI Stems

Suită audio/video 3D completă pentru **Windows 10 / 11** și **Web**, cu descărcări multi-platformă la calitate maximă (FLAC 24-bit Lossless, MP3 320kbps, Video 4K/8K), Music Player integrat cu Karaoke `.lrc` & DJ Crossfade (BPM / Camelot Key), integrare oficială **Spotify Live**, procesor de efecte în timp real (*Slowed+Reverb, 8D Audio, Underwater, Lo-Fi Vinyl, EQ 5 benzi*) și separare AI Voce / Instrumental pe placa video (**DirectML GPU**).

---

## Descarcă Aura Music pentru Windows (1-Click, fără cunoștințe tehnice)

Nu ai nevoie de Python sau linii de comandă. Alege una dintre opțiunile de mai jos:

| Varianta | Link Direct | Descriere |
| :--- | :--- | :--- |
| **Installer Windows (.exe)** *(Recomandat)* | [**Descarcă `Aura-Music-Pro-Setup.exe`**](https://github.com/MariusInfo/aura-music/releases/latest/download/Aura-Music-Pro-Setup.exe) | Kit clasic de instalare pentru Windows 10/11 (64-bit). Creează scurtătură pe Desktop și în Start Menu, fără să ceară drepturi de Administrator. |
| **Versiune Portabilă (.zip)** | [**Descarcă `Aura-Music-Pro-Portable-Win64.zip`**](https://github.com/MariusInfo/aura-music/releases/latest/download/Aura-Music-Pro-Portable-Win64.zip) | Fără instalare — dezarhivezi oriunde pe PC și deschizi direct `Aura Music.exe`. |
| **Web Studio în Browser** | [**Deschide `mariusinfo.github.io/aura-music`**](https://mariusinfo.github.io/aura-music/) | Rulează direct în browser (Music Player local, Studio Efecte DSP, Căutare, Karaoke & Preview cu Efecte). Se conectează automat la aplicația `.exe` când aceasta este deschisă pe PC! |

> **Notă la prima deschidere pe Windows (SmartScreen):** Deoarece aplicația este gratuită / open-source fără certificat comercial Microsoft, dacă apare fereastra albastră *„Windows protected your PC”*, apasă pe **More info** (*Mai multe informații*) și apoi pe **Run anyway** (*Executare oricum*).

---

## Ce oferă Aura Music v2.0?

### 1. Aplicația Desktop Windows (`Aura Music.exe`) — Putere Maximă & Interfață 3D
- **Descărcare integrală la calitate maximă** de pe **YouTube (până la 4K/8K & FLAC 24-bit), Spotify, SoundCloud, TikTok, Instagram Reels, Apple Music, Deezer și Bandcamp**.
- **Spotify Live Oficial (OAuth PKCE + Web Playback SDK)**: ascultă direct din contul tău Spotify, vezi versuri sincronizate Karaoke, ordonează armonic cu **DJ Mix (BPM + Camelot Key)** și trimite piese sau playlist-uri în Convertor cu 1 click.
- **Metadate Complete & Artwork HD**: copertă 1000×1000, artist, album, an, gen, BPM, ISRC și versuri sincronizate `.lrc` încorporate direct în fișier.
- **Separare AI pe Placa Video (UVR MDX-Net GPU DirectML)**: extrage *Voce + Instrumental* sau 4 canale (*Vocals, Drums, Bass, Other*) la calitate de studio.
- **Interfață Spatial 3D cu Animații & Stickere**: carduri 3D cu iluminare reactivă la cursor, insigne 3D pe formate/tab-uri, stickere glossy animate și mod **Eco RAM** pentru consum minim de memorie.
- **Auto-Update 1-Click Integrat**: aplicația verifică automat versiunile noi de pe GitHub Releases și se actualizează singură printr-un singur click.

### 2. Versiunea Web pe GitHub Pages (`Web Studio Mode`)
- **Music Player complet** pentru melodii și foldere din PC, cu Visualizer 60fps, Karaoke `.lrc` și efecte live.
- **Studio Efecte DSP în Browser**: aplică *Slowed + Reverb, 8D Audio, Underwater, Lo-Fi Vinyl, Nightcore, Bass Boost & EQ* pe fișiere audio locale și exportă direct în **MP3 (până la 320kbps)** sau **WAV**.
- **Bridge Automat cu Desktop-ul**: cât timp `Aura Music.exe` este pornit pe PC, pagina web de pe GitHub Pages capătă automat acces la descărcări integrale și AI pe GPU.

---

## Rulare din Codul Sursă (pentru Dezvoltatori)

```bash
pip install -r requirements.txt
python -m app.desktop_app
```
