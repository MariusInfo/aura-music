from __future__ import annotations

import asyncio
import ctypes
import math
import os
import threading
import time
import uuid
from ctypes import wintypes
from typing import Optional

import numpy as np

NUM_BANDS = 48
FFT_SIZE = 2048


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]

    @classmethod
    def from_str(cls, s: str) -> "_GUID":
        return cls.from_buffer_copy(uuid.UUID(s).bytes_le)


class _WAVEFORMATEX(ctypes.Structure):
    _fields_ = [
        ("wFormatTag", wintypes.WORD),
        ("nChannels", wintypes.WORD),
        ("nSamplesPerSec", wintypes.DWORD),
        ("nAvgBytesPerSec", wintypes.DWORD),
        ("nBlockAlign", wintypes.WORD),
        ("wBitsPerSample", wintypes.WORD),
        ("cbSize", wintypes.WORD),
    ]


class _WAVEFORMATEXTENSIBLE(ctypes.Structure):
    _fields_ = [
        ("Format", _WAVEFORMATEX),
        ("wValidBitsPerSample", wintypes.WORD),
        ("dwChannelMask", wintypes.DWORD),
        ("SubFormat", _GUID),
    ]


_CLSID_MMDEVICE_ENUMERATOR = _GUID.from_str("{BCDE0395-E52F-467C-8E3D-C4579291692E}")
_IID_IMMDEVICE_ENUMERATOR = _GUID.from_str("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
_IID_IAUDIO_CLIENT = _GUID.from_str("{1CB9AD4C-DBFA-4C32-B178-C2F568A703B2}")
_IID_IAUDIO_CAPTURE_CLIENT = _GUID.from_str("{C8ADBD64-E71E-48A0-A4DE-185C395CD317}")
_KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = uuid.UUID("{00000003-0000-0010-8000-00AA00389B71}").bytes_le
_KSDATAFORMAT_SUBTYPE_PCM = uuid.UUID("{00000001-0000-0010-8000-00AA00389B71}").bytes_le


def _vcall(ptr, idx: int, restype, *argtypes):
    vtbl = ctypes.cast(ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
    return ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)(vtbl[idx])


def _com_release(ptr) -> None:
    if ptr and ptr.value:
        try:
            _vcall(ptr, 2, wintypes.ULONG)(ptr)
        except Exception:
            pass


class WasapiSpectrumEngine:
    """
    Zero-dependency Windows WASAPI Loopback real-time FFT spectrum engine.
    Starts ONLY while at least one client subscribes (0% CPU / 0 RAM when idle).
    Outputs 48 logarithmic musical frequency bands (uint8 0..255) at ~45 FPS.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: int = 0
        self._stop_evt = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._latest_bytes: bytes = bytes(NUM_BANDS)
        self._latest_seq: int = 0
        self._active: bool = False

    def acquire(self) -> None:
        if os.name != "nt":
            return
        with self._lock:
            self._subscribers += 1
            if self._thread is None or not self._thread.is_alive():
                self._stop_evt.clear()
                self._thread = threading.Thread(
                    target=self._capture_loop,
                    name="aura-wasapi-spectrum",
                    daemon=True,
                )
                self._thread.start()

    def release(self) -> None:
        with self._lock:
            self._subscribers = max(0, self._subscribers - 1)
            if self._subscribers == 0:
                self._stop_evt.set()

    def get_latest(self) -> tuple[int, bytes, bool]:
        return self._latest_seq, self._latest_bytes, self._active

    def _build_band_edges(self, sample_rate: int) -> list[tuple[int, int]]:
        n_bins = FFT_SIZE // 2 + 1
        hz_per_bin = sample_rate / float(FFT_SIZE)
        f_min = 32.0
        f_max = min(14500.0, sample_rate * 0.46)
        freqs = np.geomspace(f_min, f_max, NUM_BANDS + 1)
        edges: list[tuple[int, int]] = []
        for i in range(NUM_BANDS):
            b0 = max(1, int(math.floor(freqs[i] / hz_per_bin)))
            b1 = max(b0 + 1, int(math.ceil(freqs[i + 1] / hz_per_bin)))
            b1 = min(n_bins, b1)
            edges.append((b0, b1))
        return edges

    def _capture_loop(self) -> None:
        ole32 = ctypes.oledll.ole32
        com_inited = False
        try:
            hr = ole32.CoInitializeEx(None, 0)  # COINIT_MULTITHREADED
            com_inited = hr in (0, 1)
        except Exception:
            com_inited = False

        hann = np.hanning(FFT_SIZE).astype(np.float32)
        ring = np.zeros(FFT_SIZE, dtype=np.float32)
        smooth = np.zeros(NUM_BANDS, dtype=np.float32)
        agc_peak = 0.25

        try:
            while not self._stop_evt.is_set():
                enum_ptr = ctypes.c_void_p()
                dev_ptr = ctypes.c_void_p()
                ac_ptr = ctypes.c_void_p()
                cap_ptr = ctypes.c_void_p()
                fmt_ptr = ctypes.POINTER(_WAVEFORMATEX)()
                started = False

                try:
                    ole32.CoCreateInstance(
                        ctypes.byref(_CLSID_MMDEVICE_ENUMERATOR),
                        None,
                        23,
                        ctypes.byref(_IID_IMMDEVICE_ENUMERATOR),
                        ctypes.byref(enum_ptr),
                    )
                    _vcall(
                        enum_ptr,
                        4,
                        ctypes.HRESULT,
                        ctypes.c_int,
                        ctypes.c_int,
                        ctypes.POINTER(ctypes.c_void_p),
                    )(enum_ptr, 0, 1, ctypes.byref(dev_ptr))

                    _vcall(
                        dev_ptr,
                        3,
                        ctypes.HRESULT,
                        ctypes.POINTER(_GUID),
                        wintypes.DWORD,
                        ctypes.c_void_p,
                        ctypes.POINTER(ctypes.c_void_p),
                    )(dev_ptr, ctypes.byref(_IID_IAUDIO_CLIENT), 23, None, ctypes.byref(ac_ptr))

                    _vcall(
                        ac_ptr,
                        8,
                        ctypes.HRESULT,
                        ctypes.POINTER(ctypes.POINTER(_WAVEFORMATEX)),
                    )(ac_ptr, ctypes.byref(fmt_ptr))

                    wf = fmt_ptr.contents
                    n_ch = max(1, int(wf.nChannels))
                    sr = max(8000, int(wf.nSamplesPerSec))
                    bits = int(wf.wBitsPerSample)
                    is_float = wf.wFormatTag == 3
                    if wf.wFormatTag == 0xFFFE:  # WAVE_FORMAT_EXTENSIBLE
                        ext = ctypes.cast(fmt_ptr, ctypes.POINTER(_WAVEFORMATEXTENSIBLE)).contents
                        sub_bytes = bytes(ext.SubFormat)
                        is_float = sub_bytes == _KSDATAFORMAT_SUBTYPE_IEEE_FLOAT

                    # AUDCLNT_SHAREMODE_SHARED=0, AUDCLNT_STREAMFLAGS_LOOPBACK=0x00020000
                    _vcall(
                        ac_ptr,
                        3,
                        ctypes.HRESULT,
                        ctypes.c_int,
                        wintypes.DWORD,
                        ctypes.c_longlong,
                        ctypes.c_longlong,
                        ctypes.c_void_p,
                        ctypes.c_void_p,
                    )(ac_ptr, 0, 0x00020000, 1_000_000, 0, fmt_ptr, None)

                    _vcall(
                        ac_ptr,
                        14,
                        ctypes.HRESULT,
                        ctypes.POINTER(_GUID),
                        ctypes.POINTER(ctypes.c_void_p),
                    )(ac_ptr, ctypes.byref(_IID_IAUDIO_CAPTURE_CLIENT), ctypes.byref(cap_ptr))

                    _vcall(ac_ptr, 10, ctypes.HRESULT)(ac_ptr)
                    started = True
                    self._active = True

                    get_next_pkt = _vcall(cap_ptr, 5, ctypes.HRESULT, ctypes.POINTER(wintypes.UINT))
                    get_buffer = _vcall(
                        cap_ptr,
                        3,
                        ctypes.HRESULT,
                        ctypes.POINTER(ctypes.c_void_p),
                        ctypes.POINTER(wintypes.UINT),
                        ctypes.POINTER(wintypes.DWORD),
                        ctypes.POINTER(ctypes.c_uint64),
                        ctypes.POINTER(ctypes.c_uint64),
                    )
                    release_buf = _vcall(cap_ptr, 4, ctypes.HRESULT, wintypes.UINT)
                    band_edges = self._build_band_edges(sr)

                    pkt_len = wintypes.UINT(0)
                    data_ptr = ctypes.c_void_p()
                    num_frames = wintypes.UINT(0)
                    flags = wintypes.DWORD(0)
                    dev_pos = ctypes.c_uint64(0)
                    qpc_pos = ctypes.c_uint64(0)

                    while not self._stop_evt.is_set():
                        got_audio = False
                        while True:
                            get_next_pkt(cap_ptr, ctypes.byref(pkt_len))
                            if pkt_len.value == 0:
                                break
                            get_buffer(
                                cap_ptr,
                                ctypes.byref(data_ptr),
                                ctypes.byref(num_frames),
                                ctypes.byref(flags),
                                ctypes.byref(dev_pos),
                                ctypes.byref(qpc_pos),
                            )
                            nf = int(num_frames.value)
                            try:
                                if nf > 0:
                                    got_audio = True
                                    if (flags.value & 0x2) or not data_ptr.value:
                                        mono = np.zeros(nf, dtype=np.float32)
                                    elif is_float and bits == 32:
                                        raw = np.ctypeslib.as_array(
                                            ctypes.cast(data_ptr, ctypes.POINTER(ctypes.c_float)),
                                            shape=(nf * n_ch,),
                                        ).reshape(nf, n_ch)
                                        mono = (raw[:, 0] + raw[:, 1]) * 0.5 if n_ch >= 2 else raw[:, 0]
                                    elif bits == 16:
                                        raw = np.ctypeslib.as_array(
                                            ctypes.cast(data_ptr, ctypes.POINTER(ctypes.c_int16)),
                                            shape=(nf * n_ch,),
                                        ).reshape(nf, n_ch).astype(np.float32) / 32768.0
                                        mono = (raw[:, 0] + raw[:, 1]) * 0.5 if n_ch >= 2 else raw[:, 0]
                                    elif bits == 32:
                                        raw = np.ctypeslib.as_array(
                                            ctypes.cast(data_ptr, ctypes.POINTER(ctypes.c_int32)),
                                            shape=(nf * n_ch,),
                                        ).reshape(nf, n_ch).astype(np.float32) / 2147483648.0
                                        mono = (raw[:, 0] + raw[:, 1]) * 0.5 if n_ch >= 2 else raw[:, 0]
                                    else:
                                        mono = np.zeros(nf, dtype=np.float32)

                                    if nf >= FFT_SIZE:
                                        ring[:] = mono[-FFT_SIZE:]
                                    else:
                                        ring[:-nf] = ring[nf:]
                                        ring[-nf:] = mono
                            finally:
                                release_buf(cap_ptr, nf)

                        if not got_audio:
                            # Decay ring cleanly toward silence when audio pauses/stops
                            ring *= 0.80

                        # Compute real Hann-windowed FFT spectrum
                        spec = np.abs(np.fft.rfft(ring * hann)) / (FFT_SIZE * 0.25)
                        rms = float(np.sqrt(np.mean(ring * ring)))

                        # Gentle adaptive gain so quiet & loud playback both look lively
                        if rms > 0.0015:
                            agc_peak = max(rms, agc_peak * 0.992)
                            gain = min(3.2, 0.36 / max(0.03, agc_peak))
                        else:
                            gain = 1.0

                        bands = np.empty(NUM_BANDS, dtype=np.float32)
                        for idx, (b0, b1) in enumerate(band_edges):
                            seg = spec[b0:b1]
                            val = float(np.max(seg)) * gain if seg.size else 0.0
                            # Slight perceptual tilt so mids & highs dance nicely alongside bass
                            tilt = 1.0 + (idx / float(NUM_BANDS)) * 1.15
                            db = 20.0 * math.log10(max(1e-6, val * tilt))
                            norm = max(0.0, min(1.0, (db + 54.0) / 48.0))
                            bands[idx] = norm

                        # Fast attack, silky smooth musical decay (matches WebAudio AnalyserNode!)
                        attack = bands > smooth
                        smooth = np.where(attack, smooth * 0.32 + bands * 0.68, smooth * 0.76 + bands * 0.24)
                        if rms < 0.0005:
                            smooth *= 0.72

                        self._latest_bytes = np.clip(smooth * 255.0, 0, 255).astype(np.uint8).tobytes()
                        self._latest_seq += 1
                        time.sleep(0.022)  # ~45 FPS

                except Exception:
                    self._active = False
                    self._latest_bytes = bytes(NUM_BANDS)
                    time.sleep(0.45)
                finally:
                    self._active = False
                    if started:
                        try:
                            _vcall(ac_ptr, 11, ctypes.HRESULT)(ac_ptr)
                        except Exception:
                            pass
                    if fmt_ptr:
                        try:
                            ole32.CoTaskMemFree(fmt_ptr)
                        except Exception:
                            pass
                    _com_release(cap_ptr)
                    _com_release(ac_ptr)
                    _com_release(dev_ptr)
                    _com_release(enum_ptr)
        finally:
            self._active = False
            self._latest_bytes = bytes(NUM_BANDS)
            if com_inited:
                try:
                    ole32.CoUninitialize()
                except Exception:
                    pass


wasapi_spectrum = WasapiSpectrumEngine()
