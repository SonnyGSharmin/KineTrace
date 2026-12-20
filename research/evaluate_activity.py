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
GRAVITY = ("gravity.x", "gravity.y", "gravity.z")
UNITS = {"g": 9.80665, "m/s2": 1.0, "m/s²": 1.0}
HZ = 50
SIZE = 4 * HZ
SEED = 42
RESAMPLES = 10_000
WIDTHS = {"acceleration": 6, "imu": 12, "imu_gravity": 15}


def make_forest():
    """Fresh model for each held-out participant and feature set."""
    return RandomForestClassifier(n_estimators=100, random_state=SEED, class_weight="balanced")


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


def gravity_direction(axes):
    """Mean of the unit gravity vectors in device coordinates per full window."""
    length = np.linalg.norm(axes, axis=1, keepdims=True)
    if not np.isfinite(length).all() or np.any(length == 0):
        raise ValueError("Gravity must have a nonzero, finite direction on each row")
    unit = axes / length
    return unit[:len(unit) // SIZE * SIZE].reshape(-1, SIZE, 3).mean(axis=1)


def decompose(vector, gravity):
    """Signed parallel component and unsigned transverse length per sample."""
    length = np.linalg.norm(gravity, axis=-1, keepdims=True)
    if not np.isfinite(length).all() or np.any(length == 0):
        raise ValueError("Each sample requires a finite nonzero gravity vector")
    direction = gravity / length
    parallel = (vector * direction).sum(axis=-1)
    # Taking the norm of the residual avoids cancellation in squared lengths.
    horizontal = np.linalg.norm(vector - parallel[..., None] * direction, axis=-1)
    return parallel, horizontal


def scalar_features(signal):
    """Mean, population SD, RMS first derivative and 3–8 Hz share per window."""
    mean = signal.mean(axis=1)
    centered = signal - mean[:, None]
    derivative = np.diff(signal, axis=1) * HZ
    power = np.abs(np.fft.rfft(centered * np.hanning(SIZE), axis=1)) ** 2
    hz = np.fft.rfftfreq(SIZE, 1 / HZ)
    band = (hz >= 0.5) & (hz <= 8)
    denominator = power[:, band].sum(axis=1)
    high = power[:, band & (hz >= 3)].sum(axis=1)
    share = np.divide(high, denominator, out=np.zeros_like(high), where=denominator > 1e-12)
    return np.column_stack((mean, signal.std(axis=1), np.sqrt((derivative ** 2).mean(axis=1)), share))


def relative_summaries(acceleration, angular, gravity):
    """Use the same four projected signals in benchmarking and new-cohort validation."""
    signals = (*decompose(acceleration, gravity), *decompose(angular, gravity))
    return np.column_stack([scalar_features(s) for s in signals])


def read_trial(path, unit, with_gyro=False, with_gravity=False, relative=False, seen=None):
    """Select only input fields used for grouping, labeling or features."""
    samples = []
    if relative:
        with_gyro = with_gravity = True
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, strict=True)
        header = [x.strip().lower() for x in next(reader, [])]
        required = FIELDS + (GYRO if with_gyro or with_gravity else ()) + (GRAVITY if with_gravity else ())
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
    # Compare raw complete windows before deriving features. Ignore identifiers
    # and time offsets so renamed copies under another code cannot cross folds.
    window_count = len(samples) // SIZE
    raw = data[:window_count * SIZE, 1:].reshape(window_count, SIZE, -1)
    if seen is not None:
        for block in raw:
            key = np.where(block == 0, 0.0, block).tobytes()
            if seen.setdefault(key, group) != group:
                raise ValueError("A complete sensor window appears under two participant codes")
    with np.errstate(over="ignore", invalid="ignore"):
        matrix = features(data[:, 1:4] * UNITS[unit])
        if with_gyro or with_gravity:
            matrix = np.column_stack((matrix, features(data[:, 4:7])))
        if relative:
            matrix = np.column_stack((matrix, relative_summaries(
                raw[:, :, :3] * UNITS[unit], raw[:, :, 3:6], raw[:, :, 6:]
            )))
        elif with_gravity:
            matrix = np.column_stack((matrix, gravity_direction(data[:, 7:10])))
    if not np.isfinite(matrix).all() or np.max(np.abs(matrix)) > np.finfo(np.float32).max:
        raise ValueError("Measurements exceed the supported numeric range")
    return group, label, matrix, len(samples) % SIZE


def score(actual, predictions, labels):
    return {
        "accuracy": float(accuracy_score(actual, predictions)),
        "macro_f1": float(f1_score(actual, predictions, labels=labels, average="macro", zero_division=0)),
        "confusion_matrix": confusion_matrix(actual, predictions, labels=labels).tolist(),
    }


def bootstrap_interval(delta):
    """Percentile interval for the mean paired difference across people."""
    rng = np.random.default_rng(SEED)
    means = np.empty(RESAMPLES)
    # Keep memory bounded for cohorts with many participants.
    for start in range(0, RESAMPLES, 128):
        size = min(128, RESAMPLES - start)
        means[start:start + size] = rng.choice(delta, (size, len(delta))).mean(axis=1)
    return np.percentile(means, [2.5, 97.5]).tolist()


