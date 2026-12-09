from __future__ import annotations

import base64
import gc
import json
import math
import shutil
import subprocess
from pathlib import Path
from typing import Any

import numpy as np

from .paths import BIN_DIR

SPEC_WIDTH = 280
SPEC_HEIGHT = 192
CURVE_POINTS = 128
MIN_DB = -110.0
MAX_DB = 0.0
MAX_SAMPLE_RATE = 192000
LONG_TRACK_THRESHOLD_SEC = 360.0
SEGMENT_LEN_SEC = 30.0
SEGMENT_POSITIONS = (0.20, 0.50, 0.75)

LOSSLESS_CODECS = {
    "flac",
    "alac",
    "wavpack",
    "ape",
    "tta",
    "tak",
    "mlp",
    "truehd",
    "shorten",
    "als",
    "dst",
}

LOSSY_PCM_CODECS = {
    "pcm_mulaw",
    "pcm_alaw",
}


def _resolve_bin(name: str) -> str:
    """Resolve ffmpeg / ffprobe from .runtime/bin/ first, falling back to system PATH."""
    for candidate in (BIN_DIR / f"{name}.exe", BIN_DIR / name):
        if candidate.exists() and candidate.is_file():
            return str(candidate)
    found = shutil.which(name) or shutil.which(f"{name}.exe")
    if found:
        return found
    raise RuntimeError(
        f"Utilitarul '{name}' nu a fost găsit în .runtime/bin/ și nici în PATH-ul sistemului."
    )


def _creation_flags() -> int:
    return int(getattr(subprocess, "CREATE_NO_WINDOW", 0))


def _is_lossless_codec(codec_name: str) -> bool:
    c = (codec_name or "").strip().lower()
    if c in LOSSLESS_CODECS:
        return True
    if c.startswith("pcm_") and c not in LOSSY_PCM_CODECS and "adpcm" not in c:
        return True
    return False


def _infer_declared_bit_depth(stream: dict[str, Any], is_lossless: bool) -> int:
    for key in ("bits_per_raw_sample", "bits_per_sample"):
        raw_val = stream.get(key)
        try:
            v = int(raw_val)
            if v > 0:
                return v
        except (TypeError, ValueError):
            pass

    codec = (stream.get("codec_name") or "").lower()
    if "s32" in codec or "f32" in codec:
        return 32
    if "s24" in codec or "24" in codec:
        return 24
    if "s16" in codec or "16" in codec:
        return 16
    if "f64" in codec:
        return 64
    if "u8" in codec or "s8" in codec:
        return 8

    if not is_lossless:
        return 0

    sfmt = (stream.get("sample_fmt") or "").lower()
    if sfmt in ("s16", "s16p"):
        return 16
    if sfmt in ("s32", "s32p", "flt", "fltp"):
        return 24 if codec == "flac" else 32
    if sfmt in ("dbl", "dblp"):
        return 64
    if sfmt in ("u8", "u8p"):
        return 8
    return 16


def _friendly_container(ext: str, format_name: str, codec_name: str) -> str:
    ext_clean = ext.lstrip(".").upper()
    if ext_clean in ("FLAC", "WAV", "MP3", "M4A", "OGG", "OPUS", "AAC", "AIFF", "AIF", "ALAC", "WV", "APE", "WMA", "MP4", "MKV", "WEBM"):
        return ext_clean
    fmt = (format_name or "").split(",")[0].strip().upper()
    if fmt:
        return fmt
    return (codec_name or "AUDIO").upper()


def _friendly_codec(codec_name: str) -> str:
    c = (codec_name or "").lower()
    mapping = {
        "flac": "FLAC",
        "alac": "ALAC",
        "mp3": "MP3",
        "aac": "AAC",
        "opus": "Opus",
        "vorbis": "Vorbis",
        "wavpack": "WavPack",
        "ape": "Monkey's Audio",
        "pcm_s16le": "PCM 16-bit",
        "pcm_s16be": "PCM 16-bit",
        "pcm_s24le": "PCM 24-bit",
        "pcm_s24be": "PCM 24-bit",
        "pcm_s32le": "PCM 32-bit",
        "pcm_s32be": "PCM 32-bit",
        "pcm_f32le": "PCM 32-bit Float",
        "pcm_f64le": "PCM 64-bit Float",
        "wmav2": "WMA",
        "ac3": "AC-3",
        "eac3": "E-AC-3",
    }
    return mapping.get(c, c.upper() if c else "UNKNOWN")


