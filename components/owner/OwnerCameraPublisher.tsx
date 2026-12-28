"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Gift, Music, Radio, SlidersHorizontal, Users, Wallpaper, X } from "lucide-react";
import {
  DIAGNOSTICS_TARGET,
  PUBLISHER_HEARTBEAT_MS,
  PUBLISHER_LEASE_MS,
  candidateInfo,
  createDirectCameraClientId,
  createDirectCameraPeer,
  createRtcLogger,
  createSignalCursor,
  describeIceServers,
  instrumentPeer,
  loadIceServers,
  shortId,
  type DirectCameraSignal,
  type StoredCameraSignal,
} from "@/lib/live/direct-camera";
import { errorName, requestCameraStream, type FacingMode } from "@/app/owner/publish/camera/capture";
import { hostConnection } from "@/app/owner/publish/camera/hostConnection";
import { useHostFeed, useBroadcastLive } from "@/app/owner/publish/camera/useHostFeed";
import { recordingSupported, useLocalRecording } from "@/app/owner/publish/camera/useLocalRecording";
import { useStageRelay } from "@/app/owner/publish/camera/useStageRelay";
import { useSoundboard } from "@/app/owner/publish/camera/soundboard/useSoundboard";
import { useScreenWakeLock } from "@/app/owner/publish/camera/useScreenWakeLock";
import { useSendQuality } from "@/app/owner/publish/camera/useSendQuality";
import { useVirtualBackground } from "@/app/owner/publish/camera/virtualBackground/useVirtualBackground";
import { usesPicture } from "@/app/owner/publish/camera/virtualBackground/settings";
import GiftAnimationLayer from "@/app/live/overlay/GiftAnimationLayer";
import LiveChatOverlay from "@/app/live/overlay/LiveChatOverlay";
import LiveGiftDrawer from "@/app/live/overlay/LiveGiftDrawer";
import LiveShareButton from "@/components/live-social/LiveShareButton";
import VirtualBackgroundPanel, { AlignmentGuide, FINDER_TEXT, backgroundName } from "./VirtualBackgroundPanel";
import StageTile from "@/app/live/StageTile";
import GuestPanel from "./GuestPanel";
import SoundboardPanel, { SoundboardStatus } from "./SoundboardPanel";
import { useGuestRoster } from "./useGuestRoster";
import PublishLiveDialog from "./PublishLive";
import QuickGoLiveDialog from "./QuickGoLiveDialog";
import type { StageSource } from "@/app/owner/publish/camera/liveRecording/StageMixer";
import { WEIGHTS, type Activity } from "@/app/owner/publish/camera/liveRecording/moments";
import { useLiveRecording } from "@/app/owner/publish/camera/liveRecording/useLiveRecording";
import SocietyLiveGateSelector from "./SocietyLiveGateSelector";
import publisherStyles from "./OwnerCameraPublisher.module.css";
import streamerStyles from "@/app/live/StreamerPov.module.css";

type OwnerCameraPublisherProps = {
  liveChannel: string;
  browserChannel: string;
  sessionId: string;
  /** Replaces a session that has ended; the new one arrives through the props above. */
  onRenewSession: () => Promise<void>;
};

type PublisherStatus = "idle" | "starting" | "live" | "error";

function captureErrorMessage(error: unknown) {
  const name = errorName(error);
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera and microphone permission was denied. Allow both for this Production site, then try again.";
  }
  if (name === "NotFoundError") {
    return "No camera and microphone were found on this device.";
  }
  if (name === "NotReadableError") {
    return "The camera or microphone is already in use by another app or browser tab.";
  }
  if (name === "OverconstrainedError") {
    return "This device could not provide a compatible camera profile.";
  }
  return error instanceof Error ? error.message : "Unable to open the camera and microphone.";
}

function formatElapsed(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${hours > 0 ? `${String(hours).padStart(2, "0")}:` : ""}${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

async function tuneVideoSender(
  peer: RTCPeerConnection,
  stream: MediaStream,
  log: (event: string, data?: Record<string, unknown>) => void,
) {
  const track = stream.getVideoTracks()[0];
  const sender = peer.getSenders().find((entry) => entry.track?.kind === "video");
  if (!track || !sender) return;

  // The virtual background's track comes from a canvas; browsers that leave its size out of the settings have it there.
  const canvas = (track as Partial<CanvasCaptureMediaStreamTrack>).canvas;
  const reported = track.getSettings();
  const settings = { width: reported.width ?? canvas?.width, height: reported.height ?? canvas?.height };
  const highResolution = (settings.width ?? 0) >= 1600 || (settings.height ?? 0) >= 1080;
  const parameters = sender.getParameters();
  parameters.encodings ??= [{}];
  parameters.encodings = parameters.encodings.map((encoding) => ({
    ...encoding,
    maxBitrate: highResolution ? 4_500_000 : 2_500_000,
    maxFramerate: 30,
    scaleResolutionDownBy: 1,
  }));

  try {
    await sender.setParameters(parameters);
    log("video-sender-quality", {
      width: settings.width ?? null,
      height: settings.height ?? null,
      bitrate: highResolution ? 4_500_000 : 2_500_000,
    });
  } catch (error) {
    log("video-sender-quality-defaulted", { error: errorName(error) });
  }
}

/** Browsers begin a call at about 300 kbps, a 480 x 270 picture that takes many seconds to sharpen. This starts each
    viewer near broadcast quality; the browser still backs off if the connection cannot carry it. It only edits this
    page's own copy of the viewer's answer, so nothing that is sent between the two changes. */
const START_BITRATE_KBPS = 2_500;

function withStartBitrate(answer: RTCSessionDescriptionInit): RTCSessionDescriptionInit {
  if (!answer.sdp) return answer;
  const hint = `x-google-start-bitrate=${START_BITRATE_KBPS}`;
  const lines = answer.sdp.split("\r\n");
  const codecs = lines.flatMap((line) => /^a=rtpmap:(\d+) (?:VP8|VP9|H264|H265|AV1)\/90000/i.exec(line)?.[1] ?? []);
  const described = new Set<string>();
  const hinted = lines.map((line) => {
    const codec = /^a=fmtp:(\d+) /.exec(line)?.[1];
    if (!codec || !codecs.includes(codec)) return line;
    described.add(codec);
    return `${line};${hint}`;
  });
  const sdp = hinted.flatMap((line) => {
    const codec = /^a=rtpmap:(\d+) /.exec(line)?.[1];
    return codec && codecs.includes(codec) && !described.has(codec) ? [line, `a=fmtp:${codec} ${hint}`] : [line];
  }).join("\r\n");
  return { type: answer.type, sdp };
}

/** One peer connection per viewer id, kept for the life of that viewer's attempt. */
type ViewerPeer = {
  peer: RTCPeerConnection;
  offerId: string;
  pendingIce: RTCIceCandidateInit[];
  connected: boolean;
  timer: ReturnType<typeof setTimeout> | null;
};

const VIEWER_CONNECT_TIMEOUT_MS = 45_000;
const VIEWER_DISCONNECT_GRACE_MS = 15_000;
const STALE_VIEWER_READY_MS = 30_000;
/** How often the camera page looks for new viewers and their answers, and how long one look may take before it is given up. */
const SIGNAL_POLL_MS = 750;
const SIGNAL_POLL_TIMEOUT_MS = 8_000;
/** Longer than the server's own 5 s limit, so a slow database is reported as such and only a lost request ends here. */
const SESSION_REQUEST_TIMEOUT_MS = 8_000;
const ACTIVATION_ATTEMPTS = 2;
const END_REQUEST_TIMEOUT_MS = 15_000;

/** Tells the site this camera is publishing. A request that stalls or finds the site busy is sent once more, then reported. */
async function requestActivation(sessionId: string, onRetry: (reason: string) => void): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    const last = attempt === ACTIVATION_ATTEMPTS;
    try {
      const response = await fetch("/api/owner/publisher/session", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
        body: JSON.stringify({ sessionId }),
      });
      if (response.status !== 503 || last) return response;
      onRetry("status-503");
    } catch (error) {
      const reason = errorName(error);
      if (last) {
        throw new Error(reason === "TimeoutError"
          ? "The site did not answer, so the camera could not connect. Check this device's internet connection, then refresh this page and start the camera again."
          : "The site could not be reached, so the camera could not connect. Check this device's internet connection, then refresh this page and start the camera again.");
      }
      onRetry(reason);
    }
  }
}

