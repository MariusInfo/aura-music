from __future__ import annotations

import re

APP_VERSION = "1.6.1"
GITHUB_REPO = "MariusInfo/aura-studio"
RELEASES_API_URL = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
RELEASES_PAGE_URL = f"https://github.com/{GITHUB_REPO}/releases/latest"


def normalize_version(raw: str) -> str:
    s = (raw or "").strip().lstrip("vV")
    m = re.match(r"^(\d+(?:\.\d+)*)", s)
    return m.group(1) if m else "0.0.0"


def parse_version(raw: str) -> tuple[int, ...]:
    norm = normalize_version(raw)
    parts = [int(p) for p in norm.split(".") if p.isdigit()]
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def is_newer_version(candidate: str, current: str = APP_VERSION) -> bool:
    return parse_version(candidate) > parse_version(current)
