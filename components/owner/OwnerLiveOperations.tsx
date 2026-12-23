"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAX_LIVE_GUESTS, type LiveChatSettings, type LiveParticipant } from "@/lib/live/types";

type GuestState = {
  session: { id: string; title: string; status: string } | null;
  participants: LiveParticipant[];
};

type GuestInvite = {
  token: string;
  expiresAt: string;
};

type ChatMessage = {
  id: number;
  author: string;
  body: string;
  hidden?: boolean;
  blocked?: boolean;
  authorBlocked?: boolean;
};

type RestreamChannel = {
  id: number;
  platformId: number | null;
  platform: string;
  name: string;
  url: string | null;
  active: boolean;
  title: string | null;
  description: string | null;
  metadataStatus: "available" | "unavailable" | "not-requested";
  metadataError: string | null;
  deliveryStatus: "disabled" | "unknown" | "connecting" | "connected" | "disconnected";
  deliveryDetail: string | null;
  deliveryUpdatedAt: string | null;
};

type RestreamState = {
  configured?: boolean;
  channels?: RestreamChannel[];
  health?: {
    status: "not-configured" | "authorization-required" | "connected" | "unavailable";
    providerReachable: boolean;
    checkedAt: string;
    latencyMs: number | null;
    channelCount: number | null;
    message: string;
  };
  message?: string;
  error?: string;
};

type OperationState = "idle" | "loading" | "saving" | "error";

const panelClass = "rounded-lg border border-white/10 bg-white/[0.035] p-4";
const buttonClass = "min-h-11 rounded-full border border-white/15 px-4 font-ui text-[0.64rem] font-bold uppercase tracking-[0.12em] text-white transition hover:border-[#00a8ff]/60 hover:bg-[#00a8ff]/10 disabled:cursor-not-allowed disabled:opacity-45";

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function platformMatches(channel: RestreamChannel, expected: string) {
  return channel.platform.toLowerCase().replace(/[^a-z]/g, "").includes(expected);
}

function deliveryLabel(channel: RestreamChannel) {
  if (channel.deliveryStatus === "disabled") return "disabled";
  if (channel.deliveryStatus === "unknown") return "status unknown";
  if (channel.deliveryStatus === "connected") return "streaming";
  if (channel.deliveryStatus === "connecting") return "connecting";
  return "delivery failed";
}

function healthLabel(status: "not-configured" | "authorization-required" | "connected" | "unavailable" | undefined) {
  if (status === "connected") return "connected";
  if (status === "authorization-required") return "authorization required";
  if (status === "unavailable") return "unavailable";
  return "not configured";
}

function platformLabel(connected: boolean, status: "not-configured" | "authorization-required" | "connected" | "unavailable" | undefined) {
  if (connected) return "connected";
  if (status === "authorization-required") return "authorization required";
  if (status === "unavailable") return "unavailable";
  if (status === "not-configured") return "not configured";
  return "not connected";
}

function participantTone(status: LiveParticipant["status"]) {
  if (status === "connected") return "text-emerald-300";
  if (status === "admitted") return "text-[#00a8ff]";
  if (status === "requested") return "text-amber-300";
  if (status === "removed" || status === "declined") return "text-red-300";
  return "text-white/50";
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json().catch(() => ({}))) as T;
}

