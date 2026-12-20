# Can KineTrace recognize an activity for a new participant?

Use this offline experiment to compare a random forest with a simple rule that always predicts the most common activity in the training set. Each participant takes one turn as the entire test set. The experiment produces aggregate activity metrics only. It has no outcome labels for falls, mobility tests or disease.

## Which tools should I use?

- To classify one new recording, see the [offline classifier](classify.md).
- To understand the movement features, start with the comparison below. The [rotation experiment](transfer.md) tests whether phone tilt is a reliable cue.
- The [gravity-relative method](gravity-frame.md) compares three models on a later block of the same cohort. It preserved all of its predictions during a simulated change of axes. The two studies use different windows.
- To check a new cohort, follow the labeled-trial instructions below. Run all comparisons on the same independently labeled files.

## What changed when the classifier could see phone orientation?

The biggest gain came from distinguishing sitting from standing. Adding the phone’s estimated gravity direction to acceleration and angular velocity raised the number of correct posture labels from **68 to 94 of 96 windows**. Across walking, jogging and both stair activities, the number correct actually fell from **151 to 149 of 190**.

We tried angular velocity after seeing the initial acceleration results, then tried gravity direction after seeing the remaining sitting and standing errors. These comparisons are **exploratory**. The gravity vector describes phone tilt relative to gravity. A consistent pocket placement could make it a useful posture cue in these trials. A rotated phone, another pocket or a watch could change that relationship. See the [transfer stress test](transfer.md) for a separate check.

### Results on the same recordings

| Model input | Correct windows | Pooled accuracy | Macro-F1 | Mean accuracy per person |
| --- | ---: | ---: | ---: | ---: |
| Training majority | 48 / 286 | 16.78% | 0.0479 | — |
| [Acceleration](benchmark.json) | 199 / 286 | 69.58% | 0.6948 | 69.51% |
| [Acceleration and angular velocity (IMU)](benchmark-imu.json) | 219 / 286 | 76.57% | 0.7644 | 76.45% |
| [IMU and estimated gravity direction](benchmark-paired.json) | 243 / 286 | 84.97% | 0.8484 | 84.82% |

All three models used the same training and held-out participants in each fold. The [paired report](benchmark-paired.json) includes pooled confusion matrices, matched-window counts and participant-level comparisons. Each row below measures the second model’s accuracy minus the first model’s accuracy, with each participant weighted equally. Differences and intervals are in percentage points.

| Comparison | Mean change | 95% bootstrap interval | People better / tied / worse | Windows gained / lost |
| --- | ---: | ---: | ---: | ---: |
| Acceleration → IMU | +6.94 | +2.81 to +10.80 | 15 / 5 / 4 | 28 / 8 |
| IMU → IMU and gravity | +8.36 | +4.55 to +12.18 | 15 / 7 / 2 | 30 / 6 |
| Acceleration → IMU and gravity | +15.31 | +9.69 to +21.15 | 19 / 3 / 2 | 51 / 7 |

A window is gained when the first model was wrong and the second was correct. A loss is the reverse. For example, adding gravity corrected 30 errors and introduced 6 new ones, a net gain of 24 correct windows. Participant wins, ties and losses compare each person’s fraction correct.

For each comparison, we computed a paired accuracy difference for each of the 24 people. We drew 24 of those differences with replacement 10,000 times using seed 42, then reported the 2.5th and 97.5th percentiles of the resampled means. This keeps each person’s windows together. It describes variation across people conditional on the fitted predictions. Training sets overlap across folds, and this bootstrap does not refit models or account for feature selection after seeing results. Test the fixed method with new participants before claiming a general improvement.

### Reproduce the results

