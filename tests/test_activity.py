"""Generated trials verify software behavior. No participant data required."""

import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from research import evaluate_activity as ev


class ActivityEvaluation(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)

    def trial(self, subject="p_1", activity="sit", n=200, change=None, divisor=1, gyro=False):
        path = self.folder / f"{subject}_{activity}.csv"
        hz = 2 if activity == "wlk" else 5
        with path.open("w", newline="") as handle:
            writer = csv.writer(handle)
            fields = ev.FIELDS + ev.GYRO if gyro else ev.FIELDS
            writer.writerow([*fields, "extra"])
            for i in range(n):
                x = np.sin(2 * np.pi * hz * i / 50)
                row = [subject, activity, i * 20, x / divisor, 0, 9.80665 / divisor]
                if gyro:
                    row.extend([0, np.cos(2 * np.pi * 4 * i / 50), 0])
                row.append("unused")
                if i == 17 and change:
                    row[change[0]] = change[1]
                writer.writerow(row)
        return path

    def test_si_features_and_tail(self):
        first = ev.read_trial(self.trial(n=420), "m/s2")
        converted = ev.read_trial(self.trial(n=420, divisor=9.80665), "g")
        self.assertEqual(first[3], 20)
        self.assertEqual(first[2].shape, (2, 6))
        np.testing.assert_allclose(first[2], converted[2], atol=1e-10)
        np.testing.assert_allclose(first[2][:, 4], 5)
        self.assertTrue(np.all(first[2][:, 5] > 0.99))
        self.assertAlmostEqual(first[2][0, 2], 2 ** -0.5)
        self.assertTrue(np.all(ev.features(np.zeros((200, 3))) == 0))

    def test_invalid_and_mixed_rows_rejected(self):
        for change in [(0, "p_2"), (1, "wlk"), (1, "unknown"), (2, 320), (2, 350),
                       (2, 360), (3, ""), (3, "nan"), (4, "inf"), (5, "missing")]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                ev.read_trial(self.trial(change=change), "m/s2")
        with self.assertRaisesRegex(ValueError, "200 samples"):
            ev.read_trial(self.trial(n=199), "m/s2")

    def test_gyro_features_use_radians_per_second_independently_of_acceleration_units(self):
        path = self.trial(gyro=True, divisor=9.80665)
        acc = ev.read_trial(path, "g")[2]
        imu = ev.read_trial(path, "g", with_gyro=True)[2]
        self.assertEqual(imu.shape, (1, 12))
        np.testing.assert_allclose(imu[:, :6], acc)
        self.assertAlmostEqual(imu[0, 8], 2 ** -0.5)
        self.assertEqual(imu[0, 10], 4)
        self.assertGreater(imu[0, 11], 0.99)

    def test_gyro_must_be_complete_if_requested(self):
        with self.assertRaisesRegex(ValueError, "gx, gy, gz"):
            ev.read_trial(self.trial(), "g", with_gyro=True)
        for change in [(6, "NaN"), (7, ""), (8, "inf")]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                ev.read_trial(self.trial(gyro=True, change=change), "g", with_gyro=True)

    def test_fails_without_replicated_labels(self):
        with self.assertRaisesRegex(ValueError, "No CSV"):
            ev.evaluate(self.folder, "g")
        self.trial()
        with self.assertRaisesRegex(ValueError, "two observed activities"):
            ev.evaluate(self.folder, "g")
        self.trial(activity="wlk")
        with self.assertRaisesRegex(ValueError, "two different participants"):
            ev.evaluate(self.folder, "g")

    def test_all_trials_for_one_person_are_held_out_together(self):
        for code, sit, walk in [("p_1", 3, 1), ("p_2", 1, 3)]:
            self.trial(code, "sit", sit * 200 + 10, gyro=True)
            self.trial(code, "wlk", walk * 200 + 10, gyro=True)
        folds = []
        original = ev.LeaveOneGroupOut.split

        def observed_split(self, x, y, groups):
            for train, test in original(self, x, y, groups):
                folds.append((set(groups[train]), set(groups[test])))
                yield train, test

        with patch.object(ev.LeaveOneGroupOut, "split", observed_split):
            report = ev.evaluate(self.folder, "m/s2")
            paired = ev.evaluate(self.folder, "m/s2", with_gyro=True)
        self.assertEqual(folds, [({"p_2"}, {"p_1"}), ({"p_1"}, {"p_2"})] * 2)
        self.assertEqual(paired["feature_count"], 12)
        self.assertEqual(paired["training_majority"], report["training_majority"])
        self.assertEqual(report, ev.evaluate(self.folder, "m/s2"))
        self.assertEqual(report["windows"], 8)
        self.assertEqual(report["unused_tail_samples"], 40)
        self.assertEqual(report["labels"], ["sit", "wlk"])
        self.assertEqual(report["training_majority"]["confusion_matrix"], [[1, 3], [3, 1]])
        self.assertAlmostEqual(report["training_majority"]["macro_f1"], 0.25)
        self.assertEqual(report["random_forest"]["confusion_matrix"], [[4, 0], [0, 4]])
        self.assertNotIn("p_1", json.dumps(report))
        self.assertNotIn("unused", json.dumps(report).replace("unused_tail_samples", ""))


if __name__ == "__main__":
    unittest.main()
