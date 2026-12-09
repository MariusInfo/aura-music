"""Build all NOXTRIX SVG, multi-resolution PNG, and multi-resolution ICO assets.

Reads the official NOXTRIX_ICON_SVG and NOXTRIX_MARK_SVG verbatim from
`scripts/build-noxtrix-icons.mjs`, rasterizes them at 1024x1024 / 512x512 via
Microsoft Edge Chromium (pywebview / WebView2 canvas) with full SVG filter
(neonGlow), gradient, and 32-bit RGBA alpha fidelity, then downsamples cleanly
with Pillow LANCZOS and packs multi-resolution Windows `.ico` binaries.
"""
from __future__ import annotations

import base64
import io
import re
import shutil
import struct
import sys
import threading
from pathlib import Path

from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
MJS_PATH = ROOT_DIR / "scripts" / "build-noxtrix-icons.mjs"
OUT_DIR = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else (ROOT_DIR / "assets" / "icons")
OPTIONAL_RASTER_SOURCE = ROOT_DIR / "noxtrix-source.png"


def extract_svg_from_mjs(mjs_text: str, const_name: str) -> str:
    m = re.search(rf"const\s+{re.escape(const_name)}\s*=\s*`([\s\S]*?)`;", mjs_text)
    if not m:
        raise RuntimeError(f"Could not extract {const_name} from {MJS_PATH}")
    return m.group(1)


def build_ico_buffer(entries: list[tuple[int, bytes]]) -> bytes:
    """Pack multi-resolution PNG frames into a valid Windows .ICO container (identical to buildIcoBuffer)."""
    header = struct.pack("<HHH", 0, 1, len(entries))
    dir_entries = bytearray()
    data_chunks = bytearray()
    offset = 6 + 16 * len(entries)

    for size, png_bytes in entries:
        dim = 0 if size >= 256 else size
        dir_entries.extend(
            struct.pack(
                "<BBBBHHII",
                dim,
                dim,
                0,
                0,
                1,
                32,
                len(png_bytes),
                offset,
            )
        )
        data_chunks.extend(png_bytes)
        offset += len(png_bytes)

    return bytes(header) + bytes(dir_entries) + bytes(data_chunks)


def rasterize_svgs_via_webview2(icon_svg: str, mark_svg: str) -> tuple[bytes, bytes]:
    """Rasterize both SVGs with Chromium/Skia inside a hidden pywebview Edge WebView2 window."""
    import webview  # type: ignore

    icon_b64 = base64.b64encode(icon_svg.encode("utf-8")).decode("ascii")
    mark_b64 = base64.b64encode(mark_svg.encode("utf-8")).decode("ascii")

    result: dict[str, bytes] = {}
    error_box: list[str] = []
    done = threading.Event()

    class _Api:
        def submit(self, icon_data_url: str, mark_data_url: str) -> bool:
            try:
                result["icon"] = base64.b64decode(icon_data_url.split(",", 1)[1])
                result["mark"] = base64.b64decode(mark_data_url.split(",", 1)[1])
            except Exception as exc:
                error_box.append(str(exc))
            finally:
                done.set()
                try:
                    win.destroy()
                except Exception:
                    pass
            return True

        def fail(self, msg: str) -> bool:
            error_box.append(str(msg))
            done.set()
            try:
                win.destroy()
            except Exception:
                pass
            return True

    html = f"""<!doctype html>
<html>
<head><meta charset="utf-8"><style>html,body{{margin:0;padding:0;background:transparent;overflow:hidden;}}</style></head>
<body>
<script>
function renderSvg(b64, w, h) {{
  return new Promise((resolve, reject) => {{
    const img = new Image();
    img.onload = () => {{
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, w, h);
      const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      const dx = (w - dw) / 2;
      const dy = (h - dh) / 2;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, dx, dy, dw, dh);
      resolve(c.toDataURL('image/png'));
    }};
    img.onerror = (e) => reject(new Error('SVG load error: ' + e));
    img.src = 'data:image/svg+xml;base64,' + b64;
  }});
}}
window.addEventListener('pywebviewready', async () => {{
  try {{
    const iconUrl = await renderSvg('{icon_b64}', 1024, 1024);
    const markUrl = await renderSvg('{mark_b64}', 512, 512);
    await window.pywebview.api.submit(iconUrl, markUrl);
  }} catch (err) {{
    await window.pywebview.api.fail(String(err));
  }}
}});
</script>
</body>
</html>"""

    win = webview.create_window(
        "NOXTRIX SVG Rasterizer",
        html=html,
        js_api=_Api(),
        width=64,
        height=64,
        hidden=True,
    )

    def _watchdog() -> None:
        if not done.wait(timeout=20.0):
            error_box.append("Timed out waiting for WebView2 SVG rasterization")
            try:
                win.destroy()
            except Exception:
                pass

    threading.Thread(target=_watchdog, daemon=True).start()
    webview.start(gui="edgechromium")

    if error_box:
        raise RuntimeError(f"WebView2 SVG rasterizer failed: {error_box[0]}")
    if "icon" not in result or "mark" not in result:
        raise RuntimeError("WebView2 SVG rasterizer returned no images")
    return result["icon"], result["mark"]