def _probe_audio_metadata(file_path: Path, ffprobe_bin: str) -> dict[str, Any]:
    if not file_path.exists() or not file_path.is_file():
        raise FileNotFoundError(f"Fișierul audio nu există: {file_path}")
    file_size = file_path.stat().st_size
    if file_size < 64:
        raise ValueError("Fișierul este gol sau corupt.")

    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        str(file_path),
    ]
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        creationflags=_creation_flags(),
        timeout=15,
    )
    if proc.returncode != 0:
        err_tail = (proc.stderr or "").strip()[-240:]
        raise ValueError(f"Fișier audio invalid sau corupt ({err_tail or 'eroare ffprobe'}).")

    try:
        info = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError as exc:
        raise ValueError("Nu s-au putut citi metadatele tehnice (JSON invalid de la ffprobe).") from exc

    streams = info.get("streams") or []
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if not audio_stream:
        raise ValueError("Fișierul nu conține niciun stream audio valid.")

    fmt = info.get("format") or {}
    codec_name = str(audio_stream.get("codec_name") or "").lower()
    codec_long = str(audio_stream.get("codec_long_name") or "")
    is_lossless = _is_lossless_codec(codec_name)

    try:
        sample_rate = int(audio_stream.get("sample_rate") or 0)
    except (TypeError, ValueError):
        sample_rate = 0
    if sample_rate <= 0:
        raise ValueError("Sample rate audio invalid sau nedetectabil.")

    try:
        channels = int(audio_stream.get("channels") or 2)
    except (TypeError, ValueError):
        channels = 2

    duration = 0.0
    for raw_dur in (audio_stream.get("duration"), fmt.get("duration")):
        try:
            d = float(raw_dur)
            if d > 0 and math.isfinite(d):
                duration = d
                break
        except (TypeError, ValueError):
            pass

    bit_rate_bps = 0
    for raw_br in (audio_stream.get("bit_rate"), fmt.get("bit_rate")):
        try:
            b = int(float(raw_br))
            if b > 0:
                bit_rate_bps = b
                break
        except (TypeError, ValueError):
            pass
    if bit_rate_bps <= 0 and duration > 0.05:
        bit_rate_bps = int((file_size * 8) / duration)

    declared_bits = _infer_declared_bit_depth(audio_stream, is_lossless)

    tags = {}
    for src_tags in (fmt.get("tags"), audio_stream.get("tags")):
        if isinstance(src_tags, dict):
            for k, v in src_tags.items():
                tags[str(k).lower()] = str(v)

    return {
        "file_path": str(file_path),
        "file_name": file_path.name,
        "title": tags.get("title") or file_path.stem,
        "artist": tags.get("artist") or tags.get("album_artist") or "",
        "album": tags.get("album") or "",
        "container": _friendly_container(file_path.suffix, str(fmt.get("format_name") or ""), codec_name),
        "format_name": str(fmt.get("format_name") or ""),
        "codec": codec_name,
        "codec_label": _friendly_codec(codec_name),
        "codec_long_name": codec_long,
        "is_lossless_container": is_lossless,
        "sample_rate": sample_rate,
        "channels": channels,
        "channel_layout": str(audio_stream.get("channel_layout") or ("mono" if channels == 1 else "stereo")),
        "duration": round(duration, 2),
        "bit_rate_kbps": int(round(bit_rate_bps / 1000.0)) if bit_rate_bps > 0 else 0,
        "bits_per_sample": declared_bits,
        "sample_fmt": str(audio_stream.get("sample_fmt") or ""),
        "file_size_bytes": file_size,
        "file_size_mb": round(file_size / (1024.0 * 1024.0), 2),
    }


