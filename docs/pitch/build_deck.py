"""Build the self-contained pitch deck: inline assets/*.png into the template.

Usage (from the repo root):  python docs/pitch/build_deck.py
Output: docs/pitch/RehabLoop_Pitch_Deck.html (single file, works offline).
"""

import base64
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATE = HERE / "deck.template.html"
OUTPUT = HERE / "RehabLoop_Pitch_Deck.html"


def inline(match: re.Match[str]) -> str:
    image = HERE / "assets" / match.group(1)
    encoded = base64.b64encode(image.read_bytes()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


html = re.sub(r"\{\{IMG:([\w.-]+)\}\}", inline, TEMPLATE.read_text(encoding="utf-8"))
OUTPUT.write_text(html, encoding="utf-8")
print(f"wrote {OUTPUT.name} ({OUTPUT.stat().st_size // 1024} KB)")
