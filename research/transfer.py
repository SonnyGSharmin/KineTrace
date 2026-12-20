"""Held-out MotionSense participants on later excerpts from different trial folders."""

import argparse
import csv
from dataclasses import dataclass
from itertools import islice
import json
from pathlib import Path

import numpy as np
import sklearn

if __package__:
    from . import evaluate_activity as ev
    from .benchmark_motionsense import SKIP, STOP, TRIALS
else:
    import evaluate_activity as ev
    from benchmark_motionsense import SKIP, STOP, TRIALS


LONG = ("dws_1", "ups_3", "sit_5", "std_6", "wlk_7", "jog_9")
PEOPLE = tuple(range(1, 25))
END = STOP + 2 * ev.SIZE
COLUMNS = tuple(f"{signal}.{axis}" for signal in ("userAcceleration", "rotationRate", "gravity")
                for axis in "xyz")


@dataclass
class Trials:
    samples: np.ndarray   # (windows, samples, channels), within-trial windows only
    labels: np.ndarray
    people: np.ndarray
    prefixes: dict       # raw first STOP rows by (activity, participant)


def read_excerpt(path, start, stop):
    """Verify source indices, allowing only the training excerpts to end early."""
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        header = next(reader, [])
        if any(header.count(name) != 1 for name in ("", *COLUMNS)):
            raise ValueError(f"Missing or duplicate index or channel in {path}")
        index = header.index("")
        columns = [header.index(name) for name in COLUMNS]
        samples = []
        for i, row in enumerate(islice(reader, stop)):
            if len(row) != len(header) or int(row[index]) != i:
                raise ValueError(f"Unexpected sample index or field count in {path}")
            samples.append([float(row[j]) for j in columns])
    if len(samples) < (stop if start >= STOP else start + ev.SIZE):
        raise ValueError(f"Incomplete excerpt in {path}")
    data = np.asarray(samples)
    if not np.isfinite(data).all():
        raise ValueError(f"Nonfinite measurement in {path}")
    data[data == 0] = 0  # Normalize signed zero for exact numeric comparisons.
    count = (len(samples) - start) // ev.SIZE
    return data[start:start + count * ev.SIZE].reshape(count, ev.SIZE, 9), data[:STOP]


def load(root, trials, start, stop):
    samples, labels, people, prefixes = [], [], [], {}
    # Match the training row order of benchmark_motionsense.py and its sorted CSV paths.
    for trial in sorted(trials):
        label = trial.split("_")[0]
        for person in PEOPLE:
            path = root / trial / f"sub_{person}.csv"
            block, prefixes[label, person] = read_excerpt(path, start, stop)
            samples.append(block)
            labels.extend([label] * len(block))
            people.extend([person] * len(block))
    return Trials(np.concatenate(samples), np.asarray(labels), np.asarray(people), prefixes)


def integrity(short, long):
    """Fail closed on any exact nine-channel sample shared by the selected slices."""
    seen = {row.tobytes() for row in short.samples.reshape(-1, 9)}
    if any(row.tobytes() in seen for row in long.samples.reshape(-1, 9)):
        raise ValueError("Shared sensor sample between selected short and long windows")
    if short.prefixes.keys() != long.prefixes.keys():
        raise ValueError("Different trial coverage")
    # Compare the common prefix length for every short/long trial pair, even
    # when a short file ends before index 500. Prefixes are audit data only.
    prefixes = {}
    for prefix in short.prefixes.values():
        prefixes.setdefault(len(prefix), set()).add(prefix.tobytes())
    matched = {key for key, values in long.prefixes.items()
               if any(values[:n].tobytes() in keys for n, keys in prefixes.items())}
    return np.array([(label, person) in matched for label, person in zip(long.labels, long.people)])


def rotate(samples):
    """Rotate each 3-vector by +90° around device Z, leaving time and labels unchanged."""
    xyz = samples.reshape(-1, 3)
    return np.column_stack((-xyz[:, 1], xyz[:, 0], xyz[:, 2])).reshape(samples.shape)


def matrix(samples):
    axes = samples.reshape(-1, 9)
    result = np.column_stack((
        ev.features(axes[:, :3] * ev.UNITS["g"]),
        ev.features(axes[:, 3:6]),
        ev.gravity_direction(axes[:, 6:]),
    ))
    if not np.isfinite(result).all() or np.max(np.abs(result)) > np.finfo(np.float32).max:
        raise ValueError("Invalid feature value")
    return result


