"""Reproduce the fixed MotionSense subset from this fork. Run from repo root."""

import argparse
import csv
from itertools import islice
import json
from pathlib import Path
from tempfile import TemporaryDirectory

if __package__:
    from .evaluate_activity import FIELDS, GRAVITY, GYRO, HZ, SIZE, add_sensor_options, evaluate
else:
    from evaluate_activity import FIELDS, GRAVITY, GYRO, HZ, SIZE, add_sensor_options, evaluate

TRIALS = ("dws_11", "ups_12", "sit_13", "std_14", "wlk_15", "jog_16")
SUBJECTS = tuple(range(1, 25))
SKIP = 2 * HZ
STOP = 10 * HZ


def benchmark(root, with_gyro=False, compare=None):
    """Select the same trials and sample indices across sensor conditions."""
    columns = ["userAcceleration." + axis for axis in "xyz"]
    header = FIELDS
    if with_gyro or compare:
        columns.extend("rotationRate." + axis for axis in "xyz")
        header += GYRO
    if compare in ("gravity", "relative"):
        columns.extend(GRAVITY)
        header += GRAVITY
    with TemporaryDirectory() as temp:
        for trial in TRIALS:
            for subject in SUBJECTS:
                path = root / trial / f"sub_{subject}.csv"
                with path.open(encoding="utf-8-sig", newline="") as fp:
                    reader = csv.DictReader(fp)
                    if any((reader.fieldnames or []).count(k) != 1 for k in columns):
                        raise ValueError(f"Missing or duplicate sensor channels in {path}")
                    rows = list(islice(reader, STOP))
                if len(rows) < SKIP + SIZE:
                    raise ValueError(f"Too few samples in {path}")
                if any(int(row[""]) != index for index, row in enumerate(rows)):
                    raise ValueError(f"Unexpected sample index in {path}")
                out = Path(temp) / f"{trial}_{subject:02d}.csv"
                with out.open("w", newline="") as fp:
                    writer = csv.writer(fp)
                    writer.writerow(header)
                    for i, row in enumerate(rows[SKIP:]):
                        values = [row[key] for key in columns]
                        writer.writerow([subject, trial.split("_")[0], i * 1000 / HZ, *values])
        result = evaluate(temp, "g", with_gyro, compare)
    result["dataset"] = "MotionSense / A_DeviceMotion_data"
    result["trial_directories"] = list(TRIALS)
    result["sample_slice"] = [SKIP, STOP]
    result["timing"] = "Nominal 50 Hz from sample indices, no device timestamps"
    result["axes"] = "userAcceleration.x/y/z (assumed g), excludes gravity"
    if with_gyro or compare:
        result["axes"] = "userAcceleration.x/y/z (assumed g, gravity excluded) + rotationRate.x/y/z (assumed rad/s)"
    if compare == "gravity":
        result["axes"] += " + gravity.x/y/z (mean unit direction in device coordinates)"
    elif compare == "relative":
        result["axes"] += " + gravity.x/y/z (parallel and transverse motion)"
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/MotionSense/A_DeviceMotion_data"))
    add_sensor_options(parser)
    args = parser.parse_args()
    print(json.dumps(benchmark(args.root, args.with_gyro, args.compare), indent=2, allow_nan=False))
