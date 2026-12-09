from __future__ import annotations

import base64
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.lossless_analyzer import (  # noqa: E402
    SPEC_HEIGHT,
    SPEC_WIDTH,
    _resolve_bin,
    analyze_audio_quality,
)


def _run_ffmpeg(ff: str, args: list[str]) -> None:
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(
        [ff, "-y", "-v", "error", *args],
        capture_output=True,
        text=True,
        creationflags=flags,
        timeout=30,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg failed: {proc.stderr}")


def run_synthetic_tests() -> None:
    ff = _resolve_bin("ffmpeg")
    with tempfile.TemporaryDirectory() as td_raw:
        td = Path(td_raw)

        # 1. Full-band pink noise 44.1 kHz 16-bit Stereo FLAC -> TRUE_LOSSLESS (cutoff_hz > 21000)
        f_full = td / "fullband_16bit_44k.flac"
        _run_ffmpeg(
            ff,
            [
                "-f", "lavfi",
                "-i", "anoisesrc=d=5:c=pink:r=44100:a=0.35:s=1",
                "-f", "lavfi",
                "-i", "anoisesrc=d=5:c=pink:r=44100:a=0.35:s=2",
                "-filter_complex", "[0:a][1:a]amerge=inputs=2[aout]",
                "-map", "[aout]",
                "-c:a", "flac",
                "-sample_fmt", "s16",
                str(f_full),
            ],
        )

        # 2a. Brickwall 16 kHz lowpass saved as FLAC -> FAKE_LOSSLESS (cutoff ~16000)
        f_lp16 = td / "lowpass_16k_fake.flac"
        _run_ffmpeg(
            ff,
            [
                "-i", str(f_full),
                "-af", "firequalizer=gain='if(lt(f,16000),0,-60)':zero_phase=on",
                "-c:a", "flac",
                "-sample_fmt", "s16",
                str(f_lp16),
            ],
        )

        # 2b. Cascaded FFmpeg lowpass=f=16000 saved as FLAC -> FAKE_LOSSLESS
        f_lp16_iir = td / "lowpass_16k_iir.flac"
        _run_ffmpeg(
            ff,
            [
                "-i", str(f_full),
                "-af", "lowpass=f=16000:p=2,lowpass=f=16000:p=2,lowpass=f=16000:p=2,lowpass=f=16000:p=2",
                "-c:a", "flac",
                "-sample_fmt", "s16",
                str(f_lp16_iir),
            ],
        )

        # 2c. Real stereo MP3 128 kbps transcoded back to FLAC -> FAKE_LOSSLESS (cutoff ~16-17.5 kHz)
        f_mp3_128 = td / "native_128k.mp3"
        f_fake_mp3 = td / "mp3_128_transcoded.flac"
        _run_ffmpeg(ff, ["-i", str(f_full), "-c:a", "libmp3lame", "-b:a", "128k", str(f_mp3_128)])
        _run_ffmpeg(ff, ["-i", str(f_mp3_128), "-c:a", "flac", "-sample_fmt", "s16", str(f_fake_mp3)])

        # 3. 16-bit signal saved zero-padded in 24-bit FLAC -> is_zero_padded_24bit == True (PADDED_HIRES)
        f_padded24 = td / "zeropadded_24bit.flac"
        _run_ffmpeg(
            ff,
            [
                "-i", str(f_full),
                "-c:a", "flac",
                "-sample_fmt", "s32",
                "-bits_per_raw_sample", "24",
                str(f_padded24),
            ],
        )

        # 4. True Hi-Res 96 kHz / 24-bit full-band Stereo FLAC -> TRUE_HIRES
        f_hires = td / "true_hires_96k_24bit.flac"
        _run_ffmpeg(
            ff,
            [
                "-f", "lavfi",
                "-i", "anoisesrc=d=4:c=pink:r=96000:a=0.35:s=11",
                "-f", "lavfi",
                "-i", "anoisesrc=d=4:c=pink:r=96000:a=0.35:s=12",
                "-filter_complex", "[0:a][1:a]amerge=inputs=2[aout]",
                "-map", "[aout]",
                "-c:a", "flac",
                "-sample_fmt", "s32",
                "-bits_per_raw_sample", "24",
                str(f_hires),
            ],
        )

        # 5. Upsampled 44.1 kHz -> 96 kHz 24-bit -> PADDED_HIRES (cutoff ~22 kHz)
        f_upsampled = td / "upsampled_44_to_96.flac"
        _run_ffmpeg(
            ff,
            [
                "-i", str(f_full),
                "-ar", "96000",
                "-c:a", "flac",
                "-sample_fmt", "s32",
                "-bits_per_raw_sample", "24",
                str(f_upsampled),
            ],
        )

        # 6. Native stereo MP3 320 kbps -> LOSSY_HIGH
        f_mp3_320 = td / "native_320k.mp3"
        _run_ffmpeg(ff, ["-i", str(f_full), "-c:a", "libmp3lame", "-b:a", "320k", str(f_mp3_320)])

        cases = [
            ("fullband_16bit_44k", f_full),
            ("lowpass_16k_fake", f_lp16),
            ("lowpass_16k_iir", f_lp16_iir),
            ("mp3_128_transcoded", f_fake_mp3),
            ("zeropadded_24bit", f_padded24),
            ("true_hires_96k_24bit", f_hires),
            ("upsampled_44_to_96", f_upsampled),
            ("native_128k_mp3", f_mp3_128),
            ("native_320k_mp3", f_mp3_320),
        ]

        results = {}
        for name, fp in cases:
            t0 = time.perf_counter()
            r = analyze_audio_quality(str(fp))
            dt_ms = (time.perf_counter() - t0) * 1000.0
            results[name] = r
            m = r["metrics"]
            raw_spec = base64.b64decode(r["spectrogram"]["data_b64"])
            assert len(raw_spec) == SPEC_WIDTH * SPEC_HEIGHT
            assert len(r["spectrum_curve"]["freqs_hz"]) == 128
            print(
                f"{name:22s} | {r['verdict']:14s} | cut={r['cutoff_hz']:7.1f} Hz | "
                f"shelf={str(r['has_brickwall_shelf']):5s} ({r['shelf_drop_db']:4.1f} dB) | "
                f"bits={m['bit_depth_declared']}->{m['bit_depth_real']} pad={str(m['is_zero_padded_24bit']):5s} | "
                f"DR={m['dynamic_range_db']:4.1f} | {dt_ms:.0f}ms"
            )

        # Assertions matching specification
        r_full = results["fullband_16bit_44k"]
        assert r_full["verdict"] == "TRUE_LOSSLESS", f"Expected TRUE_LOSSLESS, got {r_full['verdict']}"
        assert r_full["cutoff_hz"] > 21000, f"Expected cutoff > 21000, got {r_full['cutoff_hz']}"

        r_lp16 = results["lowpass_16k_fake"]
        assert r_lp16["verdict"] == "FAKE_LOSSLESS", f"Expected FAKE_LOSSLESS, got {r_lp16['verdict']}"
        assert 15000 <= r_lp16["cutoff_hz"] <= 17000, f"Expected cutoff ~16000, got {r_lp16['cutoff_hz']}"

        r_lp16_iir = results["lowpass_16k_iir"]
        assert r_lp16_iir["verdict"] == "FAKE_LOSSLESS", f"Expected FAKE_LOSSLESS, got {r_lp16_iir['verdict']}"

        r_fmp3 = results["mp3_128_transcoded"]
        assert r_fmp3["verdict"] == "FAKE_LOSSLESS", f"Expected FAKE_LOSSLESS, got {r_fmp3['verdict']}"
        assert r_fmp3["cutoff_hz"] < 18500, f"Expected cutoff < 18500, got {r_fmp3['cutoff_hz']}"

        r_pad = results["zeropadded_24bit"]
        assert r_pad["metrics"]["is_zero_padded_24bit"] is True, "Expected is_zero_padded_24bit == True"
        assert r_pad["metrics"]["bit_depth_real"] == 16, f"Expected real 16-bit, got {r_pad['metrics']['bit_depth_real']}"
        assert r_pad["verdict"] == "PADDED_HIRES", f"Expected PADDED_HIRES, got {r_pad['verdict']}"

        r_hr = results["true_hires_96k_24bit"]
        assert r_hr["verdict"] == "TRUE_HIRES", f"Expected TRUE_HIRES, got {r_hr['verdict']}"
        assert r_hr["metrics"]["is_zero_padded_24bit"] is False
        assert r_hr["metrics"]["bit_depth_real"] == 24
        assert r_hr["cutoff_hz"] > 35000

        r_up = results["upsampled_44_to_96"]
        assert r_up["verdict"] == "PADDED_HIRES", f"Expected PADDED_HIRES, got {r_up['verdict']}"
        assert r_up["cutoff_hz"] <= 24000, f"Expected upsampled cutoff <= 24000, got {r_up['cutoff_hz']}"

        r_m128 = results["native_128k_mp3"]
        assert r_m128["verdict"] == "LOSSY_LOW", f"Expected LOSSY_LOW, got {r_m128['verdict']}"

        r_m320 = results["native_320k_mp3"]
        assert r_m320["verdict"] == "LOSSY_HIGH", f"Expected LOSSY_HIGH, got {r_m320['verdict']}"

        # FastAPI route smoke test (POST /api/analyzer/spectral & /api/analyzer/spectral-upload)
        import asyncio
        import httpx
        from app.server import STAGED_DIR, app as fastapi_app

        async def _test_api() -> None:
            transport = httpx.ASGITransport(app=fastapi_app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                r1 = await client.post("/api/analyzer/spectral", json={"file_path": str(f_full)})
                assert r1.status_code == 200, f"API spectral failed: {r1.status_code} {r1.text}"
                j1 = r1.json()
                assert j1["verdict"] == "TRUE_LOSSLESS"

                r_miss = await client.post("/api/analyzer/spectral", json={"file_path": str(td / "missing.flac")})
                assert r_miss.status_code == 404

                before_tmp = set(STAGED_DIR.glob("aura_spec_*")) if STAGED_DIR.exists() else set()
                with open(f_lp16, "rb") as fh:
                    r2 = await client.post(
                        "/api/analyzer/spectral-upload",
                        files={"file": ("uploaded_fake_16k.flac", fh, "audio/flac")},
                    )
                assert r2.status_code == 200, f"API upload failed: {r2.status_code} {r2.text}"
                j2 = r2.json()
                assert j2["verdict"] == "FAKE_LOSSLESS"
                assert j2["metadata"]["file_name"] == "uploaded_fake_16k.flac"
                after_tmp = set(STAGED_DIR.glob("aura_spec_*")) if STAGED_DIR.exists() else set()
                assert after_tmp == before_tmp, f"Temp upload file leaked: {after_tmp - before_tmp}"

        asyncio.run(_test_api())
        print("\nALL SYNTHETIC LOSSLESS ANALYZER & FASTAPI ROUTE TESTS PASSED!")


if __name__ == "__main__":
    run_synthetic_tests()
