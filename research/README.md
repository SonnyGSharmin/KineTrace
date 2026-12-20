# Can KineTrace recognize an activity for a new participant?

Use this offline experiment to compare a random forest with a simple rule that always predicts the most common activity in the training set. Each participant takes one turn as the entire test set. The experiment produces aggregate activity metrics only. It has no outcome labels for falls, mobility tests or disease.

## MotionSense comparison

Adding angular velocity gave the classifier 20 more correct classifications overall on the same 286 windows. We chose to try the gyroscope after reviewing the acceleration results, so this is an **exploratory paired comparison**. A new cohort is needed to confirm the difference.

| Input | Correct windows | Accuracy | Macro-F1 |
| --- | ---: | ---: | ---: |
| Training majority | 48 / 286 | 16.78% | 0.0479 |
| [Acceleration](benchmark.json) | 199 / 286 | 69.58% | 0.6948 |
| [Acceleration and angular velocity](benchmark-imu.json) | 219 / 286 | 76.57% | 0.7644 |

The largest gain came from stair ascent, where correct labels rose from 30 to 39 of 47 windows. Sitting and standing remained difficult. The two-sensor model confused them in 28 of 96 windows. These numbers describe six activities in a subset of MotionSense. They do not establish a clinical outcome or validate a stability score.

### Reproduce both runs

Use the [MotionSense dataset](https://github.com/mmalekzadeh/motion-sense) and point `--root` to its extracted `A_DeviceMotion_data` directory. Run from the repository root. The saved reports used NumPy 2.3.5 and scikit-learn 1.8.0.

```sh
python -m pip install numpy==2.3.5 scikit-learn==1.8.0
python research/benchmark_motionsense.py --root /path/to/A_DeviceMotion_data
python research/benchmark_motionsense.py --root /path/to/A_DeviceMotion_data --with-gyro
```

The script uses one trial per activity for each of 24 people, with folders `dws_11`, `ups_12`, `sit_13`, `std_14`, `wlk_15` and `jog_16`. Both runs use indices 100 through 499 where available and discard incomplete final windows. These 144 trials yielded 286 complete windows and 216 unused samples within the selected slices. Timestamps are reconstructed from sample indices at nominal 50 Hz, so timing checks cannot recover original device jitter. We assume `userAcceleration` excludes gravity and is measured in g and `rotationRate` is in rad/s. The participant folds, labels, windows, model settings and baseline are held fixed.

## Evaluate your own labeled trials

Python 3, NumPy and scikit-learn are required. The example assumes accelerations in m/s². Pass `--unit g` for recordings in units of standard gravity.

```sh
python -m pip install numpy scikit-learn
python -m unittest discover -s tests -p 'test_activity.py'
python research/evaluate_activity.py /path/to/processed_data --unit m/s2 > activity-report.json
python research/evaluate_activity.py /path/to/processed_data --unit m/s2 --with-gyro > activity-imu.json
```

Keep the trial directory outside the repository. All CSV files under it are read recursively in sorted path order. The program stops on the first malformed trial and identifies it by its position in that order. It never loads the inherited model files, writes weights or substitutes generated data.

## Prepare the trials

Each CSV must contain a single participant performing a single independently labeled activity. Repeat the same participant code and activity on every row. This shortened example shows the format.

```csv
subject_id,activity,timestamp_ms,ax,ay,az
p_01,wlk,0,0.21,0.92,9.30
p_01,wlk,20,0.29,0.82,9.36
```

- Keep one stable, pseudonymous code per person across sessions and devices. Use unique codes across cohorts. Codes are trimmed and case-insensitive. Giving the same person different IDs defeats the holdout. Remove duplicate recordings before evaluation.
- Supported labels are sitting (`sit`), standing (`std`), walking (`wlk`), jogging (`jog`), stairs up (`ups`) and stairs down (`dws`). Include at least two activities and at least two distinct people per activity. Check the report's label list before describing a six-class result.
- Record at 50 Hz with a consistent placement, unit and gravity convention. Each interval and the cumulative deviation from the nominal 20 ms grid must be within 2 ms. This strict check rejects irregular captures. The evaluator does no resampling.
- Include at least 200 finite samples per trial. Extra columns are ignored. Remove personal information from files before analysis. The lab’s raw export requires participant and activity labels from the study protocol before it can be evaluated.
- For the optional second run, include synchronized `gx,gy,gz` in radians per second on every row. Convert degrees per second to radians per second before use. Missing gyroscope values fail that run. Keep exactly the same files for both runs so that the comparison stays paired.

## Read the report

The evaluator uses non-overlapping 200-sample windows within each trial. It counts incomplete tails under `unused_tail_samples`. It converts g to m/s² using 9.80665 and computes six features per window. These are the mean and standard deviation of acceleration magnitude, RMS of demeaned vector acceleration, RMS of first-difference vector jerk, the strongest frequency from 0.5 to 8 Hz, and the 3–8 Hz share of that band's energy. Spectral features use a Hann taper and summed per-axis FFT powers. Windows with negligible in-band power receive zero for both spectral features. These classifier inputs are separate from the browser lab's analysis.

With `--with-gyro`, the evaluator adds six features computed the same way from the angular velocity vector, for 12 features total. Its first derivative measures angular acceleration in rad/s². The `--unit` flag only affects the accelerometer.

Each fold fits a fresh 100-tree, class-balanced random forest with seed 42. The baseline selects the training majority, breaking ties by the activity order above. Each window gets exactly one held-out prediction. Accuracy and macro-F1 pool these predictions across folds. Matrix rows are observed labels and columns are predictions in the order listed in the report.

Longer trials contribute more windows. Repeated windows from the same person are correlated. Report the participant count alongside the metrics, and reserve an independent cohort for final testing if you tune the method. The generated test fixtures check the code only.

## Data credit

The benchmark uses the MotionSense recordings already present under [data/MotionSense/A_DeviceMotion_data](../data/MotionSense/A_DeviceMotion_data) in this fork. The default root points there. See Malekzadeh, Clegg, Cavallaro and Haddadi, [Mobile Sensor Data Anonymization](https://doi.org/10.1145/3302505.3310068), IoTDI 2019. The benchmark adds only aggregate results and the evaluation code.
