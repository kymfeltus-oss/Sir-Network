/* What goes out instead of the host's real room while a virtual background starts, recovers or has failed. */

/** Redrawn this often, so viewers who join now, the recording and the other platforms get a picture too. */
const REDRAW_MS = 200;

export type Placeholder = { track: MediaStreamTrack; stop: () => void };

export function createPlaceholder(width: number, height: number): Placeholder {
  const canvas = document.createElement("canvas");
  canvas.width = width || 1280;
  canvas.height = height || 720;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser could not open a canvas.");
  const draw = () => {
    const size = Math.min(canvas.width, canvas.height);
    context.fillStyle = "#0b0b0e";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#fff";
    context.font = `bold ${Math.round(size * 0.09)}px Arial, sans-serif`;
    context.fillText("SIR. NETWORK", canvas.width / 2, canvas.height / 2 - size * 0.04);
    context.fillStyle = "rgba(255,255,255,.7)";
    context.font = `${Math.round(size * 0.04)}px Arial, sans-serif`;
    context.fillText("The picture will be right back", canvas.width / 2, canvas.height / 2 + size * 0.06);
  };
  draw();
  const track = canvas.captureStream().getVideoTracks()[0];
  if (!track) throw new Error("This browser cannot capture a canvas.");
  const timer = window.setInterval(draw, REDRAW_MS);
  return { track, stop: () => { window.clearInterval(timer); track.stop(); } };
}
