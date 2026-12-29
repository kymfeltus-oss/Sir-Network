'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { recordingIdFromUrl } from '@/lib/live/recording-url';
import HlsViewer from './players/HlsViewer';
import styles from './players/players.module.css';

const RENEW_MS = 60_000;

function isHlsSource(url: string) {
  return /^https:\/\/stream\.mux\.com\//i.test(url) || /\.m3u8(?:[?#]|$)/i.test(url);
}

function youtubeVideoId(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') return parsed.pathname.split('/').filter(Boolean)[0] || '';
    if (!['youtube.com', 'youtube-nocookie.com'].includes(host)) return '';
    const parts = parsed.pathname.split('/').filter(Boolean);
    return parts[0] === 'watch' ? parsed.searchParams.get('v') || '' : parts[1] || parts[0] || '';
  } catch { return ''; }
}

/**
 * Plays a Live Hub catalog video: HLS (Mux), YouTube or a plain video file. It starts muted (browsers only autoplay
 * silently). `soundStart` is a counter: each time it goes up, a YouTube embed reloads from the start with sound on
 * (the click that raised it lets the browser allow sound); file and HLS videos are unmuted by the caller in that click.
 */
export default function CatalogVideoPlayer({ url, sourceType, title = 'Live Hub catalog video', children, onPlaybackReady, onPlaybackError, onAspectRatioChange, soundStart = 0 }: { url: string; sourceType?: string; title?: string; children?: ReactNode; onPlaybackReady?: () => void; onPlaybackError?: () => void; onAspectRatioChange?: (ratio: number) => void; soundStart?: number }) {
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);
  const onAspectRatioChangeRef = useRef(onAspectRatioChange);
  useEffect(() => { onAspectRatioChangeRef.current = onAspectRatioChange; }, [onAspectRatioChange]);
  const [membersOnly, setMembersOnly] = useState(false);
  useEffect(() => { setAspectRatio(null); }, [url]);
  // Asked up front: the video can be refused before this page is listening for its error.
  useEffect(() => {
    setMembersOnly(false);
    if (!recordingIdFromUrl(url)) return;
    let cancelled = false;
    void fetch(`${url}?check=1`, { credentials: 'include', cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((body: { allowed?: boolean } | null) => { if (!cancelled) setMembersOnly(body?.allowed === false); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [url]);
  // A members' replay plays from a link that runs out. The saved live's own address gives a new one after checking again.
  const renewedAtRef = useRef(0);
  const pausedRef = useRef(false);
  const onFileError = (video: HTMLVideoElement) => {
    const at = video.currentTime;
    if (!recordingIdFromUrl(url) || !at || Date.now() - renewedAtRef.current < RENEW_MS) { onPlaybackError?.(); return; }
    renewedAtRef.current = Date.now();
    const rate = video.playbackRate;
    video.addEventListener('loadedmetadata', () => {
      video.currentTime = at;
      video.playbackRate = rate;
      if (pausedRef.current) video.pause();
      else void video.play().catch(() => undefined);
    }, { once: true });
    void fetch(`${url}?check=1`, { credentials: 'include', cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .catch(() => null)
      .then((body: { allowed?: boolean } | null) => { if (body?.allowed === false) setMembersOnly(true); else video.load(); });
  };
  const videoId = sourceType === 'youtube' || /youtube\.com|youtu\.be/i.test(url) ? youtubeVideoId(url) : '';
  useEffect(() => { if (videoId) onAspectRatioChangeRef.current?.(16 / 9); }, [videoId]);
  const handleAspectRatio = (ratio: number) => { setAspectRatio(ratio); onAspectRatioChangeRef.current?.(ratio); };
  const reportAspectRatio = (video: HTMLVideoElement) => {
    if (!onAspectRatioChangeRef.current || !video.videoWidth || !video.videoHeight) return;
    handleAspectRatio(video.videoWidth / video.videoHeight);
  };
  if (membersOnly) return <div className={styles.stage}><div className={styles.membersOnly} role="status"><strong>This replay is for SIR Society members.</strong><Link href="/society">See memberships</Link></div>{children}</div>;
  if (isHlsSource(url)) return <HlsViewer url={url} framed={false} controls fitToVideo={Boolean(onAspectRatioChange)} onAspectRatioChange={handleAspectRatio} onHealthChange={(health) => { if (health === 'playing') onPlaybackReady?.(); else if (health === 'reconnecting') onPlaybackError?.(); }}>{children}</HlsViewer>;
  if (videoId) return <div className={styles.stage}><iframe key={soundStart} className={styles.embed} src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=${soundStart ? 0 : 1}&rel=0`} title={title} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen onLoad={onPlaybackReady} />{children}</div>;
  return <div className={styles.stage} style={onAspectRatioChange && aspectRatio ? { aspectRatio: String(aspectRatio) } : undefined}>
    <video className={styles.video} src={url} autoPlay muted controls playsInline preload="metadata" aria-label={title} onLoadedMetadata={(event) => { reportAspectRatio(event.currentTarget); onPlaybackReady?.(); }} onPlay={() => { pausedRef.current = false; }} onPause={(event) => { if (!event.currentTarget.error) pausedRef.current = true; }} onError={(event) => onFileError(event.currentTarget)} style={aspectRatio ? { aspectRatio: String(aspectRatio) } : undefined} />
    {children}
  </div>;
}
