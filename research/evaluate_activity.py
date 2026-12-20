"""Evaluate activity recognition on labeled, independent 50 Hz trials."""

import argparse
import csv
import json
from pathlib import Path

import numpy as np
import sklearn
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score
from sklearn.model_selection import LeaveOneGroupOut


ACTIVITIES = ("sit", "std", "wlk", "jog", "ups", "dws")
FIELDS = ("subject_id", "activity", "timestamp_ms", "ax", "ay", "az")
GYRO = ("gx", "gy", "gz")
UNITS = {"g": 9.80665, "m/s2": 1.0, "m/s²": 1.0}
HZ = 50
SIZE = 4 * HZ
SEED = 42


def features(axes):
    """One row per complete four-second XYZ window in m/s² or rad/s."""
    xyz = axes[:len(axes) // SIZE * SIZE].reshape(-1, SIZE, 3)
    magnitude = np.linalg.norm(xyz, axis=2)
    dynamic = xyz - xyz.mean(axis=1, keepdims=True)
    derivative = np.diff(xyz, axis=1) * HZ
    tapered = dynamic * np.hanning(SIZE)[None, :, None]
    power = (np.abs(np.fft.rfft(tapered, axis=1)) ** 2).sum(axis=2)
    hz = np.fft.rfftfreq(SIZE, 1 / HZ)
    band = (hz >= 0.5) & (hz <= 8)
    total = power[:, band].sum(axis=1)
    peak = hz[band][power[:, band].argmax(axis=1)]
    high = power[:, band & (hz >= 3)].sum(axis=1)
    present = total > 1e-12
    return np.column_stack((
        magnitude.mean(axis=1), magnitude.std(axis=1),
        np.sqrt((dynamic ** 2).sum(axis=2).mean(axis=1)),
        np.sqrt((derivative ** 2).sum(axis=2).mean(axis=1)),
        np.where(present, peak, 0.0),
        np.divide(high, total, out=np.zeros_like(total), where=present),
    ))


def read_trial(path, unit, with_gyro=False):
    """Select only input fields used for grouping, labeling or features."""
    samples = []
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, strict=True)
        header = [x.strip().lower() for x in next(reader, [])]
        required = FIELDS + GYRO if with_gyro else FIELDS
        if any(header.count(k) != 1 for k in required):
            raise ValueError("Expected exactly one of each header " + ", ".join(required))
        indices = [header.index(k) for k in required]
        for line, row in enumerate(reader, start=2):
            if len(row) != len(header):
                raise ValueError(f"Wrong field count on row {line}")
            person, activity, *values = [row[i].strip().casefold() for i in indices]
            if person in ("", "na", "n/a", "nan", "none", "null") or activity not in ACTIVITIES:
                raise ValueError(f"Missing participant code or invalid activity on row {line}")
            if not samples:
                group, label = person, activity
            elif group != person or label != activity:
                raise ValueError("Each file must describe a single participant and activity")
            try:
                samples.append([float(x) for x in values])
            except ValueError:
                raise ValueError(f"Missing or nonnumeric measurement on row {line}") from None

    if len(samples) < SIZE:
        raise ValueError(f"Need at least {SIZE} samples per trial")
    data = np.asarray(samples)
    if not np.isfinite(data).all():
        raise ValueError("Nonfinite measurement")
    times = data[:, 0]
    step = 1000 / HZ
    if (np.any(np.abs(np.diff(times) - step) > 2)
            or np.any(np.abs(times - times[0] - np.arange(len(times)) * step) > 2)):
        raise ValueError("Expected a 50 Hz grid with at most 2 ms interval error and drift")
    with np.errstate(over="ignore", invalid="ignore"):
        matrix = features(data[:, 1:4] * UNITS[unit])
        if with_gyro:
            matrix = np.column_stack((matrix, features(data[:, 4:7])))
    if not np.isfinite(matrix).all() or np.max(np.abs(matrix)) > np.finfo(np.float32).max:
        raise ValueError("Measurements exceed the supported numeric range")
    return group, label, matrix, len(samples) % SIZE


def score(actual, predictions, labels):
    return {
        "accuracy": float(accuracy_score(actual, predictions)),
        "macro_f1": float(f1_score(actual, predictions, labels=labels, average="macro", zero_division=0)),
        "confusion_matrix": confusion_matrix(actual, predictions, labels=labels).tolist(),
    }


def evaluate(folder, unit, with_gyro=False):
    if unit not in UNITS:
        raise ValueError("Declare the input unit as g or m/s2")
    paths = sorted(p for p in Path(folder).rglob("*") if p.is_file() and p.suffix.lower() == ".csv")
    if not paths:
        raise ValueError("No CSV trials found in the data directory")
    groups, targets, blocks = [], [], []
    dropped = 0
    for index, path in enumerate(paths, start=1):
        try:
            group, label, matrix, remainder = read_trial(path, unit, with_gyro)
        except (OSError, UnicodeError, csv.Error):
            raise ValueError(f"Trial {index} could not be read as UTF-8 CSV") from None
        except ValueError as exc:
            raise ValueError(f"Trial {index} — {exc}") from None
        groups.extend([group] * len(matrix))
        targets.extend([label] * len(matrix))
        blocks.append(matrix)
        dropped += remainder

    x = np.vstack(blocks)
    y, groups = np.asarray(targets), np.asarray(groups)
    labels = [k for k in ACTIVITIES if k in y]
    if len(labels) < 2:
        raise ValueError("Need at least two observed activities")
    for label in labels:
        if np.unique(groups[y == label]).size < 2:
            raise ValueError(f"Need at least two different participants for {label}")

    predictions, baseline = np.empty_like(y), np.empty_like(y)
    for train, test in LeaveOneGroupOut().split(x, y, groups):
        model = RandomForestClassifier(n_estimators=100, random_state=SEED, class_weight="balanced")
        model.fit(x[train], y[train])
        predictions[test] = model.predict(x[test])
        baseline[test] = max(labels, key=lambda k: np.sum(y[train] == k))

    return {
        "task": "activity recognition", "validation": "leave one participant out",
        "unit": unit, "sample_rate_hz": HZ, "window_samples": SIZE,
        **({"gyroscope_unit": "rad/s", "feature_count": x.shape[1]} if with_gyro else {}),
        "trials": len(paths), "participants": int(np.unique(groups).size),
        "windows": len(y), "unused_tail_samples": dropped,
        "labels": labels, "confusion_axes": "rows observed, columns predicted",
        "random_forest": score(y, predictions, labels),
        "training_majority": score(y, baseline, labels),
        "seed": SEED, "numpy": np.__version__, "scikit_learn": sklearn.__version__,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory containing one CSV per trial")
    parser.add_argument("--unit", choices=UNITS, required=True, help="Acceleration unit across all trials")
    parser.add_argument("--with-gyro", action="store_true", help="Require and include gx, gy, gz in rad/s")
    args = parser.parse_args()
    try:
        print(json.dumps(evaluate(args.directory, args.unit, args.with_gyro), indent=2, allow_nan=False))
    except ValueError as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
