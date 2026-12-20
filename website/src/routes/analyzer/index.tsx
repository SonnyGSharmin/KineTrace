import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { StickyNav } from "@/components/StickyNav";
import { Footer } from "@/components/Footer";

export const Route = createFileRoute("/analyzer/")({
  component: AnalyzerDashboard,
  head: () => ({
    meta: [
      { name: 'robots', content: 'noindex, nofollow' },
    ],
  }),
});

type TelemetryFrame = {
  timestamp_ms: number; ax: number; ay: number; az: number;
  gx?: number; gy?: number; gz?: number; magnitude: number;
};

type WindowMetric = {
  id: string; timestamp: string; startIdx: number; endIdx: number;
  activity: "Walking" | "Stairs Up" | "Stairs Down" | "Standing" | "Sitting";
  csi: number; ksi: number; jerk: number; variance: number; stabilityState: "Upper" | "Middle" | "Lower";
};

const factoryDataset: TelemetryFrame[] = (() => {
  // Repeatable example on both sides of React hydration.
  let seed = 42;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const rows: TelemetryFrame[] = [];
  const phases = [
    { baseAx: 0.1, baseAy: 0.9, baseAz: -0.05, noise: 0.08, label: "sitting" },
    { baseAx: 0.05, baseAy: 0.98, baseAz: -0.02, noise: 0.06, label: "standing" },
    { baseAx: 0.4, baseAy: 1.2, baseAz: -0.1, noise: 0.25, label: "walking" },
    { baseAx: -0.3, baseAy: 0.7, baseAz: 0.2, noise: 0.35, label: "stairs_up" },
    { baseAx: 0.2, baseAy: 1.1, baseAz: -0.15, noise: 0.3, label: "stairs_down" },
  ];
  for (let phase = 0; phase < phases.length; phase++) {
    const p = phases[phase];
    for (let i = 0; i < 2100; i++) {
      const t = rows.length * 20;
      const spike = random() < 0.02 ? (random() - 0.5) * 0.6 : 0;
      const ax = p.baseAx + Math.sin(t / 150 + phase) * p.noise + spike + (random() - 0.5) * p.noise * 0.3;
      const ay = p.baseAy + Math.cos(t / 200 + phase * 0.5) * (p.noise * 0.6) + (random() - 0.5) * p.noise * 0.2;
      const az = p.baseAz + Math.sin(t / 250 + phase * 0.3) * (p.noise * 0.4) + (random() - 0.5) * p.noise * 0.2;
      const gx = 0.01 + Math.cos(t / 100 + phase) * (p.noise * 0.5);
      const gy = -0.01 + Math.sin(t / 180 + phase * 0.7) * (p.noise * 0.3);
      const gz = 0.02 + Math.cos(t / 220 + phase * 0.4) * (p.noise * 0.2);
      const magnitude = Math.sqrt(ax * ax + ay * ay + az * az);
      rows.push({ timestamp_ms: t, ax, ay, az, gx, gy, gz, magnitude });
    }
  }
  return rows;
})();

// This historical view models evenly spaced 50 Hz data in g. The separate
// Signal Lab accepts measured sample rates and handles irregular timestamps.
function parseLegacyRecording(text: string, name: string) {
  const input = text.replace(/^\uFEFF/, "").trim();
  let rows: unknown[];
  if (/\.json$/i.test(name)) {
    const parsed: unknown = JSON.parse(input);
    if (!Array.isArray(parsed)) throw new Error("Expected a JSON array of samples.");
    rows = parsed;
  } else if (/\.(csv|txt)$/i.test(name)) {
    const lines = input.split(/\r?\n/).filter(line => line.trim());
    if (lines.length > 50001) throw new Error("The legacy limit is 50,000 samples.");
    if (lines.length < 2) throw new Error("Expected a header and data rows.");
    const split = (line: string) => line.split(",").map(cell => cell.trim().replace(/^"([^"]*)"$/, "$1"));
    const headers = split(lines[0]).map(field => field.trim().toLowerCase());
    if (headers.includes("") || new Set(headers).size !== headers.length) {
      throw new Error("Use unique, nonempty column names.");
    }
    rows = lines.slice(1).map((line, i) => {
      const fields = split(line);
      if (fields.length !== headers.length) throw new Error(`Wrong field count in sample ${i + 1}.`);
      return Object.fromEntries(headers.map((field, j) => [field, fields[j]]));
    });
  } else {
    throw new Error("Select a .csv, .txt or .json recording.");
  }
  if (rows.length < 5 || rows.length > 50000) {
    throw new Error("Use 5 to 50,000 samples for the legacy analyzer.");
  }

  let hasTime = false, hasGyro = false, previous = 0;
  const frames = rows.map((row, i): TelemetryFrame => {
    const error = (message: string) => new Error(`Sample ${i + 1}. ${message}`);
    if (!row || typeof row !== "object" || Array.isArray(row)) throw error("Expected an object.");
    const fields = new Map<string, unknown>();
    for (const [key, value] of Object.entries(row)) {
      const field = key.trim().toLowerCase();
      if (!field || fields.has(field)) throw error("Use unique, nonempty field names.");
      fields.set(field, value);
    }
    const read = (field: string) => {
      const value = fields.get(field);
      const n = typeof value === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())
        ? Number(value) : value;
      if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) {
        throw error(`Missing or invalid number for ${field}.`);
      }
      return n;
    };
    if (i === 0) {
      hasTime = fields.has("timestamp_ms");
      hasGyro = fields.has("gx");
    }
    if (fields.has("timestamp_ms") !== hasTime || ["gx", "gy", "gz"].some(k => fields.has(k) !== hasGyro)) {
      throw error("Use consistent timestamps and supply all three gyro axes or none.");
    }
    if (!hasTime && ["time", "timestamp", "timestamp_s", "time_ms", "seconds_elapsed"].some(k => fields.has(k))) {
      throw error("Convert your time column to timestamp_ms first.");
    }
    const timestamp_ms = hasTime ? read("timestamp_ms") : i * 20;
    if (i > 0 && Math.abs(timestamp_ms - previous - 20) > 1) {
      throw error("Legacy playback expects 20 ms intervals (±1 ms). Use Signal Lab for other sampling rates.");
    }
    previous = timestamp_ms;
    const ax = read("ax"), ay = read("ay"), az = read("az");
    const gyro = hasGyro ? { gx: read("gx"), gy: read("gy"), gz: read("gz") } : {};
    return { timestamp_ms, ax, ay, az, ...gyro, magnitude: Math.hypot(ax, ay, az) };
  });
  return { frames, assumedTiming: !hasTime };
}

