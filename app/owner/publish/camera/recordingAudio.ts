/* The sound of a recording on this device, as one track that never changes. A recorder ends when its track is swapped, so
   when the page's outgoing sound changes (soundboard on or off) the new track is fed in here and the file goes on. */

const START_TIMEOUT_MS = 1_500;
/** A new track is silent for a moment before its sound comes through, so the old one goes on that long, then they cross. */
const HANDOVER_S = 0.3;
const CROSS_S = 0.03;

export class RecordingAudio {
  readonly track: MediaStreamTrack;
  private readonly audio = new AudioContext();
  private readonly out: MediaStreamAudioDestinationNode;
  private source: { track: MediaStreamTrack; node: MediaStreamAudioSourceNode; level: GainNode } | null = null;
  private readonly timer: ReturnType<typeof setTimeout>;
  private started = false;
  private closed = false;

  /** `onFail` runs once if the browser stops this; the recording should then go on with the page's own track. */
  constructor(track: MediaStreamTrack, private readonly onFail: () => void) {
    this.out = this.audio.createMediaStreamDestination();
    this.track = this.out.stream.getAudioTracks()[0];
    this.audio.addEventListener("statechange", this.check);
    this.timer = setTimeout(() => { if (this.audio.state !== "running") this.fail(); }, START_TIMEOUT_MS);
    void this.audio.resume().catch(() => undefined);
    try { this.use(track); } catch (error) { this.close(); throw error; }
  }

  private readonly check = () => {
    if (this.audio.state === "running") this.started = true;
    else if (this.started) this.fail();
  };

  private fail() {
    if (this.closed) return;
    this.close();
    this.onFail();
  }

  use(track: MediaStreamTrack) {
    if (this.closed || this.source?.track === track) return;
    const { audio, source: old } = this;
    const node = audio.createMediaStreamSource(new MediaStream([track]));
    const level = audio.createGain();
    node.connect(level).connect(this.out);
    this.source = { track, node, level };
    if (!old) return;
    const at = audio.currentTime + HANDOVER_S;
    level.gain.setValueAtTime(0, audio.currentTime);
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(1, at + CROSS_S);
    // Swapped twice in a row: the old one may not have come in yet, and then stays out.
    old.level.gain.cancelScheduledValues(audio.currentTime);
    old.level.gain.setValueAtTime(old.level.gain.value, at);
    old.level.gain.linearRampToValueAtTime(0, at + CROSS_S);
    setTimeout(() => { old.node.disconnect(); old.level.disconnect(); }, (HANDOVER_S + CROSS_S) * 1_000 + 100);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.audio.removeEventListener("statechange", this.check);
    this.source?.node.disconnect();
    this.track.stop();
    void this.audio.close().catch(() => undefined);
  }
}
