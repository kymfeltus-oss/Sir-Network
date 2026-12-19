'use client';

import type { ReactNode } from 'react';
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

export default function CatalogVideoPlayer({ url, sourceType, title = 'Live Hub catalog video', children, onPlaybackReady, onPlaybackError }: { url: string; sourceType?: string; title?: string; children?: ReactNode; onPlaybackReady?: () => void; onPlaybackError?: () => void }) {
  if (isHlsSource(url)) return <HlsViewer url={url} framed={false} controls onHealthChange={(health) => { if (health === 'playing') onPlaybackReady?.(); else if (health === 'reconnecting') onPlaybackError?.(); }}>{children}</HlsViewer>;
  const videoId = sourceType === 'youtube' || /youtube\.com|youtu\.be/i.test(url) ? youtubeVideoId(url) : '';
  if (videoId) return <div className={styles.stage}><iframe className={styles.embed} src={`https://youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=1&rel=0`} title={title} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen onLoad={onPlaybackReady} />{children}</div>;
  return <div className={styles.stage}>
    <video className={styles.video} src={url} autoPlay muted controls playsInline preload="metadata" aria-label={title} onLoadedMetadata={onPlaybackReady} onError={onPlaybackError} />
    {children}
  </div>;
}
