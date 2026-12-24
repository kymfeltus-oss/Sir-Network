// Clock for the owner camera's picture work (app/owner/publish/camera/frameClock.ts).
// The page posts how many milliseconds to wait and gets one tick back. It asks again only after it has finished a
// picture, so ticks can never pile up in front of the live's own messages on a slow device.
let timer = null;

self.onmessage = (event) => {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    self.postMessage("tick");
  }, Math.max(0, Number(event.data) || 0));
};
