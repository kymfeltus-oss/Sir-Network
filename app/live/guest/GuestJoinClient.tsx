"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import GuestPublisher from "./GuestPublisher";
import StageTile from "../StageTile";
import { useStage } from "../useStage";

type InvitePreview = {
  inviteId: string;
  sessionId: string;
  title: string;
  status: string;
  expiresAt: string;
};

type Participant = {
  id: string;
  status: "requested" | "admitted" | "connected" | "left" | "removed" | "declined";
  displayName: string;
  audioMuted: boolean;
  videoMuted: boolean;
  mediaChannel: string | null;
  requestedAt?: string | null;
};

type LiveEvent = {
  type: string;
  participantId: string | null;
  createdAt: string;
  payload?: Record<string, unknown>;
};

/* A viewer the host let in from Request to join: no invite, the request itself is the pass. */
type OwnRequest = { session: { id: string; title: string; status: string } | null; participant: Participant | null; status: string };

type ViewState = "loading" | "ready" | "requesting" | "waiting" | "admitted" | "removed" | "ended" | "invalid" | "error";

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json().catch(() => ({}))) as T;
}

export default function GuestJoinClient() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const fromRequest = !token && searchParams.get("from") === "request";
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cursorRef = useRef(0);
  const participantRef = useRef<string | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [viewState, setViewState] = useState<ViewState>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const stopPreview = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setPreviewStream(null);
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
  }, []);

  const readOwnRequest = useCallback(async () => {
    const response = await fetch("/api/live/join", { cache: "no-store", credentials: "include" });
    if (!response.ok) throw new Error("Your request could not be checked. Try again shortly.");
    return readJson<OwnRequest>(response);
  }, []);

  useEffect(() => {
    if (!fromRequest) return;
    let cancelled = false;
    void readOwnRequest().then((data) => {
      if (cancelled) return;
      if (!data.session || !["admitted", "connected"].includes(data.status)) {
        setViewState("invalid");
        setMessage("The host is not holding a spot for you right now. Go back to the live and ask again.");
        return;
      }
      setPreview({ inviteId: "", sessionId: data.session.id, title: data.session.title, status: data.session.status, expiresAt: "" });
      sessionRef.current = data.session.id;
      setViewState("ready");
      setMessage("The host let you in. Turn on your camera, then go on stage within about 90 seconds.");
    }).catch((error) => {
      if (cancelled) return;
      setViewState("error");
      setMessage(error instanceof Error ? error.message : "Your request could not be checked.");
    });
    return () => { cancelled = true; };
  }, [fromRequest, readOwnRequest]);

  useEffect(() => {
    if (fromRequest) return;
    if (!token) {
      setViewState("invalid");
      setMessage("This page needs a guest invite link.");
      return;
    }
    let cancelled = false;
    void fetch(`/api/live/guest?token=${encodeURIComponent(token)}`, { cache: "no-store" }).then(async (response) => {
      const data = await readJson<InvitePreview & { error?: string }>(response);
      if (cancelled) return;
      if (!response.ok || !data.sessionId) {
        setViewState("invalid");
        setMessage(data.error || "This guest invite is invalid or expired.");
        return;
      }
      setPreview(data);
      setViewState("ready");
      sessionRef.current = data.sessionId;
    }).catch(() => {
      if (!cancelled) {
        setViewState("error");
        setMessage("Guest invite validation is unavailable. Try again shortly.");
      }
    });
    return () => { cancelled = true; };
  }, [fromRequest, token]);

  useEffect(() => {
    if (!participant || !preview || !["waiting", "admitted"].includes(viewState)) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled) return;
      const sessionId = sessionRef.current;
      const participantId = participantRef.current;
      if (!sessionId || !participantId) return;
      try {
        const [response, inviteResponse] = await Promise.all([
          fetch(`/api/live/events?sessionId=${encodeURIComponent(sessionId)}&after=${cursorRef.current}`, { cache: "no-store" }),
          // Also the check-in that keeps this guest's spot.
          fetch(fromRequest ? "/api/live/join" : `/api/live/guest?token=${encodeURIComponent(token)}`, { cache: "no-store" }),
        ]);
        const data = await readJson<{ events?: LiveEvent[] }>(response);
        const inviteData = await readJson<InvitePreview & Partial<OwnRequest>>(inviteResponse);
        const sessionStatus = fromRequest ? inviteData.session?.status : inviteData.status;
        if (inviteResponse.ok && sessionStatus !== "starting" && sessionStatus !== "live") {
          setViewState("ended");
          setMessage("The live session is no longer accepting guests.");
          stopPreview();
          return;
        }
        for (const event of data.events ?? []) {
          const eventTime = new Date(event.createdAt).getTime();
          if (Number.isFinite(eventTime)) cursorRef.current = Math.max(cursorRef.current, eventTime);
          if (event.participantId !== participantId) {
            if (event.type === "live.session.ended") {
              setViewState("ended");
              setMessage("The live session has ended.");
              stopPreview();
            }
            continue;
          }
          if (event.type === "live.guest.admitted") {
            setViewState("admitted");
            setMessage("The host admitted you. You are on stage: keep this page open.");
          } else if (event.type === "live.guest.audio_mute_changed") {
            const muted = event.payload?.muted === true;
            streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
            setMessage(muted ? "The host muted your microphone." : "The host restored your microphone.");
          } else if (["live.guest.removed", "live.guest.declined", "live.guest.left", "live.guest.cancelled"].includes(event.type)) {
            setViewState("removed");
            setMessage(event.type === "live.guest.removed" ? "The host ended your guest slot." : event.type === "live.guest.declined" ? "The host can't bring you on right now." : event.payload?.reason === "connection-lost" ? `You were disconnected for too long, so your spot was freed. ${fromRequest ? "Go back to the live to ask again." : "Open your invite link again to come back."}` : "You left the guest stage.");
            stopPreview();
          }
        }
      } catch {
        if (!cancelled) setMessage("Still waiting for the host. Reconnecting to live state…");
      }
      if (!cancelled) window.setTimeout(() => void poll(), 1500);
    };
    void poll();
    return () => { cancelled = true; };
  }, [fromRequest, participant, preview, stopPreview, token, viewState]);

  useEffect(() => {
    const leaveOnPageHide = () => {
      const participantId = participantRef.current;
      if (!participantId) return;
      const body = JSON.stringify({ action: "leave", participantId, clientId: `guest-${Date.now()}` });
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon?.("/api/live/guest", blob)) return;
      void fetch("/api/live/guest", { method: "POST", credentials: "include", keepalive: true, headers: { "Content-Type": "application/json" }, body });
    };
    window.addEventListener("pagehide", leaveOnPageHide);
    return () => window.removeEventListener("pagehide", leaveOnPageHide);
  }, []);

  useEffect(() => () => { stopPreview(); }, [stopPreview]);

  const enableCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage("This browser does not provide camera and microphone access.");
      return;
    }
    try {
      stopPreview();
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setPreviewStream(stream);
      setCameraReady(true);
      setMessage("Camera and microphone are ready. Join when you are ready.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Camera and microphone permission was not granted.");
    }
  }, [stopPreview]);

  const join = useCallback(async () => {
    if (!token && !fromRequest) return;
    setViewState("requesting");
    setMessage(null);
    if (fromRequest) {
      try {
        const data = await readOwnRequest();
        if (!data.session || !data.participant || !["admitted", "connected"].includes(data.status)) {
          setViewState("removed");
          setMessage("Your spot was given up before you came on. Go back to the live and ask again.");
          stopPreview();
          return;
        }
        cursorRef.current = Math.max(0, (Date.parse(data.participant.requestedAt ?? "") || 0) - 1);
        participantRef.current = data.participant.id;
        setParticipant(data.participant);
        setViewState("admitted");
        setMessage("You are on stage: keep this page open.");
      } catch (error) {
        setViewState("ready");
        setMessage(error instanceof Error ? error.message : "You could not be brought on. Try again.");
      }
      return;
    }
    try {
      const response = await fetch("/api/live/guest", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request", token }),
      });
      const data = await readJson<{ participant?: Participant; sessionId?: string; error?: string }>(response);
      if (!response.ok || !data.participant || !data.sessionId) throw new Error(data.error || "Guest request could not be submitted.");
      setParticipant(data.participant);
      participantRef.current = data.participant.id;
      sessionRef.current = data.sessionId;
      // Someone coming back keeps the same entry: skip the events of the earlier visit, which ended with "left".
      cursorRef.current = Math.max(0, (Date.parse(data.participant.requestedAt ?? "") || 0) - 1);
      setViewState(data.participant.status === "admitted" ? "admitted" : "waiting");
      setMessage(data.participant.status === "admitted" ? "The host has already admitted you." : "Request sent. Keep this page open while the host reviews it.");
    } catch (error) {
      setViewState("ready");
      setMessage(error instanceof Error ? error.message : "Guest request could not be submitted.");
    }
  }, [fromRequest, readOwnRequest, stopPreview, token]);

  const leave = useCallback(async () => {
    if (!participantRef.current) return;
    await fetch("/api/live/guest", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "leave", participantId: participantRef.current, clientId: `guest-${Date.now()}` }),
    }).catch(() => undefined);
    setViewState("removed");
    setMessage("You left the guest stage.");
    stopPreview();
  }, [stopPreview]);

  const onStage = viewState === "admitted";
  const stage = useStage(onStage);
  const otherGuests = stage.guests.filter((guest) => guest.id !== participant?.id);

  const isTerminal = ["removed", "ended", "invalid", "error"].includes(viewState);

  return (
    <main className="min-h-dvh bg-[#090a0e] px-4 py-8 text-white sm:px-6">
      <div className="mx-auto grid w-full max-w-3xl gap-5">
        <header hidden={onStage}>
          <p className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.22em] text-[#00a8ff]">SIR. NETWORK LIVE</p>
          <h1 className="mt-2 font-headline text-4xl uppercase leading-none tracking-[0.04em] sm:text-6xl">Guest stage</h1>
          <p className="mt-3 max-w-xl font-body text-sm leading-6 text-white/60">{fromRequest ? "Turn on your camera and check how you look. Nobody sees or hears you until you go on stage." : "Use the private invite from the host. Your camera preview stays local until you choose to join."}</p>
        </header>

        {preview && !onStage ? <section className="rounded-xl border border-white/10 bg-white/[0.035] p-4"><p className="font-ui text-[0.58rem] font-bold uppercase tracking-[0.16em] text-white/45">You are joining</p><h2 className="mt-1 font-headline text-2xl uppercase">{preview.title}</h2><p className="mt-2 font-body text-sm text-white/50">{preview.expiresAt ? `Invite expires ${formatDate(preview.expiresAt)} · session ${preview.status}` : "The host is waiting for you."}</p></section> : null}

        {onStage ? (
          <section className="grid gap-2" aria-label="On stage with you">
            {stage.hostChannel ? <StageTile key={stage.hostChannel} label="Host" channel={stage.hostChannel} className="aspect-video" /> : <p className="rounded-xl border border-white/10 bg-white/[0.035] p-4 font-body text-sm text-white/70" role="status">Connecting you to the host…</p>}
            {otherGuests.length ? <div className="grid grid-cols-3 gap-2">{otherGuests.map((guest) => <StageTile key={guest.id} label={guest.displayName} channel={guest.mediaChannel} className="aspect-[4/3]" />)}</div> : null}
            <p className="font-body text-sm text-white/60">You hear the host and the other guests here. Headphones keep the sound clean. Close the live page if you have it open, or you will hear everything twice.</p>
          </section>
        ) : null}

        <section className="overflow-hidden rounded-xl border border-white/10 bg-black shadow-[0_0_35px_rgba(0,168,255,0.08)]">
          <div className={`relative bg-[#05060a] ${onStage ? "h-[200px]" : "aspect-[9/16] max-h-[70vh] min-h-[360px] sm:aspect-video"}`}>
            <video ref={videoRef} autoPlay muted playsInline className={`h-full w-full ${onStage ? "object-contain" : "object-cover"}`} aria-label="Local camera preview" />
            {!cameraReady ? <div className="absolute inset-0 grid place-items-center px-6 text-center"><div><p className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.16em] text-white/45">Camera preview</p><p className="mt-2 font-body text-sm text-white/60">Enable your camera and microphone to check framing before joining.</p></div></div> : null}
            <span className="absolute left-3 top-3 rounded-full border border-white/15 bg-black/65 px-3 py-1 font-ui text-[0.58rem] font-bold uppercase tracking-[0.14em] text-white/75">{viewState === "admitted" ? "Admitted" : viewState === "waiting" ? "Waiting" : "Private preview"}</span>
          </div>
          <div className="grid gap-3 p-4 sm:flex sm:flex-wrap sm:items-center">
            <button type="button" className="min-h-12 rounded-full border border-[#00a8ff]/45 bg-[#00a8ff]/10 px-5 font-ui text-[0.66rem] font-bold uppercase tracking-[0.12em] text-[#8bd8ff] disabled:opacity-45" disabled={isTerminal || viewState === "requesting" || viewState === "waiting" || viewState === "admitted"} onClick={() => void enableCamera()}>Enable camera / mic</button>
            <button type="button" className="min-h-12 rounded-full bg-white px-5 font-ui text-[0.66rem] font-bold uppercase tracking-[0.12em] text-black disabled:opacity-45" disabled={!cameraReady || viewState !== "ready"} onClick={() => void join()}>{viewState === "requesting" ? fromRequest ? "Going on…" : "Sending request…" : fromRequest ? "Go on stage" : "Join guest stage"}</button>
            <button type="button" className="min-h-12 rounded-full border border-red-400/35 px-5 font-ui text-[0.66rem] font-bold uppercase tracking-[0.12em] text-red-300 disabled:opacity-45" disabled={!participant || isTerminal} onClick={() => void leave()}>Leave</button>
          </div>
          {viewState === "admitted" && participant?.mediaChannel && previewStream ? <GuestPublisher sessionId={sessionRef.current ?? preview?.sessionId ?? ""} participantId={participant.id} channel={participant.mediaChannel} stream={previewStream} /> : null}
        </section>

        <section className="rounded-xl border border-white/10 bg-white/[0.035] p-4" aria-live="polite">
          <p className="font-ui text-[0.58rem] font-bold uppercase tracking-[0.16em] text-white/45">Status</p>
          <p className="mt-2 font-headline text-2xl uppercase text-white">{viewState === "loading" ? "Checking invite…" : viewState === "ready" ? "Ready to join" : viewState === "requesting" ? "Sending request…" : viewState === "waiting" ? "Waiting for host" : viewState === "admitted" ? "Admitted" : viewState === "removed" ? "Guest slot ended" : viewState === "ended" ? "Live session ended" : fromRequest ? "No spot held" : "Invite unavailable"}</p>
          {message ? <p className="mt-2 font-body text-sm leading-6 text-white/60">{message}</p> : null}
          {isTerminal ? <Link href="/live/stream" className="mt-3 inline-flex min-h-11 items-center rounded-full border border-white/30 px-5 font-body text-sm font-bold text-white">Back to the live</Link> : null}
          {participant ? <p className="mt-3 font-body text-xs text-white/35">Guest request: {participant.status}. The host controls admission and removal from the owner console.</p> : null}
        </section>
      </div>
    </main>
  );
}
