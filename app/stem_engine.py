from __future__ import annotations

import asyncio
import gc
import os
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Optional

import httpx

from .audio_fx import (
    BIN_DIR,
    FFMPEG_EXE,
    build_ffmpeg_fx_args,
    extract_existing_metadata_and_cover,
    extract_waveform_peaks,
    normalize_fx_params,
)
from .converter_engine import load_settings, sanitize_filename
from .metadata_engine import embed_rich_metadata
from .paths import ROOT_DIR, RUNTIME_DIR

MODELS_DIR = RUNTIME_DIR / "models"
STEMS_CACHE_DIR = RUNTIME_DIR / "stems_cache"
UVR_RELEASE_BASE = "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models"

# Lazy-loaded heavy ML libraries so Aura Music uses minimal RAM until AI Stems is actually used!
np: Any = None
ort: Any = None


def _ensure_ml_libs():
    global np, ort
    if np is None:
        import numpy as _np
        np = _np
    if ort is None:
        import onnxruntime as _ort
        ort = _ort
    return np, ort


# Exact verified UVR5 MDX-Net ONNX specifications
MDX_MODELS: dict[str, dict[str, Any]] = {
    "vocals": {
        "filename": "UVR-MDX-NET-Voc_FT.onnx",
        "n_fft": 7680,
        "dim_f": 3072,
        "dim_t": 256,
        "hop": 1024,
        "compensate": 1.021,
        "primary_stem": "vocals",
    },
    "drums": {
        "filename": "kuielab_b_drums.onnx",
        "n_fft": 4096,
        "dim_f": 2048,
        "dim_t": 128,
        "hop": 1024,
        "compensate": 1.035,
        "primary_stem": "drums",
    },
    "bass": {
        "filename": "kuielab_b_bass.onnx",
        "n_fft": 16384,
        "dim_f": 2048,
        "dim_t": 256,
        "hop": 1024,
        "compensate": 1.035,
        "primary_stem": "bass",
    },
}

_SESSION_CACHE: dict[str, tuple[Any, str]] = {}


def unload_stem_models() -> None:
    """Free ONNX/DirectML GPU & RAM sessions when idle or in Eco RAM mode."""
    _SESSION_CACHE.clear()
    gc.collect()


def get_active_compute_device(lazy: bool = True) -> str:
    if lazy and ort is None:
        return "GPU DirectML / CPU (Standby)"
    _, _ort = _ensure_ml_libs()
    providers = _ort.get_available_providers()
    if "DmlExecutionProvider" in providers:
        return "GPU (DirectML)"
    if "CUDAExecutionProvider" in providers:
        return "GPU (CUDA)"
    return "CPU"


def ensure_mdx_model_sync(model_key: str, on_progress: Optional[Callable[[str, float], None]] = None) -> Path:
    cfg = MDX_MODELS[model_key]
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    dest = MODELS_DIR / cfg["filename"]
    if dest.exists() and dest.stat().st_size > 5_000_000:
        return dest

    url = f"{UVR_RELEASE_BASE}/{cfg['filename']}"
    tmp = dest.with_suffix(".onnx.part")
    with httpx.stream("GET", url, follow_redirects=True, timeout=120.0) as resp:
        resp.raise_for_status()
        total = int(resp.headers.get("content-length") or 0)
        done = 0
        with open(tmp, "wb") as f:
            for chunk in resp.iter_bytes(65536):
                f.write(chunk)
                done += len(chunk)
                if on_progress and total > 0:
                    on_progress(f"Descărcare model AI {cfg['filename']}...", (done / total) * 15.0)
    tmp.replace(dest)
    return dest


