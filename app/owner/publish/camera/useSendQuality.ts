"use client";

import { useEffect, useRef, useState } from "react";

/* Live quality numbers for the host, read from WebRTC getStats() every 2 seconds across every connected viewer:
   what resolution and frame rate is being sent, the bitrate per viewer, total upload, packet loss and round trip
   (from the viewers' own reports back), and what is holding the encoder back, if anything. */

export type SendQuality = {
  viewers: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  perViewerKbps: number | null;
  uploadKbps: number;
  lossPercent: number | null;
  rttMs: number | null;
  limitation: string | null;
  level: "good" | "fair" | "poor";
};

type PeerSample = { at: number; bytes: number; videoBytes: number; videoPackets: number; lost: number };

const SAMPLE_MS = 2_000;

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function levelFor(quality: Omit<SendQuality, "level">): SendQuality["level"] {
  const loss = quality.lossPercent ?? 0;
  const fps = quality.fps ?? 30;
  if (loss > 5 || fps < 15 || (quality.rttMs ?? 0) > 600) return "poor";
  if (loss > 2 || fps < 24 || (quality.rttMs ?? 0) > 300 || (quality.limitation && quality.limitation !== "none")) return "fair";
  return "good";
}

/** `getPeers` returns the connected viewer peers by viewer id; called on every sample. */
export function useSendQuality(getPeers: () => Array<[string, RTCPeerConnection]>, active: boolean): SendQuality | null {
  const [quality, setQuality] = useState<SendQuality | null>(null);
  const samplesRef = useRef(new Map<string, PeerSample>());
  const getPeersRef = useRef(getPeers);
  useEffect(() => { getPeersRef.current = getPeers; }, [getPeers]);

  useEffect(() => {
    if (!active) {
      samplesRef.current.clear();
      setQuality(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function sample() {
      const peers = getPeersRef.current();
      const seen = new Set<string>();
      let uploadBps = 0;
      const videoBps: number[] = [];
      const losses: number[] = [];
      const rtts: number[] = [];
      let width: number | null = null;
      let height: number | null = null;
      let fps: number | null = null;
      let limitation: string | null = null;

      for (const [viewerId, peer] of peers) {
        seen.add(viewerId);
        let report: RTCStatsReport;
        try {
          report = await peer.getStats();
        } catch {
          continue;
        }
        let bytes = 0;
        let videoBytes = 0;
        let videoPackets = 0;
        let lost = 0;
        let fractionLost: number | null = null;
        report.forEach((stat: Record<string, unknown> & { type: string }) => {
          if (stat.type === "outbound-rtp") {
            bytes += num(stat.bytesSent) ?? 0;
            if (stat.kind === "video") {
              videoBytes += num(stat.bytesSent) ?? 0;
              videoPackets += num(stat.packetsSent) ?? 0;
              width = Math.max(width ?? 0, num(stat.frameWidth) ?? 0) || width;
              height = Math.max(height ?? 0, num(stat.frameHeight) ?? 0) || height;
              const frames = num(stat.framesPerSecond);
              if (frames !== null) fps = fps === null ? frames : Math.min(fps, frames);
              const reason = typeof stat.qualityLimitationReason === "string" ? stat.qualityLimitationReason : null;
              if (reason && reason !== "none") limitation = reason;
              else if (!limitation && reason) limitation = reason;
            }
          } else if (stat.type === "remote-inbound-rtp" && stat.kind === "video") {
            lost += num(stat.packetsLost) ?? 0;
            const fraction = num(stat.fractionLost);
            if (fraction !== null) fractionLost = fraction;
            const rtt = num(stat.roundTripTime);
            if (rtt !== null) rtts.push(rtt * 1000);
          }
        });

        const now = performance.now();
        const previous = samplesRef.current.get(viewerId);
        samplesRef.current.set(viewerId, { at: now, bytes, videoBytes, videoPackets, lost });
        if (!previous || now <= previous.at) continue;
        const seconds = (now - previous.at) / 1000;
        uploadBps += Math.max(0, bytes - previous.bytes) * 8 / seconds;
        videoBps.push(Math.max(0, videoBytes - previous.videoBytes) * 8 / seconds);
        const sent = videoPackets - previous.videoPackets;
        const lostNow = Math.max(0, lost - previous.lost);
        if (sent + lostNow > 0) losses.push((lostNow / (sent + lostNow)) * 100);
        else if (fractionLost !== null) losses.push(fractionLost * 100);
      }
      for (const key of Array.from(samplesRef.current.keys())) if (!seen.has(key)) samplesRef.current.delete(key);

      if (cancelled) return;
      if (peers.length === 0) {
        setQuality(null);
      } else {
        const base = {
          viewers: peers.length,
          width,
          height,
          fps: fps === null ? null : Math.round(fps),
          perViewerKbps: videoBps.length ? Math.round(videoBps.reduce((sum, value) => sum + value, 0) / videoBps.length / 1000) : null,
          uploadKbps: Math.round(uploadBps / 1000),
          lossPercent: losses.length ? Math.round(Math.max(...losses) * 10) / 10 : null,
          rttMs: rtts.length ? Math.round(Math.max(...rtts)) : null,
          limitation,
        };
        setQuality({ ...base, level: levelFor(base) });
      }
    }

    async function loop() {
      if (cancelled) return;
      await sample().catch(() => undefined);
      if (!cancelled) timer = setTimeout(() => void loop(), SAMPLE_MS);
    }
    void loop();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active]);

  return quality;
}