def _decode_pcm_and_bitdepth(
    file_path: Path,
    ffmpeg_bin: str,
    meta: dict[str, Any],
) -> tuple[np.ndarray, int, bool, int, bool]:
    """
    Fast Eco-RAM decoder that minimizes FFmpeg subprocess launches (critical on Windows).
    - Preserves native sample rate (never downsamples; caps only at 192 kHz).
    - For tracks <= 6 min declaring lossless >= 24-bit: decodes ONCE as native-channel s32le,
      checks exact 24-bit vs zero-padded 16-bit occupancy directly in NumPy, and mixes to mono f32.
    - For tracks > 6 min: extracts 3 representative 30s segments (20%, 50%, 75%) in ONE single
      FFmpeg invocation using concat filter.
    Returns: (mono_f32_samples, decode_sr, is_sampled_segments, bit_depth_real, is_zero_padded_24bit)
    """
    native_sr = int(meta["sample_rate"])
    duration = float(meta["duration"])
    channels = max(1, int(meta.get("channels") or 2))
    is_lossless = bool(meta.get("is_lossless_container"))
    declared_bits = int(meta.get("bits_per_sample") or 0)

    decode_sr = min(native_sr, MAX_SAMPLE_RATE)
    sr_args = ["-ar", str(decode_sr)] if native_sr > MAX_SAMPLE_RATE else []
    flags = _creation_flags()

    need_bitdepth_check = is_lossless and declared_bits >= 24
    bit_depth_real = (declared_bits or 16) if is_lossless else 0
    is_zero_padded = False

    def _inspect_s32_slice(ints: np.ndarray) -> tuple[int, bool]:
        if ints.size < 256:
            return declared_bits, False
        # Inspect a middle window (~15s * channels) so silent intros/outros don't skew occupancy
        max_elems = min(ints.size, int(15.0 * decode_sr * channels))
        mid = ints.size // 2
        half = max_elems // 2
        sl = ints[max(0, mid - half) : min(ints.size, mid + half)]
        active = sl[sl != 0]
        if active.size < 256:
            active = ints[ints != 0]
        if active.size < 256:
            return declared_bits, False
        low24_nonzero = float(np.mean((active & 0x0000FF00) != 0))
        low32_nonzero = float(np.mean((active & 0x000000FF) != 0))
        if low24_nonzero < 0.01 and low32_nonzero < 0.01:
            return 16, True
        if declared_bits >= 32 and low32_nonzero >= 0.05:
            return 32, False
        return 24, False

    def _s32_interleaved_to_mono_f32(raw_bytes: bytes) -> tuple[np.ndarray, int, bool]:
        frame_bytes = 4 * channels
        usable = len(raw_bytes) - (len(raw_bytes) % frame_bytes)
        if usable <= 0:
            return np.empty(0, dtype=np.float32), declared_bits, False
        ints = np.frombuffer(raw_bytes, dtype="<i4", count=usable // 4)
        bd_real, zp = _inspect_s32_slice(ints)

        n_frames = (usable // 4) // channels
        mono = np.empty(n_frames, dtype=np.float32)
        scale = np.float32(1.0 / 2147483648.0)
        # Convert in Eco-RAM chunks (~2M frames at a time)
        chunk_frames = 2_000_000
        if channels == 1:
            for f0 in range(0, n_frames, chunk_frames):
                f1 = min(n_frames, f0 + chunk_frames)
                mono[f0:f1] = ints[f0:f1].astype(np.float32) * scale
        else:
            mat = ints.reshape(n_frames, channels)
            inv_ch = np.float32(scale / float(channels))
            for f0 in range(0, n_frames, chunk_frames):
                f1 = min(n_frames, f0 + chunk_frames)
                mono[f0:f1] = np.sum(mat[f0:f1].astype(np.float32), axis=1) * inv_ch
            del mat
        del ints
        return mono, bd_real, zp

    # Case 1: Long track (> 6 min) -> single FFmpeg invocation with 3 x 30s concat segments
    if duration > LONG_TRACK_THRESHOLD_SEC:
        cmd = [ffmpeg_bin, "-v", "error"]
        for frac in SEGMENT_POSITIONS:
            start = max(0.0, min(duration - SEGMENT_LEN_SEC, duration * frac - SEGMENT_LEN_SEC * 0.5))
            cmd += ["-ss", f"{start:.2f}", "-t", f"{SEGMENT_LEN_SEC:.2f}", "-i", str(file_path)]
        cmd += [
            "-filter_complex",
            "[0:a:0][1:a:0][2:a:0]concat=n=3:v=0:a=1[outa]",
            "-map",
            "[outa]",
            "-vn",
        ]
        if need_bitdepth_check and native_sr <= MAX_SAMPLE_RATE:
            cmd += ["-f", "s32le", "pipe:1"]
            proc = subprocess.run(cmd, capture_output=True, creationflags=flags, timeout=45)
            if proc.returncode != 0 and not proc.stdout:
                err_tail = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()[-220:]
                raise ValueError(f"Nu s-a putut decoda stream-ul audio ({err_tail or 'eroare FFmpeg'}).")
            raw = proc.stdout or b""
            samples, bit_depth_real, is_zero_padded = _s32_interleaved_to_mono_f32(raw)
            del raw
        else:
            cmd += sr_args + ["-ac", "1", "-f", "f32le", "pipe:1"]
            proc = subprocess.run(cmd, capture_output=True, creationflags=flags, timeout=45)
            if proc.returncode != 0 and not proc.stdout:
                err_tail = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()[-220:]
                raise ValueError(f"Nu s-a putut decoda stream-ul audio ({err_tail or 'eroare FFmpeg'}).")
            raw = proc.stdout or b""
            usable = len(raw) - (len(raw) % 4)
            samples = np.frombuffer(raw, dtype="<f4", count=usable // 4).copy() if usable > 0 else np.empty(0, dtype=np.float32)
            del raw
            if need_bitdepth_check:
                bit_depth_real, is_zero_padded = _detect_true_bit_depth(file_path, ffmpeg_bin, meta)

        if samples.size == 0:
            raise ValueError("Decodarea audio nu a produs eșantioane valide.")
        return samples, decode_sr, True, bit_depth_real, is_zero_padded

    # Case 2: Standard track (<= 6 min) -> single FFmpeg decode
    if need_bitdepth_check and native_sr <= MAX_SAMPLE_RATE and channels <= 2:
        cmd = [
            ffmpeg_bin,
            "-v",
            "error",
            "-i",
            str(file_path),
            "-vn",
            "-map",
            "0:a:0",
            "-f",
            "s32le",
            "pipe:1",
        ]
        proc = subprocess.run(cmd, capture_output=True, creationflags=flags, timeout=45)
        if proc.returncode != 0 and not proc.stdout:
            err_tail = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()[-220:]
            raise ValueError(f"Nu s-a putut decoda stream-ul audio ({err_tail or 'eroare FFmpeg'}).")
        raw = proc.stdout or b""
        samples, bit_depth_real, is_zero_padded = _s32_interleaved_to_mono_f32(raw)
        del raw
        if samples.size == 0:
            raise ValueError("Decodarea audio nu a produs eșantioane valide.")
        return samples, decode_sr, False, bit_depth_real, is_zero_padded

    # Lossy, 16-bit lossless, multichannel (>2ch), or >192kHz track
    cmd = [
        ffmpeg_bin,
        "-v",
        "error",
        "-i",
        str(file_path),
        "-vn",
        "-map",
        "0:a:0",
        *sr_args,
        "-ac",
        "1",
        "-f",
        "f32le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, creationflags=flags, timeout=45)
    if proc.returncode != 0 and not proc.stdout:
        err_tail = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()[-220:]
        raise ValueError(f"Nu s-a putut decoda stream-ul audio ({err_tail or 'eroare FFmpeg'}).")
    raw = proc.stdout or b""
    usable = len(raw) - (len(raw) % 4)
    if usable <= 0:
        raise ValueError("Decodarea audio nu a produs eșantioane valide.")
    samples = np.frombuffer(raw, dtype="<f4", count=usable // 4).copy()
    del raw
    if need_bitdepth_check:
        bit_depth_real, is_zero_padded = _detect_true_bit_depth(file_path, ffmpeg_bin, meta)
    return samples, decode_sr, False, bit_depth_real, is_zero_padded


def _detect_true_bit_depth(
    file_path: Path,
    ffmpeg_bin: str,
    meta: dict[str, Any],
) -> tuple[int, bool]:
    """
    For lossless files declaring >= 24 bits/sample, inspects a ~15s native-channel s32le slice
    from the middle of the track to verify whether the lower 8 bits of the 24-bit words are
    non-zero (True 24-bit) or identically zero (Zero-Padded 16-bit).
    """
    is_lossless = bool(meta.get("is_lossless_container"))
    declared = int(meta.get("bits_per_sample") or 0)
    if not is_lossless:
        return 0, False
    if declared < 24:
        return declared or 16, False

    dur = float(meta.get("duration") or 0.0)
    slice_len = min(15.0, max(1.0, dur)) if dur > 0 else 15.0
    start_sec = max(0.0, (dur * 0.5) - (slice_len * 0.5)) if dur > slice_len + 2.0 else 0.0

    # Preserve native channel count (no mono downmix!) so integer sample bits stay untouched
    cmd = [ffmpeg_bin, "-v", "error"]
    if start_sec > 0:
        cmd += ["-ss", f"{start_sec:.2f}"]
    cmd += [
        "-i",
        str(file_path),
        "-vn",
        "-map",
        "0:a:0",
        "-t",
        f"{slice_len:.2f}",
        "-f",
        "s32le",
        "pipe:1",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, creationflags=_creation_flags(), timeout=20)
        raw = proc.stdout or b""
        usable = len(raw) - (len(raw) % 4)
        if usable < 1024:
            return declared, False

        ints = np.frombuffer(raw, dtype="<i4", count=usable // 4)
        # Filter out exact silence so silent passages don't bias bit occupancy
        active = ints[ints != 0]
        if active.size < 256:
            return declared, False

        # In FFmpeg s32le output, 24-bit samples are left-aligned into bits 31..8:
        #   - bits 31..16: upper 16 bits (16-bit range)
        #   - bits 15..8 : lower 8 bits of 24-bit precision (0x0000FF00)
        #   - bits  7..0 : lower 8 bits of 32-bit precision (0x000000FF)
        low24_nonzero_ratio = float(np.mean((active & 0x0000FF00) != 0))
        low32_nonzero_ratio = float(np.mean((active & 0x000000FF) != 0))
        del ints, active, raw

        if low24_nonzero_ratio < 0.01 and low32_nonzero_ratio < 0.01:
            return 16, True
        if declared >= 32 and low32_nonzero_ratio >= 0.05:
            return 32, False
        return 24, False
    except Exception:
        return declared, False


def _compute_audiophile_metrics(samples: np.ndarray, sr: int) -> dict[str, float]:
    abs_s = np.abs(samples)
    peak_lin = float(np.max(abs_s)) if abs_s.size > 0 else 0.0
    peak_dbfs = round(max(-120.0, min(0.0, 20.0 * math.log10(peak_lin + 1e-12))), 2)
    clipping_pct = round(float(np.mean(abs_s >= 0.999) * 100.0), 3)

    # Dynamic Range (DR) estimate via block RMS (top 20% active blocks) vs peak
    block_sec = 3.0 if (samples.size / max(1, sr)) >= 12.0 else 1.0
    block_len = max(1024, int(sr * block_sec))
    n_blocks = samples.size // block_len
    if n_blocks >= 2:
        trimmed = samples[: n_blocks * block_len].reshape(n_blocks, block_len)
        block_rms = np.sqrt(np.mean(trimmed.astype(np.float64) ** 2, axis=1))
        block_peaks = np.percentile(np.abs(trimmed), 99.9, axis=1)
        active_mask = block_rms > 1e-4  # > -80 dBFS
        if np.any(active_mask):
            act_rms = block_rms[active_mask]
            act_peaks = block_peaks[active_mask]
            top_n = max(1, int(math.ceil(act_rms.size * 0.20)))
            rms_top20 = float(np.sqrt(np.mean(np.sort(act_rms)[-top_n:] ** 2)))
            ref_peak = float(np.percentile(act_peaks, 95))
            dr_db = 20.0 * math.log10((ref_peak + 1e-12) / (rms_top20 + 1e-12))
        else:
            dr_db = 0.0
        del trimmed
    else:
        rms_all = float(np.sqrt(np.mean(samples.astype(np.float64) ** 2)))
        dr_db = 20.0 * math.log10((peak_lin + 1e-12) / (rms_all + 1e-12)) if rms_all > 1e-9 else 0.0

    dr_db = round(max(0.0, min(40.0, dr_db)), 1)
    del abs_s
    return {
        "peak_dbfs": peak_dbfs,
        "clipping_percent": clipping_pct,
        "dynamic_range_db": dr_db,
    }


def _compute_stft_and_spectrogram(
    samples: np.ndarray,
    sr: int,
) -> dict[str, Any]:
    """
    Computes Hann-windowed STFT in eco-RAM chunks, producing:
      - Compact spectrogram matrix (SPEC_HEIGHT x SPEC_WIDTH uint8, row 0 = 0 Hz, row H-1 = Nyquist)
      - Full-resolution active-frame average & p95/peak PSD for precision cutoff detection
      - 128-point frequency curve (freqs_hz, avg_db, peak_db) for frontend chart
    """
    n_fft = 4096 if sr > 48000 else 2048
    n_bins = (n_fft // 2) + 1
    nyquist = sr / 2.0

    # Pad very short audio to at least 1 FFT window
    if samples.size < n_fft:
        padded = np.zeros(n_fft, dtype=np.float32)
        padded[: samples.size] = samples
        samples = padded

    n_samples = samples.size
    # Use 2x SPEC_WIDTH analysis frames (560) for crisp time pooling & low RAM (<12 MB)
    target_frames = SPEC_WIDTH * 2
    max_start = max(0, n_samples - n_fft)
    if max_start == 0:
        starts = np.zeros(target_frames, dtype=np.int64)
    else:
        starts = np.linspace(0, max_start, target_frames, dtype=np.int64)

    win = np.hanning(n_fft).astype(np.float32)
    # Coherent gain normalization: 0 dBFS sine -> 0 dBFS spectrum peak
    norm_scale = np.float32(2.0 / float(np.sum(win)))

    power_frames = np.empty((target_frames, n_bins), dtype=np.float32)
    chunk_size = 112
    idx_offsets = np.arange(n_fft, dtype=np.int64)

    for c0 in range(0, target_frames, chunk_size):
        c1 = min(target_frames, c0 + chunk_size)
        chunk_starts = starts[c0:c1]
        frame_mat = samples[chunk_starts[:, None] + idx_offsets[None, :]] * win[None, :]
        spec = np.fft.rfft(frame_mat, axis=1)
        mag = np.abs(spec).astype(np.float32) * norm_scale
        power_frames[c0:c1] = mag * mag
        del frame_mat, spec, mag

    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr).astype(np.float64)

    # Identify active (non-silent) frames using 100 Hz - 8000 Hz musical energy
    mid_mask = (freqs >= 100.0) & (freqs <= min(8000.0, nyquist * 0.9))
    if not np.any(mid_mask):
        mid_mask = np.ones(n_bins, dtype=bool)
    frame_energy = np.mean(power_frames[:, mid_mask], axis=1)
    e_p95 = float(np.percentile(frame_energy, 95))
    # Keep frames within -30 dB (factor 1e-3 in power) of the 95th percentile energy
    active_mask = frame_energy >= max(e_p95 * 1e-3, 1e-12)
    if int(np.sum(active_mask)) < max(8, target_frames // 20):
        # Fallback to loudest 35% of frames
        cutoff_e = float(np.percentile(frame_energy, 65))
        active_mask = frame_energy >= cutoff_e

    active_power = power_frames[active_mask]
    psd_avg_db = 10.0 * np.log10(np.mean(active_power, axis=0) + 1e-15)
    psd_p95_db = 10.0 * np.log10(np.percentile(active_power, 95, axis=0) + 1e-15)
    psd_max_db = 10.0 * np.log10(np.max(active_power, axis=0) + 1e-15)
    del active_power

    # Downsample time axis (560 -> 280 columns) using max power per 2-frame pair
    spec_power_t = power_frames.reshape(SPEC_WIDTH, 2, n_bins).max(axis=1)  # (280, n_bins)
    del power_frames

    # Downsample frequency axis (n_bins -> SPEC_HEIGHT=192) preserving sharp cutoffs & harmonics
    bin_edges = np.linspace(0, n_bins, SPEC_HEIGHT + 1, dtype=np.int32)
    spec_grid_db = np.empty((SPEC_HEIGHT, SPEC_WIDTH), dtype=np.float32)
    for row in range(SPEC_HEIGHT):
        b0 = int(bin_edges[row])
        b1 = max(b0 + 1, int(bin_edges[row + 1]))
        band_p = np.max(spec_power_t[:, b0:b1], axis=1)
        spec_grid_db[row] = 10.0 * np.log10(band_p + 1e-15)
    del spec_power_t

    # Quantize [-110 dB .. 0 dB] -> uint8 [0 .. 255]
    norm_u8 = np.clip((spec_grid_db - MIN_DB) / (MAX_DB - MIN_DB), 0.0, 1.0)
    spec_u8 = np.rint(norm_u8 * 255.0).astype(np.uint8)
    data_b64 = base64.b64encode(spec_u8.tobytes()).decode("ascii")
    del spec_grid_db, norm_u8, spec_u8

    # Build 128-point Frequency vs dB curve (0 Hz -> Nyquist)
    curve_edges = np.linspace(0, n_bins, CURVE_POINTS + 1, dtype=np.int32)
    curve_freqs: list[float] = []
    curve_avg: list[float] = []
    curve_peak: list[float] = []
    for i in range(CURVE_POINTS):
        b0 = int(curve_edges[i])
        b1 = max(b0 + 1, int(curve_edges[i + 1]))
        f_mid = float(np.mean(freqs[b0:b1]))
        a_val = float(np.mean(psd_avg_db[b0:b1]))
        p_val = float(np.max(psd_p95_db[b0:b1]))
        curve_freqs.append(round(f_mid, 1))
        curve_avg.append(round(max(MIN_DB, min(MAX_DB, a_val)), 2))
        curve_peak.append(round(max(MIN_DB, min(MAX_DB, p_val)), 2))

    return {
        "freqs": freqs,
        "psd_avg_db": psd_avg_db,
        "psd_p95_db": psd_p95_db,
        "psd_max_db": psd_max_db,
        "data_b64": data_b64,
        "curve": {
            "freqs_hz": curve_freqs,
            "avg_db": curve_avg,
            "peak_db": curve_peak,
        },
    }


def _smooth_1d(arr: np.ndarray, kernel_size: int) -> np.ndarray:
    k = max(1, int(kernel_size))
    if k % 2 == 0:
        k += 1
    if k <= 1 or arr.size <= k:
        return arr.copy()
    pad = k // 2
    padded = np.pad(arr, (pad, pad), mode="edge")
    kernel = np.ones(k, dtype=np.float64) / float(k)
    return np.convolve(padded, kernel, mode="valid")


def _analyze_cutoff_and_shelf(
    freqs: np.ndarray,
    psd_avg_db: np.ndarray,
    psd_p95_db: np.ndarray,
    sr: int,
) -> dict[str, Any]:
    """
    Analyzes active-frame average and p95 spectra to determine:
      - cutoff_hz: highest frequency with real audio content above noise floor
      - has_brickwall_shelf: True if an artificial steep encoder/resampler shelf is present
      - shelf_hz, shelf_drop_db, high_band_energy_above_22k
    """
    nyquist = sr / 2.0
    df = float(freqs[1] - freqs[0]) if freqs.size > 1 else 21.5

    # Smooth over ~280 Hz to suppress narrowband notches/spurs while keeping shelves sharp
    k_bins = max(3, int(round(280.0 / max(1.0, df))))
    s_p95 = _smooth_1d(psd_p95_db, k_bins)
    s_avg = _smooth_1d(psd_avg_db, k_bins)

    # Reference band (1 kHz - 8 kHz)
    ref_mask = (freqs >= 1000.0) & (freqs <= min(8000.0, nyquist * 0.85))
    if not np.any(ref_mask):
        ref_mask = (freqs >= 200.0) & (freqs <= nyquist * 0.8)

    ref_p95_db = float(np.median(s_p95[ref_mask]))
    ref_avg_db = float(np.median(s_avg[ref_mask]))
    peak_mask = (freqs >= 80.0) & (freqs <= min(20000.0, nyquist))
    global_peak_db = float(np.max(s_p95[peak_mask])) if np.any(peak_mask) else ref_p95_db

    # 1. Noise-floor energy cutoff (walk downward from Nyquist - 150 Hz)
    floor_thresh_db = max(global_peak_db - 75.0, ref_p95_db - 45.0, -98.0)
    # Require a sustained ~350 Hz block above floor so isolated pilot tones don't fool cutoff
    confirm_bins = max(3, int(round(350.0 / max(1.0, df))))
    energy_cutoff_hz = 0.0
    upper_idx = int(np.searchsorted(freqs, nyquist - 150.0))
    upper_idx = min(freqs.size - 1, max(confirm_bins, upper_idx))

    for i in range(upper_idx, confirm_bins, -1):
        window_med = float(np.median(s_p95[i - confirm_bins : i + 1]))
        if window_med >= floor_thresh_db:
            energy_cutoff_hz = float(freqs[i])
            break

    # If the track extends smoothly right up to upper_idx, snap cleanly toward Nyquist
    if energy_cutoff_hz >= nyquist - 450.0:
        energy_cutoff_hz = nyquist - 50.0

    # 2. Brickwall shelf detector (detects sharp drop > 18 dB in a narrow ~1-1.5 kHz window)
    has_brickwall_shelf = False
    best_shelf_hz = 0.0
    best_shelf_drop = 0.0
    best_shelf_score = 0.0

    # Scan candidate cutoff frequencies from 8 kHz to min(nyquist - 900, 26000)
    scan_max_hz = min(nyquist - 900.0, 26000.0)
    if scan_max_hz > 9000.0:
        for fc in np.arange(8500.0, scan_max_hz, 200.0):
            pre_mask = (freqs >= fc - 1400.0) & (freqs <= fc - 200.0)
            post_mask = (freqs >= fc + 350.0) & (freqs <= min(nyquist - 150.0, fc + 1850.0))
            tail_mask = (freqs >= fc + 600.0) & (freqs <= min(nyquist - 150.0, fc + 6000.0))
            if not (np.any(pre_mask) and np.any(post_mask) and np.any(tail_mask)):
                continue

            pre_p95 = float(np.median(s_p95[pre_mask]))
            post_p95 = float(np.median(s_p95[post_mask]))
            tail_high = float(np.percentile(s_p95[tail_mask], 90))

            pre_avg = float(np.median(s_avg[pre_mask]))
            post_avg = float(np.median(s_avg[post_mask]))

            # Pre-shelf must have real audio energy (not already inside noise floor)
            if pre_p95 < max(ref_p95_db - 40.0, -88.0):
                continue

            drop_p95 = pre_p95 - post_p95
            drop_avg = pre_avg - post_avg

            # Must drop sharply AND stay suppressed above the shelf (no big recovery)
            if drop_p95 >= 17.5 and drop_avg >= 14.0 and (pre_p95 - tail_high) >= 13.5:
                # Score favors sharp drops where post-shelf genuinely approaches floor
                floor_bonus = 6.0 if post_p95 < max(ref_p95_db - 36.0, -82.0) else 0.0
                score = drop_p95 + floor_bonus
                if score > best_shelf_score:
                    best_shelf_score = score
                    best_shelf_drop = drop_p95
                    # Refine exact knee frequency where s_p95 crosses halfway down the cliff
                    mid_db = pre_p95 - min(12.0, drop_p95 * 0.45)
                    trans_mask = (freqs >= fc - 700.0) & (freqs <= fc + 900.0)
                    t_freqs = freqs[trans_mask]
                    t_vals = s_p95[trans_mask]
                    below = np.where(t_vals <= mid_db)[0]
                    best_shelf_hz = float(t_freqs[below[0]]) if below.size > 0 else float(fc)

    if best_shelf_drop >= 18.0:
        has_brickwall_shelf = True

    # 3. Also detect gentler multi-pole lowpass rolloff (e.g. FFmpeg lowpass=f=16000) where
    # high frequencies drop > 18 dB relative to pre-cutoff band by Nyquist, even if transition is 2-3 kHz wide
    effective_cutoff_hz = energy_cutoff_hz
    if has_brickwall_shelf and best_shelf_hz > 0:
        # Walk back to the true passband knee if best_shelf_hz landed on the lower tail of a resampler skirt
        pass_lo = max(6000.0, best_shelf_hz - 5200.0)
        pass_hi = max(pass_lo + 1000.0, best_shelf_hz - 2800.0)
        pass_mask = (freqs >= pass_lo) & (freqs <= pass_hi)
        if np.any(pass_mask):
            pass_level = float(np.median(s_p95[pass_mask]))
            shelf_idx = min(s_p95.size - 1, int(np.searchsorted(freqs, best_shelf_hz)))
            if pass_level > max(ref_p95_db - 36.0, -84.0) and (pass_level - float(s_p95[shelf_idx])) > 18.0:
                knee_mask = (freqs >= pass_hi) & (freqs <= best_shelf_hz + 400.0)
                kf = freqs[knee_mask]
                kv = s_p95[knee_mask]
                drop_pts = np.where(kv <= pass_level - 12.0)[0]
                if drop_pts.size > 0:
                    best_shelf_hz = float(kf[drop_pts[0]])

        # If there is a clear brickwall shelf and nothing substantial recovers above it, snap cutoff to shelf
        above_shelf_mask = (freqs >= best_shelf_hz + 800.0) & (freqs <= nyquist - 150.0)
        if np.any(above_shelf_mask):
            above_p90 = float(np.percentile(s_p95[above_shelf_mask], 90))
            if best_shelf_drop >= 24.0 or above_p90 < max(ref_p95_db - 30.0, -76.0):
                effective_cutoff_hz = min(effective_cutoff_hz, best_shelf_hz)

    # Secondary check for smooth steep lowpass (e.g. cascaded Butterworth lowpass without infinite brickwall):
    # If energy drops below ref_p95_db - 26 dB and keeps falling monotonically to Nyquist
    if not has_brickwall_shelf and effective_cutoff_hz > 19500.0 and nyquist >= 21000.0:
        band_12_15 = (freqs >= 12000.0) & (freqs <= 15000.0)
        band_top = (freqs >= min(20000.0, nyquist - 2000.0)) & (freqs <= nyquist - 200.0)
        if np.any(band_12_15) and np.any(band_top):
            e_mid_hi = float(np.median(s_p95[band_12_15]))
            e_top = float(np.median(s_p95[band_top]))
            if e_mid_hi > ref_p95_db - 28.0 and (e_mid_hi - e_top) >= 24.0 and e_top < ref_p95_db - 34.0:
                # Find the -12 dB rolloff knee starting from 14 kHz
                knee_mask = (freqs >= 13500.0) & (freqs <= nyquist - 200.0)
                kf = freqs[knee_mask]
                kv = s_p95[knee_mask]
                drop_pts = np.where(kv <= e_mid_hi - 12.0)[0]
                if drop_pts.size > 0:
                    knee_hz = float(kf[drop_pts[0]])
                    if knee_hz < 19500.0:
                        effective_cutoff_hz = knee_hz
                        has_brickwall_shelf = True
                        best_shelf_drop = round(e_mid_hi - e_top, 1)

    # Check genuine ultrasonic content (> 22.5 kHz) for Hi-Res (> 48 kHz) files
    has_ultrasonic_content = False
    if sr > 48000:
        ultra_mask = (freqs >= 22800.0) & (freqs <= min(nyquist - 500.0, 44000.0))
        if np.any(ultra_mask):
            ultra_p90 = float(np.percentile(s_p95[ultra_mask], 90))
            # Ultrasonic content is genuine if energy stays meaningfully above floor & wasn't brickwalled at 22 kHz
            ultra_thresh = max(global_peak_db - 74.0, ref_p95_db - 46.0, -96.0)
            brickwall_at_cd = has_brickwall_shelf and (20500.0 <= best_shelf_hz <= 23200.0)
            has_ultrasonic_content = (ultra_p90 >= ultra_thresh) and (effective_cutoff_hz >= 22800.0) and not brickwall_at_cd

    return {
        "cutoff_hz": round(max(0.0, min(nyquist, effective_cutoff_hz)), 1),
        "nyquist_hz": round(nyquist, 1),
        "has_brickwall_shelf": bool(has_brickwall_shelf),
        "shelf_hz": round(best_shelf_hz, 1) if has_brickwall_shelf else 0.0,
        "shelf_drop_db": round(best_shelf_drop, 1),
        "ref_band_db": round(ref_p95_db, 1),
        "has_ultrasonic_content": bool(has_ultrasonic_content),
    }


def _classify_verdict(
    meta: dict[str, Any],
    spectral: dict[str, Any],
    bit_depth_real: int,
    is_zero_padded_24bit: bool,
) -> dict[str, Any]:
    is_lossless = bool(meta["is_lossless_container"])
    sr = int(meta["sample_rate"])
    sr_khz = sr / 1000.0
    declared_bits = int(meta.get("bits_per_sample") or 0)
    codec_label = str(meta.get("codec_label") or meta.get("codec") or "AUDIO")
    container = str(meta.get("container") or codec_label)
    br_kbps = int(meta.get("bit_rate_kbps") or 0)

    cutoff_hz = float(spectral["cutoff_hz"])
    cutoff_khz = cutoff_hz / 1000.0
    has_shelf = bool(spectral["has_brickwall_shelf"])
    shelf_drop = float(spectral["shelf_drop_db"])
    has_ultra = bool(spectral["has_ultrasonic_content"])

    # --- CASE A: LOSSY CONTAINERS / CODECS ---
    if not is_lossless:
        if cutoff_hz >= 18500.0:
            est = f"{codec_label} {br_kbps} kbps (Lossy calitate ridicată)" if br_kbps else f"{codec_label} Lossy HQ"
            return {
                "verdict": "LOSSY_HIGH",
                "verdict_label": "LOSSY HQ",
                "verdict_color": "amber",
                "estimated_source": est,
                "explanation": (
                    f"Format cu pierderi ({codec_label}), însă bine codat: spectrul se menține până la "
                    f"{cutoff_khz:.1f} kHz. Calitate bună pentru ascultare zilnică, dar nu este lossless."
                ),
                "confidence": 92,
            }
        est = f"{codec_label} {br_kbps} kbps (Compresie agresivă)" if br_kbps else f"{codec_label} Lossy bitrate redus"
        return {
            "verdict": "LOSSY_LOW",
            "verdict_label": "LOSSY LOW",
            "verdict_color": "red",
            "estimated_source": est,
            "explanation": (
                f"Format cu pierderi ({codec_label}) cu tăiere spectrală jos, la ~{cutoff_khz:.1f} kHz. "
                f"Frecvențele înalte sunt pierdute semnificativ din cauza compresiei."
            ),
            "confidence": 95,
        }

    # --- CASE B: LOSSLESS CONTAINERS — CHECK FAKE LOSSLESS (TRANSCODE) FIRST ---
    is_fake_low_cutoff = cutoff_hz < 19500.0
    is_fake_brickwall = has_shelf and cutoff_hz < 20800.0
    if is_fake_low_cutoff or is_fake_brickwall:
        if cutoff_hz < 14000.0:
            est_src = "Suspect transcodare din MP3 ≤96 kbps / stream comprimat sever"
        elif cutoff_hz < 17200.0:
            est_src = "Suspect transcodare din MP3 ~128 kbps"
        elif cutoff_hz < 19500.0:
            est_src = "Suspect transcodare din MP3/AAC ~192–256 kbps"
        else:
            est_src = "Suspect transcodare din MP3 320 kbps"

        shelf_note = (
            f" cu prag artificial abrupt (-{shelf_drop:.0f} dB)"
            if has_shelf and shelf_drop >= 18.0
            else ""
        )
        pad_note = " În plus, adâncimea de 24-bit este zero-padded din 16-bit." if is_zero_padded_24bit else ""
        conf = min(98, 86 + int(min(12, shelf_drop / 3.0))) if has_shelf else (90 if cutoff_hz < 17500 else 80)
        return {
            "verdict": "FAKE_LOSSLESS",
            "verdict_label": "FAKE LOSSLESS (RECONVERTIT)",
            "verdict_color": "red",
            "estimated_source": est_src,
            "explanation": (
                f"Containerul este {container} ({sr_khz:g} kHz), dar spectrul real se oprește la "
                f"{cutoff_khz:.1f} kHz{shelf_note}. Fișierul provine cel mai probabil dintr-o sursă lossy reconvertită.{pad_note}"
            ),
            "confidence": conf,
        }

    # --- CASE C: PADDED / UPSCALED HI-RES ---
    upsampled_sr = sr > 48000 and not has_ultra
    if is_zero_padded_24bit or upsampled_sr:
        if is_zero_padded_24bit and upsampled_sr:
            est_src = f"Lossless CD (16-bit/44.1kHz) upscalat la {declared_bits}-bit/{sr_khz:g}kHz"
            expl = (
                f"Lossless CD (16-bit/44.1kHz) upscalat la {declared_bits}-bit/{sr_khz:g}kHz: "
                f"cei 8 biți inferiori sunt goi (zero-padded) și nu există conținut real peste {cutoff_khz:.1f} kHz."
            )
            conf = 97
        elif is_zero_padded_24bit:
            est_src = f"Lossless 16-bit salvat zero-padded în container {declared_bits}-bit"
            expl = (
                f"Frecvențele sunt autentice până la {cutoff_khz:.1f} kHz (calitate CD/Studio reală), "
                f"însă fișierul {declared_bits}-bit are ultimii 8 biți identic 0 (16-bit real, zero-padded)."
            )
            conf = 98
        else:
            est_src = f"Lossless 44.1/48 kHz upscalat la {sr_khz:g} kHz"
            expl = (
                f"Lossless CD (44.1/48 kHz) upscalat la {sr_khz:g} kHz: semnalul audio autentic este prezent "
                f"până la {cutoff_khz:.1f} kHz, dar banda ultrasonică (>22.5 kHz) este goală."
            )
            conf = 91
        return {
            "verdict": "PADDED_HIRES",
            "verdict_label": "UPSCALED / PADDED",
            "verdict_color": "amber",
            "estimated_source": est_src,
            "explanation": expl,
            "confidence": conf,
        }

    # --- CASE D: TRUE HI-RES ---
    is_true_hires = (
        (sr > 48000 and has_ultra and not is_zero_padded_24bit)
        or (bit_depth_real >= 24 and not is_zero_padded_24bit and cutoff_hz >= 20500.0)
        or (sr >= 48000 and cutoff_hz >= 22500.0 and not is_zero_padded_24bit)
    )
    if is_true_hires:
        bits_txt = f"{bit_depth_real}-bit real" if bit_depth_real >= 24 else f"{bit_depth_real or 16}-bit"
        ultra_txt = f" și energie ultrasonică activă până la {cutoff_khz:.1f} kHz" if cutoff_hz >= 22500.0 else f" cu spectru curat până la {cutoff_khz:.1f} kHz"
        return {
            "verdict": "TRUE_HIRES",
            "verdict_label": "HI-RES AUTENTIC",
            "verdict_color": "emerald",
            "estimated_source": f"Studio Master Hi-Res ({sr_khz:g} kHz / {bits_txt})",
            "explanation": (
                f"Fișier {container} Hi-Res autentic ({sr_khz:g} kHz, {bits_txt}){ultra_txt}, "
                f"fără tăieturi artificiale de encoder și fără zero-padding."
            ),
            "confidence": 96,
        }

    # --- CASE E: TRUE LOSSLESS (CD / 48 kHz) ---
    return {
        "verdict": "TRUE_LOSSLESS",
        "verdict_label": "LOSSLESS AUTENTIC",
        "verdict_color": "emerald",
        "estimated_source": f"CD / Studio Lossless autentic ({sr_khz:g} kHz / {bit_depth_real or 16}-bit)",
        "explanation": (
            f"Fișier {container} lossless autentic ({sr_khz:g} kHz, {bit_depth_real or 16}-bit). "
            f"Conținutul spectral urcă natural până la {cutoff_khz:.1f} kHz fără prag artificial de compresie."
        ),
        "confidence": 94 if cutoff_hz >= 21000.0 else 86,
    }


def analyze_audio_quality(file_path: str) -> dict[str, Any]:
    """
    Full True Lossless Analyzer pipeline using strictly ffprobe/ffmpeg + numpy.
    Returns structured verdict, technical metadata, audiophile metrics, 128-pt PSD curve,
    and compact base64 uint8 spectrogram (280 x 192, row 0 = 0 Hz, row H-1 = Nyquist).
    """
    fp = Path(file_path)
    ffprobe_bin = _resolve_bin("ffprobe")
    ffmpeg_bin = _resolve_bin("ffmpeg")

    meta = _probe_audio_metadata(fp, ffprobe_bin)
    samples, decode_sr, is_sampled, bit_depth_real, is_zero_padded_24bit = _decode_pcm_and_bitdepth(
        fp,
        ffmpeg_bin,
        meta=meta,
    )

    analyzed_duration = round(samples.size / float(decode_sr), 2)
    if meta["duration"] <= 0:
        meta["duration"] = analyzed_duration
        if meta["bit_rate_kbps"] <= 0 and analyzed_duration > 0.05:
            meta["bit_rate_kbps"] = int(round((meta["file_size_bytes"] * 8) / analyzed_duration / 1000.0))

    metrics = _compute_audiophile_metrics(samples, decode_sr)
    stft_out = _compute_stft_and_spectrogram(samples, decode_sr)

    # Explicitly release PCM buffer early (Eco-RAM)
    del samples

    spectral = _analyze_cutoff_and_shelf(
        stft_out["freqs"],
        stft_out["psd_avg_db"],
        stft_out["psd_p95_db"],
        decode_sr,
    )

    verdict_info = _classify_verdict(
        meta=meta,
        spectral=spectral,
        bit_depth_real=bit_depth_real,
        is_zero_padded_24bit=is_zero_padded_24bit,
    )

    metrics["is_zero_padded_24bit"] = bool(is_zero_padded_24bit)
    metrics["bit_depth_real"] = int(bit_depth_real)
    metrics["bit_depth_declared"] = int(meta.get("bits_per_sample") or 0)

    result = {
        "ok": True,
        "verdict": verdict_info["verdict"],
        "verdict_label": verdict_info["verdict_label"],
        "verdict_color": verdict_info["verdict_color"],
        "explanation": verdict_info["explanation"],
        "estimated_source": verdict_info["estimated_source"],
        "cutoff_hz": spectral["cutoff_hz"],
        "nyquist_hz": spectral["nyquist_hz"],
        "has_brickwall_shelf": spectral["has_brickwall_shelf"],
        "shelf_drop_db": spectral["shelf_drop_db"],
        "confidence": verdict_info["confidence"],
        "is_sampled_segments": bool(is_sampled),
        "analyzed_duration": analyzed_duration,
        "metadata": meta,
        "metrics": metrics,
        "spectrum_curve": stft_out["curve"],
        "spectrogram": {
            "width": SPEC_WIDTH,
            "height": SPEC_HEIGHT,
            "data_b64": stft_out["data_b64"],
            "duration": float(meta["duration"]),
            "analyzed_duration": analyzed_duration,
            "max_freq_hz": float(decode_sr / 2.0),
            "min_db": MIN_DB,
            "max_db": MAX_DB,
        },
    }

    del stft_out
    gc.collect()
    return result
