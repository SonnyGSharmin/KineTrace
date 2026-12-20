"""Validate the offline release, run both suites, and optionally rebuild the reports."""

import argparse
import base64
import hashlib
from pathlib import Path
import os
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from package_lab import build, SOURCE

ROOT = SOURCE.parents[2]
REPORTS = (
    ("benchmark.json", "benchmark_motionsense.py"),
    ("benchmark-imu.json", "benchmark_motionsense.py", "--with-gyro"),
    ("benchmark-paired.json", "benchmark_motionsense.py", "--compare", "gravity"),
    ("transfer.json", "transfer.py"),
    ("gravity-frame.json", "gravity_frame.py"),
)


def verify_bundle():
    html = build()
    scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
    manifest = re.findall(r'<script src="(.*?)"></script>', (SOURCE / "index.html").read_text("utf8"))
    if not scripts or scripts != [(SOURCE / name).read_text("utf8") for name in manifest]:
        raise ValueError("Packaged scripts differ from the lab source")
    digests = ["'sha256-" + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() + "'"
               for s in scripts]
    if ("script-src " + " ".join(digests) + ";" not in html or "connect-src 'none'" not in html
            or '<script src=' in html or 'rel="stylesheet"' in html):
        raise ValueError("Unexpected script, stylesheet or connection policy")
    return html


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reproduce", action="store_true", help="Refit classifiers and compare all saved reports")
    parser.add_argument("--root", type=Path, default=ROOT / "data/MotionSense/A_DeviceMotion_data")
    args = parser.parse_args()
    python = sys.executable
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1",
               MOTIONSENSE_ROOT=str(args.root.resolve()))
    with TemporaryDirectory() as workdir:
        bundle = Path(workdir) / "lab.html"
        bundle.write_text(verify_bundle(), encoding="utf8")
        tests = sorted((ROOT / "tests").glob("*.test.cjs"))
        subprocess.run(["node", "--test", *tests], check=True, cwd=ROOT, env=env)
        # Replay UI interactions using exactly the scripts embedded in the distribution.
        subprocess.run(["node", "--test", "tests/workspace.test.cjs"], check=True, cwd=ROOT,
                       env=dict(env, KINETRACE_BUNDLE=str(bundle)))
        subprocess.run([python, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"],
                       check=True, cwd=ROOT, env=env)
    if args.reproduce:
        for name, script, *options in REPORTS:
            print(f"Checking {name}", flush=True)
            result = subprocess.run([python, "research/" + script, "--root", args.root.resolve(), *options],
                                    check=True, stdout=subprocess.PIPE, cwd=ROOT, env=env)
            if result.stdout.decode("utf8").replace("\r\n", "\n") != (ROOT / "research" / name).read_text("utf8"):
                raise ValueError(f"Report changed: {name}. Check inputs, versions and method.")
    print("Verification passed.")


if __name__ == "__main__":
    main()
