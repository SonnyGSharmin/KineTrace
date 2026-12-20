# KineTrace · Signal Lab

**Can a short change in motion disappear in a whole-recording average?** In the two demo trials, the strongest frequency across 20 seconds is 2 Hz. One trial also contains a short 5 Hz burst. Inspecting just the four seconds around that burst changes the answer.

This is a research fork of [Advait Patel’s KineTrace](https://github.com/advaitpatel-official/KineTrace). The [original Netlify site](https://kinetrace.netlify.app/) runs separately. The fork adds a local signal analyzer, a phone recorder and a reproducible experiment on classifying six activities.

[Review of the original implementation](docs/review.md) · [Benchmark and methods](research/README.md) · [Lab source](website/public/lab) · [License](LICENSE.md)

## Try the lab

With Python 3 installed, run these commands from a clone of this fork.

```sh
python research/package_lab.py
```

Open the resulting **KineTrace-Signal-Lab.html** in a modern browser. The demo, file analysis and comparison work without a server or network connection. To run the source files directly, use `python -m http.server 8000 --directory website/public/lab` and visit [localhost](http://localhost:8000/).

1. In **Windows**, select **10.00 – 13.98**. The waveform zooms to that interval. Its peak is 5 Hz. The summary and spectrum still cover the whole recording.
2. Open **Compare trials** and choose **Swap trials**. Inspect that window again. Without the burst, the window peak is 2 Hz. Both trials are synthetic.
3. Choose **Import file** to replace the simulations. Open **Signal quality** before interpreting the results. Use **Compare trials** to add a reference recording. For a like-for-like comparison, keep the activity, device, placement, rate, units and gravity convention consistent.
4. Choose **Export** to save a JSON analysis report, the active trial’s window metrics or its sensor channels as CSV. Download any needed recordings before clearing or reloading.

### Inputs

| Source | What to supply |
| --- | --- |
| Timestamped CSV, comma-separated TXT or JSON array | Numeric `timestamp_ms,ax,ay,az`. Supply all of `gx,gy,gz` or none. Choose g or m/s² for acceleration. |
| MotionSense | Select **MotionSense · 50 Hz** for an original [device-motion CSV](data/MotionSense/A_DeviceMotion_data/wlk_15/sub_1.csv). The preset uses the sample index for nominal time, user acceleration in g and rotation rate in rad/s. Original timing jitter is unknown. |
| Phone | Choose **Record** on a compatible phone in a secure context, normally HTTPS. Grant motion access when prompted. Keep the page visible. The browser sets the rate. Acceleration includes gravity. Rotation is optional. |

Use one trial per file, at least four seconds at 20–500 Hz, up to 250,000 samples and less than 32 MiB. Incorrect timing, large gaps or incomplete channels produce errors. A failed import keeps the previous recording intact. A JSON report is a summary, distinct from a frame array.

The standalone lab analyzes in memory. Raw sensor files may contain identifying patterns and timestamps. Keep them, participant codes and any linkage or screening records outside public repositories. The [legacy analyzer](website/src/routes/analyzer/index.tsx) remains available for the original visualizations. It now separates imports from its demo and has no automatic telemetry upload. Its scores and presets are illustrative.

## What did the gyroscope add?

We ran a separate Python experiment using a fixed subset of [MotionSense](https://github.com/mmalekzadeh/motion-sense). Each of 24 people was held out in turn while the classifier trained on the others. We compared the same 286 four-second windows from 144 trials across sitting, standing, walking, jogging, stair ascent and stair descent.

| Model | Correct windows | Accuracy | Macro-F1 |
| --- | ---: | ---: | ---: |
| Most frequent training label | 48 | 16.78% | 0.048 |
| Accelerometer | 199 | 69.58% | 0.695 |
| Accelerometer + gyroscope | 219 | **76.57%** | **0.764** |

The two-sensor model got 20 more windows right. The largest gain was stair ascent, from 30 to 39 correct out of 47. It still confused sitting with standing in 28 of 96 windows. This second experiment was chosen after reviewing the first. An independent test is needed to establish how well that gain carries over.

See the [exact trial selection, commands and confusion matrices](research/README.md). The activity classifiers are evaluated offline. Signal Lab accepts activity labels from the user and does not run a model on browser recordings.

**Research limits.** Activity recognition measures which task was performed. These experiments have no clinical outcome labels. They cannot establish early disease detection, fall prediction or the validity of a 0–100 stability score. Treat the inherited Python scoring scripts and serialized models as historical prototypes.

## Reproduce and test

The Signal Lab tests use Node.js 20+ without npm packages. The Python tests and benchmark require NumPy and scikit-learn. The benchmark reads the existing MotionSense directory in the repository.

```sh
node --test tests/*.cjs
python -m pip install numpy==2.3.5 scikit-learn==1.8.0
python -m unittest discover -s tests -p 'test_activity.py'
python research/benchmark_motionsense.py
python research/benchmark_motionsense.py --with-gyro
```

The wider website uses TanStack Start and Vite. From `website/`, run `npm install` and `npm run dev`, then open `/lab/index.html` on the displayed development origin. The lab has no dependency on FastAPI or the inherited model files.

## Attribution

Required Notice: Copyright Advait Patel, (https://advaitpatel.netlify.app/)

The original project and this research fork use the [PolyForm Noncommercial License 1.0.0](LICENSE.md). For MotionSense, see Malekzadeh, Clegg, Cavallaro and Haddadi, [Mobile Sensor Data Anonymization](https://doi.org/10.1145/3302505.3310068), IoTDI 2019. Refer to each dataset’s original terms for reuse.