function AnalyzerDashboard() {
  const [activeTab, setActiveTab] = useState<"stream" | "windows" | "analytics">("stream");
  const [selectedWindowIds, setSelectedWindowIds] = useState<Set<string>>(new Set());
  const [rowLimit, setRowLimit] = useState<number>(() => {
    try { const stored = localStorage.getItem("kt-row-limit"); return stored ? parseInt(stored, 10) : 50; } catch { return 50; }
  });
  const [noiseFloor, setNoiseFloor] = useState(0);
  const [activeFilter, setActiveFilter] = useState(() => {
    try { return localStorage.getItem("kt-active-filter") || "Butterworth lowpass"; } catch { return "Butterworth lowpass"; }
  });
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const speedDropdownRef = useRef<HTMLDivElement>(null);

  const [importError, setImportError] = useState("");
  const [assumedTiming, setAssumedTiming] = useState(false);
  const importVersion = useRef(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => {
    try { const stored = localStorage.getItem("kt-playback-speed"); return stored ? parseFloat(stored) : 1; } catch { return 1; }
  });
  const [isSpeedDropdownOpen, setIsSpeedDropdownOpen] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [waveformStart, setWaveformStart] = useState(0);
  const [waveformEnd, setWaveformEnd] = useState(50);
  const [waveformStartInput, setWaveformStartInput] = useState("0");
  const [waveformEndInput, setWaveformEndInput] = useState("50");

  const [showHistogram, setShowHistogram] = useState(() => {
    try { return localStorage.getItem("kt-show-histogram") === "true"; } catch { return false; }
  });
  const [showFrequencySpectrum, setShowFrequencySpectrum] = useState(() => {
    try { return localStorage.getItem("kt-show-frequency-spectrum") === "true"; } catch { return false; }
  });
  const [showLiveWaveform, setShowLiveWaveform] = useState(() => {
    try { return localStorage.getItem("kt-show-live-waveform") !== "false"; } catch { return true; }
  });
  const [showStabilityGauges, setShowStabilityGauges] = useState(() => {
    try { return localStorage.getItem("kt-show-stability-gauges") !== "false"; } catch { return true; }
  });
  const [showOrientationMesh, setShowOrientationMesh] = useState(() => {
    try { return localStorage.getItem("kt-show-orientation-mesh") !== "false"; } catch { return true; }
  });

  const [telemetryPool, setTelemetryPool] = useState<TelemetryFrame[]>(factoryDataset);
  const source = telemetryPool === factoryDataset ? "Synthetic demo" : telemetryPool.length ? "Imported recording" : "Empty";
  const [selectedFrameIndex, setSelectedFrameIndex] = useState<number>(0);

  const [showFactoryResetModal, setShowFactoryResetModal] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);
  const [showAppPopup, setShowAppPopup] = useState(true);
  const [showDisclaimerModal, setShowDisclaimerModal] = useState(false);
  const [disclaimerCheckbox, setDisclaimerCheckbox] = useState(false);
  const [disclaimerAccepted, setDisclaimerAccepted] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem("kt-disclaimer-accepted");
      return stored === "true";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("kt-disclaimer-accepted", String(disclaimerAccepted));
    } catch { }
  }, [disclaimerAccepted]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histogramCanvasRef = useRef<HTMLCanvasElement>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement>(null);

  const filterOptions = [
    "Butterworth lowpass",
    "Chebyshev highpass",
    "Bessel bandpass",
    "Median filter",
    "Gaussian smooth",
    "Kalman filter",
    "Savitzky-Golay",
    "Wavelet denoise"
  ];
  const speedOptions = [0.25, 0.5, 1, 2, 4, 8];

  const requireDisclaimer = useCallback((action: () => void) => {
    if (!disclaimerAccepted) {
      setDisclaimerCheckbox(false);
      setShowDisclaimerModal(true);
    } else {
      action();
    }
  }, [disclaimerAccepted]);

  useEffect(() => {
    if (!isDropdownOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [isDropdownOpen]);

  useEffect(() => {
    if (!isSpeedDropdownOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (speedDropdownRef.current && !speedDropdownRef.current.contains(e.target as Node)) {
        setIsSpeedDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [isSpeedDropdownOpen]);

  const maxAvailableRows = useMemo(() => Math.max(10, telemetryPool.length), [telemetryPool]);

  useEffect(() => {
    if (rowLimit > maxAvailableRows) setRowLimit(maxAvailableRows);
  }, [maxAvailableRows, rowLimit]);

  const filterModifier = useMemo(() => {
    switch (activeFilter) {
      case "Chebyshev highpass": return { jerkMultiplier: 1.25, varianceShift: 0.08, label: "HP" };
      case "Bessel bandpass": return { jerkMultiplier: 0.85, varianceShift: -0.04, label: "BP" };
      case "Median filter": return { jerkMultiplier: 0.65, varianceShift: -0.12, label: "MED" };
      case "Gaussian smooth": return { jerkMultiplier: 0.5, varianceShift: -0.18, label: "GAUSS" };
      case "Kalman filter": return { jerkMultiplier: 0.9, varianceShift: -0.05, label: "KALM" };
      case "Savitzky-Golay": return { jerkMultiplier: 0.75, varianceShift: -0.08, label: "S-G" };
      case "Wavelet denoise": return { jerkMultiplier: 0.55, varianceShift: -0.15, label: "WAV" };
      default: return { jerkMultiplier: 1.0, varianceShift: 0.0, label: "LP" };
    }
  }, [activeFilter]);

  // Keep the timeline intact. Removing samples would compress time.
  const processedData = useMemo(() => noiseFloor === 0 ? telemetryPool : telemetryPool.map(f =>
    f.magnitude < noiseFloor ? { ...f, ax: 0, ay: 0, az: 0, magnitude: 0 } : f
  ), [telemetryPool, noiseFloor]);

  const computedWindows = useMemo(() => {
    const data = processedData;
    const windowSize = 20, localWindows: WindowMetric[] = [];
    for (let i = 0; i < data.length; i += windowSize / 2) {
      const end = Math.min(i + windowSize, data.length);
      const windowData = data.slice(i, end); if (windowData.length < 5) continue;
      const mags = windowData.map(f => f.magnitude);
      const mean = mags.reduce((a, b) => a + b, 0) / mags.length;
      const std = Math.sqrt(mags.reduce((a, b) => a + (b - mean) ** 2, 0) / mags.length);
      let jerkSum = 0; for (let j = 1; j < mags.length; j++) jerkSum += Math.abs(mags[j] - mags[j-1]);
      const meanJerk = (jerkSum / (mags.length - 1)) * 50 * filterModifier.jerkMultiplier;
      const adjustedStd = std + filterModifier.varianceShift;
      const csi = Math.max(0, Math.min(100, Math.round(100 - (50 * meanJerk))));
      const ksi = Math.max(0, Math.min(100, Math.round(100 - (50 * meanJerk + 20 * Math.max(0.01, adjustedStd)))));
      const state: WindowMetric["stabilityState"] = ksi > 75 ? "Upper" : ksi > 40 ? "Middle" : "Lower";
      let activity: WindowMetric["activity"];
      if (std < 0.03) activity = "Sitting"; else if (std < 0.06) activity = "Standing"; else if (std > 0.18) activity = "Stairs Up"; else if (std > 0.12) activity = "Stairs Down"; else activity = "Walking";
      localWindows.push({ id: `W-${(i + 1).toString().padStart(3, '0')}`, timestamp: `${data[end - 1].timestamp_ms} ms`, startIdx: Math.floor(i), endIdx: Math.floor(end), activity, csi, ksi, jerk: parseFloat((jerkSum * 50 / (mags.length - 1)).toFixed(3)), variance: parseFloat((std * std).toFixed(3)), stabilityState: state });
    }
    return localWindows;
  }, [processedData, filterModifier]);

  const filteredData = useMemo(() => {
    if (selectedWindowIds.size === 0) return processedData;
    const allowed = new Set<number>();
    computedWindows.forEach(w => {
      if (selectedWindowIds.has(w.id)) {
        for (let i = w.startIdx; i < w.endIdx; i++) allowed.add(i);
      }
    });
    return processedData.filter((_, i) => allowed.has(i));
  }, [processedData, computedWindows, selectedWindowIds]);

  const waveformData = useMemo(() => {
    if (filteredData.length === 0) return [];
    const start = Math.max(0, Math.min(waveformStart, filteredData.length - 1));
    const end = Math.max(start + 1, Math.min(waveformEnd, filteredData.length));
    return filteredData.slice(start, end);
  }, [filteredData, waveformStart, waveformEnd]);

  useEffect(() => {
    const end = Math.min(50, filteredData.length);
    setWaveformStart(0);
    setWaveformStartInput("0");
    setWaveformEnd(end);
    setWaveformEndInput(String(end));
    setSelectedFrameIndex(0);
    setIsPlaying(false);
    setCurrentPage(1);
  }, [telemetryPool, noiseFloor, selectedWindowIds, filteredData.length]);

  const filteredWindows = useMemo(() => {
    if (selectedWindowIds.size === 0) return computedWindows;
    return computedWindows.filter(w => selectedWindowIds.has(w.id));
  }, [computedWindows, selectedWindowIds]);

  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * rowLimit;
    return filteredData.slice(start, start + rowLimit);
  }, [filteredData, currentPage, rowLimit]);

  const totalPages = useMemo(() => Math.max(1, Math.ceil(filteredData.length / rowLimit)), [filteredData, rowLimit]);

  useEffect(() => { if (currentPage > totalPages) setCurrentPage(totalPages); }, [currentPage, totalPages]);
  useEffect(() => {
    if (selectedFrameIndex >= waveformData.length) setSelectedFrameIndex(Math.max(0, waveformData.length - 1));
  }, [waveformData.length, selectedFrameIndex]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (isPlaying && waveformData.length > 0) {
      const tickRate = 20 / playbackSpeed;
      interval = setInterval(() => {
        setSelectedFrameIndex((prev) => {
          if (prev >= waveformData.length - 1) { setIsPlaying(false); return prev; }
          return prev + 1;
        });
      }, tickRate);
    }
    return () => clearInterval(interval);
  }, [isPlaying, waveformData.length, playbackSpeed]);

  const currentFrame = useMemo(() => {
    return waveformData[selectedFrameIndex] || filteredData[selectedFrameIndex] || processedData[selectedFrameIndex] || { ax: 0, ay: 1, az: 0, gx: 0, gy: 0, gz: 0, magnitude: 1 };
  }, [waveformData, filteredData, processedData, selectedFrameIndex]);

  const summaryStats = useMemo(() => {
    const data = filteredData;
    const count = filteredWindows.length;
    const avgCsi = count ? Math.round(filteredWindows.reduce((sum, w) => sum + w.csi, 0) / count) : 0;
    const avgKsi = count ? Math.round(filteredWindows.reduce((sum, w) => sum + w.ksi, 0) / count) : 0;
    const mean = data.reduce((sum, row) => sum + row.magnitude, 0) / (data.length || 1);
    const variance = data.reduce((sum, row) => sum + (row.magnitude - mean) ** 2, 0) / (data.length || 1);
    let peakAccel = 0, maxJerk = 0, totalEnergy = 0, zeroCrossings = 0;
    for (let i = 0; i < data.length; i++) {
      const frame = data[i];
      peakAccel = Math.max(peakAccel, frame.magnitude);
      totalEnergy += frame.magnitude ** 2;
      // Never differentiate across disjoint selections.
      if (i === 0 || frame.timestamp_ms - data[i - 1].timestamp_ms > 21) continue;
      maxJerk = Math.max(maxJerk, Math.abs(frame.magnitude - data[i - 1].magnitude) * 50);
      if ((data[i - 1].ax < 0) !== (frame.ax < 0)) zeroCrossings++;
    }
    return {
      avgCsi, avgKsi,
      maxJerk: Number(maxJerk.toFixed(2)), signalVariance: Number(variance.toFixed(3)),
      peakAccel: Number(peakAccel.toFixed(2)), totalEnergy: Number(totalEnergy.toFixed(2)),
      zeroCrossRate: Number((zeroCrossings / (data.length || 1)).toFixed(3))
    };
  }, [filteredData, filteredWindows]);

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas || waveformData.length === 0) return;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const displayWidth = rect.width, displayHeight = rect.height;
    canvas.width = displayWidth * dpr; canvas.height = displayHeight * dpr;
    ctx.scale(dpr, dpr); ctx.clearRect(0, 0, displayWidth, displayHeight);
    ctx.strokeStyle = "rgba(150, 150, 150, 0.08)"; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = (displayHeight / 4) * i; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(displayWidth, y); ctx.stroke(); }
    let minVal = -0.8, maxVal = 2.0;
    for (const f of waveformData) {
      minVal = Math.min(minVal, f.ax, f.ay, f.az);
      maxVal = Math.max(maxVal, f.magnitude);
    }
    const drawLine = (accessor: (f: TelemetryFrame) => number, color: string, alpha = 1.0) => {
      ctx.beginPath(); ctx.strokeStyle = color; ctx.globalAlpha = alpha; ctx.lineWidth = 1.2;
      for (let i = 0; i < waveformData.length; i++) {
        const x = (i / (waveformData.length - 1 || 1)) * displayWidth;
        const val = accessor(waveformData[i]);
        const normY = (val - minVal) / (maxVal - minVal);
        const y = displayHeight - normY * displayHeight;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke(); ctx.globalAlpha = 1.0;
    };
    drawLine((f) => f.ax, "#3b82f6"); drawLine((f) => f.ay, "#10b981"); drawLine((f) => f.az, "#ef4444"); drawLine((f) => f.magnitude, "#a855f7", 0.3);
    if (waveformData.length > 0) {
      const lineX = (selectedFrameIndex / (waveformData.length - 1 || 1)) * displayWidth;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.25)"; ctx.lineWidth = 1; ctx.setLineDash([2, 2]);
      ctx.beginPath(); ctx.moveTo(lineX, 0); ctx.lineTo(lineX, displayHeight); ctx.stroke(); ctx.setLineDash([]);
    }
  }, [waveformData, selectedFrameIndex, showLiveWaveform]);

  useEffect(() => {
    if (!showHistogram) return;
    const canvas = histogramCanvasRef.current; if (!canvas || filteredData.length === 0) return;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr; canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    const width = rect.width, height = rect.height; ctx.clearRect(0, 0, width, height);
    const mags = filteredData.map(f => f.magnitude);
    const bins = 20, min = Math.min(...mags), max = Math.max(...mags), binWidth = (max - min) / bins || 1;
    const hist = new Array(bins).fill(0);
    mags.forEach(m => { const idx = Math.min(bins - 1, Math.floor((m - min) / binWidth)); hist[idx]++; });
    const maxCount = Math.max(...hist, 1);
    ctx.fillStyle = "#3b82f6";
    hist.forEach((count, i) => { const barHeight = (count / maxCount) * height; const x = (i / bins) * width; const w = width / bins - 1; ctx.fillRect(x, height - barHeight, w, barHeight); });
  }, [showHistogram, filteredData]);

  useEffect(() => {
    if (!showFrequencySpectrum) return;
    const canvas = spectrumCanvasRef.current; if (!canvas || filteredData.length === 0) return;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr; canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    const width = rect.width, height = rect.height; ctx.clearRect(0, 0, width, height);
    const data = filteredData.slice(0, 256).map(f => f.magnitude); const n = data.length;
    const spectrum = new Float64Array(n);
    for (let k = 0; k < n; k++) { let real = 0, imag = 0; for (let t = 0; t < n; t++) { const angle = (2 * Math.PI * k * t) / n; real += data[t] * Math.cos(angle); imag -= data[t] * Math.sin(angle); } spectrum[k] = Math.sqrt(real * real + imag * imag) / n; }
    const maxAmp = Math.max(...spectrum.slice(1, n/2), 0.001);
    ctx.fillStyle = "#10b981";
    for (let i = 1; i < n / 2; i++) { const x = ((i - 1) / (n / 2 - 1)) * width; const barHeight = (spectrum[i] / maxAmp) * height; ctx.fillRect(x, height - barHeight, Math.max(1, width / (n / 2)), barHeight); }
  }, [showFrequencySpectrum, filteredData]);

  const triggerFilePicker = () => fileInputRef.current?.click();

  const replaceRecording = (data: TelemetryFrame[], assumed = false) => {
    importVersion.current++;
    setIsProcessing(false);
    setTelemetryPool(data);
    setImportError("");
    setAssumedTiming(assumed);
    setSelectedWindowIds(new Set());
    setSelectedFrameIndex(0);
    setCurrentPage(1);
    setNoiseFloor(0);
    setIsPlaying(false);
    setActiveTab("stream");
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const version = ++importVersion.current;
    setIsProcessing(true);
    setImportError("");
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("File exceeds the legacy limit of 8 MiB.");
      const text = await file.text();
      if (importVersion.current !== version) return;
      const { frames, assumedTiming } = parseLegacyRecording(text, file.name);
      replaceRecording(frames, assumedTiming);
    } catch (error) {
      if (importVersion.current === version) {
        setImportError(error instanceof SyntaxError ? "Invalid JSON." : error instanceof Error ? error.message : "Unreadable recording.");
      }
    } finally {
      if (importVersion.current === version) setIsProcessing(false);
    }
  };

  const exportCanvasAsImage = (canvasRef: React.RefObject<HTMLCanvasElement | null>, format: "png" | "svg") => {
    const canvas = canvasRef.current; if (!canvas) return;
    if (format === "png") { const link = document.createElement("a"); link.download = `kinetrace_waveform_${Date.now()}.png`; link.href = canvas.toDataURL("image/png"); link.click(); }
    else if (format === "svg") { const dataUrl = canvas.toDataURL("image/png"); const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas.width} ${canvas.height}"><image href="${dataUrl}" width="${canvas.width}" height="${canvas.height}" /></svg>`; const blob = new Blob([svgContent], { type: "image/svg+xml" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.download = `kinetrace_waveform_${Date.now()}.svg`; link.href = url; link.click(); URL.revokeObjectURL(url); }
  };

  const downloadDataTemplate = () => {
    const header = "timestamp_ms,ax,ay,az,gx,gy,gz";
    const sampleRows = Array.from({ length: 10 }, (_, i) => { const t = i * 20; return `${t},${(0.1 + Math.random() * 0.1).toFixed(4)},${(0.9 + Math.random() * 0.1).toFixed(4)},${(-0.05 + Math.random() * 0.02).toFixed(4)},${(0.01 + Math.random() * 0.01).toFixed(4)},${(-0.01 + Math.random() * 0.01).toFixed(4)},${(0.02 + Math.random() * 0.01).toFixed(4)}`; });
    const csvContent = `${header}\n${sampleRows.join("\n")}`;
    const blob = new Blob([csvContent], { type: "text/csv" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.download = "kinetrace_data_template.csv"; link.href = url; link.click(); URL.revokeObjectURL(url);
  };

  const getKsiColor = (ksi: number) => { if (ksi > 75) return "oklch(0.6 0.18 145)"; if (ksi > 50) return "oklch(0.7 0.15 80)"; if (ksi > 30) return "oklch(0.65 0.18 50)"; return "oklch(0.6 0.22 27)"; };

  const downloadRecording = () => {
    const blob = new Blob([JSON.stringify(telemetryPool)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = telemetryPool === factoryDataset ? "kinetrace_demo.json" : "kinetrace_export.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportAnalyticsReport = () => {
    const report = [
      "KineTrace legacy analyzer • Illustrative scores only. No clinical or risk prediction.",
      `Generated ${new Date().toISOString()}`,
      `Source · ${source} · g at 50 Hz${assumedTiming ? " (timestamps generated)" : ""}`,
      `Illustrative score preset · ${activeFilter}`,
      `Acceleration cutoff · ${noiseFloor} g`,
      `Frames in selection · ${filteredData.length}`,
      `Windows in selection · ${filteredWindows.length}`,
      `CSI · ${summaryStats.avgCsi}`,
      `KSI · ${summaryStats.avgKsi}`,
      `Peak magnitude change · ${summaryStats.maxJerk} g/s`,
      `Magnitude variance · ${summaryStats.signalVariance} g²`,
      `Peak magnitude · ${summaryStats.peakAccel} g`,
      `Sum of squared magnitudes · ${summaryStats.totalEnergy} g²`,
      `X zero crossings per frame · ${summaryStats.zeroCrossRate}`,
    ].join("\n");
    const blob = new Blob([report], { type: "text/plain" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.download = `kinetrace_report_${Date.now()}.txt`; link.href = url; link.click(); URL.revokeObjectURL(url);
  };

  const handleFactoryReset = () => {
    replaceRecording(factoryDataset);
    setShowFactoryResetModal(false);
  };

  const handleClearData = () => {
    replaceRecording([]);
    setShowClearModal(false);
  };

  // Persist display preferences only. Recordings and selections live in memory.
  useEffect(() => { try { localStorage.setItem("kt-row-limit", String(rowLimit)); } catch { } }, [rowLimit]);
  useEffect(() => { try { localStorage.setItem("kt-active-filter", activeFilter); } catch { } }, [activeFilter]);
  useEffect(() => { try { localStorage.setItem("kt-playback-speed", String(playbackSpeed)); } catch { } }, [playbackSpeed]);
  useEffect(() => { try { localStorage.setItem("kt-show-histogram", String(showHistogram)); } catch { } }, [showHistogram]);
  useEffect(() => { try { localStorage.setItem("kt-show-frequency-spectrum", String(showFrequencySpectrum)); } catch { } }, [showFrequencySpectrum]);
  useEffect(() => { try { localStorage.setItem("kt-show-live-waveform", String(showLiveWaveform)); } catch { } }, [showLiveWaveform]);
  useEffect(() => { try { localStorage.setItem("kt-show-stability-gauges", String(showStabilityGauges)); } catch { } }, [showStabilityGauges]);
  useEffect(() => { try { localStorage.setItem("kt-show-orientation-mesh", String(showOrientationMesh)); } catch { } }, [showOrientationMesh]);

  const ModalOverlay = ({ show, onClose, title, message, confirmLabel, onConfirm, isDestructive }: { show: boolean; onClose: () => void; title: string; message: string; confirmLabel: string; onConfirm: () => void; isDestructive?: boolean }) => {
    if (!show) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", backgroundColor: "rgba(0,0,0,0.3)" }}>
        <div className="w-full max-w-sm rounded-2xl border border-hairline bg-background p-6 shadow-2xl animate-fade-up">
          <h3 className="font-display text-lg tracking-tight">{title}</h3>
          <p className="mt-2 text-sm text-foreground/70 leading-relaxed">{message}</p>
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" onClick={onClose} className="rounded-full border border-hairline px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-foreground/70 hover:bg-foreground/5 transition-colors">Cancel</button>
            <button type="button" onClick={onConfirm} className={`rounded-full px-4 py-2 font-mono text-[10px] uppercase tracking-wider transition-colors ${isDestructive ? "bg-red-500 text-white hover:bg-red-600" : "bg-foreground text-background hover:bg-foreground/90"}`}>{confirmLabel}</button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="relative min-h-screen bg-background text-foreground antialiased selection:bg-foreground selection:text-background">
      <input type="file" ref={fileInputRef} onChange={handleFileChange} accept=".csv,.txt,.json" className="hidden" />
      <ModalOverlay show={showFactoryResetModal} onClose={() => setShowFactoryResetModal(false)} title="Factory Reset" message="This will restore the factory dataset and discard all imported data. Current analysis results will be lost." confirmLabel="Reset" onConfirm={handleFactoryReset} />
      <ModalOverlay show={showClearModal} onClose={() => setShowClearModal(false)} title="Clear All Data" message="This will remove all telemetry data from the workspace, including imported files. This action cannot be undone." confirmLabel="Clear" onConfirm={handleClearData} isDestructive />
      {showDisclaimerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", backgroundColor: "rgba(0,0,0,0.3)" }}>
          <div className="mx-auto w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-hairline bg-background p-6 shadow-2xl animate-fade-up">
            <h3 className="font-display text-lg tracking-tight">Medical & Physical Activity Disclaimer</h3>
            <div className="mt-3 space-y-3 text-[13px] text-foreground/80 leading-relaxed">
              <p>
                KineTrace is an experimental software demonstration tool and is <strong>NOT</strong> a medical device, diagnostic tool, or healthcare service. The movement analyses, predictions, and metrics provided by KineTrace are for informational and research purposes only and do not constitute medical, biomechanical, or physical therapy advice.
              </p>
              <p>
                By using this application or participating in data collection, you acknowledge that engaging in physical activities (including walking, running, jumping, or climbing stairs) carries inherent risk of physical injury. You voluntarily assume all risks associated with performing these movements and agree that KineTrace and its operators shall not be liable for any injuries, damages, or claims arising from your use of the software or participation in trial activities.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <a href="/files/KineTrace_Terms_of_Service.pdf" download className="inline-flex items-center gap-1.5 rounded-full border border-hairline px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-foreground/80 hover:bg-foreground hover:text-background transition-colors"><i className="bi bi-file-text" /> Terms of Service</a>
              <a href="/files/KineTrace_Privacy_Policy.pdf" download className="inline-flex items-center gap-1.5 rounded-full border border-hairline px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-foreground/80 hover:bg-foreground hover:text-background transition-colors"><i className="bi bi-shield-check" /> Privacy Policy</a>
            </div>
            <label className="mt-4 flex items-start gap-3 font-mono text-[11px] text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={disclaimerCheckbox}
                onChange={(e) => setDisclaimerCheckbox(e.target.checked)}
                className="mt-0.5 w-3 h-3 shrink-0 appearance-none rounded border border-foreground/40 checked:bg-foreground checked:border-foreground transition-colors"
              />
              <span className="leading-relaxed">
                I have read and acknowledge the above disclaimer, Terms of Service, and Privacy Policy.
              </span>
            </label>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowDisclaimerModal(false)}
                className="rounded-full border border-hairline px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-foreground/70 hover:bg-foreground/5 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { if (disclaimerCheckbox) { setDisclaimerAccepted(true); setShowDisclaimerModal(false); } }}
                disabled={!disclaimerCheckbox}
                className="rounded-full px-4 py-2 font-mono text-[10px] uppercase tracking-wider transition-colors bg-foreground text-background hover:bg-foreground/90 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}

      {showAppPopup && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="kt-workspace" className="mx-auto max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-hairline bg-background p-6 shadow-2xl">
            <h2 id="kt-workspace" className="font-display text-2xl tracking-tight">Choose a workspace</h2>
            <p className="text-sm leading-relaxed text-foreground/80">
              Signal Lab uses recorded timestamps to measure motion and compare two trials. Your files stay in this browser.
            </p>
            <a href="/lab/index.html" className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-foreground px-5 py-3 text-sm font-medium text-background">
              Open Signal Lab <i className="bi bi-arrow-up-right" aria-hidden />
            </a>
            <p className="border-t border-hairline pt-4 text-sm leading-relaxed text-foreground/80">
              The legacy prototype includes the original visualizations and illustrative scores. It assumes 50 Hz recordings in g.
            </p>
            <button type="button" onClick={() => setShowAppPopup(false)} className="w-full rounded-full border border-hairline px-5 py-3 text-sm hover:bg-foreground/5">
              Continue to legacy analyzer
            </button>
          </section>
        </div>
      )}

      <header className="flex items-center justify-between px-6 pt-8 md:px-12 md:pt-10">
        <Link to="/" className="inline-flex items-center gap-2 font-mono text-xs tracking-tight hover:underline"><i className="bi bi-arrow-left" /> kinetrace</Link>
        <a href="/lab/index.html" className="inline-flex items-center gap-2 rounded-full border border-hairline px-4 py-2 text-sm hover:bg-foreground/5">
          Open Signal Lab <i className="bi bi-arrow-up-right" aria-hidden />
        </a>
      </header>

      <StickyNav />

      <main className="mx-auto max-w-7xl px-6 pt-12 pb-24 md:px-12 md:pt-16">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between border-b border-hairline pb-8">
          <div><div className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{source} · Local only</div><h1 className="mt-2 font-display text-4xl tracking-tight md:text-5xl">Legacy analyzer</h1></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => requireDisclaimer(() => setShowFactoryResetModal(true))} className="rounded-full border border-hairline bg-background px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-foreground hover:bg-foreground hover:text-background transition-colors">Factory Reset</button>
            <button type="button" onClick={() => requireDisclaimer(downloadRecording)} disabled={processedData.length === 0} className="rounded-full border border-hairline bg-background px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-foreground hover:bg-foreground hover:text-background transition-colors disabled:opacity-40"><i className="bi bi-download mr-1" /> Export</button>
            <button type="button" onClick={() => requireDisclaimer(() => setShowClearModal(true))} className="rounded-full border border-red-500/40 bg-background/50 px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-red-500 hover:bg-red-500 hover:text-white transition-colors">Clear</button>
          </div>
        </div>

        <aside className="mt-6 space-y-2 rounded-xl border border-hairline bg-foreground/2 p-4 text-sm leading-relaxed">
          <p><strong>Historical prototype.</strong> This view assumes 50 Hz and acceleration in g. Activity guesses and scores are illustrative. Filter presets adjust score formulas and do not filter the waveform. These scores cannot predict falls or diagnose a condition.</p>
          <p>Use <a href="/lab/index.html" className="font-medium underline">Signal Lab</a> for timestamp checks, digital filtering and frequency measurements.</p>
          {assumedTiming && <p role="status">No timestamps supplied. This view generated 20 ms intervals.</p>}
        </aside>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-6 lg:col-span-5">
            <div className="rounded-2xl border border-hairline p-6 bg-background/30">
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground block mb-4">Import</span>
              <button type="button" disabled={isProcessing} onClick={() => requireDisclaimer(triggerFilePicker)} className="flex w-full flex-col items-center justify-center rounded-xl border border-dashed border-hairline bg-background/20 px-4 py-8 text-center hover:bg-foreground/5">
                <i className="bi bi-file-earmark-arrow-up mb-3" aria-hidden />
                <span className="font-display text-sm tracking-tight">{isProcessing ? "Checking recording…" : "Import one recording"}</span>
                <span className="mt-1 text-xs text-muted-foreground">CSV, TXT or JSON · Up to 50,000 samples and 8 MiB</span>
              </button>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">A new recording replaces the current one. Reloading resets this workspace to synthetic data.</p>
              {importError && <p role="alert" className="mt-3 text-xs text-red-600 dark:text-red-400">Import failed. {importError} The previous view is unchanged.</p>}
            </div>
            <div className="rounded-2xl border border-hairline p-6 bg-background/30">
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground block mb-4">Data Collection Tool</span>
              <div className="space-y-3">
                <p className="text-[11px] text-muted-foreground leading-relaxed">Include ax, ay and az in g. Use timestamp_ms in 20 ms steps or omit it for a fixed 50 Hz recording. Gyroscope columns are optional as a group.</p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => requireDisclaimer(downloadDataTemplate)} className="flex-1 rounded-lg border border-hairline px-3 py-2 font-mono text-[10px] text-foreground hover:bg-foreground hover:text-background transition-colors"><i className="bi bi-filetype-csv mr-1" /> Download Template</button>
                </div>
                <div className="bg-foreground/2 rounded-lg p-3 font-mono text-[9px] text-muted-foreground leading-relaxed"><div className="font-medium mb-1">Expected CSV format:</div><code className="block">timestamp_ms,ax,ay,az,gx,gy,gz</code><code className="block">0,0.120,0.940,-0.050,0.020,-0.010,0.040</code></div>
              </div>
            </div>
            <div className="rounded-2xl border border-hairline p-6 space-y-6 bg-background/30">
              <div><h4 className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-3">Pagination</h4>
                <div className="space-y-2 font-mono text-xs"><div className="flex justify-between text-[11px] text-muted-foreground"><span>Rows Per Page</span><span className="text-foreground font-medium">{rowLimit}</span></div>
                  <div className="relative pt-1"><input type="range" min="10" max="200" step="10" value={rowLimit} onChange={(e) => { requireDisclaimer(() => { setRowLimit(Number(e.target.value)); setCurrentPage(1); }); }} className="w-full h-1 bg-foreground/10 rounded-lg cursor-ew-resize appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:bg-foreground [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:rounded-full" /></div>
                  <div className="text-[10px] text-muted-foreground flex justify-between"><span>Page {currentPage} of {totalPages}</span><span>{processedData.length} total rows</span></div>
                </div>
              </div>
              <div className="border-t border-hairline pt-4"><h4 className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-3">Filter</h4>
                <div className="space-y-2 font-mono text-xs"><div className="flex justify-between text-[11px] text-muted-foreground"><span>Zero acceleration below</span><span className="text-foreground font-medium">{noiseFloor.toFixed(2)} g</span></div>
                  <div className="relative pt-1"><input type="range" min="0.00" max="2.00" step="0.01" value={noiseFloor} onChange={(e) => { requireDisclaimer(() => { setNoiseFloor(parseFloat(e.target.value)); setCurrentPage(1); }); }} className="w-full h-1 bg-foreground/10 rounded-lg cursor-ew-resize appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:bg-foreground [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:rounded-full" /></div>
                </div>
              </div>
              <div className="border-t border-hairline pt-4 relative" ref={dropdownRef}><h4 className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-2">Illustrative score preset</h4>
                <button type="button" onClick={() => requireDisclaimer(() => setIsDropdownOpen(!isDropdownOpen))} className="w-full bg-background border border-hairline rounded-lg px-3 py-2 font-mono text-xs text-foreground flex justify-between items-center text-left transition-colors hover:bg-foreground/2"><span>{activeFilter}</span><i className={`bi bi-chevron-down text-[10px] transition-transform duration-200 ${isDropdownOpen ? "rotate-180" : ""}`} /></button>
                {isDropdownOpen && (<div className="absolute left-0 right-0 mt-1 bg-background border border-hairline rounded-lg z-50 shadow-xl">{filterOptions.map((opt) => (<button key={opt} type="button" onClick={() => { requireDisclaimer(() => { setActiveFilter(opt); setIsDropdownOpen(false); }); }} className={`w-full text-left px-3 py-2 font-mono text-xs transition-colors hover:bg-foreground/4 block ${activeFilter === opt ? "bg-foreground/5 font-medium text-foreground" : "text-foreground/70"}`}>{opt}</button>))}</div>)}
                <div className="mt-2 text-[9px] font-mono text-muted-foreground italic">Jerk multiplier ×{filterModifier.jerkMultiplier} · Standard deviation offset {filterModifier.varianceShift} g</div>
              </div>
            </div>
            <div className="rounded-2xl border border-hairline p-6 bg-background/30">
              <h4 className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-3">Visualization Panels</h4>
              <div className="space-y-2"><label className="flex items-center gap-3 font-mono text-xs cursor-pointer"><input type="checkbox" checked={showLiveWaveform} onChange={(e) => requireDisclaimer(() => setShowLiveWaveform(e.target.checked))} className="w-3 h-3 appearance-none rounded border border-foreground/40 checked:bg-foreground checked:border-foreground transition-colors" /> Live Waveform</label><label className="flex items-center gap-3 font-mono text-xs cursor-pointer"><input type="checkbox" checked={showStabilityGauges} onChange={(e) => requireDisclaimer(() => setShowStabilityGauges(e.target.checked))} className="w-3 h-3 appearance-none rounded border border-foreground/40 checked:bg-foreground checked:border-foreground transition-colors" /> Illustrative scores</label><label className="flex items-center gap-3 font-mono text-xs cursor-pointer"><input type="checkbox" checked={showOrientationMesh} onChange={(e) => requireDisclaimer(() => setShowOrientationMesh(e.target.checked))} className="w-3 h-3 appearance-none rounded border border-foreground/40 checked:bg-foreground checked:border-foreground transition-colors" /> Orientation Mesh</label><label className="flex items-center gap-3 font-mono text-xs cursor-pointer"><input type="checkbox" checked={showHistogram} onChange={(e) => requireDisclaimer(() => setShowHistogram(e.target.checked))} className="w-3 h-3 appearance-none rounded border border-foreground/40 checked:bg-foreground checked:border-foreground transition-colors" /> Magnitude Histogram</label><label className="flex items-center gap-3 font-mono text-xs cursor-pointer"><input type="checkbox" checked={showFrequencySpectrum} onChange={(e) => requireDisclaimer(() => setShowFrequencySpectrum(e.target.checked))} className="w-3 h-3 appearance-none rounded border border-foreground/40 checked:bg-foreground checked:border-foreground transition-colors" /> Frequency Spectrum</label></div>
            </div>
            <div className="rounded-2xl border border-hairline p-6 bg-background/30">
              <h4 className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-3">Analytics Export</h4>
              <button type="button" onClick={() => requireDisclaimer(exportAnalyticsReport)} disabled={processedData.length === 0} className="w-full rounded-lg border border-hairline px-3 py-2 font-mono text-[10px] text-foreground hover:bg-foreground hover:text-background transition-colors disabled:opacity-40"><i className="bi bi-file-text mr-1" /> Export Report (.txt)</button>
            </div>
          </section>

          <section className="lg:col-span-7 space-y-6">
            {processedData.length === 0 ? (
              <div className="flex h-full min-h-112.5 flex-col items-center justify-center rounded-2xl border border-dashed border-hairline p-8 text-center bg-background/10"><i className="bi bi-database-exclamation text-xl text-muted-foreground mb-2" /><h3 className="font-display text-base">No recording loaded</h3><p className="mt-1 max-w-xs text-xs text-muted-foreground leading-relaxed">Import a recording or use Factory Reset to reload the synthetic demo.</p></div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Legacy CSI</div><div className="mt-1 text-xl font-display">{summaryStats.avgCsi} CSI</div></div>
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Legacy KSI</div><div className="mt-1 text-xl font-display">{summaryStats.avgKsi} KSI</div></div>
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Windows</div><div className="mt-1 text-xl font-display">{filteredWindows.length}</div></div>
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Peak |a| change</div><div className="mt-1 text-xl font-display">{summaryStats.maxJerk} g/s</div></div>
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Variance (g²)</div><div className="mt-1 text-xl font-display">{summaryStats.signalVariance}</div></div>
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Active Slice</div><div className="mt-1 text-xl font-display">{paginatedData.length} / {processedData.length}</div></div>
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Peak Accel</div><div className="mt-1 text-xl font-display">{summaryStats.peakAccel} g</div></div>
                  <div className="rounded-xl border border-hairline p-4 font-mono bg-background/10"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Preset</div><div className="mt-1 text-xl font-display">{filterModifier.label}</div></div>
                </div>

                {showLiveWaveform && <div className="rounded-xl border border-hairline p-4 bg-background/30">
                  <div className="mb-3 flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-muted-foreground"><span>Live Waveform</span><div className="flex items-center gap-3"><button type="button" onClick={() => requireDisclaimer(() => exportCanvasAsImage(canvasRef, "png"))} disabled={paginatedData.length === 0} className="text-[9px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1 disabled:opacity-40"><i className="bi bi-download" /> Export</button><span className="text-blue-500">■ ax</span><span className="text-emerald-500">■ ay</span><span className="text-red-500">■ az</span><span className="text-purple-500">■ |a|</span></div></div>
                  <div className="mb-3 flex items-center gap-2 font-mono text-[9px]">
                    <span className="text-muted-foreground">Range:</span>
                    <input type="number" min="0" max={Math.max(0, filteredData.length - 1)} value={waveformStartInput} onChange={(e) => { const v = Math.max(0, Math.min(Number(e.target.value) || 0, filteredData.length - 1)); setWaveformStartInput(String(v)); }} onBlur={() => { requireDisclaimer(() => { const v = Math.max(0, Math.min(Number(waveformStartInput) || 0, filteredData.length - 1)); setWaveformStart(v); setWaveformStartInput(String(v)); }); }} onKeyDown={(e) => { if (e.key === "Enter") { requireDisclaimer(() => { const v = Math.max(0, Math.min(Number(waveformStartInput) || 0, filteredData.length - 1)); setWaveformStart(v); setWaveformStartInput(String(v)); }); (e.target as HTMLInputElement).blur(); } }} className="w-16 px-1 py-0.5 rounded border border-hairline bg-background text-foreground text-[9px] text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                    <span className="text-muted-foreground">—</span>
                    <input type="number" min="1" max={filteredData.length} value={waveformEndInput} onChange={(e) => { const v = Math.max(1, Math.min(Number(e.target.value) || 1, filteredData.length)); setWaveformEndInput(String(v)); }} onBlur={() => { requireDisclaimer(() => { const v = Math.max(waveformStart + 1, Math.min(Number(waveformEndInput) || 1, filteredData.length)); setWaveformEnd(v); setWaveformEndInput(String(v)); }); }} onKeyDown={(e) => { if (e.key === "Enter") { requireDisclaimer(() => { const v = Math.max(waveformStart + 1, Math.min(Number(waveformEndInput) || 1, filteredData.length)); setWaveformEnd(v); setWaveformEndInput(String(v)); }); (e.target as HTMLInputElement).blur(); } }} className="w-16 px-1 py-0.5 rounded border border-hairline bg-background text-foreground text-[9px] text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                    <span className="text-muted-foreground">of {filteredData.length}</span>
                    <button type="button" onClick={() => requireDisclaimer(() => { setWaveformStart(0); setWaveformStartInput("0"); setWaveformEnd(Math.min(50, filteredData.length)); setWaveformEndInput(String(Math.min(50, filteredData.length))); })} className="ml-auto px-2 py-0.5 rounded border border-hairline text-foreground/70 hover:bg-foreground/5 transition-colors text-[9px]">Reset</button>
                  </div>
                  <div className="relative h-36 w-full bg-foreground/0.5 rounded-lg border border-hairline overflow-hidden"><canvas ref={canvasRef} className="absolute inset-0 h-full w-full" /></div>
                  <div className="mt-4 flex items-center gap-3 font-mono text-xs">
                    <button type="button" onClick={() => requireDisclaimer(() => { if (selectedFrameIndex >= waveformData.length - 1) setSelectedFrameIndex(0); setIsPlaying(!isPlaying); })} className="flex h-8 w-8 items-center justify-center rounded-full bg-foreground text-background transition-colors hover:bg-foreground/80 active:bg-foreground/70"><i className={`bi ${isPlaying ? "bi-pause-fill" : "bi-play-fill"} text-lg leading-none`} /></button>
                    <button type="button" onClick={() => requireDisclaimer(() => { setSelectedFrameIndex(0); setIsPlaying(false); })} className="flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-background transition-colors hover:bg-foreground/8"><i className="bi bi-skip-backward-fill text-muted-foreground leading-none" /></button>
                    <div className="relative" ref={speedDropdownRef}>
                      <button type="button" onClick={() => requireDisclaimer(() => setIsSpeedDropdownOpen(!isSpeedDropdownOpen))} className="flex h-8 w-16 items-center justify-between rounded-md border border-hairline bg-background px-2 text-[10px] text-muted-foreground outline-none cursor-pointer transition-colors hover:bg-foreground/2"><span>{playbackSpeed.toFixed(2)}x</span><i className={`bi bi-chevron-down text-[8px] transition-transform duration-200 ${isSpeedDropdownOpen ? "rotate-180" : ""}`} /></button>
                      {isSpeedDropdownOpen && (<div className="absolute bottom-full left-0 mb-1 w-16 bg-background border border-hairline rounded-lg z-30 overflow-hidden shadow-none">{speedOptions.map((opt) => (<button key={opt} type="button" onClick={() => { requireDisclaimer(() => { setPlaybackSpeed(opt); setIsSpeedDropdownOpen(false); }); }} className={`w-full text-left px-2 py-1.5 font-mono text-[10px] transition-colors hover:bg-foreground/4 block ${playbackSpeed === opt ? "bg-foreground/5 font-medium text-foreground" : "text-foreground/70"}`}>{opt.toFixed(2)}x</button>))}</div>)}
                    </div>
                    <div className="relative flex-1 pt-1 ml-2"><input type="range" min="0" max={waveformData.length - 1} step="1" value={selectedFrameIndex} onChange={(e) => { requireDisclaimer(() => { setIsPlaying(false); setSelectedFrameIndex(Number(e.target.value)); }); }} className="w-full h-1 bg-foreground/10 rounded-lg cursor-ew-resize appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:bg-foreground [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:rounded-full" /></div>
                    <div className="w-16 text-right text-[10px] text-muted-foreground">{selectedFrameIndex + 1} / {waveformData.length}</div>
                  </div>
                </div>}

                {showStabilityGauges && <div className="rounded-xl border border-hairline p-4 bg-background/30 font-mono space-y-4">
                  <div className="flex items-center justify-between"><h4 className="text-[10px] uppercase tracking-wider text-muted-foreground">Illustrative scores</h4></div>
                  <div><div className="flex items-center justify-between text-[9px] text-muted-foreground mb-1"><span>Legacy CSI</span><span className="text-foreground/80 font-medium">{summaryStats.avgCsi}</span></div><div className="h-2 w-full overflow-hidden rounded-full bg-foreground/10"><div className="h-full rounded-full transition-all duration-500 ease-out" style={{ width: `${Math.min(100, Math.max(0, summaryStats.avgCsi))}%`, background: getKsiColor(summaryStats.avgCsi) }} /></div><div className="mt-0.5 flex justify-between text-[8px] text-muted-foreground"><span>0</span><span>100</span></div></div>
                  <div><div className="flex items-center justify-between text-[9px] text-muted-foreground mb-1"><span>Legacy KSI</span><span className="text-foreground/80 font-medium">{summaryStats.avgKsi}</span></div><div className="h-2 w-full overflow-hidden rounded-full bg-foreground/10"><div className="h-full rounded-full transition-all duration-500 ease-out" style={{ width: `${Math.min(100, Math.max(0, summaryStats.avgKsi))}%`, background: getKsiColor(summaryStats.avgKsi) }} /></div><div className="mt-0.5 flex justify-between text-[8px] text-muted-foreground"><span>0</span><span>100</span></div></div>
                </div>}

                {showOrientationMesh && <div className="grid grid-cols-1 md:grid-cols-12 gap-4 rounded-xl border border-hairline p-4 bg-background/30 font-mono">
                  <div className="md:col-span-4 flex flex-col justify-between space-y-2"><div><h4 className="text-[10px] uppercase tracking-wider text-muted-foreground">Orientation Mesh</h4><p className="text-[11px] text-muted-foreground mt-1 leading-normal">Illustrative tilt scales each acceleration axis by 45° per g. It cannot measure device orientation.</p></div>
                    <div className="space-y-1 text-[11px] pt-4 md:pt-0"><div className="flex justify-between border-b border-hairline/50 pb-0.5"><span className="text-muted-foreground">X tilt</span><span className="text-blue-500 font-medium">{(currentFrame.ax * 45).toFixed(1)}°</span></div><div className="flex justify-between border-b border-hairline/50 pb-0.5"><span className="text-muted-foreground">Z tilt</span><span className="text-red-500 font-medium">{(currentFrame.az * 45).toFixed(1)}°</span></div><div className="flex justify-between"><span className="text-muted-foreground">Scale:</span><span className="text-emerald-500 font-medium">{currentFrame.magnitude.toFixed(2)}x</span></div></div>
                  </div>
                  <div className="md:col-span-8 h-48 bg-foreground/1 border border-hairline rounded-lg flex items-center justify-center overflow-hidden perspective-500 relative">
                    <div className="absolute inset-0 border-b border-hairline/20 top-1/2 pointer-events-none" /><div className="absolute inset-0 border-l border-hairline/20 left-1/2 pointer-events-none" />
                    <div className="relative w-24 h-24" style={{ perspective: "500px" }}>
                      <div className="absolute inset-0 border-2 border-foreground/20 rounded-full" style={{ transform: `rotateX(${currentFrame.ax * 30}deg) rotateZ(${currentFrame.az * 30}deg)`, transformStyle: "preserve-3d" }} />
                      <div className="absolute inset-2 border-2 border-foreground rounded-md flex items-center justify-center transition-transform duration-75 ease-out shadow-sm bg-foreground/3" style={{ transform: `rotateX(${currentFrame.ax * 45}deg) rotateZ(${currentFrame.az * 45}deg) scale(${Math.max(0.6, Math.min(currentFrame.magnitude, 1.4))})`, transformStyle: "preserve-3d" }}><div className="w-3 h-3 bg-blue-500 rounded-full" style={{ transform: "translateZ(25px)" }} /><div className="w-1 h-10 bg-emerald-500 absolute" style={{ transform: "rotateY(90deg)" }} /><div className="w-10 h-1 bg-red-500 absolute" style={{ transform: "rotateX(90deg)" }} /></div>
                      <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 w-1 h-3 bg-foreground/30 rounded-full" style={{ transform: `rotate(${(currentFrame.gx ?? 0) * 100}deg)`, transformOrigin: "top center" }} />
                    </div>
                    <div className="absolute bottom-2 left-3 text-[8px] font-mono text-foreground/40"><i className="bi bi-arrow-right" /> X</div><div className="absolute top-2 right-3 text-[8px] font-mono text-foreground/40">Y <i className="bi bi-arrow-up" /></div><div className="absolute top-2 left-3 text-[8px] font-mono text-foreground/40">Z <i className="bi bi-arrow-up-right" /></div>
                  </div>
                </div>}

                {showHistogram && (<div className="rounded-xl border border-hairline p-4 bg-background/30 font-mono"><div className="flex items-center justify-between mb-2"><h4 className="text-[10px] uppercase tracking-wider text-muted-foreground">Magnitude Histogram</h4><button type="button" onClick={() => requireDisclaimer(() => exportCanvasAsImage(histogramCanvasRef, "png"))} className="text-[9px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"><i className="bi bi-download" /> Export</button></div><div className="relative h-28 w-full bg-foreground/0.5 rounded-lg border border-hairline overflow-hidden"><canvas ref={histogramCanvasRef} className="absolute inset-0 h-full w-full" /></div></div>)}
                {showFrequencySpectrum && (<div className="rounded-xl border border-hairline p-4 bg-background/30 font-mono"><div className="flex items-center justify-between mb-2"><h4 className="text-[10px] uppercase tracking-wider text-muted-foreground">Spectrum preview · First {Math.min(filteredData.length, 256)} selected samples</h4><button type="button" onClick={() => requireDisclaimer(() => exportCanvasAsImage(spectrumCanvasRef, "png"))} className="text-[9px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"><i className="bi bi-download" /> Export</button></div><div className="relative h-28 w-full bg-foreground/0.5 rounded-lg border border-hairline overflow-hidden"><canvas ref={spectrumCanvasRef} className="absolute inset-0 h-full w-full" /></div></div>)}

                <div className="flex items-center justify-between font-mono text-[10px]">
                  <div className="flex gap-1">
                    <button type="button" onClick={() => requireDisclaimer(() => setCurrentPage(1))} disabled={currentPage === 1} className="flex items-center justify-center w-6 h-6 rounded border border-hairline hover:bg-foreground/5 disabled:opacity-30 transition-colors"><i className="bi bi-chevron-double-left text-[10px]" /></button>
                    <button type="button" onClick={() => requireDisclaimer(() => setCurrentPage(p => Math.max(1, p - 1)))} disabled={currentPage === 1} className="flex items-center justify-center w-6 h-6 rounded border border-hairline hover:bg-foreground/5 disabled:opacity-30 transition-colors"><i className="bi bi-chevron-left text-[10px]" /></button>
                    <span className="px-2 py-1 text-muted-foreground">Page {currentPage} / {totalPages}</span>
                    <button type="button" onClick={() => requireDisclaimer(() => setCurrentPage(p => Math.min(totalPages, p + 1)))} disabled={currentPage === totalPages} className="flex items-center justify-center w-6 h-6 rounded border border-hairline hover:bg-foreground/5 disabled:opacity-30 transition-colors"><i className="bi bi-chevron-right text-[10px]" /></button>
                    <button type="button" onClick={() => requireDisclaimer(() => setCurrentPage(totalPages))} disabled={currentPage === totalPages} className="flex items-center justify-center w-6 h-6 rounded border border-hairline hover:bg-foreground/5 disabled:opacity-30 transition-colors"><i className="bi bi-chevron-double-right text-[10px]" /></button>
                  </div>
                  <span className="text-muted-foreground">{processedData.length} total frames</span>
                </div>

                <div className="border-b border-hairline flex gap-6 font-mono text-xs overflow-x-auto hide-scrollbar">
                  <button type="button" onClick={() => requireDisclaimer(() => setActiveTab("stream"))} className={`pb-2 shrink-0 transition-colors ${activeTab === "stream" ? "text-foreground border-b border-foreground font-medium" : "text-muted-foreground hover:text-foreground"}`}>Log</button>
                  <button type="button" onClick={() => requireDisclaimer(() => setActiveTab("windows"))} className={`pb-2 shrink-0 transition-colors ${activeTab === "windows" ? "text-foreground border-b border-foreground font-medium" : "text-muted-foreground hover:text-foreground"}`}>Analytics</button>
                  <button type="button" onClick={() => requireDisclaimer(() => setActiveTab("analytics"))} className={`pb-2 shrink-0 transition-colors ${activeTab === "analytics" ? "text-foreground border-b border-foreground font-medium" : "text-muted-foreground hover:text-foreground"}`}>Summary</button>
                </div>
                <div className="mt-3 flex items-center gap-2 font-mono text-[10px]">
                  <span className="text-muted-foreground">Selected Windows:</span>
                  <span className="text-foreground">{selectedWindowIds.size === 0 ? "All" : selectedWindowIds.size}</span>
                  {selectedWindowIds.size > 0 && <button type="button" onClick={() => requireDisclaimer(() => { setSelectedWindowIds(new Set()); setCurrentPage(1); })} className="text-muted-foreground hover:text-foreground transition-colors">Reset</button>}
                </div>

                <div className="overflow-x-auto rounded-xl border border-hairline bg-background/20">
                  {activeTab === "stream" && (
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead><tr className="border-b border-hairline bg-foreground/1 text-muted-foreground uppercase text-[9px]"><th className="px-4 py-2 w-8">#</th><th className="px-4 py-2">Time (ms)</th><th className="px-4 py-2">ax (g)</th><th className="px-4 py-2">ay (g)</th><th className="px-4 py-2">az (g)</th><th className="px-4 py-2">|accel| (g)</th></tr></thead>
                      <tbody className="divide-y divide-hairline">{paginatedData.map((frame, idx) => (<tr key={idx} onClick={() => { requireDisclaimer(() => { const start = (currentPage - 1) * rowLimit;
                        const end = start + paginatedData.length;
                        setWaveformStart(start);
                        setWaveformStartInput(String(start));
                        setWaveformEnd(end);
                        setWaveformEndInput(String(end));
                        setIsPlaying(false);
                        setSelectedFrameIndex(idx); }); }} className={`cursor-pointer transition-colors ${selectedFrameIndex + waveformStart === (currentPage - 1) * rowLimit + idx ? "bg-foreground/4" : "hover:bg-foreground/1"}`}><td className="px-4 py-2 text-center"><span className={`inline-flex items-center justify-center w-3 h-3 rounded-full ${selectedFrameIndex + waveformStart === (currentPage - 1) * rowLimit + idx ? "bg-foreground" : "border border-muted-foreground/40"}`} /></td><td className="px-4 py-2">{frame.timestamp_ms}</td><td className="px-4 py-2 text-blue-500">{frame.ax.toFixed(3)}</td><td className="px-4 py-2 text-emerald-500">{frame.ay.toFixed(3)}</td><td className="px-4 py-2 text-red-500">{frame.az.toFixed(3)}</td><td className="px-4 py-2">{frame.magnitude.toFixed(3)}</td></tr>))}</tbody>
                    </table>
                  )}
                  {activeTab === "windows" && (
                    <div>
                      {computedWindows.length === 0 ? (<div className="p-8 text-center text-xs text-muted-foreground font-mono">No window data available.</div>) : (
                        <table className="w-full text-left font-mono text-[11px] tabular-nums">
                          <thead><tr className="border-b border-hairline bg-foreground/1 text-muted-foreground uppercase text-[9px]"><th className="px-4 py-2 w-8">#</th><th className="px-4 py-2">Window</th><th className="px-4 py-2">Time</th><th className="px-4 py-2">Activity guess</th><th className="px-4 py-2">CSI</th><th className="px-4 py-2">KSI</th><th className="px-4 py-2">|a| rate (g/s)</th><th className="px-4 py-2">Variance (g²)</th><th className="px-4 py-2">KSI band</th></tr></thead>
                          <tbody className="divide-y divide-hairline">{computedWindows.map((w) => {
                            const selected = selectedWindowIds.has(w.id);
                            return (
                              <tr key={w.id} onClick={() => requireDisclaimer(() => { setSelectedWindowIds(prev => { const next = new Set(prev); if (next.has(w.id)) next.delete(w.id); else next.add(w.id); return next; }); })} className={`cursor-pointer transition-colors ${selected ? "bg-foreground/4" : "hover:bg-foreground/1"}`}><td className="px-4 py-2 text-center"><span className={`inline-flex items-center justify-center w-3 h-3 rounded-full ${selected ? "bg-foreground" : "border border-muted-foreground/40"}`} /></td><td className="px-4 py-2 text-muted-foreground">{w.id}</td><td className="px-4 py-2">{w.timestamp}</td><td className="px-4 py-2">{w.activity}</td><td className="px-4 py-2 font-medium">{w.csi}</td><td className="px-4 py-2">{w.ksi}</td><td className="px-4 py-2">{w.jerk.toFixed(3)}</td><td className="px-4 py-2">{w.variance.toFixed(3)}</td><td className="px-4 py-2"><span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-medium ${w.stabilityState === "Upper" ? "bg-emerald-500/10 text-emerald-500" : w.stabilityState === "Middle" ? "bg-yellow-500/10 text-yellow-500" : "bg-red-500/10 text-red-500"}`}>{w.stabilityState}</span></td></tr>
                            );
                          })}</tbody>
                        </table>
                      )}
                    </div>
                  )}
                  {activeTab === "analytics" && (
                    <div className="p-6 space-y-4">
                      {filteredWindows.length > 0 ? (
                        <>
                          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Average CSI</div><div className="mt-1 text-lg font-display">{filteredWindows.length > 0 ? Math.round(filteredWindows.reduce((a, w) => a + w.csi, 0) / filteredWindows.length) : 0}</div></div>
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Average KSI</div><div className="mt-1 text-lg font-display">{filteredWindows.length > 0 ? Math.round(filteredWindows.reduce((a, w) => a + w.ksi, 0) / filteredWindows.length) : 0}</div></div>
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Top activity guess</div><div className="mt-1 text-lg font-display">{filteredWindows.length > 0 ? (() => { const counts = new Map<string, number>(); filteredWindows.forEach(w => counts.set(w.activity, (counts.get(w.activity) || 0) + 1)); return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || "N/A"; })() : "N/A"}</div></div>
                          </div>
                          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Windows</div><div className="mt-1 text-lg font-display">{filteredWindows.length}</div></div>
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Sum of |a|² (g²)</div><div className="mt-1 text-lg font-display">{summaryStats.totalEnergy}</div></div>
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Peak |a| change</div><div className="mt-1 text-lg font-display">{summaryStats.maxJerk} g/s</div></div>
                          </div>
                          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Upper</div><div className="mt-1 text-lg font-display text-emerald-500">{filteredWindows.filter(w => w.stabilityState === "Upper").length}</div></div>
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Middle</div><div className="mt-1 text-lg font-display text-yellow-500">{filteredWindows.filter(w => w.stabilityState === "Middle").length}</div></div>
                            <div className="rounded-lg border border-hairline p-3 font-mono"><div className="text-[9px] text-muted-foreground uppercase tracking-wider">Lower</div><div className="mt-1 text-lg font-display text-red-500">{filteredWindows.filter(w => w.stabilityState === "Lower").length}</div></div>
                          </div>
                          <div className="mt-4 bg-foreground/2 rounded-lg p-3 font-mono text-[10px] text-muted-foreground leading-relaxed">
                            <p className="font-medium text-foreground">Summary</p>
                            <p className="mt-1">{source} · {filteredWindows.length} windows across {filteredData.length} selected frames at an assumed 50 Hz. CSI {summaryStats.avgCsi} · KSI {summaryStats.avgKsi}. Illustrative preset <strong>{activeFilter}</strong>.</p>
                          </div>
                        </>
                      ) : (<div className="p-8 text-center text-xs text-muted-foreground font-mono">Summary view — load telemetry data to see analytics breakdown.</div>)}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}