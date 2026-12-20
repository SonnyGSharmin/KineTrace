"""Strict sample selection, person holdout, matched rotation and report checks."""

import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from research import transfer as t


class TransferTest(unittest.TestCase):
    def test_slices_and_integrity(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "trial.csv"

            def write(n, bad_index=False, bad_value=False):
                with path.open("w", newline="") as stream:
                    writer = csv.writer(stream)
                    writer.writerow(["", *t.COLUMNS])
                    for i in range(n):
                        writer.writerow([i + int(bad_index and i == 650),
                                         "nan" if bad_value and i == 650 else i, *([1] * 8)])

            write(910)
            short, prefix = t.read_excerpt(path, t.SKIP, t.STOP)
            long, first = t.read_excerpt(path, t.STOP, t.END)
            np.testing.assert_array_equal(short[:, [0, -1], 0], [[100, 299], [300, 499]])
            np.testing.assert_array_equal(long[:, [0, -1], 0], [[500, 699], [700, 899]])
            y, ids = np.array(["sit"] * 2), np.array([1, 1])
            a = t.Trials(short, y, ids, {("sit", 1): prefix})
            b = t.Trials(long, y, ids, {("sit", 1): first})
            np.testing.assert_array_equal(t.integrity(a, b), [True, True])
            first[0, 0] += 1
            np.testing.assert_array_equal(t.integrity(a, b), [False, False])
            long[-1, -1] = short[0, 0]
            with self.assertRaisesRegex(ValueError, "Shared"):
                t.integrity(a, b)
            write(377)
            self.assertEqual(t.read_excerpt(path, t.SKIP, t.STOP)[0].shape, (1, 200, 9))
            for args in [(899,), (900, True), (900, False, True)]:
                write(*args)
                with self.subTest(args=args), self.assertRaises(ValueError):
                    t.read_excerpt(path, t.STOP, t.END)

    def test_rotation_applies_to_every_sensor_before_features(self):
        x = np.random.default_rng(24).normal(size=(3, 200, 9))
        rotated = t.rotate(x)
        np.testing.assert_array_equal(rotated[:, :, ::3], -x[:, :, 1::3])
        np.testing.assert_array_equal(rotated[:, :, 1::3], x[:, :, ::3])
        np.testing.assert_array_equal(rotated[:, :, 2::3], x[:, :, 2::3])
        np.testing.assert_array_equal(t.rotate(t.rotate(t.rotate(rotated))), x)
        a, b = t.matrix(x), t.matrix(rotated)
        np.testing.assert_allclose(a[:, :12], b[:, :12], atol=1e-11)
        np.testing.assert_allclose(b[:, 12:], a[:, [13, 12, 14]] * [-1, 1, 1], atol=1e-11)

    def test_distinct_people_and_frozen_model_for_each_test_pair(self):
        labels = np.tile(t.ev.ACTIVITIES, 3)
        people = np.repeat([1, 2, 3], 6)
        samples = np.ones((len(people), 200, 9))
        samples[:, :, :3] = 0
        samples[:, :, 0] = people[:, None]
        long = samples.copy()
        long[:, :, 0] += 10
        runs = []

        class Spy:
            def fit(self, x, y):
                self.run = [x.shape[1], set(np.rint(x[:, 0] / t.ev.UNITS["g"]))]
                runs.append(self.run)

            def predict(self, x):
                self.run.append(set(np.rint(x[:, 0] / t.ev.UNITS["g"])))
                return np.full(len(x), "sit")

        train = t.Trials(samples, labels, people, {})
        test = t.Trials(long, labels, people, {})
        with patch.object(t.ev, "make_forest", Spy):
            predictions, sizes = t.predict(train, test)
        self.assertEqual(sizes, [12, 12])
        self.assertEqual(runs, [[w, {1, 2, 3} - {p}, {p + 10}, {p + 10}]
                                for p in (1, 2, 3) for w in (6, 12, 15)])
        for pair in predictions.values():
            self.assertEqual(pair.shape, (2, 18))
            self.assertTrue(np.all(pair == "sit"))

    def test_saved_confusion_matrices_reconstruct_the_metrics(self):
        path = Path(__file__).resolve().parents[1] / "research" / "transfer.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(data["labels"], list(t.ev.ACTIVITIES))
        self.assertEqual(data["feature_counts"], t.ev.WIDTHS)
        self.assertEqual(data["matching_trial_prefix_pairs"], 1)
        for key, n in (("all", 288), ("excluding_matching_prefixes", 286)):
            cohort = data[key]
            self.assertEqual(cohort["windows"], n)
            for name, pair in cohort["models"].items():
                for mode in ("original", "rotated"):
                    result = pair[mode]
                    cm = np.asarray(result["confusion_matrix"])
                    self.assertEqual(cm.shape, (6, 6))
                    self.assertEqual(cm.sum(), n)
                    self.assertEqual(result["correct"], cm.trace())
                    self.assertAlmostEqual(result["accuracy"], cm.trace() / n)
                    self.assertAlmostEqual(result["macro_f1"],
                                           np.mean(2 * cm.diagonal() / (cm.sum(0) + cm.sum(1))))
                self.assertEqual(pair["changed_predictions"], sum(pair["changed_by_observed_activity"]))
                self.assertEqual(pair["original"]["correct"] - pair["rotated"]["correct"],
                                 pair["correct_to_wrong"] - pair["wrong_to_correct"])
                if name != "imu_gravity":
                    self.assertEqual(pair["changed_predictions"], 0)
                    self.assertEqual(pair["original"], pair["rotated"])


if __name__ == "__main__":
    unittest.main()
