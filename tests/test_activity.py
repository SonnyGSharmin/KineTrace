"""Generated trials verify software behavior. No participant data required."""

import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from research import benchmark_motionsense as ms
from research import evaluate_activity as ev


class ActivityEvaluation(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)

    def trial(self, subject="p_1", activity="sit", n=200, change=None, divisor=1,
              gyro=False, gravity=None):
        path = self.folder / f"{subject}_{activity}.csv"
        hz = 2 if activity == "wlk" else 5
        with path.open("w", newline="") as handle:
            writer = csv.writer(handle)
            fields = ev.FIELDS + ev.GYRO if gyro else ev.FIELDS
            if gravity is not None:
                fields += ev.GRAVITY
            writer.writerow([*fields, "extra"])
            for i in range(n):
                x = np.sin(2 * np.pi * hz * i / 50 + (0.04 if subject == "p_2" else 0))
                row = [subject, activity, i * 20, x / divisor, 0, 9.80665 / divisor]
                if gyro:
                    row.extend([0, np.cos(2 * np.pi * 4 * i / 50), 0])
                if gravity is not None:
                    row.extend(gravity)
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

    def test_gravity_uses_device_direction_only(self):
        path = self.trial(gyro=True, gravity=(0, -3, 4))
        imu = ev.read_trial(path, "m/s2", with_gyro=True)[2]
        full = ev.read_trial(path, "m/s2", with_gravity=True)[2]
        self.assertEqual(full.shape, (1, 15))
        np.testing.assert_allclose(full[:, :12], imu)
        np.testing.assert_allclose(full[0, 12:], [0, -0.6, 0.8])
        scaled = self.trial(gyro=True, gravity=(0, -0.6, 0.8))
        np.testing.assert_allclose(ev.read_trial(scaled, "m/s2", with_gravity=True)[2], full)
        for gravity in [None, (0, 0, 0), (0, 0, "nan")]:
            with self.subTest(gravity=gravity), self.assertRaises(ValueError):
                ev.read_trial(self.trial(gyro=True, gravity=gravity), "g", with_gravity=True)

    def test_bootstrap_resamples_paired_people_instead_of_windows(self):
        # A has four wins, B one loss, C one tie. Equal-person change is zero.
        actual = np.array(["sit"] * 4 + ["wlk"] * 2)
        groups = np.array(["a"] * 4 + ["b", "c"])
        predicted = {"ref": np.array(["wlk"] * 6), "new": np.array(["sit"] * 5 + ["wlk"])}
        report = ev.paired_scores(actual, groups, predicted, ["sit", "wlk"])
        self.assertEqual(report, ev.paired_scores(actual, groups, predicted, ["sit", "wlk"]))
        pair = report["comparisons"][0]
        self.assertEqual(pair["equal_person_accuracy_difference"], 0)
        self.assertEqual(pair["percentile_95_interval"], [-1, 1])
        self.assertEqual([pair[k] for k in ("participant_wins", "participant_ties", "participant_losses")],
                         [1, 1, 1])
        self.assertEqual(pair["matched_windows"], {
            "both_correct": 1, "both_wrong": 0,
            "candidate_only_correct": 4, "reference_only_correct": 1,
        })
        self.assertEqual(report["models"]["new"]["accuracy"], 5 / 6)
        self.assertEqual(report["models"]["new"]["equal_person_accuracy"], 2 / 3)

    def test_motionsense_loader_excludes_attitude_and_keeps_trial_boundaries(self):
        trials = ("sit_13", "std_14")
        subjects = (1, 2)
        for trial, gravity in zip(trials, [(0, -1, 0), (0, 0, 1)]):
            (self.folder / trial).mkdir()
            for subject in subjects:
                with (self.folder / trial / f"sub_{subject}.csv").open("w", newline="") as fp:
                    writer = csv.writer(fp)
                    writer.writerow(["", "attitude.roll", *ev.GRAVITY,
                                     *("rotationRate." + k for k in "xyz"),
                                     *("userAcceleration." + k for k in "xyz")])
                    for i in range(ms.SKIP + ev.SIZE + 10):
                        writer.writerow([i, "ignored", *gravity, 0, 0, 0, 0, 0, 0.001 * subject])
        with patch.object(ms, "TRIALS", trials), patch.object(ms, "SUBJECTS", subjects):
            result = ms.benchmark(self.folder, compare="gravity")
        self.assertEqual(result["windows"], 4)
        self.assertEqual(result["unused_tail_samples"], 40)
        self.assertEqual(result["models"]["acceleration"]["correct"], 2)
        self.assertEqual(result["models"]["imu"]["correct"], 2)
        self.assertEqual(result["models"]["imu_gravity"]["correct"], 4)

    def test_copied_windows_under_a_new_participant_code_are_rejected(self):
        original = self.trial(n=400)
        duplicate = self.folder / "renamed.csv"
        duplicate.write_text(original.read_text().replace("p_1", "second_id"))
        with self.assertRaisesRegex(ValueError, "two participant codes"):
            ev.evaluate(self.folder, "g")

    def test_relative_comparison_supports_independent_cohorts(self):
        from research.gravity_frame import matrices
        for code in ["p_1", "p_2"]:
            for label in ["sit", "wlk"]:
                path = self.trial(code, label, n=412, gyro=True, gravity=(0, 0, -1))
        with path.open() as stream:
            samples = list(csv.reader(stream))[1:401]
        block = np.asarray([r[3:-1] for r in samples], dtype=float).reshape(2, 200, 9)
        values = ev.read_trial(path, "g", relative=True)[2]
        np.testing.assert_allclose(values, matrices(block)["gravity_relative"], atol=1e-10)
        report = ev.evaluate(self.folder, "g", compare="relative")
        self.assertEqual(report["feature_counts"], {"acceleration": 6, "imu": 12, "gravity_relative": 28})
        self.assertEqual(len(report["comparisons"]), 3)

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
            self.trial(code, "sit", sit * 200 + 10, gyro=True, gravity=(0, -1, 0))
            self.trial(code, "wlk", walk * 200 + 10, gyro=True, gravity=(1, 0, 0))
        folds = []
        original = ev.LeaveOneGroupOut.split

        def observed_split(self, x, y, groups):
            for train, test in original(self, x, y, groups):
                folds.append((set(groups[train]), set(groups[test])))
                yield train, test

        with patch.object(ev.LeaveOneGroupOut, "split", observed_split):
            report = ev.evaluate(self.folder, "m/s2")
            paired = ev.evaluate(self.folder, "m/s2", with_gyro=True)
            comparison = ev.evaluate(self.folder, "m/s2", compare="gravity")
        self.assertEqual(folds, [({"p_2"}, {"p_1"}), ({"p_1"}, {"p_2"})] * 3)
        self.assertEqual(comparison["feature_counts"], {"acceleration": 6, "imu": 12, "imu_gravity": 15})
        self.assertEqual(len(comparison["comparisons"]), 3)
        self.assertNotIn("p_1", json.dumps(comparison))
        for name, single in (("acceleration", report), ("imu", paired)):
            for key, value in single["random_forest"].items():
                self.assertEqual(comparison["models"][name][key], value)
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
