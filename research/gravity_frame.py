"""Compare three fixed feature sets on later MotionSense windows and a rigid axis change."""

import argparse
import csv
from itertools import islice
import json
from pathlib import Path

import numpy as np
import sklearn

if __package__:
    from . import evaluate_activity as ev, transfer as tr
else:
    import evaluate_activity as ev
    import transfer as tr


START, END = 900, 1300
WIDTHS = {"imu": 12, "imu_gravity": 15, "gravity_relative": 28}


def matrices(samples):
    """Build three alternatives, keeping the device-axis cue out of the third."""
    if samples.ndim != 3 or samples.shape[1:] != (ev.SIZE, 9) or not np.isfinite(samples).all():
        raise ValueError("Expected finite 200 × 9 sensor windows")
    device = tr.matrix(samples)
    imu = device[:, :WIDTHS["imu"]]
    relative = np.column_stack((imu, ev.relative_summaries(
        samples[:, :, :3] * ev.UNITS["g"], samples[:, :, 3:6], samples[:, :, 6:]
    )))
    if not np.isfinite(relative).all() or np.max(np.abs(relative)) > np.finfo(np.float32).max:
        raise ValueError("Invalid gravity-relative feature value")
    return {"imu": imu, "imu_gravity": device, "gravity_relative": relative}


def predict(short, later):
    """Use the same person split and fitted forest for each pair of test views."""
    train_x = matrices(short.samples)
    test_x = matrices(later.samples)
    rotated_x = matrices(tr.rotate(later.samples))
    for key in ("imu", "gravity_relative"):
        if not np.allclose(test_x[key], rotated_x[key], atol=1e-10, rtol=1e-10):
            raise ValueError(f"Rigid Z rotation changed the {key} representation")
    outputs = {k: np.empty((2, len(later.labels)), dtype=later.labels.dtype) for k in WIDTHS}
    visits = np.zeros(len(later.labels), dtype=int)
    for person in np.unique(short.people):
        train, test = short.people != person, later.people == person
        if not test.any() or set(short.labels[train]) != set(ev.ACTIVITIES):
            raise ValueError("Missing test participant or training class")
        visits[test] += 1
        for name in WIDTHS:
            model = ev.make_forest()
            model.fit(train_x[name][train], short.labels[train])
            outputs[name][0, test] = model.predict(test_x[name][test])
            outputs[name][1, test] = model.predict(rotated_x[name][test])
    if not np.all(visits == 1):
        raise ValueError("Every test window needs exactly one held-out prediction per view")
    return outputs


def load_later(root, prefixes):
    """Skip only files that lack the full later block, retaining the other tasks."""
    blocks, labels, people = [], [], []
    excluded = dict.fromkeys(ev.ACTIVITIES, 0)
    for trial in sorted(tr.LONG):
        label = trial.split("_")[0]
        for person in tr.PEOPLE:
            path = root / trial / f"sub_{person}.csv"
            with path.open(encoding="utf-8-sig", newline="") as source:
                reader = csv.reader(source, strict=True)
                next(reader, None)
                if sum(1 for _ in islice(reader, END)) < END:
                    excluded[label] += 1
                    continue
            samples, _ = tr.read_excerpt(path, START, END)
            blocks.append(samples)
            labels.extend([label] * len(samples))
            people.extend([person] * len(samples))
    if not blocks:
        raise ValueError("No complete later test blocks")
    return tr.Trials(np.concatenate(blocks), np.asarray(labels), np.asarray(people), prefixes), excluded


def run(root):
    short = tr.load(root, tr.TRIALS, tr.SKIP, tr.STOP)
    # Audit the earlier transfer slice for duplicate rows. It supplies no features.
    earlier = tr.load(root, tr.LONG, tr.STOP, tr.END)
    later, excluded = load_later(root, earlier.prefixes)
    matched = tr.integrity(short, later)
    tr.integrity(earlier, later)
    predictions = predict(short, later)
    summary = tr.summarize(later.labels, predictions, np.ones(len(later.labels), dtype=bool))
    if matched.all():
        raise ValueError("No trials remain after excluding matching prefixes")
    sensitivity = tr.summarize(later.labels, predictions, ~matched)
    contrasts = {}
    for i, view in enumerate(("original", "rotated")):
        held_out = {k: p[i] for k, p in predictions.items()}
        paired = ev.paired_scores(later.labels, later.people, held_out, ev.ACTIVITIES)
        contrasts[view] = [c for c in paired["comparisons"] if c["candidate"] == "gravity_relative"]
    return {
        "dataset": "MotionSense / A_DeviceMotion_data",
        "task": "Exploratory six-activity comparison on a later block of the same recordings",
        "validation": "Hold out one person, train on short trials of the other people",
        "participants": len(tr.PEOPLE), "training_participants_per_fold": len(tr.PEOPLE) - 1,
        "training_pool_windows": len(short.labels), "sample_rate_hz_nominal": ev.HZ,
        "window_samples": ev.SIZE, "training_directories": list(tr.TRIALS),
        "training_slice_half_open": [tr.SKIP, tr.STOP], "test_directories": list(tr.LONG),
        "test_slice_half_open": [START, END],
        "excluded_short_files_by_activity": excluded,
        "included_test_files": len(later.labels) // ((END - START) // ev.SIZE),
        "shared_test_rows_with_training_or_earlier_transfer": 0,
        "matching_prefix_trials": int(matched.sum()) // ((END - START) // ev.SIZE),
        "rotation": "Test only, +90 degrees about Z for all three vectors using the same fitted models",
        "feature_counts": WIDTHS, "labels": list(ev.ACTIVITIES),
        "confusion_axes": "rows observed, columns predicted",
        "all": summary, "excluding_matching_prefixes": sensitivity,
        "paired_comparisons": contrasts, "bootstrap": paired["bootstrap"],
        "seed": ev.SEED, "numpy": np.__version__, "scikit_learn": sklearn.__version__,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/MotionSense/A_DeviceMotion_data"))
    try:
        print(json.dumps(run(parser.parse_args().root), indent=2, allow_nan=False))
    except (ValueError, OSError, csv.Error) as exc:
        parser.error(str(exc))
