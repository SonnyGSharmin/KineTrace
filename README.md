# KineTrace · Signal Lab

KineTrace analyzes phone and wearable motion recordings. Use the **browser lab** to inspect a few seconds of movement or track repeated trials over time. Use the **Python tools** to classify six activities and test what changes when the phone’s axes rotate.

[Open the lab source](website/public/lab) · [Classify a trial](research/classify.md) · [Read the experiments](research/README.md) · [Review the original project](docs/review.md) · [License](LICENSE.md)

## What happens when the phone turns?

A model that relied on the direction of gravity in phone coordinates changed **49 of 286 predictions** after a simulated quarter-turn. A second model measures motion along and across gravity. It got **247 of 286 windows right (86.36%)** and kept every prediction after the same rotation.

![On a later block of 286 activity windows, the gravity-relative model scored 86.36% in both orientations. The model using phone tilt scored 79.37% before rotation and 67.13% after.](docs/rotation.svg)

These are six-activity results from 24 people in [MotionSense](https://github.com/mmalekzadeh/motion-sense). We held out each person in turn, trained on short trials from the other 23 people and tested a later block from 143 long recordings. We excluded one stair-ascent file that ended early. The gravity-relative model recognized more moving activities than the phone-tilt model (162 vs. 131 of 190) and fewer sitting or standing windows (85 vs. 96 of 96).

The model design followed a [first rotation test](research/transfer.md) on earlier windows from the same people. The new block tests the idea within this dataset. A physical change of placement can also change how the device moves. Those effects and generalization to a new group remain open. See [methods, uncertainty and exclusions](research/gravity-frame.md) and the [full confusion matrices](research/gravity-frame.json).

## Try Signal Lab

Run this command from a clone of the fork with Python 3 installed.

```sh
python research/package_lab.py
```

Open **KineTrace-Signal-Lab.html** in a modern browser. Analysis works offline. To serve the source directly, use `python -m http.server 8000 --directory website/public/lab` and open [localhost](http://localhost:8000/).

1. Click **Highest 3–8 Hz share**. The waveform and spectrum zoom to 10.00–13.98 s. The window peak is 5 Hz. The full trial still peaks at 2 Hz.
2. Select a different column of **Frequency over time** or use its arrow keys. The colors compare power with the strongest bin across the recording. Press Escape on the map or choose **Show full recording** to reset the plots.
3. Open **Compare trials** and swap the recordings. The reference has no burst. Open **Sessions** to see a separate, four-trial example. All these examples are synthetic.
4. Choose **Import file** or **Record** and select the activity. Check **Signal quality** for repeated measurements, constant channels, timing jitter and long intervals. **Export** saves a JSON report, window metrics or sensor channels.

### Compare sessions over time

Use **Sessions → Add active trial** for each separate recording, in chronological order. Keep the person, activity, device, placement and orientation fixed. The first three trials establish a median and observed range for each measurement. Every later trial is compared to that same baseline. A difference in band share is in percentage points (pp). The baseline is descriptive and cannot establish a clinical threshold.

- The lab checks the activity, placement, clock type, gravity convention and filter. Rate must match the first session within 2% and duration within 5%. The user confirms the person, device, orientation and trial order.
- The lab rejects duplicate summaries, missing spectral measures, constant acceleration axes, at least 500 ms of identical acceleration, repeats in at least 10% of intervals or timing jitter above 10%. These are engineering rules for this comparison. The main analyzer can still inspect many flagged recordings.
- Choose **Save series** before closing the tab or returning to the demo. To resume, first open a real trial, then use **Sessions → Open series**. A file holds up to 100 summaries in order, without sensor samples, participant IDs, filenames or calendar dates. Check the saved setup before adding another trial.

### Inputs

| Source | What to supply |
| --- | --- |
| Timestamped CSV, comma-separated TXT or JSON array | Numeric `timestamp_ms,ax,ay,az`. Supply all of `gx,gy,gz` or none. Choose g or m/s² for acceleration. |
| MotionSense | Select **MotionSense · 50 Hz** for an original [device-motion CSV](data/MotionSense/A_DeviceMotion_data/wlk_15/sub_1.csv). The preset uses the sample index for nominal time, user acceleration in g and rotation rate in rad/s. Original timing jitter is unknown. |
| Phone | Choose **Record** on a compatible phone in a secure context, normally HTTPS. Grant motion access when prompted. Choose a 0, 5 or 10 second positioning delay and keep the page visible. The browser sets the rate. Acceleration includes gravity. Rotation is optional. |

Use one trial per file, at least four seconds at 20–500 Hz, up to 250,000 samples and less than 32 MiB. Use up to 128 columns and 16,384 characters per record. Invalid timing, large gaps or incomplete channels produce errors. Changing participant or activity metadata in recognized columns is rejected. A continuous unlabeled file can still hide multiple trials. A failed import keeps the previous recording intact. A JSON report is a summary, distinct from a frame array.

The standalone lab analyzes in memory. Raw sensor files may contain identifying patterns and timestamps. Keep them, participant codes and any linkage or screening records outside public repositories. The [legacy analyzer](website/src/routes/analyzer/index.tsx) remains available for the original visualizations. It now separates imports from its demo and has no automatic telemetry upload. Its scores and presets are illustrative.

## Run the activity classifier

From the repository root, install the pinned research dependencies. This example excludes all training windows from the person whose jogging trial you are classifying.

```sh
python -m pip install -r research/requirements.txt
python research/classify.py data/MotionSense/A_DeviceMotion_data/jog_9/sub_1.csv --format motionsense --exclude-participant 1 --gravity-relative
```

The classifier reports one suggested activity for each complete four-second window and one for the trial. It always chooses among six activities. Its support values are uncalibrated. Read the [accepted sensor formats](research/classify.md) before using your own recordings. The default model uses gravity-removed acceleration and gyroscope channels. The gravity-relative option also requires a synchronized gravity estimate. **The browser recorder includes gravity in acceleration and cannot supply these inputs directly.** Signal Lab uses your selected activity label.

## Reproduce the results

Use Python 3.12 and Node.js 20 or later. The first command below runs the tests and checks the offline package. The second also retrains the models and compares all five saved reports with fresh output using the CSVs already in this repository. Use `--root` to specify another copy of `A_DeviceMotion_data`.

```sh
python research/verify.py
python research/verify.py --reproduce
```

To evaluate another labeled cohort, follow the [input and validation guide](research/README.md#evaluate-your-own-labeled-trials). Use `--compare relative` to compare the 28-feature approach against the acceleration and two-sensor baselines on the same windows.

The wider website uses TanStack Start and Vite. From `website/`, run `npm install` and `npm run dev`, then open `/lab/index.html` on the displayed development origin. The lab has no dependency on FastAPI or the inherited model files.

**Research limits.** Activity recognition measures which task was performed. These experiments have no clinical outcome labels. They cannot establish early disease detection, fall prediction or the validity of a 0–100 stability score. Treat inherited scoring scripts and serialized models as historical prototypes.

## Attribution

This is a research fork of [Advait Patel’s KineTrace](https://github.com/advaitpatel-official/KineTrace). The [original Netlify site](https://kinetrace.netlify.app/) runs separately.

Required Notice: Copyright Advait Patel, (https://advaitpatel.netlify.app/)

The original project and this research fork use the [PolyForm Noncommercial License 1.0.0](LICENSE.md). For MotionSense, see Malekzadeh, Clegg, Cavallaro and Haddadi, [Mobile Sensor Data Anonymization](https://doi.org/10.1145/3302505.3310068), IoTDI 2019. Refer to each dataset’s original terms for reuse.