/** The viewer a signal is about: one viewer's signals are handled in order, and never wait for another viewer's. */
function signalViewer(payload: DirectCameraSignal): string {
  if (payload.type === "ice") return payload.senderId;
  return "viewerId" in payload ? payload.viewerId : "";
}

export default function OwnerCameraPublisher({
  liveChannel,
  browserChannel,
  sessionId,
  onRenewSession,
}: OwnerCameraPublisherProps) {
  const publisherIdRef = useRef(createDirectCameraClientId("owner-publisher"));
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  /** What the camera and microphone deliver. */
  const cameraRef = useRef<MediaStream | null>(null);
  /** What is published and recorded: the camera's or the virtual background's video track, with the microphone or, while
      the soundboard is in use, its mix of microphone and sounds. */
  const streamRef = useRef<MediaStream | null>(null);
  /** The soundboard's mix while that is on air; null while the microphone's own track is. */
  const mixedAudioRef = useRef<MediaStreamTrack | null>(null);
  const peersRef = useRef<Map<string, ViewerPeer>>(new Map());
  const offerInFlightRef = useRef<Set<string>>(new Set());
  const browserChannelRef = useRef<BroadcastChannel | null>(null);
  const signalCursorRef = useRef(createSignalCursor());
  const lastPollStatusRef = useRef<number | null>(null);
  /** The session has ended. The server never takes it back, so the next start needs a new one. */
  const sessionClearedRef = useRef(false);
  /** What is still ending the last session on the server; a new one is refused until that is done. */
  const endingRef = useRef<Promise<unknown>[]>([]);
  const startOnNewSessionRef = useRef(false);
  const siteAnsweredAtRef = useRef(0);
  const sessionActivationRef = useRef<Promise<void> | null>(null);
  const sessionActivatedRef = useRef(false);
  const unmountCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quickCountdownTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(false);
  const publishingActiveRef = useRef(false);
  const facingModeRef = useRef<FacingMode>("user");
  const [status, setStatus] = useState<PublisherStatus>("idle");
  const [message, setMessage] = useState("Ready to publish from owner camera.");
  const [viewerCount, setViewerCount] = useState(0);
  const [renewing, setRenewing] = useState(false);
  const [sinceSiteMs, setSinceSiteMs] = useState(0);
  const [waitingMs, setWaitingMs] = useState(0);
  const [muted, setMuted] = useState(false);
  /** The camera delivers an upright picture. */
  const [upright, setUpright] = useState(false);
  const [facingMode, setFacingMode] = useState<FacingMode>("user");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [broadcastRefresh, setBroadcastRefresh] = useState(0);
  const [quickCountdown, setQuickCountdown] = useState<number | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickLive, setQuickLive] = useState(false);
  const [quickMessage, setQuickMessage] = useState("");
  const [quickAsking, setQuickAsking] = useState(false);
  const [shareMessage, setShareMessage] = useState("");
  const [hostComposer, setHostComposer] = useState("");
  const [hostChatBusy, setHostChatBusy] = useState(false);
  const [hostChatMessage, setHostChatMessage] = useState("");
  const [giftDrawerOpen, setGiftDrawerOpen] = useState(false);
  const [backgroundPanelOpen, setBackgroundPanelOpen] = useState(false);

  const signalingActive = status === "starting" || status === "live";
  const getPeerConnections = useCallback(
    () => Array.from(peersRef.current.entries()).map(([viewerId, entry]) => [viewerId, entry.peer] as [string, RTCPeerConnection]),
    [],
  );
  const hostFeed = useHostFeed(signalingActive);
  const broadcastLive = useBroadcastLive(signalingActive, broadcastRefresh);
  const localRecording = useLocalRecording();
  const guestStageRef = useRef<HTMLElement | null>(null);
  // The streamer's own messages say nothing about how the audience feels.
  const [ownName, setOwnName] = useState("");
  useEffect(() => {
    if (!signalingActive) return;
    let cancelled = false;
    void fetch("/api/me", { credentials: "include", cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((body: { user?: { handle?: string; name?: string } } | null) => { if (!cancelled) setOwnName(body?.user?.handle || body?.user?.name || ""); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [signalingActive]);
  const activity = useMemo<Activity[] | null>(() => hostFeed.available ? [
    ...hostFeed.items.flatMap((item) => item.kind === "event" || item.author === ownName ? [] : [{ id: item.id, weight: WEIGHTS[item.kind], at: item.at }]),
    ...hostFeed.reactions.map((item) => ({ id: `reaction-${item.id}`, weight: WEIGHTS.reaction, at: item.at })),
  ] : null, [hostFeed.available, hostFeed.items, hostFeed.reactions, ownName]);
  const stageSource: StageSource = {
    host: () => streamRef.current,
    guests: () => Array.from(guestStageRef.current?.querySelectorAll<HTMLElement>('[role="group"]') ?? []).flatMap((tile) => {
      const video = tile.querySelector("video");
      return video ? [{ name: tile.getAttribute("aria-label") ?? "Guest", video }] : [];
    }),
  };
  const liveRecording = useLiveRecording(status === "live" && broadcastLive, stageSource, activity);
  const relay = useStageRelay(status === "live" && broadcastLive, { sessionId, channel: liveChannel }, stageSource);
  const relayTargets = relay.snapshot?.blocked ? [] : relay.snapshot?.targets ?? [];
  const relayErrors = relayTargets.filter((target) => target.status === "error").length;
  const relayText = relay.problem || relay.snapshot?.detail
    || (relayTargets.length ? `${relayTargets.filter((target) => target.status === "live").length} of ${relayTargets.length} platforms live${relayErrors ? `, ${relayErrors} with an error` : ""}` : "");
  const relayStopped = Boolean(relay.problem) || relay.snapshot?.phase === "failed" || (relay.snapshot?.phase === "ended" && !relay.snapshot.blocked);
  const quality = useSendQuality(getPeerConnections, signalingActive);
  // The phone must not dim or lock while its camera is being sent.
  useScreenWakeLock(status === "live");

  // Gift and reaction animations come from the shared GiftAnimationLayer (rendered while signaling), which primes
  // from the first real feed response so the room's history never replays.
  useEffect(() => { if (!signalingActive) setGiftDrawerOpen(false); }, [signalingActive]);
  const closeGiftDrawer = useCallback(() => setGiftDrawerOpen(false), []);

  const clearQuickCountdown = useCallback(() => {
    if (quickCountdownTimerRef.current) {
      window.clearInterval(quickCountdownTimerRef.current);
      quickCountdownTimerRef.current = null;
    }
    setQuickCountdown(null);
  }, []);

  const startQuickBroadcast = useCallback(async () => {
    setQuickBusy(true);
    setQuickMessage("Starting the browser camera broadcast…");
    try {
      const response = await fetch("/api/owner/broadcast/go-live", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ mode: "browser_camera" }),
      });
      const data = await response.json().catch(() => ({})) as {
        ok?: boolean;
        message?: string;
        error?: string;
        state?: { is_live?: boolean; publish_mode?: string };
      };
      setBroadcastRefresh((value) => value + 1);
      if (response.ok && data.ok) {
        setQuickLive(true);
        setQuickMessage(data.message || "Broadcast is live.");
        setMessage("Broadcast is live. Keep this publisher page open.");
        return;
      }

      const detail = data.message || data.error || `Quick Go Live failed (${response.status}).`;
      if (response.status === 409 && data.state?.is_live === true && data.state.publish_mode === "browser_camera") {
        setQuickLive(true);
        setQuickMessage("This browser camera broadcast is already live. Status synced.");
        setMessage("This browser camera broadcast is already live. Status synced.");
        return;
      }
      setQuickLive(false);
      setQuickMessage(response.status === 409 ? detail : `Quick Go Live could not start: ${detail}`);
      setMessage(response.status === 409 ? detail : `Quick Go Live could not start: ${detail}`);
    } catch {
      setQuickMessage("Quick Go Live could not reach the broadcast service. Try again.");
      setMessage("Quick Go Live could not reach the broadcast service. Try again.");
    } finally {
      setQuickBusy(false);
    }
  }, []);

  const cancelQuickGoLive = useCallback(() => {
    clearQuickCountdown();
    setQuickBusy(false);
    setQuickMessage("Quick Go Live cancelled.");
  }, [clearQuickCountdown]);

  /** Whether the show can start from here now; if not, the page says why. */
  const quickGoLiveReady = useCallback(() => {
    if (quickBusy || quickCountdown !== null) return false;
    if (broadcastLive || quickLive) {
      setQuickLive(true);
      setQuickMessage("The browser camera broadcast is already live.");
      setBroadcastRefresh((value) => value + 1);
      return false;
    }
    if (status !== "live" || !streamRef.current || !sessionActivatedRef.current) {
      setQuickMessage("Connect the camera first. Quick Go Live needs a ready browser camera feed.");
      setMessage("Connect the camera first. Quick Go Live needs a ready browser camera feed.");
      return false;
    }
    return true;
  }, [broadcastLive, quickBusy, quickCountdown, quickLive, status]);

  // Asks first, like every other Go Live button: the question says who will be emailed and texted.
  const askQuickGoLive = useCallback(() => {
    if (!quickGoLiveReady()) return;
    setQuickMessage("");
    setQuickAsking(true);
  }, [quickGoLiveReady]);
  const closeQuickQuestion = useCallback(() => setQuickAsking(false), []);

  const beginQuickGoLive = useCallback(() => {
    setQuickAsking(false);
    // The camera may have dropped, or the show may have started elsewhere, while the question was open.
    if (!quickGoLiveReady()) return;

    let remaining = 3;
    setQuickBusy(true);
    setQuickMessage("Going live in 3…");
    setQuickCountdown(remaining);
    quickCountdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setQuickCountdown(remaining);
        setQuickMessage(`Going live in ${remaining}…`);
        return;
      }
      clearQuickCountdown();
      void startQuickBroadcast();
    }, 1000);
  }, [clearQuickCountdown, quickGoLiveReady, startQuickBroadcast]);

  useEffect(() => () => {
    if (quickCountdownTimerRef.current) window.clearInterval(quickCountdownTimerRef.current);
  }, []);

  useEffect(() => {
    if (broadcastLive) setQuickLive(true);
  }, [broadcastLive]);

  useEffect(() => {
    if (startedAt === null) {
      setElapsedSeconds(0);
      return;
    }
    const update = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const postSignal = useCallback((payload: DirectCameraSignal, targetId: string | null) => {
    void fetch("/api/live/signaling", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: liveChannel, sessionId, senderId: publisherIdRef.current, targetId, payload }),
    }).catch(() => undefined);
  }, [liveChannel, sessionId]);

  const sendSignal = useCallback((payload: DirectCameraSignal) => {
    postSignal(payload, "targetId" in payload ? payload.targetId : "viewerId" in payload ? payload.viewerId : null);
    browserChannelRef.current?.postMessage(payload);
  }, [postSignal]);

  const logRef = useRef(createRtcLogger("publisher", () => publisherIdRef.current, () => undefined));
  useEffect(() => {
    logRef.current = createRtcLogger("publisher", () => publisherIdRef.current, (payload) => postSignal(payload, DIAGNOSTICS_TARGET));
  }, [postSignal]);
  const log = useCallback((event: string, data?: Record<string, unknown>) => logRef.current(event, data), []);

  const clearSessionOnServer = useCallback(async () => {
    if (sessionClearedRef.current) return;
    sessionClearedRef.current = true;
    try {
      await fetch("/api/owner/publisher/session", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
        body: JSON.stringify({ sessionId }),
      });
    } catch (error) {
      console.warn("[owner-camera] unable to clear publisher session:", error);
    }
  }, [sessionId]);

  const updateViewerCount = useCallback(() => {
    let connected = 0;
    peersRef.current.forEach((entry) => {
      if (entry.connected) connected += 1;
    });
    setViewerCount(connected);
  }, []);

  const closePeer = useCallback((viewerId: string, reason: string) => {
    offerInFlightRef.current.delete(viewerId);
    const entry = peersRef.current.get(viewerId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.peer.close();
    peersRef.current.delete(viewerId);
    log("peer-closed", { viewer: shortId(viewerId), reason });
    updateViewerCount();
  }, [log, updateViewerCount]);

  const applyRemoteIce = useCallback(async (viewerId: string, entry: ViewerPeer, candidate: RTCIceCandidateInit) => {
    try {
      await entry.peer.addIceCandidate(candidate);
      log("remote-ice-applied", { viewer: shortId(viewerId), ...candidateInfo(candidate) });
    } catch (error) {
      log("remote-ice-failed", { viewer: shortId(viewerId), ...candidateInfo(candidate), error: error instanceof Error ? error.name : "unknown" });
    }
  }, [log]);

  const createOfferForViewer = useCallback(
    async (viewerId: string) => {
      if (!streamRef.current) {
        log("viewer-ready-ignored", { viewer: shortId(viewerId), reason: "no-local-stream" });
        return;
      }

      // A viewer that already has a live peer keeps it: a repeated viewer-ready must not tear the connection down.
      const existing = peersRef.current.get(viewerId);
      if (existing && existing.peer.connectionState !== "failed" && existing.peer.connectionState !== "closed") {
        log("viewer-ready-duplicate", { viewer: shortId(viewerId), connectionState: existing.peer.connectionState });
        return;
      }
      if (offerInFlightRef.current.has(viewerId)) return;
      offerInFlightRef.current.add(viewerId);
      if (existing) closePeer(viewerId, "replaced-after-failure");

      // Asked per viewer (cached ~10 min) so a long broadcast never hands out an expired TURN login.
      const iceServers = await loadIceServers(sessionId);
      // Read after the wait: the video track may have been swapped (camera flip, virtual background) meanwhile.
      const stream = streamRef.current;
      if (!stream) {
        offerInFlightRef.current.delete(viewerId);
        return;
      }
      const peer = createDirectCameraPeer(iceServers);
      const entry: ViewerPeer = { peer, offerId: createDirectCameraClientId("offer"), pendingIce: [], connected: false, timer: null };
      peersRef.current.set(viewerId, entry);
      instrumentPeer(peer, (event, data) => log(event, { viewer: shortId(viewerId), ...data }));

      // A peer that never connects (viewer left before answering) is dropped instead of lingering.
      entry.timer = setTimeout(() => {
        if (peersRef.current.get(viewerId) === entry && !entry.connected) closePeer(viewerId, "connect-timeout");
      }, VIEWER_CONNECT_TIMEOUT_MS);

      try {
        stream.getTracks().forEach((track) => peer.addTrack(track, stream));
        await tuneVideoSender(peer, stream, (event, data) => log(event, { viewer: shortId(viewerId), ...data }));
        peer.addEventListener("icecandidate", (event) => {
          if (peersRef.current.get(viewerId) !== entry) return;
          if (!event.candidate) {
            log("local-ice-complete", { viewer: shortId(viewerId) });
            return;
          }
          log("local-ice", { viewer: shortId(viewerId), ...candidateInfo(event.candidate) });
          sendSignal({
            type: "ice",
            targetId: viewerId,
            senderId: publisherIdRef.current,
            offerId: entry.offerId,
            candidate: event.candidate.toJSON(),
          });
        });
        peer.addEventListener("connectionstatechange", () => {
          if (peersRef.current.get(viewerId) !== entry) return;
          const state = peer.connectionState;
          if (state === "connected") {
            if (entry.timer) clearTimeout(entry.timer);
            entry.timer = null;
            entry.connected = true;
            updateViewerCount();
          } else if (state === "disconnected") {
            // Often transient (network switch, brief loss): give ICE time to recover before closing.
            entry.connected = false;
            updateViewerCount();
            if (entry.timer) clearTimeout(entry.timer);
            entry.timer = setTimeout(() => {
              if (peersRef.current.get(viewerId) === entry && peer.connectionState !== "connected") closePeer(viewerId, "disconnected-timeout");
            }, VIEWER_DISCONNECT_GRACE_MS);
          } else if (state === "failed" || state === "closed") {
            closePeer(viewerId, state);
          }
        });

        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        log("offer-created", { viewer: shortId(viewerId), offerId: shortId(entry.offerId) });
        sendSignal({
          type: "offer",
          viewerId,
          publisherId: publisherIdRef.current,
          offerId: entry.offerId,
          sdp: offer,
        });
        log("offer-sent", { viewer: shortId(viewerId) });
      } catch (error) {
        log("offer-failed", { viewer: shortId(viewerId), error: error instanceof Error ? error.name : "unknown" });
        closePeer(viewerId, "offer-failed");
      } finally {
        offerInFlightRef.current.delete(viewerId);
      }
    },
    [closePeer, log, sendSignal, sessionId, updateViewerCount],
  );

  const handleSignal = useCallback(
    async (payload: DirectCameraSignal, created?: number) => {
      if (payload.type === "viewer-ready") {
        // On a fresh page the first read returns every viewer-ready kept on the channel; skip long-gone viewers.
        if (created !== undefined && signalCursorRef.current.latest() - created > STALE_VIEWER_READY_MS) return;
        log("viewer-ready-received", { viewer: shortId(payload.viewerId) });
        void createOfferForViewer(payload.viewerId);
        return;
      }

      if (payload.type === "answer") {
        if (payload.publisherId !== publisherIdRef.current) return;
        const entry = peersRef.current.get(payload.viewerId);
        if (!entry) {
          log("answer-ignored", { viewer: shortId(payload.viewerId), reason: "no-peer" });
          return;
        }
        if (payload.offerId && payload.offerId !== entry.offerId) {
          log("answer-ignored", { viewer: shortId(payload.viewerId), reason: "different-offer" });
          return;
        }
        if (entry.peer.signalingState !== "have-local-offer") {
          log("answer-ignored", { viewer: shortId(payload.viewerId), reason: `signaling-${entry.peer.signalingState}` });
          return;
        }
        try {
          try {
            await entry.peer.setRemoteDescription(withStartBitrate(payload.sdp));
          } catch {
            // A browser that rejects the hint gets the answer exactly as the viewer sent it.
            await entry.peer.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          }
          log("answer-applied", { viewer: shortId(payload.viewerId), queuedIce: entry.pendingIce.length });
          for (const candidate of entry.pendingIce.splice(0)) await applyRemoteIce(payload.viewerId, entry, candidate);
        } catch (error) {
          log("answer-failed", { viewer: shortId(payload.viewerId), error: error instanceof Error ? error.name : "unknown" });
        }
        return;
      }

      if (payload.type === "ice") {
        // "publisher" is what viewer pages built before this fix used as the target.
        if (payload.targetId !== publisherIdRef.current && payload.targetId !== "publisher") return;
        const entry = peersRef.current.get(payload.senderId);
        if (!entry || entry.peer.signalingState === "closed") {
          log("remote-ice-ignored", { viewer: shortId(payload.senderId), reason: "no-peer" });
          return;
        }
        if (payload.offerId && payload.offerId !== entry.offerId) {
          log("remote-ice-ignored", { viewer: shortId(payload.senderId), reason: "different-offer" });
          return;
        }
        if (!entry.peer.remoteDescription) {
          // The viewer's candidates can arrive before its answer; keep them until the answer is applied.
          entry.pendingIce.push(payload.candidate);
          log("remote-ice-queued", { viewer: shortId(payload.senderId), ...candidateInfo(payload.candidate) });
          return;
        }
        await applyRemoteIce(payload.senderId, entry, payload.candidate);
      }
    },
    [applyRemoteIce, createOfferForViewer, log],
  );

  /** Puts a video track on air without renegotiating: the given one, or the camera's own when null. */
  const publishVideoTrack = useCallback(async (track: MediaStreamTrack | null) => {
    const camera = cameraRef.current;
    const videoTrack = track ?? camera?.getVideoTracks()[0];
    if (!camera || !videoTrack) return;
    const nextStream = new MediaStream([videoTrack, ...(mixedAudioRef.current ? [mixedAudioRef.current] : camera.getAudioTracks())]);
    // First, so a viewer connecting during the swap already gets the new track.
    streamRef.current = nextStream;
    for (const [viewerId, entry] of peersRef.current) {
      const sender = entry.peer.getSenders().find((item) => item.track?.kind === "video");
      if (!sender) continue;
      try {
        await sender.replaceTrack(videoTrack);
        await tuneVideoSender(entry.peer, nextStream, (event, data) => log(event, { viewer: shortId(viewerId), ...data }));
      } catch (error) {
        log("video-track-swap-failed", { viewer: shortId(viewerId), error: error instanceof Error ? error.name : "unknown" });
      }
    }
    await localRecording.continueWith(nextStream);
  }, [localRecording.continueWith, log]);

  /** Puts a sound track on air without renegotiating: the soundboard's mix, or the microphone's own when null. */
  const publishAudioTrack = useCallback(async (track: MediaStreamTrack | null) => {
    mixedAudioRef.current = track;
    const videoTrack = streamRef.current?.getVideoTracks()[0];
    const audioTrack = track ?? cameraRef.current?.getAudioTracks()[0];
    if (!videoTrack || !audioTrack) return;
    const nextStream = new MediaStream([videoTrack, audioTrack]);
    streamRef.current = nextStream;
    // All asked at once: browsers keep the order for each viewer, so a later change always wins over an earlier one.
    await Promise.all(Array.from(peersRef.current, async ([viewerId, entry]) => {
      try {
        await entry.peer.getSenders().find((item) => item.track?.kind === "audio")?.replaceTrack(audioTrack);
      } catch (error) {
        log("audio-track-swap-failed", { viewer: shortId(viewerId), error: error instanceof Error ? error.name : "unknown" });
      }
    }));
    await localRecording.continueWith(nextStream);
  }, [localRecording.continueWith, log]);
  const microphone = useCallback(() => cameraRef.current?.getAudioTracks()[0] ?? null, []);
  const soundboard = useSoundboard({ microphone, putOnAir: publishAudioTrack, log });

  const background = useVirtualBackground({
    videoRef,
    previewRef: previewCanvasRef,
    mirrorPreview: facingMode === "user",
    publishTrack: publishVideoTrack,
    log,
  });

  const stopPublishing = useCallback(() => {
    void localRecording.stop();
    if (unmountCleanupTimerRef.current) {
      clearTimeout(unmountCleanupTimerRef.current);
      unmountCleanupTimerRef.current = null;
    }
    publishingActiveRef.current = false;
    sessionActivatedRef.current = false;
    sendSignal({ type: "publisher-offline", publisherId: publisherIdRef.current });
    peersRef.current.forEach((entry) => {
      if (entry.timer) clearTimeout(entry.timer);
      entry.peer.close();
    });
    peersRef.current.clear();
    offerInFlightRef.current.clear();
    setViewerCount(0);
    setStartedAt(null);
    setMuted(false);
    soundboard.close();
    mixedAudioRef.current = null;
    background.close();
    for (const stream of [streamRef.current, cameraRef.current]) stream?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    cameraRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    browserChannelRef.current?.close();
    browserChannelRef.current = null;
    endingRef.current.push(clearSessionOnServer());
    log("publisher-stopped");
    if (mountedRef.current) {
      setStatus("idle");
      setMessage("Owner camera stopped.");
    }
  }, [background.close, clearSessionOnServer, localRecording.stop, log, sendSignal, soundboard.close]);

  const activatePublisherSession = useCallback(async () => {
    if (!publishingActiveRef.current || sessionActivatedRef.current) return;
    if (sessionActivationRef.current) return sessionActivationRef.current;

    const activation = (async () => {
      const response = await requestActivation(sessionId, (reason) => log("publisher-session-retry", { reason }));
      const data = (await response.json().catch(() => ({}))) as { error?: string; reason?: string };
      if (!response.ok) {
        const activationError = new Error(data.error ?? "Publisher session could not connect.");
        (activationError as Error & { reason?: string }).reason = data.reason;
        throw activationError;
      }
      if (!publishingActiveRef.current) return;
      sessionActivatedRef.current = true;
      siteAnsweredAtRef.current = performance.now();
      setStartedAt(Date.now());
      log("publisher-session-active");
      if (mountedRef.current) {
        setStatus("live");
        setMessage(`Publishing on session ${sessionId}. Keep this page open.`);
      }
    })();

    sessionActivationRef.current = activation;
    try {
      await activation;
    } finally {
      if (sessionActivationRef.current === activation) sessionActivationRef.current = null;
    }
  }, [log, sessionId]);

  // The server already ended this camera session (lease lapsed, or the page came back after pagehide ended it).
  // Stop the camera without another DELETE and say why.
  const handleSessionGone = useCallback((reason: string, text: string) => {
    sessionClearedRef.current = true;
    log(reason);
    if (publishingActiveRef.current) stopPublishing();
    if (mountedRef.current) {
      setStatus("error");
      setMessage(text);
    }
  }, [log, stopPublishing]);

  // Heartbeat: renews the publisher lease (PUBLISHER_LEASE_MS in lib/live/direct-camera.ts) while this page is open,
  // from session creation on, so a closed or crashed tab takes the broadcast off air instead of leaving it ON AIR.
  const sendHeartbeat = useCallback(async () => {
    if (sessionClearedRef.current) return;
    try {
      const response = await fetch("/api/owner/publisher/session", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
        body: JSON.stringify({ sessionId, action: "heartbeat" }),
      });
      if (response.status === 409 && !sessionClearedRef.current) {
        handleSessionGone("publisher-lease-lost", "This camera session expired because the page stopped responding, so the broadcast was ended. Press Start camera to begin a new one.");
      }
    } catch {
      // A network blip: the next heartbeat retries well before the lease runs out.
    }
  }, [handleSessionGone, sessionId]);
  const sendHeartbeatRef = useRef(sendHeartbeat);
  useEffect(() => { sendHeartbeatRef.current = sendHeartbeat; }, [sendHeartbeat]);

  useEffect(() => {
    const beat = () => void sendHeartbeatRef.current();
    // Background tabs delay this page's own timers, which let the lease run out while the owner was in another tab.
    // A dedicated worker's timer keeps time there, so it drives the heartbeat; the page timer is the fallback for
    // when the worker cannot start.
    let worker: Worker | null = null;
    let timer: number | null = null;
    const startPageTimer = () => { if (timer === null) timer = window.setInterval(beat, PUBLISHER_HEARTBEAT_MS); };
    try {
      worker = new Worker("/publisher-heartbeat-worker.js");
      worker.onmessage = beat;
      worker.onerror = () => { worker?.terminate(); worker = null; startPageTimer(); };
      worker.postMessage(PUBLISHER_HEARTBEAT_MS);
    } catch {
      worker = null;
      startPageTimer();
    }
    // Background tabs throttle timers; renew as soon as the page is visible again.
    const onVisibility = () => { if (document.visibilityState === "visible") beat(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      worker?.terminate();
      worker = null;
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [sessionId]);

  // Closing or reloading the tab ends the session (and the broadcast, if it is live) at once instead of after the
  // lease runs out. React cleanup does not run on unload, and sendBeacon is the request that survives it; it can
  // only POST, hence ?action=end. A page restored from the back/forward cache finds its session already ended.
  useEffect(() => {
    const onPageHide = () => {
      if (sessionClearedRef.current) return;
      sessionClearedRef.current = true;
      navigator.sendBeacon?.("/api/owner/publisher/session?action=end", JSON.stringify({ sessionId }));
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) handleSessionGone("publisher-page-restored", "This camera session ended when you left the page. Press Start camera to begin a new one.");
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [handleSessionGone, sessionId]);

  // The microphone's own track, also while it goes through the soundboard: muting never silences a sound.
  const toggleMute = useCallback(() => {
    const tracks = cameraRef.current?.getAudioTracks() ?? [];
    if (tracks.length === 0) return;
    const nextMuted = !muted;
    tracks.forEach((track) => { track.enabled = !nextMuted; });
    setMuted(nextMuted);
    log(nextMuted ? "microphone-muted" : "microphone-unmuted");
  }, [log, muted]);

  const flipCamera = useCallback(async () => {
    const current = cameraRef.current;
    if (!current || !publishingActiveRef.current) return;
    const nextFacingMode: FacingMode = facingModeRef.current === "user" ? "environment" : "user";
    setMessage("Switching camera…");
    try {
      const replacement = await requestCameraStream(nextFacingMode, false);
      const nextVideoTrack = replacement.getVideoTracks()[0];
      if (!nextVideoTrack) throw new Error("The selected camera did not provide a video track.");
      if (cameraRef.current !== current) {
        nextVideoTrack.stop();
        return;
      }
      const oldVideoTrack = current.getVideoTracks()[0];
      cameraRef.current = new MediaStream([nextVideoTrack, ...current.getAudioTracks()]);
      // A virtual background keeps its own track on air and reads the new camera from the preview below.
      if (!background.isPublishing()) await publishVideoTrack(null);
      facingModeRef.current = nextFacingMode;
      setFacingMode(nextFacingMode);
      if (videoRef.current) {
        videoRef.current.srcObject = cameraRef.current;
        await videoRef.current.play().catch(() => undefined);
      }
      oldVideoTrack?.stop();
      log("camera-flipped", { facingMode: nextFacingMode });
      setMessage(nextFacingMode === "environment" ? "Rear camera active." : "Front camera active.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to switch camera.");
      log("camera-flip-failed", { error: error instanceof Error ? error.name : "unknown" });
    }
  }, [background.isPublishing, log, publishVideoTrack]);

  const endBroadcast = useCallback(async () => {
    clearQuickCountdown();
    setQuickBusy(false);
    setQuickLive(false);
    setQuickMessage("");
    soundboard.stopAll();
    // Before the camera goes, so the end of the show is in the file. Slow storage must not keep the live on air.
    await Promise.race([Promise.all([localRecording.stop(), liveRecording.stop()]), new Promise((resolve) => window.setTimeout(resolve, 3_000))]);
    stopPublishing();
    try {
      const request = fetch("/api/owner/broadcast/end", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(END_REQUEST_TIMEOUT_MS),
      });
      endingRef.current.push(request);
      const response = await request;
      if (!response.ok) {
        setMessage("Camera stopped, but the broadcast could not be ended. Check the Control Room.");
        return;
      }
      setBroadcastRefresh((value) => value + 1);
      setMessage("Broadcast ended.");
    } catch {
      setMessage("Camera stopped, but the broadcast could not be ended. Check the Control Room.");
    }
  }, [clearQuickCountdown, liveRecording.stop, localRecording.stop, soundboard.stopAll, stopPublishing]);

  // One polling loop for the whole publishing session. It must not restart on the starting -> live status
  // change, or two loops briefly process the same signals and answer one offer with another peer.
  useEffect(() => {
    if (!signalingActive) return;
    let cancelled = false;
    let inFlight: { startedAt: number; controller: AbortController } | null = null;
    const pending = new Map<string, Promise<void>>();
    let lastAnswerAt = Date.now();

    async function pollSignals() {
      if (cancelled) return;
      // By now the server has ended this broadcast, and nobody has checked who may watch since.
      if (Date.now() - lastAnswerAt > PUBLISHER_LEASE_MS) for (const viewerId of [...peersRef.current.keys()]) closePeer(viewerId, "server-unreachable");
      if (inFlight) {
        // One look at a time, but one that hangs must not stop the page from ever answering another viewer.
        if (Date.now() - inFlight.startedAt < SIGNAL_POLL_TIMEOUT_MS) return;
        inFlight.controller.abort();
      }
      const request = { startedAt: Date.now(), controller: new AbortController() };
      inFlight = request;
      try {
        const cursor = signalCursorRef.current;
        const response = await fetch(
          `/api/live/signaling?channel=${encodeURIComponent(liveChannel)}&targetId=${encodeURIComponent(publisherIdRef.current)}&sessionId=${encodeURIComponent(sessionId)}&after=${cursor.after()}`,
          { credentials: "include", cache: "no-store", signal: request.controller.signal },
        );
        if (lastPollStatusRef.current !== response.status) {
          lastPollStatusRef.current = response.status;
          log("signal-poll-status", { status: response.status });
        }
        if (response.ok) {
          const data = (await response.json()) as { signals?: StoredCameraSignal[]; revokedViewerIds?: string[]; openViewerIds?: string[] };
          if (cancelled) return;
          lastAnswerAt = Date.now();
          siteAnsweredAtRef.current = performance.now();
          for (const viewerId of data.revokedViewerIds ?? []) closePeer(viewerId, "society-access-revoked");
          if (data.openViewerIds) for (const viewerId of [...peersRef.current.keys()]) if (!data.openViewerIds.includes(viewerId)) closePeer(viewerId, "not-allowed-by-server");
          // Accept the whole batch first so the stale viewer-ready check compares against the newest signal.
          const fresh = (data.signals ?? []).filter((signal) => cursor.accept(signal));
          for (const signal of fresh) {
            if (cancelled) break;
            const viewerId = signalViewer(signal.payload);
            const handled: Promise<void> = (pending.get(viewerId) ?? Promise.resolve())
              .then(() => handleSignal(signal.payload, signal.created))
              .catch(() => undefined)
              .then(() => { if (pending.get(viewerId) === handled) pending.delete(viewerId); });
            pending.set(viewerId, handled);
          }
        }
      } catch {
        // A transient signaling read failure must not tear down an already-local camera preview.
      }
      if (inFlight === request) inFlight = null;
    }

    // Browsers hold back a background tab's own timers, by a minute or more on a busy computer. Viewers then asked for
    // the camera and got no answer while the live still showed as on. A worker's timer keeps time there.
    const tick = () => void pollSignals();
    let worker: Worker | null = null;
    let timer: number | null = null;
    const startPageTimer = () => { if (timer === null && !cancelled) timer = window.setInterval(tick, SIGNAL_POLL_MS); };
    try {
      worker = new Worker("/publisher-heartbeat-worker.js");
      worker.onmessage = tick;
      worker.onerror = () => { worker?.terminate(); worker = null; startPageTimer(); };
      worker.postMessage(SIGNAL_POLL_MS);
    } catch {
      worker = null;
      startPageTimer();
    }
    tick();
    return () => {
      cancelled = true;
      worker?.terminate();
      worker = null;
      if (timer !== null) window.clearInterval(timer);
      inFlight?.controller.abort();
    };
  }, [closePeer, handleSignal, liveChannel, log, sessionId, signalingActive]);

  // iOS pauses camera capture in background tabs; record it so a frozen feed can be explained.
  useEffect(() => {
    if (!signalingActive) return;
    const onVisibility = () => log("page-visibility", { state: document.visibilityState });
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [log, signalingActive]);

  const startPublishing = useCallback(async () => {
    if (publishingActiveRef.current) return;
    setStatus("starting");
    setMessage("Requesting camera and microphone...");
    publishingActiveRef.current = true;
    facingModeRef.current = "user";
    setFacingMode("user");
    setMuted(false);

    try {
      const [stream, iceServers] = await Promise.all([requestCameraStream("user"), loadIceServers(sessionId)]);
      log("ice-servers", describeIceServers(iceServers));
      if (!publishingActiveRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraRef.current = stream;
      const captureSettings = stream.getVideoTracks()[0]?.getSettings();
      log("capture-settings", {
        width: captureSettings?.width ?? null,
        height: captureSettings?.height ?? null,
        frameRate: captureSettings?.frameRate ?? null,
        facingMode: captureSettings?.facingMode ?? null,
      });
      for (const track of stream.getTracks()) {
        log("local-track", { kind: track.kind, readyState: track.readyState, muted: track.muted });
        for (const event of ["mute", "unmute", "ended"] as const) {
          track.addEventListener(event, () => log(`local-track-${event}`, { kind: track.kind }));
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }

      // Nothing is published until the background is up. One that fails leaves the placeholder on air, never the room.
      setMessage("Preparing your camera…");
      await background.open();
      if (!publishingActiveRef.current || cameraRef.current !== stream) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (!streamRef.current) {
        if (background.isPublishing()) throw new Error("The virtual background could not be put on air.");
        await publishVideoTrack(null);
      }

      sendSignal({ type: "publisher-online", publisherId: publisherIdRef.current });
      log("publisher-online");
      void activatePublisherSession().catch((error) => {
        stopPublishing();
        setStatus("error");
        if (error instanceof Error && (error as Error & { reason?: string }).reason === "PUBLISHER_SESSION_NOT_ACTIVE") {
          setMessage("This camera session expired or was replaced. Press Start camera to begin a new one.");
          return;
        }
        setMessage(error instanceof Error ? error.message : "Publisher session could not connect.");
      });
      if ("BroadcastChannel" in window) {
        const bc = new BroadcastChannel(browserChannel);
        bc.onmessage = (event: MessageEvent<DirectCameraSignal>) => {
          void handleSignal(event.data);
        };
        browserChannelRef.current = bc;
        bc.postMessage({
          type: "publisher-online",
          publisherId: publisherIdRef.current,
        } satisfies DirectCameraSignal);
      }

    } catch (error) {
      console.error("[owner-camera]", error);
      log("publisher-start-failed", { error: error instanceof Error ? error.name : "unknown" });
      stopPublishing();
      setStatus("error");
      setMessage(captureErrorMessage(error));
    }
  }, [activatePublisherSession, background.isPublishing, background.open, browserChannel, handleSignal, log, publishVideoTrack, sendSignal, sessionId, stopPublishing]);

  /** The Start button. After a broadcast has ended, the page first gets a new camera session, then starts with it. */
  const startCamera = useCallback(async () => {
    if (publishingActiveRef.current || startOnNewSessionRef.current) return;
    if (!sessionClearedRef.current) return startPublishing();
    startOnNewSessionRef.current = true;
    setRenewing(true);
    setMessage("Getting a new camera session…");
    try {
      await Promise.allSettled(endingRef.current.splice(0));
      await onRenewSession();
    } catch (error) {
      startOnNewSessionRef.current = false;
      if (!mountedRef.current) return;
      setRenewing(false);
      setStatus("error");
      setMessage(errorName(error) === "TimeoutError" ? "The site did not answer, so the camera could not start. Check your connection and try again." : error instanceof Error ? error.message : "A new camera session could not be started. Try again.");
    }
  }, [onRenewSession, startPublishing]);

  const startPublishingRef = useRef(startPublishing);
  useEffect(() => { startPublishingRef.current = startPublishing; }, [startPublishing]);
  useEffect(() => {
    if (!startOnNewSessionRef.current) return;
    startOnNewSessionRef.current = false;
    // Nothing of the last session belongs to this one: another channel, other viewers, other messages.
    sessionClearedRef.current = false;
    publisherIdRef.current = createDirectCameraClientId("owner-publisher");
    signalCursorRef.current = createSignalCursor();
    lastPollStatusRef.current = null;
    setRenewing(false);
    void startPublishingRef.current();
  }, [sessionId]);

  useEffect(() => {
    mountedRef.current = true;
    if (unmountCleanupTimerRef.current) {
      clearTimeout(unmountCleanupTimerRef.current);
      unmountCleanupTimerRef.current = null;
    }

    return () => {
      mountedRef.current = false;
      unmountCleanupTimerRef.current = setTimeout(() => {
        unmountCleanupTimerRef.current = null;
        if (!mountedRef.current) stopPublishing();
      }, 250);
    };
  }, [stopPublishing]);

  const displayedViewerCount = hostFeed.viewerCount ?? viewerCount;
  const receivedGifts = hostFeed.totals.gifts || hostFeed.gifts.length;
  const receivedCoins = hostFeed.totals.coins || hostFeed.gifts.reduce((total, gift) => total + gift.coinsTotal, 0);
  const broadcastIsLive = broadcastLive || quickLive;
  const viewersWaiting = status === "live" && broadcastIsLive && viewerCount === 0 && (hostFeed.viewerCount ?? 0) > 0;
  useEffect(() => {
    if (status !== "live") return;
    const waitingSince = performance.now();
    const look = () => {
      setSinceSiteMs(performance.now() - siteAnsweredAtRef.current);
      setWaitingMs(viewersWaiting ? performance.now() - waitingSince : 0);
    };
    look();
    const timer = window.setInterval(look, 1_000);
    return () => window.clearInterval(timer);
  }, [status, viewersWaiting]);
  const connection = signalingActive
    ? hostConnection({ publishing: status === "live", onAir: broadcastIsLive, sinceSiteMs, watching: hostFeed.viewerCount, receiving: viewerCount, waitingMs })
    : null;
  useEffect(() => {
    if (!shareMessage) return;
    const timer = window.setTimeout(() => setShareMessage(""), 4000);
    return () => window.clearTimeout(timer);
  }, [shareMessage]);
  const [guestPanelOpen, setGuestPanelOpen] = useState(false);
  const [soundPanelOpen, setSoundPanelOpen] = useState(false);
  const guestRoster = useGuestRoster(status === "live" && broadcastIsLive);
  const guests = guestRoster.participants.filter((person) => person.status === "connected" && person.mediaChannel);
  const waitingGuests = guestRoster.participants.filter((person) => person.status === "requested").length;
  const sendHostChat = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = hostComposer.trim();
    if (!body || hostChatBusy || !broadcastIsLive) return;
    setHostChatBusy(true);
    setHostChatMessage("");
    try {
      const response = await fetch("/api/live/chat", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!response.ok) throw new Error(`Chat message was not sent (${response.status}).`);
      setHostComposer("");
      setHostChatMessage("Message sent.");
    } catch (error) {
      setHostChatMessage(error instanceof Error ? error.message : "Chat message was not sent.");
    } finally {
      setHostChatBusy(false);
    }
  }, [broadcastIsLive, hostChatBusy, hostComposer]);

  return (
    <main className={`${streamerStyles.pov} ${publisherStyles.publisherRoot}`}>
      {quickAsking ? <QuickGoLiveDialog onConfirm={beginQuickGoLive} onCancel={closeQuickQuestion} /> : null}
      <div className="relative min-h-dvh overflow-hidden bg-black">
        <div className={`${publisherStyles.picture} ${upright ? publisherStyles.pictureUpright : ""}`}>
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-contain"
          onResize={(event) => setUpright(event.currentTarget.videoHeight > event.currentTarget.videoWidth)}
          style={{
            filter: "saturate(1.18) contrast(1.04) brightness(1.02)",
          }}
          autoPlay
          muted
          playsInline
        />
        {/* The compositor owns preview mirroring for the segmented person only. Keeping this canvas untransformed
            leaves the studio background and the outgoing picture in their normal orientation. */}
        <canvas
          ref={previewCanvasRef}
          className="absolute inset-0 h-full w-full object-contain"
          style={{ filter: "saturate(1.18) contrast(1.04) brightness(1.02)", visibility: background.state === "on" ? "visible" : "hidden" }}
          aria-hidden="true"
        />
        {status === "live" && !broadcastIsLive && background.state === "on" && background.settings.guide && usesPicture(background.settings.mode) ? <AlignmentGuide upright={(videoRef.current?.videoHeight ?? 0) > (videoRef.current?.videoWidth ?? 0)} guideOffset={background.settings.guideOffset} guideScale={background.settings.guideScale} /> : null}
        </div>
        <div className={streamerStyles.videoShade} aria-hidden="true" />

        <header className={streamerStyles.topBar}>
          <div className={`${streamerStyles.statusGroup} ${publisherStyles.statusRow}`}>
            <span className={`${streamerStyles.liveBadge} ${connection?.badge === "NO VIDEO OUT" ? publisherStyles.noVideoBadge : broadcastIsLive ? "" : streamerStyles.offlineBadge}`}><i />{connection?.badge ?? (broadcastIsLive ? "LIVE" : "OFFLINE")}</span>
            {status !== "idle" ? <span className="rounded-full bg-black/55 px-2.5 py-1 font-mono text-xs text-white/85">{formatElapsed(elapsedSeconds)}</span> : null}
            <div className={publisherStyles.quickControls} aria-label="Quick broadcast controls">
              <span className={`${publisherStyles.quickStatus} ${broadcastIsLive ? publisherStyles.quickStatusLive : publisherStyles.quickStatusOffline}`}>
                <span aria-hidden="true" />{broadcastIsLive ? "LIVE" : "OFFLINE"}
              </span>
              {quickCountdown !== null ? (
                <div className={publisherStyles.quickCountdown} aria-live="assertive">
                  <strong>{quickCountdown}</strong>
                  <button className={publisherStyles.quickCancel} type="button" onClick={cancelQuickGoLive} aria-label="Cancel Quick Go Live countdown"><X size={13} aria-hidden="true" /> Cancel</button>
                </div>
              ) : (
                <button className={publisherStyles.quickButton} type="button" onClick={askQuickGoLive} disabled={quickBusy || broadcastIsLive} aria-label="Quick Go Live from the connected browser camera">
                  <Radio size={14} aria-hidden="true" />{quickBusy ? "Starting…" : "Quick Go Live"}
                </button>
              )}
              {quickMessage ? <span className={publisherStyles.quickMessage} role="status">{quickMessage}</span> : null}
            </div>
            <div className={publisherStyles.statusBelow}>
            {connection ? <span className={`rounded-full bg-black/55 px-2.5 py-1 text-xs ${connection.level === "trouble" ? "text-amber-200" : "text-white/85"}`} role="status">{connection.text}</span> : null}
            {relayText || relayStopped ? <span className={`rounded-full bg-black/55 px-2.5 py-1 text-xs ${relayStopped || relayErrors ? "text-amber-200" : "text-white/85"}`} role="status">{relayText || "Not sending to other platforms"}{relayStopped ? <button className="ml-2 min-h-6 font-bold underline" type="button" onClick={() => void relay.retry()}>Try again</button> : null}</span> : null}
            <button className={streamerStyles.supportSummary} type="button" onClick={() => setGiftDrawerOpen((current) => !current)} aria-expanded={giftDrawerOpen} aria-controls="publisher-gift-drawer" aria-label={`${receivedGifts} gifts and ${receivedCoins} coins received. ${giftDrawerOpen ? "Close" : "Show"} gifts received.`}><Gift size={15} aria-hidden="true" /><span><b>CREATOR VIEW</b><strong>{receivedGifts.toLocaleString()} gifts · {receivedCoins.toLocaleString()} coins</strong></span></button>
            {background.finder ? <span className={`rounded-full bg-black/55 px-2.5 py-1 font-mono text-xs ${background.finder === "best" ? "text-emerald-300" : background.finder === "loading" ? "text-white/85" : "text-amber-200"}`} role="status">Cutout: {FINDER_TEXT[background.finder].short}</span> : null}
            </div>
          </div>
          <div className={streamerStyles.topActions}><Link href="/owner/control" target="_blank" rel="noopener" className={`${streamerStyles.exitButton} ${publisherStyles.controlRoomLink}`} aria-label="Control Room"><SlidersHorizontal size={18} aria-hidden="true" /><span>Control Room</span></Link></div>
        </header>

        {signalingActive ? <GiftAnimationLayer gifts={hostFeed.gifts} reactions={hostFeed.reactions} ready={hostFeed.available} /> : null}

        {guests.length ? (
          <section className={publisherStyles.stageGuests} aria-label="Guests on stage" ref={guestStageRef}>
            {guests.map((guest) => <StageTile key={guest.id} label={guest.displayName} channel={guest.mediaChannel!} className={publisherStyles.stageGuest} />)}
          </section>
        ) : null}

        <div className={publisherStyles.publisherInfoRail}>
          <div className={`${publisherStyles.viewersCard} rounded-xl border border-white/15 bg-black/60 px-3 py-2 backdrop-blur`}>
            <p className="font-ui text-[0.55rem] font-bold uppercase tracking-[0.14em] text-white/55">Viewers</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-white">{displayedViewerCount}</p>
          </div>
          {quality ? (
            <div className="rounded-xl border border-white/15 bg-black/60 px-3 py-2 text-right backdrop-blur">
              <p className={`font-ui text-[0.55rem] font-bold uppercase tracking-[0.14em] ${quality.level === "good" ? "text-emerald-300" : quality.level === "fair" ? "text-amber-200" : "text-red-300"}`}>
                Connection {quality.level}
              </p>
              <p className="mt-1 font-mono text-[0.65rem] text-white/80">
                {quality.uploadKbps} kbps · {quality.fps ?? "–"} fps
              </p>
              <p className="font-mono text-[0.6rem] text-white/55">
                {quality.width ?? "–"}×{quality.height ?? "–"} · loss {quality.lossPercent ?? "–"}%
              </p>
              {quality.rttMs !== null ? <p className="font-mono text-[0.6rem] text-white/55">RTT {quality.rttMs} ms</p> : null}
            </div>
          ) : null}
        </div>

        <div className={publisherStyles.publisherCameraRail}>
          <button
            type="button"
            onClick={() => void flipCamera()}
            disabled={!streamRef.current || status !== "live"}
            aria-label="Flip camera"
            className="flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-black/60 text-xl text-white backdrop-blur disabled:opacity-40"
          >
            ↻
          </button>
          <button
            type="button"
            onClick={toggleMute}
            disabled={!streamRef.current || status !== "live"}
            aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            className={`flex h-12 w-12 items-center justify-center rounded-full border text-xs font-bold backdrop-blur disabled:opacity-40 ${muted ? "border-red-300/70 bg-red-500/50 text-white" : "border-white/25 bg-black/60 text-white"}`}
          >
            {muted ? "Unmute" : "Mute"}
          </button>
          <button
            type="button"
            onClick={() => { setGuestPanelOpen(false); setSoundPanelOpen(false); setBackgroundPanelOpen((current) => !current); }}
            aria-label="Virtual background"
            aria-expanded={backgroundPanelOpen}
            aria-controls="virtual-background-panel"
            className={`flex h-12 w-12 items-center justify-center rounded-full border backdrop-blur ${background.settings.mode === "off" ? "border-white/25 bg-black/60 text-white" : "border-citron bg-black/60 text-citron"}`}
          >
            <Wallpaper size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => { setBackgroundPanelOpen(false); setSoundPanelOpen(false); setGuestPanelOpen((current) => !current); }}
            aria-label={waitingGuests ? `Guests: ${waitingGuests} asking to join` : "Guests"}
            aria-expanded={guestPanelOpen}
            aria-controls="guest-panel"
            className={`relative flex h-12 w-12 items-center justify-center rounded-full border backdrop-blur ${waitingGuests ? "border-citron bg-black/60 text-citron" : "border-white/25 bg-black/60 text-white"}`}
          >
            <Users size={20} aria-hidden="true" />
            {waitingGuests ? <span className={publisherStyles.waitingCount} aria-hidden="true">{waitingGuests}</span> : null}
          </button>
          <button
            type="button"
            onClick={() => { setBackgroundPanelOpen(false); setGuestPanelOpen(false); if (!soundPanelOpen) soundboard.prepare(); setSoundPanelOpen(!soundPanelOpen); }}
            aria-label={soundboard.active.length ? "Sounds: playing" : "Sounds"}
            aria-expanded={soundPanelOpen}
            aria-controls="soundboard-panel"
            className={`flex h-12 w-12 items-center justify-center rounded-full border backdrop-blur ${soundboard.active.length ? "border-citron bg-black/60 text-citron" : "border-white/25 bg-black/60 text-white"}`}
          >
            <Music size={20} aria-hidden="true" />
          </button>
          <LiveShareButton variant="rail" className={publisherStyles.shareLive} disabled={!broadcastIsLive} onStatus={setShareMessage} />
          {shareMessage ? <span className={publisherStyles.shareStatus} role="status">{shareMessage}</span> : null}
        </div>

        {guestPanelOpen ? <GuestPanel roster={guestRoster} live={status === "live" && broadcastIsLive} onClose={() => setGuestPanelOpen(false)} /> : null}

        {soundPanelOpen ? <SoundboardPanel id="soundboard-panel" soundboard={soundboard} ready={status === "live"} onClose={() => setSoundPanelOpen(false)} /> : null}

        {backgroundPanelOpen ? (
          <>
            <VirtualBackgroundPanel
              id="virtual-background-panel"
              settings={background.settings}
              state={background.state}
              finder={background.finder}
              notice={background.notice}
              hasCustomImage={background.customImage !== null}
              onAir={broadcastIsLive}
              onChange={background.update}
              onChooseImage={background.chooseImage}
              onRetry={background.retry}
              showAudience={false}
              onClose={() => setBackgroundPanelOpen(false)}
            />
            <SocietyLiveGateSelector />
          </>
        ) : background.state === "failed" && background.notice ? (
          <p className={publisherStyles.backgroundNotice} role="alert">{background.notice}<button type="button" onClick={background.retry}>Try again</button><button type="button" onClick={() => background.update({ mode: "off" })}>Turn it off and show my room</button></p>
        ) : null}

        <section className={publisherStyles.publisherBottom}>
          <LiveChatOverlay
            className={publisherStyles.publisherChat}
            limit={12}
            lines={hostFeed.items.map((item) => ({ id: item.id, author: item.author, text: item.text, kind: item.kind }))}
            pinned={hostFeed.pinned ? { id: `chat-${hostFeed.pinned.id}`, author: hostFeed.pinned.author, text: hostFeed.pinned.body } : null}
            composer={{ value: hostComposer, onChange: setHostComposer, onSubmit: sendHostChat, placeholder: broadcastIsLive ? "Reply to your audience…" : "Chat is available when live…", label: "Streamer live chat message", disabled: !broadcastIsLive || hostChatBusy, sending: hostChatBusy }}
            notice={hostFeed.error || hostChatMessage ? <>
              {hostFeed.error ? <div className={publisherStyles.feedError} role="status">Live chat is behind: {hostFeed.error}</div> : null}
              {hostChatMessage ? <span className={publisherStyles.hostChatMessage} role="status">{hostChatMessage}</span> : null}
            </> : null}
          />

          {/* Start camera: bright and pressable until tapped; muted and disabled while the camera starts. Once it runs,
              the panel goes away. */}
          {status === "idle" || status === "error" || status === "starting" ? (
            <div className="rounded-xl border border-white/15 bg-black/70 p-4 backdrop-blur">
              <p aria-live="polite" className={`font-body text-sm ${status === "starting" ? "text-amber-100" : "text-white/85"}`}>{message}</p>
              <button
                type="button"
                onClick={() => void startCamera()}
                disabled={renewing || (status !== "idle" && status !== "error")}
                aria-busy={renewing || status === "starting"}
                className={publisherStyles.startButton}
              >
                {renewing || status === "starting" ? "Starting camera…" : "Start camera"}
              </button>
              {status === "starting" ? null : (
                <p className="mt-3 font-body text-sm text-white/85">
                  Background: {backgroundName(background.settings)}. <Link href="/owner/background" className="text-citron underline underline-offset-4">Change</Link>
                </p>
              )}
            </div>
          ) : null}

          <SoundboardStatus soundboard={soundboard} />

          <div className="flex flex-wrap items-center gap-2">
            {liveRecording.saving ? <span className={publisherStyles.savingLive} role="status"><i aria-hidden="true" />Saving this live</span> : null}
            {/* A live saves itself; Record is for rehearsals off air. */}
            {liveRecording.saving && !localRecording.recording ? null : <button
              type="button"
              onClick={() => {
                const stream = streamRef.current;
                if (stream) localRecording.start(stream);
              }}
              disabled={!streamRef.current || status !== "live" || localRecording.recording || !recordingSupported()}
              className="min-h-11 rounded-full border border-white/25 bg-black/60 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-white backdrop-blur disabled:opacity-40"
            >
              {localRecording.recording ? "Recording…" : "Record"}
            </button>}
            {localRecording.recording ? (
              <button
                type="button"
                onClick={() => void localRecording.stop()}
                className="min-h-11 rounded-full border border-amber-300/60 bg-amber-500/20 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-amber-100"
              >
                Save recording
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void endBroadcast()}
              disabled={status === "idle"}
              className="min-h-11 rounded-full bg-red-500 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-white shadow-lg disabled:opacity-40"
            >
              End broadcast
            </button>
            {status === "live" && !broadcastLive ? (
              <Link
                href="/owner/control"
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center rounded-full border border-white/25 bg-black/60 px-4 font-ui text-[0.62rem] font-bold uppercase tracking-[0.12em] text-white backdrop-blur"
              >
                Go live in Control Room
              </Link>
            ) : null}
          </div>

          {liveRecording.problem ? <p className="rounded-xl bg-red-950/80 px-3 py-2 font-body text-xs text-red-200" role="alert">{liveRecording.problem}</p> : null}
          {localRecording.error ? <p className="rounded-full bg-red-950/80 px-3 py-2 font-body text-xs text-red-200">{localRecording.error}</p> : null}
          {localRecording.files.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {localRecording.files.map((file) => (
                <a
                  key={file.url}
                  href={file.url}
                  download={file.name}
                  onClick={() => localRecording.markSaved(file.url)}
                  className="rounded-full border border-emerald-300/40 bg-emerald-500/15 px-3 py-2 font-ui text-[0.58rem] font-bold uppercase tracking-[0.1em] text-emerald-100"
                >
                  Download {file.name}
                </a>
              ))}
              <button type="button" onClick={localRecording.dismiss} className="rounded-full border border-white/20 px-3 py-2 font-ui text-[0.58rem] font-bold uppercase tracking-[0.1em] text-white/70">Dismiss files</button>
            </div>
          ) : null}
        </section>

        {liveRecording.ended ? <PublishLiveDialog key={liveRecording.ended.id} live={liveRecording.ended} onClose={liveRecording.dismiss} /> : null}
        {giftDrawerOpen ? <LiveGiftDrawer id="publisher-gift-drawer" onClose={closeGiftDrawer} supporters={hostFeed.supporters} gifts={hostFeed.gifts} totals={{ coins: receivedCoins, gifts: receivedGifts }} /> : null}
      </div>
    </main>
  );
}
