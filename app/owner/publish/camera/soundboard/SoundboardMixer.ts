/* Puts the soundboard's sounds on air together with the microphone.

   Everything that leaves this page (viewers, guests, recordings, other platforms) takes its sound from one track. That is
   the microphone's own track until a sound is played. Then it is this mixer's track, and a while after the last sound it is
   the microphone's own again. If the browser stops the mixer for any reason, the microphone's own track goes back on air at
   once: a phone call or a headset change may end a sound, never the voice.

   At most one music sound and one reaction play together.

   Muting switches the microphone's own track off, so it stays muted through every change and never silences a sound. */

import { CURVE_RANGE, SOUNDS, blendLoop, ceilingCurve, volumeGain, type Sound, type SoundId, type SoundKind, type Volumes } from "./sounds";

const FADE_IN_S = 0.012;
const SWITCH_FADE_S = 0.35;
/** Reactions are short: the next one takes over quickly, so they never pile up. */
const REACTION_SWITCH_FADE_S = 0.08;
const STOP_FADE_S = 0.2;
/** The microphone runs into the mixer for this long before viewers hear it from there, by the mixer's own clock. A new
    one says "running" up to a second or more before that clock starts, and gives only silence until then. */
const WARM_UP_S = 0.15;
const WARM_UP_TIMEOUT_MS = 5_000;
const RESUME_TIMEOUT_MS = 2_000;
const IDLE_MS = 30_000;
/** What still listens to the mixer's track moves over within this time. */
const LEAVE_MS = 500;
const WATCH_MS = 1_000;
const STALLED_CHECKS = 2;
const DECODE_RATE = 48_000;

export type SoundBuffers = Map<SoundId, Promise<AudioBuffer>>;

export type MixerHooks = {
  microphone: () => MediaStreamTrack | null;
  /** Makes this the page's outgoing sound; null puts the microphone's own track back. */
  putOnAir: (track: MediaStreamTrack | null) => Promise<void>;
  /** What is playing now: nothing, one sound, or a music sound and a reaction. */
  onActive: (ids: readonly SoundId[]) => void;
  /** The browser stopped the mixer. The microphone is already back on air. */
  onInterrupted: () => void;
  log: (event: string, data?: Record<string, unknown>) => void;
};

type Voice = { id: SoundId; source: AudioBufferSourceNode; fade: GainNode };

const soundOf = (id: SoundId) => SOUNDS.find((sound) => sound.id === id)!;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function fetchSound(sound: Sound): Promise<AudioBuffer> {
  let buffer: AudioBuffer;
  try {
    const response = await fetch(sound.file);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    buffer = await new OfflineAudioContext(2, 1, DECODE_RATE).decodeAudioData(await response.arrayBuffer());
  } catch (cause) {
    throw new Error(`${sound.name} could not be loaded. Check the connection and try again.`, { cause });
  }
  if (sound.loop) for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) blendLoop(buffer.getChannelData(channel), buffer.sampleRate, sound.loop);
  return buffer;
}

/** Each sound is fetched and decoded once for as long as the page is open. One that failed is tried again next time. */
export function loadSound(buffers: SoundBuffers, id: SoundId): Promise<AudioBuffer> {
  const known = buffers.get(id);
  if (known) return known;
  const loading = fetchSound(soundOf(id));
  buffers.set(id, loading);
  loading.catch(() => { if (buffers.get(id) === loading) buffers.delete(id); });
  return loading;
}

export class SoundboardMixer {
  private readonly audio = new AudioContext();
  private readonly out: MediaStreamAudioDestinationNode;
  private readonly track: MediaStreamTrack;
  private readonly input: GainNode;
  private readonly sounds: GainNode;
  private readonly volumes = new Map<SoundId, GainNode>();
  private microphone: { track: MediaStreamTrack; node: MediaStreamAudioSourceNode } | null = null;
  private readonly voices = new Map<SoundKind, Voice>();
  private onAir = false;
  private goingOnAir: Promise<void> | null = null;
  /** Counts presses: only the last one of its kind may start a sound. */
  private readonly presses: Record<SoundKind, number> = { music: 0, reaction: 0 };
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private leaveTimer: ReturnType<typeof setTimeout> | undefined;
  private watchTimer: ReturnType<typeof setInterval> | undefined;
  private closed = false;