def predict(short, long):
    train_x, test_x, rotated_x = matrix(short.samples), matrix(long.samples), matrix(rotate(long.samples))
    if not np.allclose(test_x[:, :12], rotated_x[:, :12], atol=1e-10, rtol=1e-10):
        raise ValueError("Rotation changed an invariant feature")
    predictions = {k: np.empty((2, len(long.labels)), dtype=long.labels.dtype) for k in ev.WIDTHS}
    visits = np.zeros(len(long.labels), dtype=int)
    sizes = []
    for person in np.unique(short.people):
        train = short.people != person
        test = long.people == person
        if not test.any() or set(short.labels[train]) != set(ev.ACTIVITIES):
            raise ValueError("Missing test person or missing activity in training fold")
        sizes.append(int(train.sum()))
        visits[test] += 1
        for name, width in ev.WIDTHS.items():
            forest = ev.make_forest()
            forest.fit(train_x[train, :width], short.labels[train])
            # Both conditions use the very same fitted model and holdout rows.
            predictions[name][0, test] = forest.predict(test_x[test, :width])
            predictions[name][1, test] = forest.predict(rotated_x[test, :width])
    if not np.all(visits == 1):
        raise ValueError("Every test window must have exactly one held-out prediction")
    return predictions, [min(sizes), max(sizes)]


def summarize(labels, predictions, mask):
    y = labels[mask]
    models = {}
    for name, pair in predictions.items():
        natural, rotated = pair[:, mask]
        changed = natural != rotated
        models[name] = {
            "original": {**ev.score(y, natural, ev.ACTIVITIES), "correct": int((y == natural).sum())},
            "rotated": {**ev.score(y, rotated, ev.ACTIVITIES), "correct": int((y == rotated).sum())},
            "changed_predictions": int(changed.sum()),
            "changed_by_observed_activity": [int((changed & (y == k)).sum()) for k in ev.ACTIVITIES],
            "correct_to_wrong": int(((natural == y) & changed).sum()),
            "wrong_to_correct": int(((rotated == y) & changed).sum()),
        }
    return {"windows": len(y), "models": models}


def transfer(root):
    short = load(root, TRIALS, SKIP, STOP)
    long = load(root, LONG, STOP, END)
    matched = integrity(short, long)
    if matched.all():
        raise ValueError("No trials remain for the matching-prefix sensitivity analysis")
    predictions, training_range = predict(short, long)
    return {
        "dataset": "MotionSense / A_DeviceMotion_data",
        "task": "Six-activity classification, repeated cohort, distinct trial folders",
        "validation": "Train on short excerpts of all other participants, test one person on long excerpts",
        "participants": len(PEOPLE), "training_participants_per_fold": len(PEOPLE) - 1,
        "sample_rate_hz_nominal": ev.HZ, "window_samples": ev.SIZE,
        "short_directories": list(TRIALS), "short_slice_half_open": [SKIP, STOP],
        "long_directories": list(LONG), "long_slice_half_open": [STOP, END],
        "training_pool_windows": len(short.labels), "training_windows_per_fold_min_max": training_range,
        "short_trials": len(short.prefixes), "long_trials": len(long.prefixes),
        "exact_nine_channel_rows_shared_between_selected_slices": 0,
        "matching_trial_prefix_pairs": int(matched.sum()) // 2,
        "rotation": "Test data only. Map each acceleration, rotation rate and gravity vector (x,y,z) to (-y,x,z).",
        "feature_counts": ev.WIDTHS, "labels": list(ev.ACTIVITIES),
        "confusion_axes": "rows observed, columns predicted",
        "all": summarize(long.labels, predictions, np.ones(len(matched), dtype=bool)),
        "excluding_matching_prefixes": summarize(long.labels, predictions, ~matched),
        "seed": ev.SEED, "numpy": np.__version__, "scikit_learn": sklearn.__version__,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/MotionSense/A_DeviceMotion_data"))
    try:
        print(json.dumps(transfer(parser.parse_args().root), indent=2, allow_nan=False))
    except (ValueError, OSError, csv.Error) as exc:
        parser.error(str(exc))
