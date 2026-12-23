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