export default function OwnerLiveOperations() {
  const [guestState, setGuestState] = useState<GuestState | null>(null);
  const [guestLoadState, setGuestLoadState] = useState<OperationState>("loading");
  const [guestMessage, setGuestMessage] = useState<string | null>(null);
  const [invite, setInvite] = useState<GuestInvite | null>(null);
  const [invitePending, setInvitePending] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatSettings, setChatSettings] = useState<LiveChatSettings | null>(null);
  const [blockedKeywords, setBlockedKeywords] = useState("");
  const [chatLoadState, setChatLoadState] = useState<OperationState>("loading");
  const [chatMessage, setChatMessage] = useState<string | null>(null);
  const [chatPending, setChatPending] = useState(false);

  const [restream, setRestream] = useState<RestreamState | null>(null);
  const [restreamLoadState, setRestreamLoadState] = useState<OperationState>("loading");
  const [restreamMessage, setRestreamMessage] = useState<string | null>(null);
  const [restreamPending, setRestreamPending] = useState<number | null>(null);
  const [metadataDrafts, setMetadataDrafts] = useState<Record<number, string>>({});
  const [metadataPending, setMetadataPending] = useState<number | null>(null);
  const guestInFlightRef = useRef(false);
  const chatInFlightRef = useRef(false);

  const loadGuests = useCallback(async (silent = false) => {
    if (guestInFlightRef.current) return;
    guestInFlightRef.current = true;
    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
    if (!silent) setGuestLoadState("loading");
    try {
      const response = await fetch("/api/owner/live/guests", { credentials: "include", cache: "no-store", signal: controller.signal });
      const data = await readJson<GuestState & { error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Guest controls are unavailable.");
      setGuestState({ session: data.session ?? null, participants: data.participants ?? [] });
      setGuestMessage(null);
      setGuestLoadState("idle");
    } catch (error) {
      setGuestLoadState("error");
      if (!silent) setGuestMessage(error instanceof Error ? error.message : "Guest controls are unavailable.");
    } finally {
      window.clearTimeout(abortTimer);
      guestInFlightRef.current = false;
    }
  }, []);

  const loadChat = useCallback(async (silent = false) => {
    if (chatInFlightRef.current) return;
    chatInFlightRef.current = true;
    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 5_000);
    if (!silent) setChatLoadState("loading");
    try {
      const [response, sessionResponse] = await Promise.all([
        fetch("/api/owner/chat", { credentials: "include", cache: "no-store", signal: controller.signal }),
        fetch("/api/live/session", { cache: "no-store", signal: controller.signal }),
      ]);
      const data = await readJson<{ messages?: ChatMessage[]; error?: string }>(response);
      const sessionData = await readJson<{ chat?: LiveChatSettings | null }>(sessionResponse);
      if (!response.ok) throw new Error(data.error || "Moderation state is unavailable.");
      setMessages(data.messages ?? []);
      setChatSettings(sessionData.chat ?? null);
      if (sessionData.chat) setBlockedKeywords(sessionData.chat.blockedKeywords.join(", "));
      setChatLoadState("idle");
      setChatMessage(null);
    } catch (error) {
      setChatLoadState("error");
      if (!silent) setChatMessage(error instanceof Error ? error.message : "Moderation state is unavailable.");
    } finally {
      window.clearTimeout(abortTimer);
      chatInFlightRef.current = false;
    }
  }, []);

  const loadRestream = useCallback(async () => {
    setRestreamLoadState("loading");
    try {
      const response = await fetch("/api/owner/restream", { credentials: "include", cache: "no-store" });
      const data = await readJson<RestreamState>(response);
      if (!response.ok && !data.configured) throw new Error(data.error || data.message || "Restream state is unavailable.");
      setRestream(data);
      setMetadataDrafts((current) => Object.fromEntries((data.channels ?? []).map((channel) => [channel.id, current[channel.id] ?? channel.title ?? ""])));
      setRestreamLoadState("idle");
      setRestreamMessage(data.message ?? data.health?.message ?? null);
    } catch (error) {
      setRestreamLoadState("error");
      setRestreamMessage(error instanceof Error ? error.message : "Restream state is unavailable.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let guestTimer: number | undefined;
    let chatTimer: number | undefined;
    const pollGuests = async () => {
      await loadGuests(true);
      if (!cancelled) guestTimer = window.setTimeout(() => void pollGuests(), 2500);
    };
    const pollChat = async () => {
      await loadChat(true);
      if (!cancelled) chatTimer = window.setTimeout(() => void pollChat(), 5000);
    };
    void loadGuests().finally(() => { if (!cancelled) guestTimer = window.setTimeout(() => void pollGuests(), 2500); });
    void loadChat().finally(() => { if (!cancelled) chatTimer = window.setTimeout(() => void pollChat(), 5000); });
    void loadRestream();
    const restreamInterval = window.setInterval(() => void loadRestream(), 15000);
    return () => {
      cancelled = true;
      if (guestTimer !== undefined) window.clearTimeout(guestTimer);
      if (chatTimer !== undefined) window.clearTimeout(chatTimer);
      window.clearInterval(restreamInterval);
    };
  }, [loadChat, loadGuests, loadRestream]);

  const activeGuests = useMemo(
    () => guestState?.participants.filter((participant) => participant.role === "guest" && ["requested", "admitted", "connected"].includes(participant.status)) ?? [],
    [guestState],
  );
  const onStageCount = activeGuests.filter((guest) => guest.status !== "requested").length;
  const waitingCount = activeGuests.length - onStageCount;
  const stageFull = onStageCount >= MAX_LIVE_GUESTS;

  const createInvite = useCallback(async () => {
    setInvitePending(true);
    setGuestMessage(null);
    try {
      const response = await fetch("/api/owner/live/guests", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ttlSeconds: 30 * 60 }),
      });
      const data = await readJson<GuestInvite & { error?: string }>(response);
      if (!response.ok || !data.token) throw new Error(data.error || "Guest invite could not be created.");
      setInvite({ token: data.token, expiresAt: data.expiresAt });
      setGuestMessage("Guest invite created. Copy the private link before it expires.");
    } catch (error) {
      setGuestMessage(error instanceof Error ? error.message : "Guest invite could not be created.");
    } finally {
      setInvitePending(false);
    }
  }, []);

  const inviteUrl = invite && typeof window !== "undefined"
    ? `${window.location.origin}/live/guest?token=${encodeURIComponent(invite.token)}`
    : "";

  const copyInvite = useCallback(async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setGuestMessage("Guest link copied to the clipboard.");
    } catch {
      setGuestMessage("Copy was blocked by the browser. Select the link and copy it manually.");
    }
  }, [inviteUrl]);

  const guestAction = useCallback(async (participantId: string, action: "admit" | "remove" | "mute", muted?: boolean) => {
    setGuestMessage(null);
    try {
      const response = await fetch(`/api/owner/live/guests/${encodeURIComponent(participantId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(action === "mute" ? { muted: muted === true } : {}) }),
      });
      const data = await readJson<{ participant?: LiveParticipant; error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Guest action failed.");
      setGuestMessage(action === "admit" ? "Guest admitted." : action === "remove" ? "Guest removed." : muted ? "Guest microphone muted." : "Guest microphone unmuted.");
      await loadGuests(true);
    } catch (error) {
      setGuestMessage(error instanceof Error ? error.message : "Guest action failed.");
    }
  }, [loadGuests]);

  const saveChatSettings = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!chatSettings) return;
    setChatPending(true);
    setChatMessage(null);
    const form = new FormData(event.currentTarget);
    const keywords = String(form.get("blockedKeywords") || "").split(/[\n,]/).map((item) => item.trim().toLowerCase()).filter(Boolean);
    try {
      const response = await fetch("/api/owner/chat", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settings",
          enabled: form.get("enabled") === "on",
          readOnly: form.get("readOnly") === "on",
          slowModeSeconds: Math.max(0, Number(form.get("slowModeSeconds") || 0)),
          ...(keywords.length ? { blockedKeywords: keywords } : {}),
        }),
      });
      const data = await readJson<{ settings?: LiveChatSettings; error?: string }>(response);
      if (!response.ok || !data.settings) throw new Error(data.error || "Chat settings could not be saved.");
      setChatSettings(data.settings);
      setBlockedKeywords(data.settings.blockedKeywords.join(", "));
      setChatMessage("Chat settings saved.");
    } catch (error) {
      setChatMessage(error instanceof Error ? error.message : "Chat settings could not be saved.");
    } finally {
      setChatPending(false);
    }
  }, [chatSettings]);

  const moderateMessage = useCallback(async (id: number, hidden: boolean) => {
    setChatPending(true);
    try {
      const response = await fetch("/api/owner/chat", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, hidden }),
      });
      const data = await readJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Message moderation failed.");
      await loadChat(true);
    } catch (error) {
      setChatMessage(error instanceof Error ? error.message : "Message moderation failed.");
    } finally {
      setChatPending(false);
    }
  }, [loadChat]);

  const blockAuthor = useCallback(async (id: number, blocked: boolean) => {
    setChatPending(true);
    try {
      const response = await fetch("/api/owner/chat", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "block", id, blocked }),
      });
      const data = await readJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "User moderation failed.");
      await loadChat(true);
    } catch (error) {
      setChatMessage(error instanceof Error ? error.message : "User moderation failed.");
    } finally {
      setChatPending(false);
    }
  }, [loadChat]);

  const setDestinationActive = useCallback(async (channel: RestreamChannel, active: boolean) => {
    setRestreamPending(channel.id);
    setRestreamMessage(null);
    try {
      const response = await fetch("/api/owner/restream", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId: channel.id, active }),
      });
      const data = await readJson<{ channel?: { id: number; active: boolean }; error?: string }>(response);
      if (!response.ok || !data.channel) throw new Error(data.error || "Restream destination could not be updated.");
      setRestream((current) => current ? { ...current, channels: (current.channels ?? []).map((item) => item.id === channel.id ? { ...item, active: data.channel?.active ?? active } : item) } : current);
      setRestreamMessage(`${channel.platform} destination ${active ? "enabled" : "disabled"}.`);
    } catch (error) {
      setRestreamMessage(error instanceof Error ? error.message : "Restream destination could not be updated.");
    } finally {
      setRestreamPending(null);
    }
  }, []);

  const saveMetadata = useCallback(async (channel: RestreamChannel) => {
    const title = (metadataDrafts[channel.id] ?? "").trim();
    if (!title) {
      setRestreamMessage("A destination title is required.");
      return;
    }
    setMetadataPending(channel.id);
    setRestreamMessage(null);
    try {
      const response = await fetch("/api/owner/restream/metadata", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId: channel.id, title }),
      });
      const data = await readJson<{ metadata?: { title?: string }; error?: string }>(response);
      if (!response.ok || !data.metadata?.title) throw new Error(data.error || "Destination title could not be saved.");
      setRestream((current) => current ? { ...current, channels: (current.channels ?? []).map((item) => item.id === channel.id ? { ...item, title: data.metadata?.title ?? title, metadataStatus: "available", metadataError: null } : item) } : current);
      setMetadataDrafts((current) => ({ ...current, [channel.id]: data.metadata?.title ?? title }));
      setRestreamMessage(`${channel.platform} title saved.`);
    } catch (error) {
      setRestreamMessage(error instanceof Error ? error.message : "Destination title could not be saved.");
    } finally {
      setMetadataPending(null);
    }
  }, [metadataDrafts]);

  const restreamChannels = restream?.channels ?? [];
  const youtubeConnected = restreamChannels.some((channel) => platformMatches(channel, "youtube"));
  const tiktokConnected = restreamChannels.some((channel) => platformMatches(channel, "tiktok"));

  return (
    <section className="rounded-xl border border-white/10 bg-[#030407] p-3 text-white shadow-[0_0_30px_rgba(0,168,255,0.08)] sm:p-5">
      <div className="flex flex-col gap-2 border-b border-white/10 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.22em] text-[#00a8ff]">Live operations</p>
          <h2 className="mt-1 font-headline text-2xl uppercase tracking-[0.06em] sm:text-3xl">Guests / moderation / multistream</h2>
          <p className="mt-2 max-w-3xl font-body text-sm leading-6 text-white/55">These controls read persisted live state and provider responses. A missing provider is shown as unavailable; no connection state is invented in the owner console.</p>
        </div>
        <span className="rounded-full border border-white/15 px-3 py-1 font-ui text-[0.58rem] font-bold uppercase tracking-[0.14em] text-white/55">Owner only</span>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <section className={panelClass} aria-labelledby="guest-controls-heading">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-ui text-[0.58rem] font-bold uppercase tracking-[0.16em] text-white/45">Co-hosting</p>
              <h3 id="guest-controls-heading" className="mt-1 font-headline text-xl uppercase">Guest stage</h3>
            </div>
            <span className={`font-ui text-[0.58rem] font-bold uppercase tracking-[0.12em] ${guestState?.session ? "text-emerald-300" : "text-white/45"}`}>{guestState?.session ? guestState.session.status : "offline"}</span>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={`${buttonClass} border-[#00a8ff]/45 bg-[#00a8ff]/10 text-[#8bd8ff]`} disabled={invitePending} onClick={() => void createInvite()}>{invitePending ? "Creating…" : "Invite guest"}</button>
            <button type="button" className={buttonClass} disabled={!inviteUrl} onClick={() => void copyInvite()}>Copy guest URL</button>
          </div>
          <p className="mt-3 font-body text-sm text-white/70" role="status">{stageFull ? `Stage full: ${MAX_LIVE_GUESTS} of ${MAX_LIVE_GUESTS} guest spots taken. Remove a guest to bring on someone else.` : `${onStageCount} of ${MAX_LIVE_GUESTS} guest spots taken.`}{waitingCount ? ` ${waitingCount} waiting for you to admit them.` : ""}</p>

          {invite ? (
            <div className="mt-3 grid gap-2 rounded-lg border border-[#00a8ff]/25 bg-[#00a8ff]/[0.06] p-3">
              <label className="font-ui text-[0.56rem] font-bold uppercase tracking-[0.12em] text-white/45" htmlFor="guest-invite-url">Private invite · expires {formatDate(invite.expiresAt)}</label>
              <input id="guest-invite-url" readOnly value={inviteUrl} className="min-h-11 w-full rounded border border-white/10 bg-black/40 px-3 font-body text-sm text-white/80 outline-none" onFocus={(event) => event.currentTarget.select()} />
            </div>
          ) : null}

          {guestMessage ? <p className="mt-3 rounded border border-white/10 bg-black/25 px-3 py-2 font-body text-sm text-white/75" role="status">{guestMessage}</p> : null}

          {guestLoadState === "loading" && !guestState ? <p className="mt-4 font-body text-sm text-white/50">Loading guest requests…</p> : null}
          {activeGuests.length ? activeGuests.map((guest) => (
            <div key={guest.id} className="mt-4 rounded-lg border border-white/10 bg-black/25 p-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="font-ui text-sm font-bold uppercase tracking-[0.08em] text-white">{guest.displayName}</p>
                  <p className={`mt-1 font-ui text-[0.58rem] font-bold uppercase tracking-[0.12em] ${participantTone(guest.status)}`}>{guest.status} · requested {formatDate(guest.requestedAt)}</p>
                </div>
                <span className="font-body text-xs text-white/45">{guest.audioMuted ? "Muted" : "Audio open"}</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {guest.status === "requested" ? <button type="button" className={`${buttonClass} border-emerald-400/40 text-emerald-300`} disabled={stageFull} onClick={() => void guestAction(guest.id, "admit")}>Admit</button> : null}
                <button type="button" className={buttonClass} onClick={() => void guestAction(guest.id, "mute", !guest.audioMuted)}>{guest.audioMuted ? "Unmute" : "Mute"}</button>
                <button type="button" className={`${buttonClass} border-red-400/35 text-red-300`} onClick={() => void guestAction(guest.id, "remove")}>{guest.status === "requested" ? "Decline" : "Remove"}</button>
              </div>
            </div>
          )) : (
            <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-4 font-body text-sm text-white/45">No waiting or admitted guest. The host stage remains available for host-only playback.</p>
          )}
        </section>

        <section className={panelClass} aria-labelledby="moderation-heading">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-ui text-[0.58rem] font-bold uppercase tracking-[0.16em] text-white/45">Audience safety</p>
              <h3 id="moderation-heading" className="mt-1 font-headline text-xl uppercase">Moderation</h3>
            </div>
            <span className="font-ui text-[0.58rem] font-bold uppercase tracking-[0.12em] text-white/45">{chatLoadState === "loading" ? "syncing" : chatSettings?.readOnly ? "read only" : "chat open"}</span>
          </div>

          {chatSettings ? (
            <form className="mt-3 grid gap-3" onSubmit={(event) => void saveChatSettings(event)}>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 rounded border border-white/10 bg-black/25 px-3 py-2 font-body text-sm text-white/75"><input type="checkbox" name="enabled" defaultChecked={chatSettings.enabled} /> Chat enabled</label>
                <label className="flex items-center gap-2 rounded border border-white/10 bg-black/25 px-3 py-2 font-body text-sm text-white/75"><input type="checkbox" name="readOnly" defaultChecked={chatSettings.readOnly} /> Read-only mode</label>
              </div>
              <label className="grid gap-1 font-ui text-[0.56rem] font-bold uppercase tracking-[0.12em] text-white/45" htmlFor="slow-mode-seconds">Slow mode seconds<input id="slow-mode-seconds" name="slowModeSeconds" type="number" min="0" max="3600" defaultValue={chatSettings.slowModeSeconds} className="min-h-11 rounded border border-white/10 bg-black/35 px-3 font-body text-base font-normal normal-case tracking-normal text-white outline-none" /></label>
              <label className="grid gap-1 font-ui text-[0.56rem] font-bold uppercase tracking-[0.12em] text-white/45" htmlFor="blocked-keywords">Blocked words<input id="blocked-keywords" name="blockedKeywords" value={blockedKeywords} onChange={(event) => setBlockedKeywords(event.target.value)} placeholder="one word or phrase, comma separated" className="min-h-11 rounded border border-white/10 bg-black/35 px-3 font-body text-base font-normal normal-case tracking-normal text-white outline-none placeholder:text-white/25" /></label>
              <button type="submit" className={`${buttonClass} justify-self-start`} disabled={chatPending}>Save chat settings</button>
            </form>
          ) : <p className="mt-4 font-body text-sm text-white/50">Chat settings are unavailable until an active live session exists.</p>}

          {chatMessage ? <p className="mt-3 rounded border border-white/10 bg-black/25 px-3 py-2 font-body text-sm text-white/75" role="status">{chatMessage}</p> : null}
          <div className="mt-4 grid max-h-72 gap-2 overflow-y-auto pr-1">
            {messages.length ? messages.slice(0, 20).map((message) => (
              <article key={message.id} className={`rounded border px-3 py-2 ${message.hidden ? "border-red-400/20 bg-red-500/[0.05]" : "border-white/10 bg-black/25"}`}>
                <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-ui text-[0.6rem] font-bold uppercase tracking-[0.1em] text-white/65">{message.author}</p><p className={`mt-1 break-words font-body text-sm ${message.hidden ? "text-white/35 line-through" : "text-white/80"}`}>{message.body}</p></div><div className="flex shrink-0 gap-1"><button type="button" className="min-h-9 rounded border border-white/10 px-2 font-ui text-[0.52rem] font-bold uppercase text-white/70" disabled={chatPending} onClick={() => void moderateMessage(message.id, !message.hidden)}>{message.hidden ? "Restore" : "Hide"}</button><button type="button" className="min-h-9 rounded border border-red-400/25 px-2 font-ui text-[0.52rem] font-bold uppercase text-red-300" disabled={chatPending} onClick={() => void blockAuthor(message.id, !message.authorBlocked)}>{message.authorBlocked ? "Unblock" : "Block"}</button></div></div>
              </article>
            )) : <p className="rounded-lg border border-dashed border-white/10 px-3 py-4 font-body text-sm text-white/45">No persisted chat messages to moderate.</p>}
          </div>
        </section>

        <section id="restream-destinations" className={`${panelClass} xl:col-span-2`} aria-labelledby="restream-heading">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-ui text-[0.58rem] font-bold uppercase tracking-[0.16em] text-white/45">Distribution</p>
              <h3 id="restream-heading" className="mt-1 font-headline text-xl uppercase">Restream destinations</h3>
            </div>
            <span className={`font-ui text-[0.58rem] font-bold uppercase tracking-[0.12em] ${restream?.health?.status === "connected" ? "text-emerald-300" : "text-amber-300"}`}>{restreamLoadState === "loading" ? "syncing" : healthLabel(restream?.health?.status)}</span>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            <div className="rounded-lg border border-white/10 bg-black/25 p-3"><p className="font-ui text-[0.56rem] font-bold uppercase tracking-[0.12em] text-white/45">Provider health</p><p className="mt-1 font-ui text-sm font-bold uppercase text-white">{healthLabel(restream?.health?.status)}</p><p className="mt-1 font-body text-xs text-white/45">{restream?.health?.message ?? "Checking provider…"}</p></div>
            <div className="rounded-lg border border-white/10 bg-black/25 p-3"><p className="font-ui text-[0.56rem] font-bold uppercase tracking-[0.12em] text-white/45">YouTube</p><p className={`mt-1 font-ui text-sm font-bold uppercase ${youtubeConnected ? "text-emerald-300" : "text-amber-300"}`}>{platformLabel(youtubeConnected, restream?.health?.status)}</p><p className="mt-1 font-body text-xs text-white/45">Only channels returned by Restream are shown as connected.</p></div>
            <div className="rounded-lg border border-white/10 bg-black/25 p-3"><p className="font-ui text-[0.56rem] font-bold uppercase tracking-[0.12em] text-white/45">TikTok</p><p className={`mt-1 font-ui text-sm font-bold uppercase ${tiktokConnected ? "text-emerald-300" : "text-amber-300"}`}>{platformLabel(tiktokConnected, restream?.health?.status)}</p><p className="mt-1 font-body text-xs text-white/45">Eligibility and approval remain provider-controlled; no channel is assumed.</p></div>
          </div>

          {restreamMessage ? <p className="mt-3 rounded border border-white/10 bg-black/25 px-3 py-2 font-body text-sm text-white/65" role="status">{restreamMessage}</p> : null}
          {restream?.configured && restreamChannels.length ? (
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              {restreamChannels.map((channel) => (
                <article key={channel.id} className="rounded-lg border border-white/10 bg-black/25 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-ui text-[0.62rem] font-bold uppercase tracking-[0.1em] text-white/80">{channel.platform}</p>
                      <p className="mt-1 truncate font-body text-sm text-white/50">{channel.name}</p>
                    </div>
                    <span className={`font-ui text-[0.58rem] font-bold uppercase tracking-[0.12em] ${channel.deliveryStatus === "connected" ? "text-emerald-300" : channel.deliveryStatus === "disconnected" ? "text-red-300" : "text-amber-300"}`}>{deliveryLabel(channel)}</span>
                  </div>
                  <p className="mt-2 font-body text-xs text-white/45">{channel.deliveryDetail ?? "No delivery status reported."}{channel.deliveryUpdatedAt ? ` · ${formatDate(channel.deliveryUpdatedAt)}` : ""}</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                    <input aria-label={`${channel.platform} title`} value={metadataDrafts[channel.id] ?? ""} onChange={(event) => setMetadataDrafts((current) => ({ ...current, [channel.id]: event.target.value }))} placeholder="Destination title" className="min-h-11 rounded border border-white/10 bg-black/35 px-3 font-body text-base text-white outline-none placeholder:text-white/25" />
                    <button type="button" className={buttonClass} disabled={metadataPending === channel.id} onClick={() => void saveMetadata(channel)}>{metadataPending === channel.id ? "Saving…" : "Save title"}</button>
                  </div>
                  {channel.metadataError ? <p className="mt-2 font-body text-xs text-amber-300/80">Metadata unavailable: {channel.metadataError}</p> : null}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button type="button" className={`${buttonClass} ${channel.active ? "border-emerald-400/40 text-emerald-300" : ""}`} disabled={restreamPending === channel.id} onClick={() => void setDestinationActive(channel, !channel.active)}>{restreamPending === channel.id ? "Saving…" : channel.active ? "Disable destination" : "Enable destination"}</button>
                    {channel.url ? <a href={channel.url} target="_blank" rel="noreferrer" className={`${buttonClass} inline-flex items-center`}>Open channel</a> : null}
                  </div>
                </article>
              ))}
            </div>
          ) : <p className="mt-4 rounded-lg border border-dashed border-white/10 px-3 py-4 font-body text-sm text-white/45">{restream?.configured ? "No Restream destinations are connected to this account." : "Restream not configured. Connect the provider before enabling YouTube or TikTok."}</p>}
        </section>
      </div>
    </section>
  );
}
