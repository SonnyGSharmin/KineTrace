# Does describing motion relative to gravity help?

**The gravity-relative classifier got 247 of 286 activity windows right (86.36%).** All of its predictions stayed the same when the test axes were rotated by 90°. A classifier that used phone tilt directly changed 49 predictions under the same rotation. Both conditions used the same held-out windows.

| Representation | Recorded axes | Macro-F1 | Rotated axes | Macro-F1 | Changed labels |
| --- | ---: | ---: | ---: | ---: | ---: |
| IMU | 216/286 (75.52%) | 0.7498 | 216/286 (75.52%) | 0.7498 | 0 |
| IMU with device-axis gravity | 227/286 (79.37%) | 0.7852 | 192/286 (67.13%) | 0.6467 | 49 |
| Gravity-relative IMU | 247/286 (86.36%) | 0.8628 | 247/286 (86.36%) | 0.8628 | 0 |

The tradeoff depended on the activity. In the recorded axes, the device-axis model got **all 96 sitting and standing windows** right. The gravity-relative model missed 11 of those. It made up the difference on moving activities, where it got 162 of 190 right compared with 131 for the device-axis model. Walking remained its hardest task, with 35 of 48 correct. It confused 12 walking windows with going up or down stairs.

Compared with the 12-feature IMU, the gravity-relative model improved accuracy for 15 people, tied for seven and lost for two. It corrected 37 errors and introduced six new ones. The mean paired change with equal weight per person was **+10.76 percentage points**. A [paired participant bootstrap](README.md#results-on-the-same-recordings) with 10,000 draws gave a 95% percentile interval of +5.90 to +15.97 points. The interval conditions on these fitted predictions. Training folds overlap, and the idea came from earlier results on these people. Independent testing is still needed.

## What the classifier receives

The [first rotation experiment](transfer.md) showed that absolute phone orientation helped separate sitting from standing in the recorded axes. Changing the axes also changed many of those decisions. We therefore tested a third representation. We fixed the features below before evaluating the later time block and made no adjustments after seeing its results.

| Representation | Features | Inputs |
| --- | ---: | --- |
| IMU | 12 | Six [accelerometer summaries and six gyroscope summaries](README.md#read-the-report) |
| IMU with device-axis gravity | 15 | IMU plus three mean components of the unit gravity direction in phone coordinates |
| Gravity-relative IMU | 28 | IMU plus four statistics for each of four gravity-relative signals |

For every sample, let $u$ be the estimated gravity vector divided by its length. For each measured vector $v$ we calculate the signed component along gravity and the length perpendicular to gravity.

$$
p = v \cdot u, \qquad h = \lVert v - p u \rVert_2
$$

The two vectors are user acceleration without gravity, converted from g to m/s², and angular velocity in rad/s. Each gives a pair of scalar signals, $p$ and $h$. For each signal we compute the mean, population standard deviation, RMS first difference per second, and fraction of 0.5–8 Hz spectral power at 3–8 Hz. We remove the mean and use a Hann taper before the Fourier transform. As in the base IMU features, negligible in-band power gives a share of zero.

A constant rigid rotation applied to all three vectors preserves dot products and lengths. This also preserves the 12 base features, which use vector lengths and summed axis powers. The 28-feature model never sees the device-axis direction itself. This design discards a potentially useful cue about phone tilt. A change in physical phone placement can also alter the measured motion, so a coordinate test alone cannot predict performance across pockets, devices or users.

## How we held out data

This is an exploratory follow-up using **the same 24 people and the same trial files** as the earlier transfer experiment. We originally considered samples 1500–1899. A file-length check showed that 11 recordings were too short. Before fitting or scoring this comparison we selected a common earlier block covering zero-based samples 900–1299, directly after the 500–899 block in the first experiment. The two four-second windows begin 18 and 22 seconds into each recording at a nominal 50 Hz. File indices supply timing because individual device timestamps are unavailable.

Of 144 long files, 143 supplied the entire block. One stair-ascent recording ended after 902 samples. We excluded only this file, keeping the other five tasks from the same person. The other tasks each contributed 48 windows, stair ascent contributed 46, and each person contributed 12 windows except one who contributed 10.

Every fold trains on the other 23 people's [short trials](transfer.md#what-was-held-out) and predicts only the excluded person's later windows. The training pool contains 286 complete windows from short-trial indices 100–499 where available. We used fresh, class-balanced 100-tree random forests with seed 42 for each model and fold. Each fitted forest classified the original test data and a second view with every test acceleration, angular velocity and gravity vector transformed from `(x, y, z)` to `(−y, x, z)`. This yields two matched predictions per model for each window.

No selected nine-channel test sample exactly matched a row in either the training windows or the earlier transfer windows. As in the [earlier overlap check](transfer.md#recording-overlap-check), one short and long sitting trial shared a prefix. Rescoring without that pair's two test windows gave 246/284 (86.62%) for the gravity-relative model in both views. The check cannot establish independence between nearby movements in a recording or validate any health outcome.

## Reproduce

Run from the repository root. The optional `--root` flag accepts the path to the extracted [MotionSense data](../data/MotionSense/A_DeviceMotion_data). The script uses the CSV files directly.

```sh
python -m pip install numpy==2.3.5 scikit-learn==1.8.0
python -m unittest discover -s tests -p 'test_gravity_frame.py'
python research/gravity_frame.py
```

The [saved report](gravity-frame.json) contains matched counts and pooled confusion matrices. Rows show observed classes and columns show predictions. The [tests](../tests/test_gravity_frame.py) check the projections and statistics, exercise 12 arbitrary three-dimensional rotations, and verify that each participant is excluded from training when evaluated.
