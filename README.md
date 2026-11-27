# Aura Studio Pro — Universal Converter, Music Player, Live DSP & AI Stems

**Live Web App (GitHub Pages):** [https://mariusinfo.github.io/aura-studio/](https://mariusinfo.github.io/aura-studio/)

Aura Studio Pro funcționează în **mod hibrid**:
1. **Direct în Browser pe GitHub Pages (`Web Studio Mode`)**:
   - **Music Player complet** cu încărcare de fișiere/foldere locale, Shuffle, Repeat, Visualizer 60fps, Karaoke `.lrc` și **Efecte Live** (*Slowed+Reverb, 8D Audio, Underwater, Lo-Fi Vinyl, Bass Boost, Nightcore, Egalizator 5 benzi*).
   - **Studio Efecte DSP** cu randare rapidă în browser (`OfflineAudioContext` + `lamejs`) și descărcare directă în format **MP3** sau **WAV**.
   - **Căutare Melodii, Artwork HD, Versuri Sincronizate & Preview cu Efecte Live** direct din browser.
   - **Separare Stereo Voce / Instrumental** direct în browser.
2. **Desktop Pro Mode (`Aura Studio.exe` / Python + FastAPI + FFmpeg + GPU DirectML)**:
   - Descărcări complete **YouTube (până la 8K / Lossless FLAC), Spotify, SoundCloud, TikTok, Instagram Reels, Apple Music & Deezer**.
   - Separare neurală **UVR MDX-Net pe GPU** (2 sau 4 canale).
   - Când aplicația desktop este pornită pe PC (`127.0.0.1:8765`), chiar și pagina de pe GitHub Pages se conectează automat la motorul local!

## Rulare Locală (Desktop Backend)

```bash
pip install -r requirements.txt
python -m app.desktop_app
```
