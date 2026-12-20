"""Bundle the static lab into a single local HTML file without any dependencies."""

import base64
import hashlib
from pathlib import Path
import re

SOURCE = Path(__file__).resolve().parents[1] / "website" / "public" / "lab"


def build():
    html = (SOURCE / "index.html").read_text(encoding="utf8")
    css = (SOURCE / "lab.css").read_text(encoding="utf8")
    html = html.replace('<link rel="stylesheet" href="lab.css">', f"<style>{css}</style>")
    hashes = []

    def inline(match):
        js = (SOURCE / match[1]).read_text(encoding="utf8")
        if "</script" in js.lower():
            raise ValueError(f"Unsafe closing tag in {match[1]}")
        digest = base64.b64encode(hashlib.sha256(js.encode("utf8")).digest()).decode()
        hashes.append(f"'sha256-{digest}'")
        return f"<script>{js}</script>"

    html = re.sub(r'<script src="([a-z]+\.js)"></script>', inline, html)
    if '<script src=' in html or not hashes:
        raise ValueError("Unexpected lab script manifest")
    return html.replace("script-src 'self'", "script-src " + " ".join(hashes))


if __name__ == "__main__":
    output = Path("KineTrace-Signal-Lab.html")
    output.write_text(build(), encoding="utf8")
    print(f"Wrote {output.resolve()}")
