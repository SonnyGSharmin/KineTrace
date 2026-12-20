// Call start(seconds) directly from a user gesture. Nothing is recorded until
// the first complete acceleration event. Call cancel() when dismissing the UI.
const MotionCapture = (() => {
  const RAD = Math.PI / 180;

  function create({ onProgress, onComplete, onError }) {
    let active = null;

    function cancel() {
      if (active) active();
    }

    async function start(seconds) {
      if (active) return;
      if (!Number.isFinite(seconds) || seconds < 5 || seconds > 300) {
        return onError("Choose a duration between 5 and 300 seconds.");
      }
      if (typeof window === "undefined" || !window.isSecureContext) {
        return onError("Open the lab over HTTPS to record phone motion.");
      }
      const page = window.document;
      const sensor = window.DeviceMotionEvent;
      if (!sensor) return onError("Motion events are unavailable. Try a phone or import a recording.");
      if (page.hidden) return onError("Keep the lab visible while recording.");

      const rows = [];
      let firstStamp, firstArrival, lastArrival, timer, permissionTimer;
      let hasGyro = true;
      const clock = () => window.performance.now();

      // This closure identifies the current run, including while a permission
      // prompt is open. A late answer must never restart a cancelled recording.
      function stop() {
        if (active !== stop) return;
        active = null;
        window.clearTimeout(permissionTimer);
        window.clearInterval(timer);
        window.removeEventListener("devicemotion", sample);
        window.removeEventListener("pagehide", interrupted);
        page.removeEventListener("visibilitychange", visibilityChanged);
      }

      function fail(message) {
        if (active !== stop) return;
        stop();
        onError(message);
      }

      function interrupted() {
        fail("Recording interrupted. Keep this page visible and the screen awake for the full trial.");
      }

      function visibilityChanged() {
        if (page.hidden) interrupted();
      }

      function sample(event) {
        const a = event.accelerationIncludingGravity;
        if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) return;
        if (!Number.isFinite(event.timeStamp)) return fail("The phone supplied an invalid timestamp.");
        lastArrival = clock();
        if (!rows.length) {
          firstStamp = event.timeStamp;
          firstArrival = lastArrival;
        }
        const elapsed = event.timeStamp - firstStamp;
        const previous = rows[rows.length - 1];
        if (previous && elapsed <= previous.timestamp_ms) {
          return fail("Motion timestamps repeated or ran backwards. Check the browser's timer precision.");
        }
        if (elapsed >= seconds * 1000) {
          if (seconds * 1000 - previous.timestamp_ms > 250) {
            return fail("Motion data stopped before the trial ended. Please try again.");
          }
          stop();
          // Missing rotation values are unknown, never assumed to be zero.
          if (!hasGyro) {
            for (const row of rows) {
              delete row.gx;
              delete row.gy;
              delete row.gz;
            }
          }
          onComplete(rows);
          return;
        }

        const row = { timestamp_ms: elapsed, ax: a.x, ay: a.y, az: a.z };
        const r = event.rotationRate;
        if (hasGyro && r && [r.beta, r.gamma, r.alpha].every(Number.isFinite)) {
          // DeviceMotion reports beta about X, gamma about Y and alpha about Z in degrees/s.
          row.gx = r.beta * RAD;
          row.gy = r.gamma * RAD;
          row.gz = r.alpha * RAD;
        } else {
          hasGyro = false;
        }
        rows.push(row);
        if (rows.length === 1) onProgress({ seconds: 0, count: 1 });
      }

      function tick() {
        const now = clock();
        if (now - lastArrival > 3000) {
          return fail("No usable motion readings. Check sensor permissions or import a recording.");
        }
        if (!rows.length) return;
        if (now - firstArrival > seconds * 1000 + 3000) {
          return fail("Motion timestamps did not cover the requested duration. Please try again.");
        }
        onProgress({ seconds: rows[rows.length - 1].timestamp_ms / 1000, count: rows.length });
      }

      active = stop;
      window.addEventListener("pagehide", interrupted);
      page.addEventListener("visibilitychange", visibilityChanged);
      if (typeof sensor.requestPermission === "function") {
        permissionTimer = window.setTimeout(() => fail("Motion permission timed out. Please try again."), 60000);
        let permission;
        try {
          permission = await sensor.requestPermission();
        } catch {
          return fail("Motion permission failed. Check browser settings and tap Record again.");
        }
        if (active !== stop) return;
        window.clearTimeout(permissionTimer);
        if (permission !== "granted") return fail("Allow motion access in your browser to record.");
      }
      lastArrival = clock();
      window.addEventListener("devicemotion", sample);
      timer = window.setInterval(tick, 200);
    }

    return { start, cancel };
  }

  return { create };
})();

if (typeof module !== "undefined") module.exports = MotionCapture;
