/* The one player for the co-host's voice in a viewer's browser. Phones let a page start sound only on a player that was
   first played inside a tap, so it is kept for the whole visit and warmed up by the tap that turns the live's sound on. */

let player: HTMLAudioElement | null = null;
let silence = "";

export function cohostAudio() {
  if (!player) { player = new Audio(); player.preload = "auto"; }
  return player;
}

/** A tenth of a second of silence, as a WAV file. */
function silentClip() {
  if (silence) return silence;
  const rate = 8_000, samples = rate / 10, data = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, value: string) => [...value].forEach((letter, index) => data.setUint8(at + index, letter.charCodeAt(0)));
  text(0, "RIFF"); data.setUint32(4, 36 + samples * 2, true); text(8, "WAVEfmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
  data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true); text(36, "data"); data.setUint32(40, samples * 2, true);
  return silence = URL.createObjectURL(new Blob([data], { type: "audio/wav" }));
}

/** Call inside a tap or key press. Does nothing to a clip that is already loaded, which can be played as it is. */
export function unlockCohostAudio() {
  const audio = cohostAudio();
  if (audio.src) return;
  audio.src = silentClip();
  void audio.play().catch(() => undefined);
}
