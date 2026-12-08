// ASC 3D Takeoff — lightweight lifecycle perf logging.
//
// Used to instrument the takeoff open flow (deep-link open → hydrate → section restore →
// first render). No-op unless explicitly enabled, so the production console stays clean:
//   • run `localStorage.takeoffPerf = '1'` in the console, then reload, OR
//   • append `?perf` to the URL.
//
// Usage:
//   const end = perfMark('projectsApi.get');
//   … await work …
//   end();                      // logs "■ projectsApi.get — 274ms"
//   perfLog('hydrate: 3 rooms, 12 measurements');

let enabled = false;
try {
  if (typeof window !== 'undefined') {
    enabled =
      window.localStorage?.getItem('takeoffPerf') === '1' ||
      new URLSearchParams(window.location.search).has('perf');
  }
} catch {
  /* private mode / no storage — stay disabled */
}

export function perfEnabled() {
  return enabled;
}

/**
 * Start timing a stage. Returns a stop fn that logs the elapsed ms (and returns it).
 * When disabled this is a cheap no-op returning a no-op stopper.
 */
export function perfMark(label) {
  if (!enabled) return () => 0;
  const start = performance.now();
  // eslint-disable-next-line no-console
  console.log(`[takeoff-perf] ▶ ${label}`);
  return (extra = '') => {
    const ms = Math.round(performance.now() - start);
    // eslint-disable-next-line no-console
    console.log(`[takeoff-perf] ■ ${label} — ${ms}ms${extra ? ` (${extra})` : ''}`);
    return ms;
  };
}

export function perfLog(message) {
  if (!enabled) return;
  // eslint-disable-next-line no-console
  console.log(`[takeoff-perf] ${message}`);
}

export default { perfMark, perfLog, perfEnabled };
