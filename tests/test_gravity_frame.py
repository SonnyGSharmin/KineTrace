"""Synthetic checks for the gravity-relative comparison."""

import csv
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from research import gravity_frame as gf


class GravityFrame(unittest.TestCase):
    def test_signed_projection_and_perpendicular_length(self):
        vector = np.array([[3., 4., -2.], [-3., -4., 2.]])
        gravity = np.array([[0., 0., -1.], [0., 0., -9.80665]])
        along, across = gf.ev.decompose(vector, gravity)
        np.testing.assert_allclose(along, [2, -2])
        np.testing.assert_allclose(across, [5, 5])
        with self.assertRaisesRegex(ValueError, "nonzero"):
            gf.ev.decompose(vector, np.zeros_like(gravity))

    def test_signal_statistics(self):
        wave = np.sin(2 * np.pi * 5 * np.arange(gf.ev.SIZE) / gf.ev.HZ)
        features = gf.ev.scalar_features(np.stack((wave - 3, np.full_like(wave, 2))))
        np.testing.assert_allclose(features[0, :3], [-3, np.sqrt(0.5),
                                   gf.ev.HZ * np.sqrt(np.mean(np.diff(wave) ** 2))])
        self.assertGreater(features[0, 3], 0.99)
        np.testing.assert_allclose(features[1], [2, 0, 0, 0])

    def test_invariance_to_arbitrary_fixed_proper_rotations(self):
        rng = np.random.default_rng(37)
        x = rng.normal(size=(4, gf.ev.SIZE, 9))
        original = gf.matrices(x)
        for name, width in gf.WIDTHS.items():
            self.assertEqual(original[name].shape, (4, width))
        for _ in range(12):
            rotation, _ = np.linalg.qr(rng.normal(size=(3, 3)))
            rotation[:, 0] *= np.sign(np.linalg.det(rotation))
            transformed = (x.reshape(-1, 3) @ rotation.T).reshape(x.shape)
            rotated = gf.matrices(transformed)
            for name in ("imu", "gravity_relative"):
                np.testing.assert_allclose(rotated[name], original[name], atol=1e-10, rtol=1e-10)
            self.assertFalse(np.allclose(original["imu_gravity"], rotated["imu_gravity"]))

    def test_paired_folds_exclude_every_window_of_test_person(self):
        # The constant acceleration magnitude identifies the synthetic person
        # so this check catches any split that leaks a person into their test fold.
        people = np.repeat([1, 2, 3], 6)
        labels = np.tile(gf.ev.ACTIVITIES, 3)
        samples = np.zeros((len(people), gf.ev.SIZE, 9))
        samples[:, :, 0] = people[:, None] / gf.ev.UNITS["g"]
        samples[:, :, 7] = 1
        block = gf.tr.Trials(samples, labels, people, {})
        fits = []
        visits = []

        class CheckForest:
            def fit(self, x, y):
                self.training = set(x[:, 0].round().astype(int))
                fits.append(x.shape[1])

            def predict(self, x):
                held = set(x[:, 0].round().astype(int))
                if self.training & held or len(held) != 1:
                    raise AssertionError("Participant overlap")
                visits.append(held.pop())
                return np.repeat("sit", len(x))

        with patch.object(gf.ev, "make_forest", CheckForest):
            result = gf.predict(block, block)
        self.assertEqual(fits, [12, 15, 28] * 3)
        self.assertEqual(visits, [1] * 6 + [2] * 6 + [3] * 6)
        self.assertTrue(all(v.shape == (2, 18) for v in result.values()))

    def test_one_short_file_does_not_exclude_other_tasks_or_people(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            for trial in ("ups_3", "sit_5"):
                (root / trial).mkdir()
                for person in (1, 2):
                    count = gf.END - int(person == 1 and trial == "ups_3")
                    with (root / trial / f"sub_{person}.csv").open("w", newline="") as source:
                        writer = csv.writer(source)
                        writer.writerow(["", *gf.tr.COLUMNS])
                        writer.writerows([i, i, *([0] * 7), 1] for i in range(count))
            with patch.object(gf.tr, "LONG", ("ups_3", "sit_5")), patch.object(gf.tr, "PEOPLE", (1, 2)):
                block, excluded = gf.load_later(root, {})
        self.assertEqual(sum(excluded.values()), 1)
        self.assertEqual(excluded["ups"], 1)
        self.assertEqual(block.people.tolist(), [1, 1, 2, 2, 2, 2])
        np.testing.assert_array_equal(block.samples[:, 0, 0], [900, 1100] * 3)
        self.assertEqual(block.samples[-1, -1, 0], 1299)


if __name__ == "__main__":
    unittest.main()