def fit_contain_rgba(img: Image.Image, size: int) -> bytes:
    src = img.convert("RGBA")
    if src.width == size and src.height == size:
        out = src
    else:
        scale = min(size / src.width, size / src.height)
        nw = max(1, int(round(src.width * scale)))
        nh = max(1, int(round(src.height * scale)))
        resized = src.resize((nw, nh), Image.Resampling.LANCZOS)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.alpha_composite(resized, ((size - nw) // 2, (size - nh) // 2))
    buf = io.BytesIO()
    out.save(buf, format="PNG", compress_level=9, optimize=True)
    return buf.getvalue()


def main() -> None:
    mjs_text = MJS_PATH.read_text(encoding="utf-8")
    icon_svg = extract_svg_from_mjs(mjs_text, "NOXTRIX_ICON_SVG")
    mark_svg = extract_svg_from_mjs(mjs_text, "NOXTRIX_MARK_SVG")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "noxtrix-icon.svg").write_text(icon_svg, encoding="utf-8")
    (OUT_DIR / "noxtrix-mark.svg").write_text(mark_svg, encoding="utf-8")

    icon_master_png, mark_master_png = rasterize_svgs_via_webview2(icon_svg, mark_svg)

    if OPTIONAL_RASTER_SOURCE.exists():
        print(f"[NOXTRIX] Sursa raster detectata: {OPTIONAL_RASTER_SOURCE}")
        icon_master_img = Image.open(OPTIONAL_RASTER_SOURCE).convert("RGBA")
    else:
        print("[NOXTRIX] Generare din vectorul SVG oficial via Chromium/Skia")
        icon_master_img = Image.open(io.BytesIO(icon_master_png)).convert("RGBA")

    mark_master_img = Image.open(io.BytesIO(mark_master_png)).convert("RGBA")

    png_sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024]
    ico_sizes = {16, 24, 32, 48, 64, 128, 256}
    ico_entries: list[tuple[int, bytes]] = []

    for size in png_sizes:
        png_bytes = fit_contain_rgba(icon_master_img, size)
        (OUT_DIR / f"icon-{size}x{size}.png").write_bytes(png_bytes)
        if size == 512:
            (OUT_DIR / "icon.png").write_bytes(png_bytes)
        if size == 32:
            (OUT_DIR / "tray-icon.png").write_bytes(png_bytes)
            (OUT_DIR / "favicon.png").write_bytes(png_bytes)
        if size in ico_sizes:
            ico_entries.append((size, png_bytes))

    ico_bytes = build_ico_buffer(ico_entries)
    (OUT_DIR / "icon.ico").write_bytes(ico_bytes)
    (OUT_DIR / "favicon.ico").write_bytes(ico_bytes)

    mark_png = fit_contain_rgba(mark_master_img, 256)
    (OUT_DIR / "noxtrix-mark.png").write_bytes(mark_png)

    # Mirror web-facing icons into static/icons/ and update legacy assets/aura_music.ico fallback
    static_icons = ROOT_DIR / "static" / "icons"
    static_icons.mkdir(parents=True, exist_ok=True)
    for fname in (
        "noxtrix-icon.svg",
        "noxtrix-mark.svg",
        "noxtrix-mark.png",
        "noxtrix-wordmark.svg",
        "noxtrix-wordmark.png",
        "favicon.ico",
        "favicon.png",
        "icon.png",
        "icon-128x128.png",
        "icon-256x256.png",
        "icon-512x512.png",
    ):
        src_f = OUT_DIR / fname
        if src_f.exists():
            shutil.copy2(src_f, static_icons / fname)

    # Also keep backward-compatible icon files updated in assets/ and .runtime/
    if (ROOT_DIR / "assets" / "aura_music.ico").exists():
        shutil.copy2(OUT_DIR / "icon.ico", ROOT_DIR / "assets" / "aura_music.ico")
    if (ROOT_DIR / ".runtime" / "aura_music.ico").exists():
        shutil.copy2(OUT_DIR / "icon.ico", ROOT_DIR / ".runtime" / "aura_music.ico")

    print(f"[NOXTRIX] Toate iconitele au fost generate cu succes in: {OUT_DIR}")


if __name__ == "__main__":
    main()
