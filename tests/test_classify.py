"""Classifier contract checks. Set MOTIONSENSE_ROOT to test a separate data copy."""

import csv
from itertools import islice
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from research import classify as c


DATA = Path(os.environ.get("MOTIONSENSE_ROOT", Path(__file__).resolve().parents[1] / c.ROOT))


class ClassifyTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "private-name.csv"
        n = np.arange(407)
        wave = np.sin(n * 2 * np.pi / 25)
        self.rows = [[i * 20, w, 0, 0, 0, 0.2 * w, 0, 0, 0, -1] for i, w in zip(n, wave)]

    def write(self, rows, header=c.SI + c.ev.GRAVITY):
        with self.path.open("w", newline="") as out:
            writer = csv.writer(out)
            writer.writerow(header)
            writer.writerows(rows)

    def test_format_and_feature_parity(self):
        self.write(self.rows)
        x, tail = c.read_trial(self.path, "linear-si", True)
        self.assertEqual((x.shape, tail), ((2, 200, 9), 7))
        self.write([[i, row[1] / 9.80665, *row[2:]] for i, row in enumerate(self.rows)], ("", *c.tr.COLUMNS))
        native = c.read_trial(self.path, "motionsense", True)[0]
        np.testing.assert_allclose(x, native)
        np.testing.assert_allclose(c.feature_matrix(x, False), c.gf.matrices(native)["imu"])
        self.assertEqual(c.feature_matrix(x, True).shape, (2, 28))
        self.write([row[:7] for row in self.rows], c.SI)
        self.assertEqual(c.read_trial(self.path, "linear-si")[0].shape, (2, 200, 6))
        with self.assertRaises(ValueError):
            c.read_trial(self.path, "linear-si", True)

    def test_invalid_samples_and_timing(self):
        for col, value in [(0, 390), (0, 420), (1, "bad"), (3, ""), (6, np.nan), (7, np.inf), (9, 0)]:
            rows = [r.copy() for r in self.rows]
            rows[20][col] = value
            with self.subTest(col=col, value=value), self.assertRaises(ValueError):
                self.write(rows)
                c.read_trial(self.path, "linear-si")
        for rows in [self.rows[:199], [[*r[:3], 9.81, *r[4:]] for r in self.rows],
                     [[*r[:5], 0, *r[6:]] for r in self.rows],
                     [[r[0], 0, *r[2:]] for r in self.rows]]:
            self.write(rows)
            with self.assertRaises(ValueError):
                c.read_trial(self.path, "linear-si")
        self.write(self.rows, ("", *c.tr.COLUMNS))
        with self.assertRaisesRegex(ValueError, "indices"):
            c.read_trial(self.path, "motionsense")
        self.write(self.rows, (*c.SI, "gx", "gy", "gz"))
        with self.assertRaisesRegex(ValueError, "columns"):
            c.read_trial(self.path, "linear-si")

    def test_explicit_linear_channel_preserves_a_high_mean_motion_window(self):
        # High mean is ambiguous in generic inputs but must not silently
        # remove part of a recording that already separates gravity.
        rows = [[i, row[1] / 9.80665 + (0.7 if i >= 200 else 0), *row[2:]]
                for i, row in enumerate(self.rows)]
        self.write(rows, ("", *c.tr.COLUMNS))
        signals, tail = c.read_trial(self.path, "motionsense", True)
        self.assertEqual(tail, 7)
        self.assertEqual(c.offset_windows(signals), [1])
        self.assertEqual(len(signals), 2)
        self.write([[i * 20, ax * 9.80665, *rest] for i, ax, *rest in rows])
        with self.assertRaisesRegex(ValueError, "0.5 g"):
            c.read_trial(self.path, "linear-si", True)

    def test_leakage_guard_catches_offset_inputs(self):
        train = np.random.default_rng(11).normal(size=(3, 200, 9))
        query = train.reshape(-1, 9)[100:500, :6].reshape(2, 200, 6).copy()
        query[:, :, :3] *= 9.80665
        query[:, :, :3] /= 9.80665
        with self.assertRaisesRegex(ValueError, "shares sensor samples"):
            c.guard_overlap(train, query)

    def test_exclusion_and_support(self):
        self.write(self.rows)
        ref = c.tr.Trials(np.random.default_rng(4).normal(size=(6, 200, 9)),
                          np.array(["jog", "sit"] * 3), np.repeat([1, 2, 3], 2), {})
        with patch.object(c.tr, "load", return_value=ref), patch.object(c.ev, "make_forest") as factory:
            model = factory.return_value
            model.classes_ = np.array(["jog", "sit"])
            model.predict_proba.return_value = np.array([[0.90, 0.10], [0.32, 0.68]])
            report = c.classify(self.path, "linear-si", exclude=2)
            np.testing.assert_allclose(model.fit.call_args.args[0], c.feature_matrix(ref.samples[ref.people != 2], False))
        self.assertEqual(report["trial"], {"activity": "jog", "support": 0.61})
        self.assertEqual(report["windows"][1], {"start_sample": 200, "activity": "sit", "support": 0.68})
        self.assertNotIn(self.path.name, json.dumps(report))
        self.assertEqual(report["training_windows"], 4)
        with self.assertRaises(ValueError):
            c.classify(self.path, "linear-si", exclude=25)

    @unittest.skipUnless(DATA.exists(), "MotionSense reference tree unavailable")
    def test_real_held_out_jogging_excerpt(self):
        full = c.classify(DATA / "jog_9/sub_1.csv", "motionsense", root=DATA, exclude=1, relative=True)
        self.assertEqual(full["trial"]["activity"], "jog")
        self.assertEqual(len(full["windows"]), 24)
        self.assertEqual(full["unused_tail_samples"], 61)
        self.assertEqual(full["review"]["high_mean_start_samples"], list(range(1800, 3200, 200)))
        # Also cover an excerpt shorter than the high-mean portion.
        with (DATA / "jog_9/sub_1.csv").open() as source:
            self.path.write_text("".join(islice(source, 1901)))
        for relative, width in [(False, 12), (True, 28)]:
            result = c.classify(self.path, "motionsense", root=DATA, exclude=1, relative=relative)
            self.assertEqual(result["features"], width)
            self.assertEqual(result["training_participants"], 23)
            self.assertEqual(result["training_windows"], 274)
            self.assertEqual(result["trial"]["activity"], "jog")
            self.assertEqual(len(result["windows"]), 9)
            self.assertEqual(result["unused_tail_samples"], 100)
            self.assertNotIn("sub_1", json.dumps(result))
        with (DATA / "jog_16/sub_1.csv").open() as source:
            self.path.write_text("".join(islice(source, 501)))
        with self.assertRaisesRegex(ValueError, "shares sensor samples"):
            c.classify(self.path, "motionsense", root=DATA)


if __name__ == "__main__":
    unittest.main()
