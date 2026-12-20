# Does the gravity advantage survive a change of axes?

**On 288 held-out MotionSense windows, adding gravity direction improved accuracy from 75.35% to 80.90% in the recorded axes.** After a simulated quarter-turn of the test axes, the same gravity model scored 68.75%. It labeled 36 of 48 standing windows as sitting. The two models using rotation-invariant features kept every prediction.

| Input features | Original correct | Accuracy | Macro-F1 | Rotated correct | Accuracy | Macro-F1 | Labels changed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Acceleration | 199 | 69.10% | 0.6893 | 199 | 69.10% | 0.6893 | 0 |
| Acceleration + gyroscope | 217 | 75.35% | 0.7515 | 217 | 75.35% | 0.7515 | 0 |
| Both + gravity direction | 233 | 80.90% | 0.8069 | 198 | 68.75% | 0.6669 | 45 |

The gravity model lost 12.15 percentage points. Of its 45 changed predictions, 39 went from correct to wrong, four improved and two switched between wrong answers. Standing explains most of the loss. Its recall went from 48/48 to 12/48. In practice, record the device orientation and test any model that uses gravity under the placements where it will be used. For variable placement, the 12-feature model is a useful comparison.

## What was held out?

We reused the 24 people from the [short-trial benchmark](README.md) and tested **different windows in six other trial folders**. This is an exploratory follow-up within one cohort. Each of 24 folds trains three fresh forests on the short recordings of 23 people and predicts only the long recordings of the excluded person. The training code never receives long-trial features or the excluded person's short-trial samples.

| Activity | Training folder | Test folder |
| --- | --- | --- |
| Sitting | `sit_13` | `sit_5` |
| Standing | `std_14` | `std_6` |
| Walking | `wlk_15` | `wlk_7` |
| Jogging | `jog_16` | `jog_9` |
| Ascending stairs | `ups_12` | `ups_3` |
| Descending stairs | `dws_11` | `dws_1` |

- The 144 short files supply zero-based samples 100–499 where available. Two files end early, so dropping partial four-second windows leaves 286 training candidates and 274 or 275 training windows per fold.
- The 144 long files supply samples 500–899, two full non-overlapping windows each. Each person contributes 12 predictions, and each activity has 48. Nominal 50 Hz timing comes from row indices. The data lack individual device timestamps.
- The [shared evaluator](evaluate_activity.py) extracts six acceleration features, six analogous gyroscope features and the mean unit gravity vector. Acceleration excludes gravity and is converted from g to m/s². Angular velocity is assumed to be in rad/s. All models use 100 trees, balanced class weights and seed 42. We pool predictions for accuracy and average F1 across the six activities.
- We transformed every test acceleration, rotation rate and gravity vector from `(x, y, z)` to `(−y, x, z)` before extracting features. Each fitted forest saw both versions of exactly the same test windows. The first 12 features use vector magnitudes, norms or pooled axis power. They remained invariant within numerical tolerance. The final three retain angle information relative to the device axes.
- This software perturbation isolates coordinate dependence. Physical repositioning could also change sensor contact, placement and movement. The test cannot establish performance on another cohort, on a physically repositioned phone or on a clinical outcome.

## Recording overlap check

One pair of sitting files shared the first 500 samples across all nine sensor channels, so distinct folder names alone cannot establish independent recordings. Its test windows begin at sample 500. The script checked every selected training and test sample across all people and found zero exact nine-channel matches between the two pools. This check cannot rule out nearly duplicated movements.

We also rescored the same held-out predictions after excluding both test windows from that pair. Among the remaining 286 windows, acceleration reached 199/286 (69.58%), acceleration plus gyro 216/286 (75.52%), and the gravity model fell from 231/286 (80.77%) to 196/286 (68.53%) under rotation. The same 45 predictions changed.

## Reproduce

Run from the repository root using the included [MotionSense data](../data/MotionSense/A_DeviceMotion_data) or supply `--root` with the path to the extracted [MotionSense](https://github.com/mmalekzadeh/motion-sense) `A_DeviceMotion_data` directory.

```sh
python -m pip install numpy==2.3.5 scikit-learn==1.8.0
python research/transfer.py
python -m unittest discover -s tests -p 'test_transfer.py'
```

The [saved report](transfer.json) contains full confusion matrices for both orientations, with and without the matching-prefix pair. Rows are observed activities and columns are predictions in the listed label order. The script computes the results from sensor CSVs without reading the saved predictions or any model artifacts.