def paired_scores(y, groups, predictions, labels):
    """Predictions occupy the same window positions in every condition."""
    _, person = np.unique(groups, return_inverse=True)
    windows = np.bincount(person)
    correct = {name: pred == y for name, pred in predictions.items()}
    accuracies = {
        name: np.bincount(person, weights=mask) / windows
        for name, mask in correct.items()
    }
    models = {
        name: {
            **score(y, pred, labels),
            "correct": int(correct[name].sum()),
            "equal_person_accuracy": float(accuracies[name].mean()),
        }
        for name, pred in predictions.items()
    }
    comparisons = []
    names = list(predictions)
    for i, candidate in enumerate(names):
        for reference in names[:i]:
            delta = accuracies[candidate] - accuracies[reference]
            a, b = correct[reference], correct[candidate]
            comparisons.append({
                "reference": reference, "candidate": candidate,
                "equal_person_accuracy_difference": float(delta.mean()),
                "percentile_95_interval": bootstrap_interval(delta),
                "participant_wins": int((delta > 0).sum()),
                "participant_ties": int((delta == 0).sum()),
                "participant_losses": int((delta < 0).sum()),
                "matched_windows": {
                    "both_correct": int((a & b).sum()), "both_wrong": int((~a & ~b).sum()),
                    "candidate_only_correct": int((~a & b).sum()),
                    "reference_only_correct": int((a & ~b).sum()),
                },
            })
    return {
        "models": models, "comparisons": comparisons,
        "bootstrap": {
            "resampling_unit": "participant", "draws": RESAMPLES, "seed": SEED,
            "estimand": "candidate minus reference accuracy, equal weight per participant",
            "method": "Paired percentile bootstrap of held-out accuracies, no model refit",
        },
    }


def evaluate(folder, unit, with_gyro=False, compare=None):
    if unit not in UNITS:
        raise ValueError("Declare the input unit as g or m/s2")
    if compare not in (None, "imu", "gravity", "relative") or (compare and with_gyro):
        raise ValueError("Select a single mode, either --with-gyro or --compare imu|gravity|relative")
    with_gravity = compare in ("gravity", "relative")
    with_gyro = with_gyro or compare is not None
    paths = sorted(p for p in Path(folder).rglob("*") if p.is_file() and p.suffix.lower() == ".csv")
    if not paths:
        raise ValueError("No CSV trials found in the data directory")
    groups, targets, blocks = [], [], []
    dropped = 0
    seen = {}
    for index, path in enumerate(paths, start=1):
        try:
            group, label, matrix, remainder = read_trial(path, unit, with_gyro, with_gravity, compare == "relative", seen)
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

    # Nested feature blocks keep the same observations and held-out people.
    if compare == "relative":
        widths = {"acceleration": 6, "imu": 12, "gravity_relative": 28}
    elif compare:
        widths = {name: width for name, width in WIDTHS.items() if width <= x.shape[1]}
    else:
        widths = {"random_forest": x.shape[1]}
    predictions = {k: np.empty_like(y) for k in widths}
    baseline = np.empty_like(y)
    for train, test in LeaveOneGroupOut().split(x, y, groups):
        for name, width in widths.items():
            model = make_forest()
            model.fit(x[train, :width], y[train])
            predictions[name][test] = model.predict(x[test, :width])
        baseline[test] = max(labels, key=lambda k: np.sum(y[train] == k))

    if compare:
        scores = {"feature_counts": widths, **paired_scores(y, groups, predictions, labels)}
    else:
        scores = {"random_forest": score(y, predictions["random_forest"], labels)}
    return {
        "task": "activity recognition", "validation": "leave one participant out",
        "unit": unit, "sample_rate_hz": HZ, "window_samples": SIZE,
        **({"gyroscope_unit": "rad/s"} if with_gyro else {}),
        **({"feature_count": x.shape[1]} if with_gyro and not compare else {}),
        "trials": len(paths), "participants": int(np.unique(groups).size),
        "windows": len(y), "unused_tail_samples": dropped,
        "labels": labels, "confusion_axes": "rows observed, columns predicted",
        **scores,
        "training_majority": score(y, baseline, labels),
        "seed": SEED, "numpy": np.__version__, "scikit_learn": sklearn.__version__,
    }


def add_sensor_options(parser):
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--with-gyro", action="store_true", help="Use acceleration and angular velocity in rad/s")
    modes.add_argument("--compare", choices=("imu", "gravity", "relative"),
                       help="Compare acceleration vs IMU, optionally adding device orientation or gravity-relative features")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory containing one CSV per trial")
    parser.add_argument("--unit", choices=UNITS, required=True, help="Acceleration unit across all trials")
    add_sensor_options(parser)
    args = parser.parse_args()
    try:
        print(json.dumps(evaluate(args.directory, args.unit, args.with_gyro, args.compare), indent=2, allow_nan=False))
    except ValueError as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
