"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { RELAY_POLL_LIVE_MS, type RelaySnapshot } from "@/lib/live/relay-types";
import { STAGE_FPS, StageMixer, type StageSource } from "./liveRecording/StageMixer";

/* Sends the stage (streamer, background and guests in one picture) to LiveKit while the live is on air, and LiveKit sends
   it on to every platform that is turned on. It stands apart from the viewers' own connections: whatever goes wrong here,
   the live on this site carries on. */

const VIDEO_BITS = 3_500_000;
const AUDIO_BITS = 128_000;
const LONGEST_RETRY_MS = 30_000;
/** LiveKit can take a moment to notice that a page left. If it ends the old stream just after the page came back, start again. */
const REJOIN_MS = 60_000;

type Link = { room: Room; mixer: StageMixer; portrait: boolean; joinedAt: number };

function isPortrait(stream: MediaStream | null) {
  const track = stream?.getVideoTracks()[0];
  const settings = track?.getSettings();
  // A background's track comes from a canvas; some browsers give its size only there.
  const canvas = (track as Partial<CanvasCaptureMediaStreamTrack> | undefined)?.canvas;
  return (settings?.height ?? canvas?.height ?? 0) > (settings?.width ?? canvas?.width ?? 0);
}

export function useStageRelay(onAir: boolean, session: { sessionId: string; channel: string }, source: StageSource) {
  const { sessionId, channel } = session;
  const [snapshot, setSnapshot] = useState<RelaySnapshot | null>(null);
  const [problem, setProblem] = useState("");
  const sourceRef = useRef(source);
  useEffect(() => { sourceRef.current = source; });
  const startRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(() => {
    if (!onAir) return;
    let cancelled = false;
    let link: Link | null = null;
    let timer: number | undefined;
    let failures = 0;
    let retryAt = 0;

    const post = async <T,>(body: object): Promise<T> => {
      const response = await fetch("/api/owner/relay", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, channel, ...body }),
      });
      const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
      if (!response.ok || !data) throw new Error(data?.error || "Sending to the platforms is unavailable.");
      return data;
    };

    const unlink = () => {
      const old = link;
      link = null;
      if (!old) return;
      void old.room.disconnect().catch(() => undefined);
      old.mixer.close();
    };

    const start = async () => {
      if (!link) return;
      const next = await post<RelaySnapshot>({ action: "start", portrait: link.portrait });
      if (cancelled) return;
      setSnapshot(next);
      setProblem("");
    };

    const connect = async () => {
      const pass = await post<{ url: string; token: string }>({ action: "join" });
      const { Room, RoomEvent, Track } = await import("livekit-client");
      if (cancelled) return;
      const portrait = isPortrait(sourceRef.current.host());
      const mixer = new StageMixer({ host: () => sourceRef.current.host(), guests: () => sourceRef.current.guests() }, portrait ? { width: 720, height: 1280 } : { width: 1280, height: 720 });
      const room = new Room();
      const mine: Link = { room, mixer, portrait, joinedAt: 0 };
      link = mine;
      // Put out by the server (the show ended, or turned members-only) or cut off for good: the next check decides.
      room.on(RoomEvent.Disconnected, () => { if (link === mine) unlink(); });
      try {
        await room.connect(pass.url, pass.token, { autoSubscribe: false });
      } catch (error) {
        console.warn("[stage-relay] LiveKit connection failed:", error instanceof Error ? error.name : "unknown");
        throw new Error("LiveKit cannot be reached, so other platforms are not getting the show. Trying again.");
      }
      const [video] = mixer.stream.getVideoTracks();
      const [audio] = mixer.stream.getAudioTracks();
      await room.localParticipant.publishTrack(video, { source: Track.Source.Camera, simulcast: false, videoEncoding: { maxBitrate: VIDEO_BITS, maxFramerate: STAGE_FPS } });
      await room.localParticipant.publishTrack(audio, { source: Track.Source.Microphone, dtx: false, audioPreset: { maxBitrate: AUDIO_BITS } });
      if (cancelled || link !== mine) return;
      mine.joinedAt = Date.now();
    };

    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await fetch("/api/owner/relay", { credentials: "include", cache: "no-store" });
        if (cancelled || !response.ok) return;
        const now = await response.json() as RelaySnapshot;
        if (cancelled) return;
        setSnapshot(now);
        if (now.blocked) { unlink(); setProblem(""); failures = 0; retryAt = 0; return; }
        if (!link) {
          if (Date.now() < retryAt) return;
          await connect();
          if (cancelled || !link) return;
          failures = 0;
          await start();
          return;
        }
        if (now.phase === "off" || now.phase === "waiting" || now.phase === "starting" || (now.phase === "ended" && Date.now() - (link as Link).joinedAt < REJOIN_MS)) await start();
      } catch (error) {
        if (cancelled) return;
        // Once in the room, a refused start is shown and waits for the owner; only the connection is retried by itself.
        if (!link || !(link as Link).joinedAt) {
          unlink();
          failures += 1;
          retryAt = Date.now() + Math.min(RELAY_POLL_LIVE_MS * failures, LONGEST_RETRY_MS);
        }
        setProblem(error instanceof Error && error.message ? error.message : "Sending to the platforms is unavailable.");
      } finally {
        busy = false;
      }
    };
    startRef.current = async () => {
      if (!link) { retryAt = 0; await check(); return; }
      try { await start(); } catch (error) { if (!cancelled) setProblem(error instanceof Error ? error.message : "Sending could not start."); }
    };
    const loop = async () => {
      await check();
      if (cancelled) unlink();
      else timer = window.setTimeout(() => void loop(), RELAY_POLL_LIVE_MS);
    };
    void loop();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      startRef.current = async () => undefined;
      unlink();
      setSnapshot(null);
      setProblem("");
    };
  }, [onAir, sessionId, channel]);

  const retry = useCallback(() => startRef.current(), []);
  return { snapshot, problem, retry };
}
