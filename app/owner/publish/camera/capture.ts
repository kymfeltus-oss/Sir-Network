/* Opening the owner's camera, shared by the camera publisher and the background setup page so both get the same picture. */

export type FacingMode = "user" | "environment";

/* 720p first: lighter on phones, which find and cut out the streamer in every frame. */
function videoCaptureProfiles(facingMode: FacingMode): MediaTrackConstraints[] {
  return [
    {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 30, max: 30 },
    },
    {
      facingMode: { ideal: facingMode },
      width: { ideal: 1920, max: 1920 },
      height: { ideal: 1080, max: 1080 },
      frameRate: { ideal: 30, max: 30 },
    },
    { facingMode: { ideal: facingMode }, frameRate: { ideal: 30, max: 30 } },
  ];
}

const AUDIO_CAPTURE_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: { ideal: true },
  noiseSuppression: { ideal: true },
  autoGainControl: { ideal: true },
};

/** Even, as video encoders want it. */
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** The picture made from a camera frame. Upright phones do not all deliver 9:16 (some give 3:4), but the upright studios,
    the phone screen and the viewers' players are made for it: the largest 9:16 part of the frame is used, from its
    middle, so it fills them edge to edge. Wide frames stay as they are. */
export function pictureSize(width: number, height: number): { width: number; height: number } {
  if (height <= width || Math.abs(width / height - 9 / 16) < 0.005) return { width, height };
  return width / height > 9 / 16 ? { width: even(height * 9 / 16), height } : { width, height: even(width * 16 / 9) };
}

export function errorName(error: unknown) {
  return error && typeof error === "object" && "name" in error && typeof error.name === "string"
    ? error.name
    : "UnknownError";
}

export async function requestCameraStream(facingMode: FacingMode, withAudio = true) {
  let lastError: unknown = null;
  for (const video of videoCaptureProfiles(facingMode)) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video, audio: withAudio ? AUDIO_CAPTURE_CONSTRAINTS : false });
    } catch (error) {
      lastError = error;
      const name = errorName(error);
      if (name !== "OverconstrainedError" && name !== "NotFoundError") throw error;
    }
  }
  throw lastError ?? new Error("Unable to open the camera and microphone.");
}