def _get_ort_session(model_key: str) -> tuple[Any, str]:
    _ensure_ml_libs()
    if model_key in _SESSION_CACHE:
        return _SESSION_CACHE[model_key]

    model_path = ensure_mdx_model_sync(model_key)
    avail = ort.get_available_providers()
    providers = []
    if "DmlExecutionProvider" in avail:
        providers.append("DmlExecutionProvider")
    if "CUDAExecutionProvider" in avail:
        providers.append("CUDAExecutionProvider")
    providers.append("CPUExecutionProvider")

    sess_opts = ort.SessionOptions()
    sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    # Required for DirectML stability when dynamic batch dims are present
    sess_opts.enable_mem_pattern = False

    sess = ort.InferenceSession(str(model_path), sess_options=sess_opts, providers=providers)
    active_prov = sess.get_providers()[0] if sess.get_providers() else "CPUExecutionProvider"
    _SESSION_CACHE[model_key] = (sess, active_prov)
    return sess, active_prov


def _decode_stereo_f32(input_path: Path, sr: int = 44100):
    """Decodes any audio/video file via FFmpeg into shape (2, N) float32 stereo PCM at 44.1kHz."""
    _ensure_ml_libs()
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    cmd = [
        str(FFMPEG_EXE),
        "-v",
        "error",
        "-i",
        str(input_path),
        "-vn",
        "-ac",
        "2",
        "-ar",
        str(sr),
        "-f",
        "f32le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, creationflags=creationflags, timeout=180)
    if proc.returncode != 0 or not proc.stdout:
        raise RuntimeError("Fișierul audio nu a putut fi decodat pentru separarea AI.")
    audio = np.frombuffer(proc.stdout, dtype=np.float32)
    n_frames = len(audio) // 2
    if n_frames < 4096:
        raise RuntimeError("Fișierul audio este prea scurt pentru separare AI.")
    return audio[: n_frames * 2].reshape(n_frames, 2).T.copy()


def _encode_audio_f32(
    stereo_wave: np.ndarray,
    out_path: Path,
    sr: int = 44100,
    fmt: str = "wav",
) -> Path:
    """Encodes shape (2, N) float32 stereo array to WAV/FLAC/MP3 via FFmpeg."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(stereo_wave.T, -0.995, 0.995).astype(np.float32)
    raw_bytes = clipped.tobytes()

    cmd = [
        str(FFMPEG_EXE),
        "-y",
        "-v",
        "error",
        "-f",
        "f32le",
        "-ar",
        str(sr),
        "-ac",
        "2",
        "-i",
        "pipe:0",
    ]
    fmt = fmt.lower()
    if fmt == "mp3":
        cmd += ["-c:a", "libmp3lame", "-b:a", "320k"]
    elif fmt == "flac":
        cmd += ["-c:a", "flac", "-compression_level", "8", "-sample_fmt", "s32"]
    elif fmt in ("wav24", "wav_24"):
        cmd += ["-c:a", "pcm_s24le"]
    else:
        cmd += ["-c:a", "pcm_s16le"]
    cmd.append(str(out_path))

    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(cmd, input=raw_bytes, capture_output=True, creationflags=creationflags, timeout=180)
    if proc.returncode != 0 or not out_path.exists():
        raise RuntimeError(f"Eroare salvare stem: {(proc.stderr or b'').decode('utf-8', 'ignore')[-180:]}")
    return out_path


def _stft_mdx(wave_chunk: np.ndarray, n_fft: int, hop: int, window: np.ndarray) -> np.ndarray:
    """
    Exact match to `torch.stft(..., n_fft=n_fft, hop_length=hop, window=hann_periodic, center=True, normalized=False)`.
    Input: (2, chunk_size) -> Output: (1, 4, n_fft // 2 + 1, dim_t) float32 [L_re, L_im, R_re, R_im].
    """
    pad = n_fft // 2
    padded = np.pad(wave_chunk, ((0, 0), (pad, pad)), mode="reflect")
    total_len = padded.shape[1]
    n_frames = (total_len - n_fft) // hop + 1

    # Strided framing: (2, n_frames, n_fft)
    itemsize = padded.strides[1]
    frames = np.lib.stride_tricks.as_strided(
        padded,
        shape=(2, n_frames, n_fft),
        strides=(padded.strides[0], hop * itemsize, itemsize),
    )
    win_frames = frames * window[None, None, :]
    spec_c = np.fft.rfft(win_frames, n=n_fft, axis=-1)  # (2, n_frames, n_bins)
    spec_c = np.transpose(spec_c, (0, 2, 1))  # (2, n_bins, n_frames)

    stacked = np.stack(
        [spec_c[0].real, spec_c[0].imag, spec_c[1].real, spec_c[1].imag],
        axis=0,
    ).astype(np.float32)
    return stacked[None, ...]  # (1, 4, n_bins, n_frames)


def _istft_mdx(spec4: np.ndarray, n_fft: int, hop: int, window: np.ndarray, win_norm: np.ndarray) -> np.ndarray:
    """
    Exact inverse of `_stft_mdx`.
    Input: (4, n_bins, n_frames) -> Output: (2, chunk_size) float32.
    """
    spec_l = spec4[0] + 1j * spec4[1]
    spec_r = spec4[2] + 1j * spec4[3]
    spec_c = np.stack([spec_l, spec_r], axis=0)  # (2, n_bins, n_frames)

    frames = np.fft.irfft(np.transpose(spec_c, (0, 2, 1)), n=n_fft, axis=-1).astype(np.float32)
    frames *= window[None, None, :]

    n_frames = frames.shape[1]
    padded_len = (n_frames - 1) * hop + n_fft
    out = np.zeros((2, padded_len), dtype=np.float32)
    for t in range(n_frames):
        s = t * hop
        out[:, s : s + n_fft] += frames[:, t, :]

    out /= win_norm[None, :]
    pad = n_fft // 2
    return out[:, pad:-pad]


def run_mdx_model_sync(
    mix_wave: np.ndarray,
    model_key: str,
    on_chunk: Optional[Callable[[int, int], None]] = None,
    check_cancel: Optional[Callable[[], bool]] = None,
) -> np.ndarray:
    cfg = MDX_MODELS[model_key]
    n_fft = cfg["n_fft"]
    dim_f = cfg["dim_f"]
    dim_t = cfg["dim_t"]
    hop = cfg["hop"]
    compensate = cfg["compensate"]

    sess, _ = _get_ort_session(model_key)
    in_name = sess.get_inputs()[0].name

    window = np.hanning(n_fft + 1)[:-1].astype(np.float32)
    chunk_size = hop * (dim_t - 1)
    trim = n_fft // 2
    gen_size = chunk_size - 2 * trim

    # Precompute ISTFT window squared envelope once for chunk_size
    padded_chunk_len = chunk_size + n_fft
    win_sq = window * window
    win_norm = np.zeros(padded_chunk_len, dtype=np.float32)
    for t in range(dim_t):
        s = t * hop
        win_norm[s : s + n_fft] += win_sq
    win_norm = np.maximum(win_norm, 1e-8)

    orig_len = mix_wave.shape[1]
    n_chunks = int(np.ceil(orig_len / gen_size))
    pad_right = n_chunks * gen_size - orig_len + trim
    padded_mix = np.pad(mix_wave, ((0, 0), (trim, pad_right)), mode="constant")

    n_bins = n_fft // 2 + 1
    out_chunks: list[np.ndarray] = []

    for idx in range(n_chunks):
        if check_cancel and check_cancel():
            raise RuntimeError("Separația AI a fost anulată.")
        start = idx * gen_size
        chunk = padded_mix[:, start : start + chunk_size]

        spec_full = _stft_mdx(chunk, n_fft, hop, window)
        spec_in = np.ascontiguousarray(spec_full[:, :, :dim_f, :], dtype=np.float32)

        pred = sess.run(None, {in_name: spec_in})[0][0]  # (4, dim_f, dim_t)
        if dim_f < n_bins:
            full_pred = np.zeros((4, n_bins, dim_t), dtype=np.float32)
            full_pred[:, :dim_f, :] = pred
        else:
            full_pred = pred[:, :n_bins, :]

        rec_chunk = _istft_mdx(full_pred, n_fft, hop, window, win_norm)
        out_chunks.append(rec_chunk[:, trim : trim + gen_size])
        if on_chunk:
            on_chunk(idx + 1, n_chunks)

    stem = np.concatenate(out_chunks, axis=1)[:, :orig_len] * float(compensate)
    return stem


class StemManager:
    def __init__(self) -> None:
        self.jobs: dict[str, dict[str, Any]] = {}
        self.cancel_flags: set[str] = set()
        self._broadcast_cb: Optional[Callable[[dict[str, Any]], None]] = None

    def set_broadcaster(self, cb: Callable[[dict[str, Any]], None]) -> None:
        self._broadcast_cb = cb

    def _emit(self, job: dict[str, Any]) -> None:
        if self._broadcast_cb:
            self._broadcast_cb(dict(job))

    def start_job(
        self,
        input_path: Path,
        mode: str = "2stems",
        output_format: str = "wav",
    ) -> dict[str, Any]:
        job_id = f"stem_{uuid.uuid4().hex[:8]}"
        meta, _ = extract_existing_metadata_and_cover(input_path)
        title = meta.get("title") or input_path.stem
        artist = meta.get("artist") or ""

        job = {
            "id": job_id,
            "status": "running",
            "stage": f"Inițializare motor AI pe {get_active_compute_device()}...",
            "progress": 4.0,
            "device": get_active_compute_device(),
            "mode": mode,
            "output_format": output_format.lower(),
            "source_path": str(input_path),
            "title": title,
            "artist": artist,
            "stems": [],
            "output_dir": "",
            "duration": 0.0,
            "peaks": [],
            "error": "",
            "created_at": time.time(),
        }
        self.jobs[job_id] = job
        asyncio.create_task(self._execute(job_id))
        return job

    def cancel_job(self, job_id: str) -> Optional[dict[str, Any]]:
        job = self.jobs.get(job_id)
        if not job:
            return None
        self.cancel_flags.add(job_id)
        job["status"] = "cancelled"
        job["stage"] = "Anulat"
        self._emit(job)
        return job

    async def _execute(self, job_id: str) -> None:
        job = self.jobs[job_id]
        try:
            res = await asyncio.to_thread(self._separate_sync, job)
            job.update(res)
            job["status"] = "completed"
            job["progress"] = 100.0
            job["stage"] = f"Separație AI completă ({len(res['stems'])} canale)!"
            self._emit(job)
        except Exception as exc:
            if job_id in self.cancel_flags:
                job["status"] = "cancelled"
                job["stage"] = "Anulat de utilizator"
            else:
                job["status"] = "error"
                job["stage"] = "Eroare la separarea AI"
                job["error"] = str(exc)
            self._emit(job)
        finally:
            self.cancel_flags.discard(job_id)

    def _separate_sync(self, job: dict[str, Any]) -> dict[str, Any]:
        job_id = job["id"]
        src_path = Path(job["source_path"])
        mode = job["mode"]
        fmt = job["output_format"]
        is_cancelled = lambda: job_id in self.cancel_flags

        src_meta, cover_bytes = extract_existing_metadata_and_cover(src_path)
        clean_title = src_meta.get("title") or src_path.stem
        artist = src_meta.get("artist") or ""
        folder_label = sanitize_filename(f"{artist} - {clean_title}" if artist and artist.lower() not in clean_title.lower() else clean_title)

        # Store separated preview stems in isolated .runtime/stems_cache so downloads/ & Music Player stay clean!
        STEMS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        base_out = STEMS_CACHE_DIR / f"{job_id}_{folder_label[:50]}"
        base_out.mkdir(parents=True, exist_ok=True)

        job["stage"] = "Decodare audio Hi-Fi 44.1 kHz..."
        job["progress"] = 8.0
        self._emit(job)

        mix = _decode_stereo_f32(src_path, sr=44100)
        duration = round(mix.shape[1] / 44100.0, 2)

        def update_prog(label: str, base_p: float, span_p: float):
            def _cb(done_c: int, total_c: int):
                job["stage"] = f"{label} ({done_c}/{total_c})"
                job["progress"] = round(base_p + (done_c / max(1, total_c)) * span_p, 1)
                self._emit(job)
            return _cb

        ensure_mdx_model_sync("vocals", lambda msg, p: (job.update({"stage": msg, "progress": p}), self._emit(job)))
        vocals = run_mdx_model_sync(
            mix,
            "vocals",
            on_chunk=update_prog("Extragere AI Voce (Acapella)", 12.0, 42.0 if mode == "2stems" else 26.0),
            check_cancel=is_cancelled,
        )
        instrumental = mix - vocals

        ext = ".wav" if fmt in ("wav", "wav24", "wav_24") else (f".{fmt}" if fmt in ("mp3", "flac") else ".wav")
        stems_to_write: list[tuple[str, str, str, np.ndarray]] = [
            ("vocals", "🎤 Voce (Acapella)", f"{folder_label} (Vocals){ext}", vocals),
            ("instrumental", "🎹 Instrumental (Karaoke)", f"{folder_label} (Instrumental){ext}", instrumental),
        ]

        if mode == "4stems":
            ensure_mdx_model_sync("drums")
            drums = run_mdx_model_sync(
                instrumental,
                "drums",
                on_chunk=update_prog("Extragere AI Tobe (Drums)", 40.0, 22.0),
                check_cancel=is_cancelled,
            )
            ensure_mdx_model_sync("bass")
            bass = run_mdx_model_sync(
                instrumental,
                "bass",
                on_chunk=update_prog("Extragere AI Bass", 62.0, 22.0),
                check_cancel=is_cancelled,
            )
            other = instrumental - drums - bass
            stems_to_write = [
                ("vocals", "🎤 Voce (Acapella)", f"{folder_label} (Vocals){ext}", vocals),
                ("drums", "🥁 Tobe (Drums)", f"{folder_label} (Drums){ext}", drums),
                ("bass", "🎸 Bass", f"{folder_label} (Bass){ext}", bass),
                ("other", "🎹 Melodie & Altele (Other)", f"{folder_label} (Other){ext}", other),
                ("instrumental", "🎶 Instrumental Complet", f"{folder_label} (Instrumental){ext}", instrumental),
            ]

        job["stage"] = "Salvare canale separate & scriere Artwork..."
        job["progress"] = 90.0
        self._emit(job)

        saved_stems = []
        for stem_id, label, fname, arr in stems_to_write:
            out_p = base_out / fname
            _encode_audio_f32(arr, out_p, sr=44100, fmt=fmt)
            stem_meta = dict(src_meta)
            stem_meta["title"] = f"{clean_title} ({stem_id.capitalize()})"
            try:
                embed_rich_metadata(out_p, stem_meta, jpeg_bytes=cover_bytes)
            except Exception:
                pass
            sz_mb = round(out_p.stat().st_size / (1024 * 1024), 2)
            # Fast normalized per-stem waveform peaks (96 bars) straight from float32 array
            stem_peaks: list[float] = []
            try:
                mono = np.max(np.abs(arr), axis=0)
                n_bars = 96
                step = max(1, len(mono) // n_bars)
                raw_p = [float(np.max(mono[i * step : (i + 1) * step])) for i in range(n_bars) if i * step < len(mono)]
                mx = max(raw_p) if raw_p else 1.0
                if mx <= 1e-6:
                    mx = 1.0
                stem_peaks = [round(max(0.06, min(1.0, (v / mx) ** 0.82)), 3) for v in raw_p]
            except Exception:
                stem_peaks = []
            saved_stems.append(
                {
                    "id": stem_id,
                    "label": label,
                    "file_name": out_p.name,
                    "file_path": str(out_p),
                    "file_size_mb": sz_mb,
                    "peaks": stem_peaks,
                    "default_active": stem_id != "instrumental" if mode == "4stems" else True,
                }
            )

        wf = extract_waveform_peaks(src_path, 160)
        return {
            "output_dir": str(base_out),
            "duration": duration,
            "peaks": wf["peaks"],
            "stems": saved_stems,
        }


def export_custom_stem_mix_sync(
    stems: list[dict[str, Any]],
    output_dir: Path,
    base_title: str,
    fmt: str = "mp3",
    quality: str = "320",
    fx_raw: Optional[dict[str, Any]] = None,
    source_path: str = "",
) -> dict[str, Any]:
    """Mixes active stems at custom user volumes + optional Studio FX into a single audio file."""
    active = [s for s in stems if float(s.get("volume", 100.0)) > 0.5 and Path(s["file_path"]).exists()]
    if not active:
        raise RuntimeError("Activează cel puțin un canal cu volum > 0% pentru export.")

    output_dir.mkdir(parents=True, exist_ok=True)
    clean_base = sanitize_filename(base_title or "Aura Stem Mix")
    ext = f".{fmt.lower()}"
    out_path = output_dir / f"{clean_base}{ext}"
    c = 2
    while out_path.exists():
        out_path = output_dir / f"{clean_base} ({c}){ext}"
        c += 1

    # Step 1: Mix stems cleanly into a temp WAV
    tmp_mix = output_dir / f".tmp_stemmix_{uuid.uuid4().hex[:6]}.wav"
    in_args: list[str] = []
    fc_parts: list[str] = []
    mix_labels: list[str] = []
    for idx, st in enumerate(active):
        in_args += ["-i", str(st["file_path"])]
        vol = max(0.0, min(2.0, float(st.get("volume", 100.0)) / 100.0))
        fc_parts.append(f"[{idx}:a]aresample=48000,volume={vol:.3f}[s{idx}]")
        mix_labels.append(f"[s{idx}]")

    fc_parts.append(
        f"{''.join(mix_labels)}amix=inputs={len(active)}:duration=longest:dropout_transition=0:normalize=0,"
        f"alimiter=limit=0.96:level=disabled[mixout]"
    )

    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    cmd1 = [str(FFMPEG_EXE), "-y"] + in_args + ["-filter_complex", ";".join(fc_parts), "-map", "[mixout]", "-c:a", "pcm_s16le", str(tmp_mix)]
    pr1 = subprocess.run(cmd1, capture_output=True, text=True, creationflags=creationflags)
    if pr1.returncode != 0 or not tmp_mix.exists():
        raise RuntimeError("Eroare la mixarea canalelor stem.")

    try:
        fx = normalize_fx_params(fx_raw)
        if fx["enabled"]:
            extra_in, fx_args = build_ffmpeg_fx_args(fx, target_sr=48000, channels=2)
            cmd2 = [str(FFMPEG_EXE), "-y", "-i", str(tmp_mix)] + extra_in + fx_args
        else:
            cmd2 = [str(FFMPEG_EXE), "-y", "-i", str(tmp_mix)]

        fmt_l = fmt.lower()
        if fmt_l == "mp3":
            cmd2 += ["-c:a", "libmp3lame", "-b:a", f"{quality if quality.isdigit() else '320'}k"]
        elif fmt_l == "flac":
            cmd2 += ["-c:a", "flac", "-compression_level", "8"]
        elif fmt_l == "m4a":
            cmd2 += ["-c:a", "aac", "-b:a", "256k"]
        else:
            cmd2 += ["-c:a", "pcm_s24le" if quality == "24bit" else "pcm_s16le"]
        cmd2.append(str(out_path))

        pr2 = subprocess.run(cmd2, capture_output=True, text=True, creationflags=creationflags)
        if pr2.returncode != 0 or not out_path.exists():
            raise RuntimeError("Eroare la encodarea mixului final.")
    finally:
        tmp_mix.unlink(missing_ok=True)

    if source_path and Path(source_path).exists():
        src_meta, cov = extract_existing_metadata_and_cover(Path(source_path))
        src_meta["title"] = clean_base
        try:
            embed_rich_metadata(out_path, src_meta, jpeg_bytes=cov)
        except Exception:
            pass

    return {
        "file_path": str(out_path),
        "file_name": out_path.name,
        "file_size_mb": round(out_path.stat().st_size / (1024 * 1024), 2),
    }


stem_manager = StemManager()
