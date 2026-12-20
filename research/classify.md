# Classify one motion recording offline

[The classifier](classify.py) accepts a single unlabeled trial of one activity and returns a suggested activity for the trial and each complete four-second window. The six possible outputs are sitting (`sit`), standing (`std`), walking (`wlk`), jogging (`jog`), upstairs (`ups`) and downstairs (`dws`). It always chooses among these six, even on other movements. It provides no health or fall-risk assessment.

## Try the held-out example

Run these commands from the repository root. The default training directory is [the MotionSense data in this fork](../data/MotionSense/A_DeviceMotion_data). Use `--root /path/to/A_DeviceMotion_data` for a different copy.

```sh
python -m pip install numpy==2.3.5 scikit-learn==1.8.0
python research/classify.py data/MotionSense/A_DeviceMotion_data/jog_9/sub_1.csv --format motionsense --exclude-participant 1
python -m unittest discover -s tests -p 'test_classify.py'
```

The command analyzes the entire file. The [integration test](../tests/test_classify.py) fixes the example to its first 1,900 samples so that different file lengths give the same check. Excluding participant 1 left 23 people and 274 training windows. Both models labeled all nine complete windows as jogging. The remaining 100 samples formed an incomplete window. The example illustrates the workflow for one recording. See the [held-out comparison](transfer.md) for results over 24 participants.

## Use a new trial

```sh
python research/classify.py /path/to/recording.csv --format linear-si
python research/classify.py /path/to/recording-with-gravity.csv --format linear-si --gravity-relative
```

Supply at least 200 synchronized samples in a UTF-8 CSV. Use the same device axes for every sensor. Column order can vary. Remove labels and extra columns.

| Format | Accepted input |
| --- | --- |
| `motionsense` | MotionSense device-motion CSV. An unnamed integer index starting at zero, then the x, y, z triplets `userAcceleration` in g, `rotationRate` in rad/s and `gravity`, using dotted headers such as `userAcceleration.x`. The original three attitude columns may also be present and are ignored. The sample index implies a nominal 50 Hz rate. |
| `linear-si` | `timestamp_ms,ax,ay,az,gx,gy,gz` with **gravity-removed** acceleration in m/s² and angular rates in rad/s. Use a 50 Hz clock with both interval error and cumulative drift within 2 ms of the nominal grid. Optional `gravity.x,gravity.y,gravity.z` must be a complete synchronized nonzero vector, required for `--gravity-relative`. Its direction must follow the MotionSense convention. |

**Signal Lab phone recordings include gravity.** Passing those raw accelerations directly to this classifier would violate its input assumptions. Use a logger that supplies synchronized linear acceleration and rotation rate. For the gravity-relative model, save the estimated gravity vector separately. The utility rejects a four-second mean acceleration vector above 0.5 g as a basic offset check. This check cannot establish that the units and gravity convention are correct. It also rejects missing values, invalid clocks and a completely constant accelerometer or gyroscope stream in any complete window.

## Interpret the output

The default 12 inputs come from acceleration and gyroscope statistics. `--gravity-relative` adds 16 features that describe motion along and perpendicular to gravity. Each run fits a fresh 100-tree forest to the [short reference excerpts](README.md), with seed 42 and balanced class weights. It reads local CSVs and writes JSON to standard output. The report omits file names, participant identifiers and raw sensor samples. No trained weights are saved or loaded.

Each window starts at the listed zero-based sample index. The final incomplete tail is counted and discarded. `support` is the forest’s mean class support across trees. The trial label maximizes mean support across all complete windows. Ties follow the forest’s alphabetical class order. **Support is uncalibrated.** A value of 0.92 does not establish a 92% chance of correctness.

For any MotionSense participant, pass their numeric ID with `--exclude-participant` to remove all their training windows. For a new person outside MotionSense, omit the flag. The utility rejects any scored row matching all six motion channels of a retained training sample after rounding to 12 decimal places in g and rad/s. This can catch shifted excerpts. It cannot identify the same person in a different recording or detect every transformed copy.
