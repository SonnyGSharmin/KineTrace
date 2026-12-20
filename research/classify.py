"""Classify one unlabeled 50 Hz trial with a freshly fitted MotionSense forest."""

import argparse
import csv
import json
from pathlib import Path

import numpy as np

if __package__:
    from . import evaluate_activity as ev, gravity_frame as gf, transfer as tr
else:
    import evaluate_activity as ev
    import gravity_frame as gf
    import transfer as tr


ROOT = Path("data/MotionSense/A_DeviceMotion_data")
SI = ev.FIELDS[2:] + ev.GYRO
FORMATS = ("motionsense", "linear-si")


def offset_windows(windows):
    """Return 0-based windows with a large mean vector in presumed linear acceleration."""
    return np.flatnonzero(np.linalg.norm(windows[:, :, :3].mean(axis=1), axis=1) > 0.5).tolist()


def read_trial(path, fmt, relative=False):
    """Return complete windows in MotionSense units, plus dropped tail length."""
    if fmt not in FORMATS:
        raise ValueError("Specify motionsense or linear-si")
    native = fmt == "motionsense"
    with Path(path).open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        header = tuple(k.strip() for k in next(reader, []))
        if native:
            columns = ("", *tr.COLUMNS)
            attitude = ("attitude.roll", "attitude.pitch", "attitude.yaw")
            allowed = (columns, columns + attitude)
        else:
            columns = SI + (ev.GRAVITY if relative or any(k in header for k in ev.GRAVITY) else ())
            allowed = (columns,)
        if not any(sorted(header) == sorted(schema) for schema in allowed):
            raise ValueError("Unexpected columns. Check the format, index, sensor axes and gravity fields.")
        indices = [header.index(k) for k in columns]
        rows = []
        for i, row in enumerate(reader):
            if len(row) != len(header):
                raise ValueError(f"Wrong field count at sample {i}")
            try:
                rows.append([float(row[j]) for j in indices])
            except ValueError:
                raise ValueError(f"Invalid number at sample {i}") from None

    if len(rows) < ev.SIZE:
        raise ValueError(f"At least {ev.SIZE} samples required")
    data = np.asarray(rows)
    if not np.isfinite(data).all():
        raise ValueError("All measurements must be finite")
    clock, signals = data[:, 0], data[:, 1:]
    if native:
        if not np.array_equal(clock, np.arange(len(data))):
            raise ValueError("Expected consecutive MotionSense sample indices starting at zero")
    else:
        step = 1000 / ev.HZ
        if (np.any(np.abs(np.diff(clock) - step) > 2)
                or np.any(np.abs(clock - clock[0] - np.arange(len(clock)) * step) > 2)):
            raise ValueError("Expected 50 Hz timestamps within 2 ms of each interval and the full grid")
        signals[:, :3] /= ev.UNITS["g"]

    if signals.shape[1] == 9 and np.any(np.linalg.norm(signals[:, 6:], axis=1) == 0):
        raise ValueError("Gravity vectors must be nonzero")
    n, tail = divmod(len(rows), ev.SIZE)
    windows = signals[:n * ev.SIZE].reshape(n, ev.SIZE, -1)
    for start in (0, 3):
        xyz = windows[:, :, start:start + 3]
        if np.any(np.all(xyz == xyz[:, :1, :], axis=(1, 2))):
            raise ValueError("A window contains a flat accelerometer or gyroscope signal")
    # MotionSense explicitly separates userAcceleration and gravity. Its real
    # jogging trials can exceed this engineering threshold during valid movement.
    if not native and offset_windows(windows):
        raise ValueError("Mean acceleration exceeds 0.5 g. Check units and remove gravity before use.")
    return windows, tail


def feature_matrix(windows, relative):
    if relative:
        return gf.matrices(windows)["gravity_relative"]
    raw = windows.reshape(-1, windows.shape[2])
    return np.column_stack((ev.features(raw[:, :3] * ev.UNITS["g"]), ev.features(raw[:, 3:6])))


def guard_overlap(training, query):
    """Check every scored row, even where input and training windows are offset."""
    def keys(block):
        # Rounding absorbs conversion noise from linear-si. Tuples normalize signed zero.
        return map(tuple, block[:, :, :6].reshape(-1, 6).round(12))

    known = set(keys(training))
    if any(row in known for row in keys(query)):
        raise ValueError("Input shares sensor samples with training. Use an independent trial or exclude its participant.")


def classify(path, fmt, *, root=ROOT, relative=False, exclude=None):
    if exclude is not None and exclude not in tr.PEOPLE:
        raise ValueError("MotionSense participant must be in 1–24")
    with np.errstate(over="raise", invalid="raise"):
        query, tail = read_trial(path, fmt, relative)
        try:
            reference = tr.load(Path(root), tr.TRIALS, tr.SKIP, tr.STOP)
        except ValueError:
            raise ValueError("Invalid MotionSense training excerpt. Check the reference dataset.") from None
        keep = reference.people != exclude if exclude is not None else np.ones(len(reference.labels), dtype=bool)
        train = reference.samples[keep]
        guard_overlap(train, query)
        x = feature_matrix(train, relative)
        test = feature_matrix(query, relative)
        if not np.isfinite(test).all() or np.max(np.abs(test)) > np.finfo(np.float32).max:
            raise ValueError("Invalid input features")
    model = ev.make_forest()
    model.fit(x, reference.labels[keep])
    support = model.predict_proba(test)

    def winner(scores):
        best = int(scores.argmax())
        return {"activity": str(model.classes_[best]), "support": round(float(scores[best]), 6)}

    return {
        "task": "six-activity classification",
        "model": "gravity_relative" if relative else "imu", "features": x.shape[1],
        "training_participants": len(np.unique(reference.people[keep])), "training_windows": len(x),
        "sample_rate_hz": ev.HZ, "timing": "nominal" if fmt == "motionsense" else "timestamp_ms",
        "window_samples": ev.SIZE, "unused_tail_samples": tail, "seed": ev.SEED,
        "review": {
            "offset_threshold_g": 0.5,
            "high_mean_start_samples": [i * ev.SIZE for i in offset_windows(query)],
            "handling": "Flagged windows retained" if fmt == "motionsense" else "Reject high mean",
        },
        "support_definition": "Uncalibrated forest support. Trial label uses mean class support across windows.",
        "trial": winner(support.mean(axis=0)),
        "windows": [{"start_sample": i * ev.SIZE, **winner(row)} for i, row in enumerate(support)],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trial", type=Path, help="One UTF-8 CSV of a single activity")
    parser.add_argument("--format", choices=FORMATS, required=True, help="Both formats require gravity-removed acceleration")
    parser.add_argument("--root", type=Path, default=ROOT, help="MotionSense A_DeviceMotion_data directory")
    parser.add_argument("--exclude-participant", type=int, help="Exclude this MotionSense participant (1–24) from training")
    parser.add_argument("--gravity-relative", action="store_true", help="Use synchronized gravity direction and 28 features")
    args = parser.parse_args()
    try:
        report = classify(args.trial, args.format, root=args.root, relative=args.gravity_relative,
                          exclude=args.exclude_participant)
        print(json.dumps(report, indent=2, allow_nan=False))
    except (OSError, csv.Error, UnicodeError):
        parser.error("Could not read trial or reference CSV. Check paths and UTF-8 encoding.")
    except FloatingPointError:
        parser.error("Sensor values exceed supported range.")
    except ValueError as exc:
        parser.error(str(exc))
