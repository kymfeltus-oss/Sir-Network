// Reads the recorded stage (app/owner/publish/camera/liveRecording/StageMixer.ts) away from the page.
// Reading a picture waits until the graphics processor has drawn everything before it. On the page itself that wait
// stopped the whole live, for seconds on a slow device; here it stops nothing.
self.onmessage = async ({ data: { id, picture, width, height, jpeg } }) => {
  let blob = null;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    context.drawImage(picture, 0, 0, width, height);
    if (jpeg) blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.82 });
    else context.getImageData(0, 0, 1, 1);
  } catch {
    // The page goes on without this picture.
  }
  picture.close();
  self.postMessage({ id, blob });
};
