// Clock for the owner camera page's publisher heartbeat (components/owner/OwnerCameraPublisher.tsx).
// A background tab's own timers can be delayed by a minute or more; a dedicated worker's timer keeps time there.
// The page posts the interval in milliseconds to start ticking, or 0 to stop.
let timer = null;

self.onmessage = (event) => {
  if (timer !== null) clearInterval(timer);
  timer = null;
  const interval = Number(event.data);
  if (interval > 0) timer = setInterval(() => self.postMessage("tick"), interval);
};
