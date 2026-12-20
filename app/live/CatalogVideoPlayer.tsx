'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import HlsViewer from './players/HlsViewer';
import styles from './players/players.module.css';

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
  useEffect(() => { setAspectRatio(null); }, [url]);
  const videoId = sourceType === 'youtube' || /youtube\.com|youtu\.be/i.test(url) ? youtubeVideoId(url) : '';
  useEffect(() => { if (videoId) onAspectRatioChangeRef.current?.(16 / 9); }, [videoId]);
  const handleAspectRatio = (ratio: number) => { setAspectRatio(ratio); onAspectRatioChangeRef.current?.(ratio); };
  const reportAspectRatio = (video: HTMLVideoElement) => {
    if (!onAspectRatioChangeRef.current || !video.videoWidth || !video.videoHeight) return;
    handleAspectRatio(video.videoWidth / video.videoHeight);
  };
  if (isHlsSource(url)) return <HlsViewer url={url} framed={false} controls fitToVideo={Boolean(onAspectRatioChange)} onAspectRatioChange={handleAspectRatio} onHealthChange={(health) => { if (health === 'playing') onPlaybackReady?.(); else if (health === 'reconnecting') onPlaybackError?.(); }}>{children}</HlsViewer>;
  if (videoId) return <div className={styles.stage}><iframe key={soundStart} className={styles.embed} src={`https://youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=${soundStart ? 0 : 1}&rel=0`} title={title} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen onLoad={onPlaybackReady} />{children}</div>;
  return <div className={styles.stage} style={onAspectRatioChange && aspectRatio ? { aspectRatio: String(aspectRatio) } : undefined}>
    <video className={styles.video} src={url} autoPlay muted controls playsInline preload="metadata" aria-label={title} onLoadedMetadata={(event) => { reportAspectRatio(event.currentTarget); onPlaybackReady?.(); }} onError={onPlaybackError} style={aspectRatio ? { aspectRatio: String(aspectRatio) } : undefined} />
    {children}
  </div>;
}
