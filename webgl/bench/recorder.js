(() => {
  let rafId = 0;
  let last = 0;
  let intervals = [];
  let longTasks = [];
  let observer = null;
  const tick = (now) => {
    if (last) intervals.push(now - last);
    last = now;
    rafId = requestAnimationFrame(tick);
  };
  window.__rec = {
    start() {
      intervals = [];
      longTasks = [];
      last = 0;
      try {
        observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) longTasks.push(e.duration);
        });
        observer.observe({ entryTypes: ["longtask"] });
      } catch (e) {
        observer = null;
      }
      rafId = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(rafId);
      if (observer) observer.disconnect();
      return { intervals, longTasks };
    },
  };
})();