  constructor(private readonly hooks: MixerHooks, private readonly buffers: SoundBuffers, volumes: Volumes) {
    const { audio } = this;
    this.out = audio.createMediaStreamDestination();
    this.track = this.out.stream.getAudioTracks()[0];
    // The curve covers -2 to 2, so what goes into it is halved and comes out at its own level.
    this.input = audio.createGain();
    this.input.gain.value = 1 / CURVE_RANGE;
    const ceiling = audio.createWaveShaper();
    ceiling.curve = ceilingCurve();
    this.input.connect(ceiling).connect(this.out);
    this.sounds = audio.createGain();
    this.sounds.connect(this.input);
    for (const sound of SOUNDS) {
      const volume = audio.createGain();
      volume.gain.value = volumeGain(sound, volumes[sound.id]);
      volume.connect(this.sounds);
      this.volumes.set(sound.id, volume);
    }
    audio.addEventListener("statechange", this.onStateChange);
    audio.addEventListener("error", this.onError);
    this.track.addEventListener("ended", this.onError);
  }

  private readonly onStateChange = () => { if (this.audio.state !== "running") this.interrupt(this.audio.state); };
  private readonly onError = () => this.interrupt("error");

  /** The browser closed the audio for good; only a new mixer can play again. */
  get broken() { return this.audio.state === "closed" || this.track.readyState === "ended"; }

  /** Call from a tap: phones only let sound start from one. */
  async play(id: SoundId): Promise<void> {
    const sound = soundOf(id);
    const press = (this.presses[sound.kind] += 1);
    clearTimeout(this.idleTimer);
    const ready = this.goOnAir();
    // Both are awaited below; this keeps one that fails early from being reported as unhandled meanwhile.
    ready.catch(() => undefined);
    try {
      const buffer = await loadSound(this.buffers, id);
      await ready;
      if (this.closed || press !== this.presses[sound.kind]) return;
      this.start(sound, buffer);
    } finally {
      if (!this.closed && !this.voices.size && press === this.presses[sound.kind]) this.rest();
    }
  }

  /** Stops one sound and leaves the other one playing. */
  stop(id: SoundId) {
    const { kind } = soundOf(id);
    if (this.voices.get(kind)?.id === id) this.stopKinds([kind]);
  }

  stopAll() {
    this.stopKinds(["music", "reaction"]);
  }

  private stopKinds(kinds: readonly SoundKind[]) {
    for (const kind of kinds) {
      this.presses[kind] += 1;
      const voice = this.voices.get(kind);
      if (voice) this.letGo(voice, STOP_FADE_S);
      this.voices.delete(kind);
    }
    this.tell();
    if (!this.voices.size) this.rest();
  }

  private tell() {
    this.hooks.onActive([...this.voices.values()].map(({ id }) => id));
  }

  setVolume(id: SoundId, volume: number) {
    this.volumes.get(id)!.gain.setTargetAtTime(volumeGain(soundOf(id), volume), this.audio.currentTime, 0.02);
  }

  /** Plays the sounds on this device too. The microphone is never played back. */
  setMonitor(on: boolean) {
    if (on) this.sounds.connect(this.audio.destination);
    else try { this.sounds.disconnect(this.audio.destination); } catch { /* It was not connected. */ }
  }

