from __future__ import annotations

import array
import json
import math
import os
import random
import subprocess
import uuid
import wave
from pathlib import Path
from typing import Any, Optional

from mutagen import File as MutagenFile
from mutagen.flac import FLAC
from mutagen.id3 import ID3
from mutagen.mp4 import MP4

from .database import aura_db
from .metadata_engine import embed_rich_metadata
from .paths import BIN_DIR, ROOT_DIR, RUNTIME_DIR

FFMPEG_EXE = BIN_DIR / "ffmpeg.exe"
FFPROBE_EXE = BIN_DIR / "ffprobe.exe"
IR_WAV_PATH = RUNTIME_DIR / "studio_hall_ir.wav"
VINYL_WAV_PATH = RUNTIME_DIR / "lofi_vinyl_loop.wav"
CUSTOM_PRESETS_FILE = RUNTIME_DIR / "fx_presets.json"

EQ_FREQS = (60, 250, 1000, 4000, 12000)


def ensure_reverb_ir() -> Path:
    """
    Generates a lush, warm 48kHz stereo concert-hall Impulse Response (.wav)
    with 18ms vocal pre-delay, early reflections, and progressive high-frequency damping.
    Used identically by both FFmpeg `afir` and Web Audio `ConvolverNode`.
    """
    if IR_WAV_PATH.exists() and IR_WAV_PATH.stat().st_size > 40000:
        return IR_WAV_PATH

    IR_WAV_PATH.parent.mkdir(parents=True, exist_ok=True)
    sr = 48000
    duration = 2.6
    n_samples = int(sr * duration)
    pre_delay = int(0.018 * sr)

    rng = random.Random(42)
    buf = array.array("h", [0] * (n_samples * 2))

    lp_l = 0.0
    lp_r = 0.0

    early = [
        (0.021, 0.52, 0.36),
        (0.034, 0.34, 0.50),
        (0.049, 0.42, 0.29),
        (0.067, 0.25, 0.41),
        (0.086, 0.30, 0.26),
    ]
    early_map = {int(t * sr): (gl, gr) for t, gl, gr in early}

    for i in range(pre_delay, n_samples):
        t = (i - pre_delay) / sr
        bloom = min(1.0, (i - pre_delay) / (0.025 * sr))
        env = bloom * (0.68 * math.exp(-t * 2.35) + 0.32 * math.exp(-t * 1.15))

        alpha = max(0.14, 0.62 * math.exp(-t * 0.65))
        nl = rng.uniform(-1.0, 1.0)
        nr = rng.uniform(-1.0, 1.0)
        lp_l = lp_l + alpha * (nl - lp_l)
        lp_r = lp_r + alpha * (nr - lp_r)

        sl = lp_l * env * 0.42
        sr_val = lp_r * env * 0.42

        if i in early_map:
            gl, gr = early_map[i]
            sl += gl
            sr_val += gr

        buf[i * 2] = max(-32767, min(32767, int(sl * 32767)))
        buf[i * 2 + 1] = max(-32767, min(32767, int(sr_val * 32767)))

    with wave.open(str(IR_WAV_PATH), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(buf.tobytes())

    return IR_WAV_PATH


def ensure_vinyl_loop() -> Path:
    """
    Generates a seamless 6.0s 48kHz stereo Lo-Fi Vinyl Crackle & Warm Analog Dust loop (.wav).
    Shared between WebAudio live preview and FFmpeg `-stream_loop -1` export.
    """
    if VINYL_WAV_PATH.exists() and VINYL_WAV_PATH.stat().st_size > 100000:
        return VINYL_WAV_PATH

    VINYL_WAV_PATH.parent.mkdir(parents=True, exist_ok=True)
    sr = 48000
    duration = 6.0
    n_samples = int(sr * duration)
    fade_len = int(0.08 * sr)

    rng = random.Random(108)
    buf = array.array("h", [0] * (n_samples * 2))

    # Warm analog tape floor + micro-dust + occasional soft vinyl crackles
    lp_l = 0.0
    lp_r = 0.0
    hp_prev_l = 0.0
    hp_prev_r = 0.0

    pop_decay_l = 0.0
    pop_decay_r = 0.0

    for i in range(n_samples):
        # Soft warm pink-ish hiss
        wl = rng.uniform(-1.0, 1.0) * 0.035
        wr = rng.uniform(-1.0, 1.0) * 0.035
        lp_l += 0.18 * (wl - lp_l)
        lp_r += 0.18 * (wr - lp_r)

        # Occasional gentle vinyl dust ticks & pops
        r_roll = rng.random()
        if r_roll < 0.00045:
            amp = rng.uniform(0.18, 0.58) * (1 if rng.random() > 0.5 else -1)
            pan = rng.uniform(0.25, 0.85)
            pop_decay_l += amp * pan
            pop_decay_r += amp * (1.0 - pan)
        elif r_roll < 0.0032:
            micro = rng.uniform(0.04, 0.14) * (1 if rng.random() > 0.5 else -1)
            if rng.random() > 0.5:
                pop_decay_l += micro
            else:
                pop_decay_r += micro

        pop_decay_l *= 0.86
        pop_decay_r *= 0.86

        # Highpass gentle dc/rumble removal on clicks
        raw_l = lp_l + pop_decay_l
        raw_r = lp_r + pop_decay_r
        out_l = raw_l - hp_prev_l * 0.35
        out_r = raw_r - hp_prev_r * 0.35
        hp_prev_l = raw_l
        hp_prev_r = raw_r

        # Seamless loop crossfade envelope at edges
        env = 1.0
        if i < fade_len:
            env = i / fade_len
        elif i > n_samples - fade_len:
            env = (n_samples - i) / fade_len

        buf[i * 2] = max(-32767, min(32767, int(out_l * env * 32767)))
        buf[i * 2 + 1] = max(-32767, min(32767, int(out_r * env * 32767)))

    with wave.open(str(VINYL_WAV_PATH), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(buf.tobytes())

    return VINYL_WAV_PATH


def normalize_fx_params(fx: Optional[dict[str, Any]]) -> dict[str, Any]:
    default_eq = [0.0, 0.0, 0.0, 0.0, 0.0]
    if not fx:
        return {
            "enabled": False,
            "preset": "none",
            "speed": 1.0,
            "reverb": 0.0,
            "pitch_enabled": False,
            "pitch_semitones": 0.0,
            "bass_boost": 0.0,
            "pan_8d": 0.0,
            "pan_8d_speed": 0.14,
            "muffled": 0.0,
            "vinyl_crackle": 0.0,
            "eq_bands": default_eq,
            "loudnorm": False,
            "volume": 100.0,
        }

    speed = max(0.5, min(2.0, float(fx.get("speed", 1.0))))
    reverb = max(0.0, min(100.0, float(fx.get("reverb", 0.0))))
    pitch_enabled = bool(fx.get("pitch_enabled", False))
    pitch_semitones = max(-12.0, min(12.0, float(fx.get("pitch_semitones", 0.0))))
    bass_boost = max(0.0, min(100.0, float(fx.get("bass_boost", 0.0))))
    pan_8d = max(0.0, min(100.0, float(fx.get("pan_8d", 0.0))))
    pan_8d_speed = max(0.04, min(1.0, float(fx.get("pan_8d_speed", 0.14))))
    muffled = max(0.0, min(100.0, float(fx.get("muffled", 0.0))))
    vinyl_crackle = max(0.0, min(100.0, float(fx.get("vinyl_crackle", 0.0))))
    loudnorm = bool(fx.get("loudnorm", False))
    volume = max(0.0, min(200.0, float(fx.get("volume", 100.0))))

    raw_eq = fx.get("eq_bands")
    if isinstance(raw_eq, list) and len(raw_eq) >= 5:
        eq_bands = [round(max(-12.0, min(12.0, float(x or 0.0))), 1) for x in raw_eq[:5]]
    else:
        eq_bands = default_eq

    has_eq = any(abs(g) >= 0.2 for g in eq_bands)

    is_active = bool(fx.get("enabled", True)) and (
        abs(speed - 1.0) >= 0.01
        or reverb >= 0.5
        or (pitch_enabled and abs(pitch_semitones) >= 0.05)
        or bass_boost >= 0.5
        or pan_8d >= 1.0
        or muffled >= 1.0
        or vinyl_crackle >= 1.0
        or has_eq
        or loudnorm
        or abs(volume - 100.0) >= 1.0
    )

    return {
        "enabled": is_active,
        "preset": str(fx.get("preset") or "custom"),
        "speed": round(speed, 3),
        "reverb": round(reverb, 1),
        "pitch_enabled": pitch_enabled,
        "pitch_semitones": round(pitch_semitones, 2),
        "bass_boost": round(bass_boost, 1),
        "pan_8d": round(pan_8d, 1),
        "pan_8d_speed": round(pan_8d_speed, 3),
        "muffled": round(muffled, 1),
        "vinyl_crackle": round(vinyl_crackle, 1),
        "eq_bands": eq_bands,
        "loudnorm": loudnorm,
        "volume": round(volume, 1),
    }


def describe_fx_suffix(fx: dict[str, Any]) -> str:
    p = (fx.get("preset") or "").lower()
    preset_labels = {
        "slowed_reverb": "Slowed + Reverb",
        "super_slowed": "Super Slowed + Reverb",
        "nightcore": "Nightcore",
        "bass_boost": "Bass Boosted",
        "cathedral": "Dreamy Reverb",
        "audio_8d": "8D Audio",
        "underwater": "Underwater Muffled",
        "lofi_vinyl": "Lo-Fi Vinyl",
        "vocal_clarity": "Vocal Clarity",
    }
    if p in preset_labels:
        return preset_labels[p]

    parts = []
    if fx.get("speed", 1.0) < 0.98:
        parts.append("Slowed")
    elif fx.get("speed", 1.0) > 1.02:
        parts.append(f"{fx['speed']:.2f}x")
    if fx.get("pan_8d", 0.0) >= 10:
        parts.append("8D")
    if fx.get("muffled", 0.0) >= 15:
        parts.append("Underwater")
    if fx.get("vinyl_crackle", 0.0) >= 12:
        parts.append("Lo-Fi")
    if fx.get("reverb", 0.0) >= 8:
        parts.append("Reverb")
    if fx.get("bass_boost", 0.0) >= 15:
        parts.append("Bass")
    if fx.get("pitch_enabled") and abs(fx.get("pitch_semitones", 0.0)) >= 0.5:
        sign = "+" if fx["pitch_semitones"] > 0 else ""
        parts.append(f"Pitch {sign}{fx['pitch_semitones']:g}")
    if any(abs(g) >= 0.5 for g in (fx.get("eq_bands") or [])):
        parts.append("EQ")
    if fx.get("loudnorm") and not parts:
        return "Normalized"
    return " + ".join(parts) if parts else "FX"


def muffled_pct_to_hz(muffled_pct: float) -> float:
    """Maps 0..100% muffled slider to exponential Low-Pass cutoff 18000 Hz -> 260 Hz."""
    pct = max(0.0, min(100.0, muffled_pct))
    return 18000.0 * ((260.0 / 18000.0) ** (pct / 100.0))


def build_ffmpeg_fx_args(
    fx: dict[str, Any],
    target_sr: int = 48000,
    channels: int = 2,
) -> tuple[list[str], list[str]]:
    """
    Returns (extra_input_args, filter_complex_and_map_args) for FFmpeg.
    Assumes primary audio input is `0:a`.
    """
    fx = normalize_fx_params({**fx, "enabled": True})
    speed = fx["speed"]
    reverb = fx["reverb"]
    pitch_on = fx["pitch_enabled"]
    semitones = fx["pitch_semitones"]
    bass_pct = fx["bass_boost"]
    pan_8d = fx["pan_8d"]
    pan_8d_speed = fx["pan_8d_speed"]
    muffled = fx["muffled"]
    vinyl_pct = fx["vinyl_crackle"]
    eq_bands = fx["eq_bands"]
    loudnorm = fx["loudnorm"]
    vol_pct = fx["volume"]

    # Force stereo output whenever spatial 8D or Reverb is used
    out_layout = "mono" if (channels == 1 and pan_8d < 1.0 and reverb < 0.5) else "stereo"

    chain: list[str] = [f"aresample={target_sr}"]

    # 1. Speed & Pitch
    if pitch_on:
        pitch_ratio = 2.0 ** (semitones / 12.0)
        if abs(speed - 1.0) >= 0.01 or abs(semitones) >= 0.05:
            chain.append(f"rubberband=tempo={speed:.5f}:pitch={pitch_ratio:.5f}")
    else:
        if abs(speed - 1.0) >= 0.01:
            shifted_sr = max(8000, min(192000, int(round(target_sr * speed))))
            chain.append(f"asetrate={shifted_sr}")
            chain.append(f"aresample={target_sr}")

    # 2. 5-Band Parametric/Graphic Equalizer (60Hz, 250Hz, 1kHz, 4kHz, 12kHz)
    for freq, gain in zip(EQ_FREQS, eq_bands):
        if abs(gain) >= 0.2:
            chain.append(f"equalizer=f={freq}:t=q:w=1.1:g={gain:.2f}")

    # 3. Warm Studio Sub-Bass Shelf (0..100% -> 0..+14 dB at 85 Hz)
    if bass_pct >= 0.5:
        gain_db = (bass_pct / 100.0) * 14.0
        chain.append(f"bass=g={gain_db:.2f}:f=85:w=0.6")

    # 4. Underwater / Muffled Resonant Low-Pass Filter
    if muffled >= 1.0:
        cutoff_hz = muffled_pct_to_hz(muffled)
        chain.append(f"lowpass=f={cutoff_hz:.1f}:p=2")

    # 5. 8D Binaural Auto-Panning (`apulsator` requires stereo channel layout)
    if pan_8d >= 1.0:
        chain.append(f"aformat=sample_rates={target_sr}:channel_layouts=stereo")
        amt = max(0.05, min(1.0, pan_8d / 100.0))
        chain.append(f"apulsator=mode=sine:hz={pan_8d_speed:.3f}:amount={amt:.3f}:offset_r=0.5")

    # 6. Track Volume
    if abs(vol_pct - 100.0) >= 0.5:
        vol_lin = max(0.01, vol_pct / 100.0)
        chain.append(f"volume={vol_lin:.3f}")

    chain.append(f"aformat=sample_rates={target_sr}:channel_layouts={out_layout}")
    pre_chain = ",".join(chain)

    extra_inputs: list[str] = []
    fc_parts: list[str] = []
    next_idx = 1

    fc_parts.append(f"[0:a]{pre_chain}[stage_pre]")
    cur_label = "stage_pre"

    # 7. Lush Stereo Convolution Reverb (afir)
    if reverb >= 0.5:
        ir_path = ensure_reverb_ir()
        ir_idx = next_idx
        next_idx += 1
        extra_inputs += ["-i", str(ir_path)]
        wet_gain = (reverb / 100.0) * 0.72
        dry_gain = 1.0 - (reverb / 100.0) * 0.26
        fc_parts.append(f"[{cur_label}]asplit=2[dry_in][wet_in]")
        fc_parts.append(
            f"[wet_in][{ir_idx}:a]afir=dry=10:wet=10,highpass=f=130,lowpass=f=6800,volume={wet_gain:.3f}[wet_out]"
        )
        fc_parts.append(f"[dry_in]volume={dry_gain:.3f}[dry_out]")
        fc_parts.append(
            "[dry_out][wet_out]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[stage_rev]"
        )
        cur_label = "stage_rev"

    # 8. Lo-Fi Vinyl Crackle & Analog Dust Loop
    if vinyl_pct >= 1.0:
        vinyl_path = ensure_vinyl_loop()
        v_idx = next_idx
        next_idx += 1
        extra_inputs += ["-stream_loop", "-1", "-i", str(vinyl_path)]
        v_gain = (vinyl_pct / 100.0) * 0.55
        fc_parts.append(
            f"[{v_idx}:a]aresample={target_sr},aformat=sample_rates={target_sr}:channel_layouts={out_layout},volume={v_gain:.4f}[vin_bed]"
        )
        fc_parts.append(
            f"[{cur_label}][vin_bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[stage_vin]"
        )
        cur_label = "stage_vin"

    # 9. Optional EBU R128 Loudness Normalization + Lookahead Anti-Clip Limiter
    post_filters = []
    if loudnorm:
        post_filters.append("loudnorm=I=-14:TP=-1.0:LRA=11")
    post_filters.append("alimiter=limit=0.96:level=disabled")
    fc_parts.append(f"[{cur_label}]{','.join(post_filters)}[outa]")

    return extra_inputs, ["-filter_complex", ";".join(fc_parts), "-map", "[outa]"]


def load_custom_fx_presets() -> list[dict[str, Any]]:
    try:
        aura_db.migrate_legacy_json_if_needed()
        db_items = aura_db.load_fx_presets()
        if db_items:
            return db_items
    except Exception:
        pass
    if CUSTOM_PRESETS_FILE.exists():
        try:
            items = json.loads(CUSTOM_PRESETS_FILE.read_text(encoding="utf-8"))
            if isinstance(items, list):
                return items
        except Exception:
            pass
    return []


def save_custom_fx_preset(name: str, fx_raw: dict[str, Any]) -> list[dict[str, Any]]:
    clean_name = (name or "").strip()[:40] or "Preset Custom"
    presets = load_custom_fx_presets()
    norm = normalize_fx_params({**fx_raw, "enabled": True})
    preset_id = f"user_{uuid.uuid4().hex[:8]}"
    norm["preset"] = preset_id

    # Replace if same name exists
    presets = [p for p in presets if p.get("name", "").lower() != clean_name.lower()]
    presets.append({"id": preset_id, "name": clean_name, "fx": norm})
    try:
        aura_db.save_fx_presets(presets)
    except Exception:
        pass
    return presets


def delete_custom_fx_preset(preset_id: str) -> list[dict[str, Any]]:
    presets = [p for p in load_custom_fx_presets() if p.get("id") != preset_id]
    try:
        aura_db.save_fx_presets(presets)
    except Exception:
        pass
    return presets


def extract_existing_metadata_and_cover(src_path: Path) -> tuple[dict[str, Any], Optional[bytes]]:
    meta: dict[str, Any] = {
        "title": src_path.stem,
        "artist": "",
        "album": "",
        "year": "",
        "genre": "",
        "lyrics_plain": "",
        "lyrics_synced": "",
        "sample_rate": 0,
        "bit_depth": 0,
        "bitrate_kbps": 0,
    }
    cover_bytes: Optional[bytes] = None
    ext = src_path.suffix.lower()

    try:
        if ext == ".mp3":
            tags = ID3(str(src_path))
            if tags.get("TIT2"):
                meta["title"] = str(tags["TIT2"])
            if tags.get("TPE1"):
                meta["artist"] = str(tags["TPE1"])
            if tags.get("TALB"):
                meta["album"] = str(tags["TALB"])
            if tags.get("TDRC"):
                meta["year"] = str(tags["TDRC"])[:4]
            if tags.get("TCON"):
                meta["genre"] = str(tags["TCON"])
            uslts = tags.getall("USLT")
            if uslts:
                lyr = str(uslts[0].text or "")
                if re.search(r"\[\d{1,2}:\d{2}", lyr):
                    meta["lyrics_synced"] = lyr
                else:
                    meta["lyrics_plain"] = lyr
            apics = tags.getall("APIC")
            if apics:
                cover_bytes = apics[0].data
            try:
                mf_mp3 = MutagenFile(str(src_path))
                if mf_mp3 and mf_mp3.info:
                    meta["sample_rate"] = int(getattr(mf_mp3.info, "sample_rate", 0) or 0)
                    meta["bitrate_kbps"] = int(round((getattr(mf_mp3.info, "bitrate", 0) or 0) / 1000))
            except Exception:
                pass
        elif ext in (".m4a", ".mp4"):
            mp4 = MP4(str(src_path))
            if mp4.info:
                meta["sample_rate"] = int(getattr(mp4.info, "sample_rate", 0) or 0)
                meta["bit_depth"] = int(getattr(mp4.info, "bits_per_sample", 0) or 0)
                meta["bitrate_kbps"] = int(round((getattr(mp4.info, "bitrate", 0) or 0) / 1000))
            if mp4.tags:
                meta["title"] = (mp4.tags.get("\xa9nam") or [src_path.stem])[0]
                meta["artist"] = (mp4.tags.get("\xa9ART") or [""])[0]
                meta["album"] = (mp4.tags.get("\xa9alb") or [""])[0]
                meta["year"] = str((mp4.tags.get("\xa9day") or [""])[0])[:4]
                meta["genre"] = (mp4.tags.get("\xa9gen") or [""])[0]
                lyr = (mp4.tags.get("\xa9lyr") or [""])[0]
                if lyr:
                    if re.search(r"\[\d{1,2}:\d{2}", str(lyr)):
                        meta["lyrics_synced"] = lyr
                    else:
                        meta["lyrics_plain"] = lyr
                covr = mp4.tags.get("covr")
                if covr:
                    cover_bytes = bytes(covr[0])
        elif ext == ".flac":
            fl = FLAC(str(src_path))
            if fl.info:
                meta["sample_rate"] = int(getattr(fl.info, "sample_rate", 0) or 0)
                meta["bit_depth"] = int(getattr(fl.info, "bits_per_sample", 0) or 0)
                meta["bitrate_kbps"] = int(round((getattr(fl.info, "bitrate", 0) or 0) / 1000))
            meta["title"] = (fl.get("TITLE") or [src_path.stem])[0]
            meta["artist"] = (fl.get("ARTIST") or [""])[0]
            meta["album"] = (fl.get("ALBUM") or [""])[0]
            meta["year"] = str((fl.get("DATE") or [""])[0])[:4]
            meta["genre"] = (fl.get("GENRE") or [""])[0]
            lyr = (fl.get("LYRICS") or [""])[0]
            if lyr:
                if re.search(r"\[\d{1,2}:\d{2}", str(lyr)):
                    meta["lyrics_synced"] = lyr
                else:
                    meta["lyrics_plain"] = lyr
            if fl.pictures:
                cover_bytes = fl.pictures[0].data
        else:
            mf = MutagenFile(str(src_path), easy=True)
            if mf:
                if getattr(mf, "info", None):
                    meta["sample_rate"] = int(getattr(mf.info, "sample_rate", 0) or 0)
                    meta["bit_depth"] = int(getattr(mf.info, "bits_per_sample", 0) or 0)
                    meta["bitrate_kbps"] = int(round((getattr(mf.info, "bitrate", 0) or 0) / 1000))
                meta["title"] = (mf.get("title") or [src_path.stem])[0]
                meta["artist"] = (mf.get("artist") or [""])[0]
                meta["album"] = (mf.get("album") or [""])[0]
    except Exception:
        pass

    # Also check companion .lrc file next to audio file
    lrc_file = src_path.with_suffix(".lrc")
    if lrc_file.exists() and not meta["lyrics_synced"]:
        try:
            meta["lyrics_synced"] = lrc_file.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            pass

    return meta, cover_bytes


def probe_duration(file_path: Path) -> float:
    try:
        mf = MutagenFile(str(file_path))
        if mf and mf.info and getattr(mf.info, "length", 0):
            return float(mf.info.length)
    except Exception:
        pass
    try:
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        pr = subprocess.run(
            [
                str(FFPROBE_EXE),
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            creationflags=creationflags,
            timeout=10,
        )
        return float((pr.stdout or "0").strip() or 0.0)
    except Exception:
        return 0.0


def extract_waveform_peaks(file_path: Path, num_bars: int = 180) -> dict[str, Any]:
    """
    Fast FFmpeg PCM peak extractor: decodes downsampled mono s16le stream in memory
    and computes `num_bars` normalized amplitude bars in ~80-150ms.
    """
    dur = probe_duration(file_path)
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    cmd = [
        str(FFMPEG_EXE),
        "-v",
        "error",
        "-i",
        str(file_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "4000",
        "-f",
        "s16le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, creationflags=creationflags, timeout=25)
    raw = proc.stdout or b""
    total_samples = len(raw) // 2
    if total_samples < num_bars:
        return {"duration": dur, "peaks": [0.25] * num_bars}

    samples = array.array("h")
    samples.frombytes(raw[: total_samples * 2])

    step = max(1, total_samples // num_bars)
    peaks: list[float] = []
    for i in range(num_bars):
        start = i * step
        end = min(total_samples, start + step)
        chunk = samples[start:end]
        if not chunk:
            peaks.append(0.08)
            continue
        pk = max(abs(chunk[0]), abs(max(chunk)), abs(min(chunk))) / 32768.0
        peaks.append(pk)

    max_pk = max(peaks) or 1.0
    norm_peaks = [round(max(0.06, min(1.0, (p / max_pk) ** 0.82)), 3) for p in peaks]
    if not dur:
        dur = total_samples / 4000.0
    return {"duration": round(dur, 2), "peaks": norm_peaks}


def render_local_fx_export(
    input_path: Path,
    output_dir: Path,
    fmt: str,
    quality: str,
    fx_raw: dict[str, Any],
    custom_name: str = "",
) -> dict[str, Any]:
    output_dir.mkdir(parents=True, exist_ok=True)
    fx = normalize_fx_params({**(fx_raw or {}), "enabled": True})

    src_meta, cover_bytes = extract_existing_metadata_and_cover(input_path)
    suffix = describe_fx_suffix(fx)

    if custom_name.strip():
        stem = Path(custom_name.strip()).stem
    else:
        base_stem = input_path.stem
        stem = f"{base_stem} ({suffix})" if suffix.lower() not in base_stem.lower() else base_stem

    stem = "".join(c for c in stem if c not in '<>:"/\\|?*').strip() or "Aura_FX_Export"
    ext = f".{fmt.lower()}"
    out_path = output_dir / f"{stem}{ext}"
    counter = 2
    while out_path.exists():
        out_path = output_dir / f"{stem} ({counter}){ext}"
        counter += 1

    target_sr = 44100 if (fmt in ("flac", "wav") and quality == "16bit") else 48000
    extra_in, filter_args = build_ffmpeg_fx_args(fx, target_sr=target_sr, channels=2)

    cmd = [str(FFMPEG_EXE), "-y", "-i", str(input_path)] + extra_in + filter_args + ["-vn"]

    fmt = fmt.lower()
    qual = str(quality)
    if fmt == "mp3":
        cmd += ["-c:a", "libmp3lame"]
        if qual.upper() == "V0":
            cmd += ["-q:a", "0"]
        else:
            br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "320"
            cmd += ["-b:a", f"{br}k"]
    elif fmt == "m4a":
        br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "256"
        cmd += ["-c:a", "aac", "-b:a", f"{br}k"]
    elif fmt == "opus":
        br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "160"
        cmd += ["-c:a", "libopus", "-b:a", f"{br}k"]
    elif fmt == "ogg":
        br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "192"
        cmd += ["-c:a", "libvorbis", "-b:a", f"{br}k"]
    elif fmt == "flac":
        cmd += ["-c:a", "flac", "-compression_level", "8"]
        cmd += ["-sample_fmt", "s32" if qual == "24bit" else "s16"]
    elif fmt == "wav":
        cmd += ["-c:a", "pcm_s24le" if qual == "24bit" else "pcm_s16le"]

    cmd.append(str(out_path))
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(cmd, capture_output=True, text=True, creationflags=creationflags)
    if proc.returncode != 0 or not out_path.exists():
        raise RuntimeError(f"Eroare procesare FX FFmpeg: {(proc.stderr or '')[-240:]}")

    if suffix and suffix.lower() not in (src_meta.get("title") or "").lower():
        src_meta["title"] = f"{src_meta.get('title') or input_path.stem} ({suffix})"
    try:
        embed_rich_metadata(out_path, src_meta, jpeg_bytes=cover_bytes)
    except Exception:
        pass

    size_mb = round(out_path.stat().st_size / (1024 * 1024), 2)
    return {
        "file_path": str(out_path),
        "file_name": out_path.name,
        "file_size_mb": size_mb,
        "title": src_meta.get("title") or out_path.stem,
        "artist": src_meta.get("artist") or "",
        "format": fmt.upper(),
        "quality": qual,
    }