Use the [MotionSense dataset](https://github.com/mmalekzadeh/motion-sense) under `data/MotionSense/A_DeviceMotion_data` or add `--root /path/to/A_DeviceMotion_data`. Run from the repository root. The first two commands after installation reproduce the individual reports. The last command fits all three conditions in a shared loop and produces the paired report.

```sh
python -m pip install numpy==2.3.5 scikit-learn==1.8.0
python research/benchmark_motionsense.py
python research/benchmark_motionsense.py --with-gyro
python research/benchmark_motionsense.py --compare gravity
```

The script uses one trial per activity for each of 24 people, with folders `dws_11`, `ups_12`, `sit_13`, `std_14`, `wlk_15` and `jog_16`. All runs use indices 100 through 499 where available and discard incomplete final windows. These 144 trials yielded 286 complete windows and 216 unused samples within the selected slices. Timestamps are reconstructed from sample indices at nominal 50 Hz, so timing checks cannot recover original device jitter. We assume `userAcceleration` excludes gravity and is measured in g and `rotationRate` is in rad/s. The three gravity channels are device estimates. The classifier receives only sensor-derived features. Participant IDs determine the split, trial names supply activity labels and sample indices determine the slice. No attitude angles enter the model.

## Evaluate your own labeled trials

Python 3, NumPy and scikit-learn are required. The example assumes accelerations in m/s². Pass `--unit g` for recordings in units of standard gravity.

```sh
python -m pip install numpy scikit-learn
python -m unittest discover -s tests -p 'test_activity.py'
python research/evaluate_activity.py /path/to/processed_data --unit m/s2 > activity-report.json
python research/evaluate_activity.py /path/to/processed_data --unit m/s2 --compare imu > activity-paired-imu.json
python research/evaluate_activity.py /path/to/processed_data --unit m/s2 --compare gravity > activity-paired-gravity.json
python research/evaluate_activity.py /path/to/processed_data --unit m/s2 --compare relative > activity-paired-relative.json
```

Keep the trial directory outside the repository. All CSV files under it are read recursively in sorted path order. The program stops on the first malformed trial and identifies it by its position in that order. It never loads the inherited model files, writes weights or substitutes generated data.

## Prepare the trials

Each CSV must contain a single participant performing a single independently labeled activity. Repeat the same participant code and activity on every row. This shortened example shows the format.

```csv
subject_id,activity,timestamp_ms,ax,ay,az
p_01,wlk,0,0.21,0.92,9.30
p_01,wlk,20,0.29,0.82,9.36
```

- Keep one stable, pseudonymous code per person across sessions and devices. Use unique codes across cohorts. Codes are trimmed and case-insensitive. Giving the same person different IDs defeats the holdout. Remove duplicate recordings before evaluation. The evaluator rejects a complete aligned sensor window repeated under different participant codes. This cannot rule out offset or edited duplicates.
- Supported labels are sitting (`sit`), standing (`std`), walking (`wlk`), jogging (`jog`), stairs up (`ups`) and stairs down (`dws`). Include at least two activities and at least two distinct people per activity. Check the report's label list before describing a six-class result.
- Record at 50 Hz with a consistent placement, unit and gravity convention. Each interval and the cumulative deviation from the nominal 20 ms grid must be within 2 ms. This strict check rejects irregular captures. The evaluator does no resampling.
- Include at least 200 finite samples per trial. Extra columns are ignored. Remove personal information from files before analysis. The lab’s raw export requires participant and activity labels from the study protocol before it can be evaluated.
- For `--compare imu`, include synchronized `gx,gy,gz` in radians per second on every row. Convert degrees per second to radians per second before use. This runs the first two sensor conditions on the same windows.
- For `--compare gravity`, also include synchronized `gravity.x,gravity.y,gravity.z` in device coordinates. Use a dedicated gravity estimate with a consistent axis convention. Do not copy raw acceleration into these columns. This runs all three sensor conditions. Missing or invalid channels fail the entire comparison.
- For `--compare relative`, supply the same nine channels as in the gravity comparison. Use linear acceleration with gravity removed and gravity direction consistent with MotionSense. The third condition uses [28 features](gravity-frame.md) based on motion along and across gravity. As with the other modes, the evaluator refits each model on your cohort in every fold. For testing a fixed MotionSense model on new data, use [classify.py](classify.md).

## Read the report

The evaluator uses non-overlapping 200-sample windows within each trial. It counts incomplete tails under `unused_tail_samples`. It converts g to m/s² using 9.80665 and computes six features per window. These are the mean and standard deviation of acceleration magnitude, RMS of demeaned vector acceleration, RMS of first-difference vector jerk, the strongest frequency from 0.5 to 8 Hz, and the 3–8 Hz share of that band's energy. Spectral features use a Hann taper and summed per-axis FFT powers. Windows with negligible in-band power receive zero for both spectral features. These classifier inputs are separate from the browser lab's analysis.

The IMU condition adds six features computed the same way from the angular velocity vector, for 12 features total. Its first derivative measures angular acceleration in rad/s². The `--unit` flag only affects the accelerometer. The third condition divides each nonzero gravity vector by its length and averages the resulting device-axis components within the window. These three signed means give the classifier 15 features in total.

Each fold fits a fresh 100-tree, class-balanced random forest with seed 42. The baseline selects the training majority, breaking ties by the activity order above. Each window gets exactly one held-out prediction. Accuracy and macro-F1 pool these predictions across folds. Matrix rows are observed labels and columns are predictions in the order listed in the report.

Longer trials contribute more windows. Repeated windows from the same person are correlated. Report the participant count alongside the metrics, and reserve an independent cohort for final testing if you tune the method. The generated test fixtures check the code only.

## Data credit

The benchmark uses the MotionSense recordings already present under [data/MotionSense/A_DeviceMotion_data](../data/MotionSense/A_DeviceMotion_data) in this fork. The default root points there. See Malekzadeh, Clegg, Cavallaro and Haddadi, [Mobile Sensor Data Anonymization](https://doi.org/10.1145/3302505.3310068), IoTDI 2019. The benchmark adds only aggregate results and the evaluation code.
