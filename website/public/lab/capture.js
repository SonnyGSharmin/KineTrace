// Call start(seconds) directly from a user gesture. Nothing is recorded until
// the first complete acceleration event. Call cancel() when dismissing the UI.
const MotionCapture = (() => {
  const RAD = Math.PI / 180;

  function create({ onProgress, onComplete, onError }) {
    let active = null;

    function cancel() {
      if (active) active();
    }

    async function start(seconds, delay = 0) {
      if (active) return;
      if (!Number.isFinite(seconds) || seconds < 5 || seconds > 300) {
        return onError("Choose a duration between 5 and 300 seconds.");
      }
      if (![0, 5, 10].includes(delay)) return onError("Choose a 0, 5 or 10 second delay.");
      if (typeof window === "undefined" || !window.isSecureContext) {
        return onError("Open the lab over HTTPS to record phone motion.");
      }
      const page = window.document;
      const sensor = window.DeviceMotionEvent;
      if (!sensor) return onError("Motion events are unavailable. Try a phone or import a recording.");
      if (page.hidden) return onError("Keep the lab visible while recording.");

      const rows = [];
      let firstStamp, firstArrival, lastArrival, timer, permissionTimer, releasePermission;
      let hasGyro = true;
      const clock = () => window.performance.now();

      // This closure identifies the current run, including while a permission
      // prompt is open. A late answer must never restart a cancelled recording.
      function stop(discard = true) {
        if (active !== stop) return;
        active = null;
        if (discard) rows.length = 0;
        if (releasePermission) releasePermission();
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
        if (active !== stop) return;
        if (page.hidden) return interrupted();
        const a = event.accelerationIncludingGravity;
        // Some devices emit empty events while starting. After the clock starts,
        // dropping every other incomplete event could hide a sampling problem.
        if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) {
          if (rows.length) fail("Incomplete acceleration reading. Please repeat the trial.");
          return;
        }
        if (!Number.isFinite(event.timeStamp)) return fail("The phone supplied an invalid timestamp.");
        const now = clock();
        // A delayed watchdog can run *after* the first event following a stall.
        if (now - lastArrival > 3000) return fail("Motion readings stalled. Please repeat the trial.");
        lastArrival = now;
        if (!rows.length) {
          firstStamp = event.timeStamp;
          firstArrival = lastArrival;
        }
        const elapsed = event.timeStamp - firstStamp;
        const previous = rows[rows.length - 1];
        if (previous && elapsed <= previous.timestamp_ms) {
          return fail("Motion timestamps repeated or ran backwards. Check the browser's timer precision.");
        }
        // Also check the event that ends the trial. It sits just outside the
        // sample array, so the analysis engine cannot detect a gap to it.
        if (previous && elapsed - previous.timestamp_ms > 250) {
          return fail("Motion data stopped before the trial ended. Please try again.");
        }
        if (elapsed >= seconds * 1000) {
          stop(false);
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
        if (active !== stop) return;
        if (page.hidden) return interrupted();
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
        // A browser prompt can outlive the dialog. Settle start() on cancellation
        // even if the browser never resolves its permission promise.
        const abandoned = new Promise(resolve => { releasePermission = resolve; });
        let permission;
        try {
          permission = await Promise.race([sensor.requestPermission(), abandoned]);
        } catch {
          return fail("Motion permission failed. Check browser settings and tap Record again.");
        } finally {
          releasePermission = null;
        }
        if (active !== stop) return;
        window.clearTimeout(permissionTimer);
        permissionTimer = undefined;
        if (permission !== "granted") return fail("Allow motion access in your browser to record.");
      }
      if (page.hidden) return interrupted();
      // Ask for permission in the original tap. Only attach the motion listener
      // once the positioning delay has elapsed, so handling never enters the trace.
      function listen() {
        if (active !== stop) return;
        if (page.hidden) return interrupted();
        lastArrival = clock();
        try {
          window.addEventListener("devicemotion", sample);
          timer = window.setInterval(tick, 200);
        } catch {
          fail("This browser blocked access to motion data. Check site permissions or import a recording.");
        }
      }
      if (!delay) return listen();
      const deadline = clock() + delay * 1000;
      let last = delay;
      timer = window.setInterval(() => {
        if (active !== stop) return;
        if (page.hidden) return interrupted();
        const remaining = Math.max(0, Math.ceil((deadline - clock()) / 1000));
        if (remaining !== last) {
          last = remaining;
          onProgress({ seconds: 0, count: 0, remaining });
        }
        if (!remaining) {
          window.clearInterval(timer);
          listen();
        }
      }, 100);
      onProgress({ seconds: 0, count: 0, remaining: delay });
    }

    return { start, cancel };
  }

  return { create };
})();

if (typeof module !== "undefined") module.exports = MotionCapture;