  /** The camera is stopping, and what is on air with it. */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.cancelPresses();
    this.onAir = false;
    this.clearTimers();
    this.audio.removeEventListener("statechange", this.onStateChange);
    this.audio.removeEventListener("error", this.onError);
    this.track.removeEventListener("ended", this.onError);
    for (const { source } of this.voices.values()) source.stop();
    this.voices.clear();
    this.tell();
    this.microphone?.node.disconnect();
    this.microphone = null;
    this.track.stop();
    void this.audio.close().catch(() => undefined);
  }

  private cancelPresses() {
    this.presses.music += 1;
    this.presses.reaction += 1;
  }

  private goOnAir(): Promise<void> {
    clearTimeout(this.leaveTimer);
    if (this.onAir && this.microphone?.track === this.hooks.microphone()) return Promise.resolve();
    this.goingOnAir ??= this.join().finally(() => { this.goingOnAir = null; });
    return this.goingOnAir;
  }

  private async join() {
    const track = this.hooks.microphone();
    if (!track) throw new Error("Start the camera first.");
    if (this.audio.state !== "running") await Promise.race([this.audio.resume().catch(() => undefined), wait(RESUME_TIMEOUT_MS)]);
    if (this.closed) return;
    if (this.audio.state !== "running") throw new Error("This device is not letting sounds play right now. Try again.");
    if (this.microphone?.track !== track) {
      this.microphone?.node.disconnect();
      this.microphone = null;
      const node = this.audio.createMediaStreamSource(new MediaStream([track]));
      node.connect(this.input);
      this.microphone = { track, node };
    }
    const warm = this.audio.currentTime + WARM_UP_S;
    const giveUpAt = performance.now() + WARM_UP_TIMEOUT_MS;
    while (this.audio.currentTime < warm && (this.audio.state as AudioContextState) === "running" && performance.now() < giveUpAt) await wait(10);
    if (this.closed) return;
    // It may have stopped again, or never started. Nothing has changed on air yet.
    if ((this.audio.state as AudioContextState) !== "running" || this.audio.currentTime < warm) throw new Error("This device is not letting sounds play right now. Try again.");
    this.onAir = true;
    this.watch();
    this.hooks.log("soundboard-on-air");
    await this.hooks.putOnAir(this.track);
  }

  private start(sound: Sound, buffer: AudioBuffer) {
    // The mixer may have been stopped between going on air and now.
    if (!this.onAir) return;
    const { audio } = this;
    const previous = this.voices.get(sound.kind);
    if (previous) this.letGo(previous, sound.kind === "music" ? SWITCH_FADE_S : REACTION_SWITCH_FADE_S);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    if (sound.loop) {
      source.loop = true;
      source.loopStart = sound.loop.blend;
      source.loopEnd = sound.loop.every + sound.loop.blend;
    }
    const fade = audio.createGain();
    fade.gain.setValueAtTime(0, audio.currentTime);
    fade.gain.linearRampToValueAtTime(1, audio.currentTime + FADE_IN_S);
    source.connect(fade).connect(this.volumes.get(sound.id)!);
    const voice: Voice = { id: sound.id, source, fade };
    source.onended = () => {
      source.disconnect();
      fade.disconnect();
      if (this.voices.get(sound.kind) !== voice) return;
      this.voices.delete(sound.kind);
      this.tell();
      if (!this.voices.size) this.rest();
    };
    source.start(audio.currentTime, sound.startAt);
    this.voices.set(sound.kind, voice);
    this.tell();
  }

  private letGo({ source, fade }: Voice, seconds: number) {
    const now = this.audio.currentTime;
    fade.gain.cancelScheduledValues(now);
    fade.gain.setValueAtTime(fade.gain.value, now);
    fade.gain.linearRampToValueAtTime(0, now + seconds);
    source.stop(now + seconds + 0.02);
  }

  /** Nothing is playing: the microphone's own track goes back on air soon, and the mixer uses no power after that. */
  private rest() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.leave(), IDLE_MS);
  }

  private async leave() {
    if (this.closed || this.voices.size || this.goingOnAir) return;
    if (this.onAir) {
      this.onAir = false;
      clearInterval(this.watchTimer);
      this.hooks.log("soundboard-idle");
      await this.hooks.putOnAir(null);
    }
    this.sleep();
  }

  /** Off air: lets go of the microphone and stops running, unless it is wanted again by then. */
  private sleep() {
    clearTimeout(this.leaveTimer);
    this.leaveTimer = setTimeout(() => {
      if (this.closed || this.onAir || this.goingOnAir) return;
      this.microphone?.node.disconnect();
      this.microphone = null;
      void this.audio.suspend().catch(() => undefined);
    }, LEAVE_MS);
  }

  private interrupt(reason: string) {
    if (this.closed || !this.onAir) return;
    this.onAir = false;
    this.cancelPresses();
    // First of all: the voice.
    void this.hooks.putOnAir(null);
    this.clearTimers();
    for (const { source, fade } of this.voices.values()) {
      source.onended = null;
      try { source.stop(); } catch { /* Already over. */ }
      source.disconnect();
      fade.disconnect();
    }
    this.voices.clear();
    this.microphone?.node.disconnect();
    this.microphone = null;
    this.sleep();
    this.hooks.log("soundboard-interrupted", { reason });
    this.tell();
    this.hooks.onInterrupted();
  }

  /** A mixer can stand still while the browser still calls it running. */
  private watch() {
    clearInterval(this.watchTimer);
    let last = -1;
    let still = 0;
    this.watchTimer = setInterval(() => {
      const now = this.audio.currentTime;
      still = now === last ? still + 1 : 0;
      last = now;
      if (still >= STALLED_CHECKS) this.interrupt("stalled");
    }, WATCH_MS);
  }

  private clearTimers() {
    clearTimeout(this.idleTimer);
    clearTimeout(this.leaveTimer);
    clearInterval(this.watchTimer);
  }
}
