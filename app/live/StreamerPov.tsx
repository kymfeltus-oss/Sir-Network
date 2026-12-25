'use client';

import { Gift, MessageCircle, Settings, X } from 'lucide-react';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import LiveShareButton from '../../components/live-social/LiveShareButton';
import DirectCameraViewer from './players/DirectCameraViewer';
import HlsViewer from './players/HlsViewer';
import GiftAnimationLayer from './overlay/GiftAnimationLayer';
import LiveActionRail, { RailButton, railItemClassName } from './overlay/LiveActionRail';
import LiveChatOverlay, { chatNoticeClassName } from './overlay/LiveChatOverlay';
import LiveGiftDrawer from './overlay/LiveGiftDrawer';
import { useLiveFeed } from './overlay/useLiveFeed';
import styles from './StreamerPov.module.css';
import type { PlayerHealth } from './players/playerHealth';
import frameStyles from './StreamFrame.module.css';
import { StreamBackdrop, useStreamOrientation } from './streamStage';
import { unlockCohostAudio } from '../../components/graphics/cohostAudio';
import GraphicsRenderer from '../../components/graphics/GraphicsRenderer';
import { hasMotion, type BroadcastMotion } from '../../lib/owner/broadcast-motion';
import type { GraphicsRenderModel, OwnerGraphicsTheme } from '../../lib/owner/graphics-data-plane';

type StreamerPovProps = {
  live: boolean;
  playbackUrl: string | null;
  cameraChannel: string | null;
  viewerCount: number | null;
  graphics: GraphicsRenderModel[];
  graphicsTheme: OwnerGraphicsTheme | null;
  motion: BroadcastMotion | null;
  onExit: () => void;
};

/* The owner's view of the live room: the broadcast full screen, with the same gift and reaction animations, chat
   overlay, action rail and gift drawer as the viewer room (and the camera publisher). */
export default function StreamerPov({ live, playbackUrl, cameraChannel, viewerCount, graphics, graphicsTheme, motion, onExit }: StreamerPovProps) {
  const { feed, loaded, error: feedError, refresh } = useLiveFeed(live);
  const [composer, setComposer] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [picture, setPicture] = useState<PlayerHealth>('connecting');
  const turnSoundOn = () => { unlockCohostAudio(); setSoundOn(true); };
  const composerRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const orientation = useStreamOrientation(canvasRef, live);

  const sendChat = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = composer.trim();
    if (!body || busy || !live) return;
    setBusy(true);
    setStatus('');
    try {
      const response = await fetch('/api/live/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      if (!response.ok) throw new Error(`Chat message was not sent (${response.status}).`);
      setComposer('');
      await refresh();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Chat message was not sent.');
    } finally {
      setBusy(false);
    }
  }, [busy, composer, live, refresh]);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const count = live ? Math.max(0, viewerCount ?? feed.viewerCount ?? 0) : 0;
  const receivedGifts = feed.totals.gifts || feed.gifts.length;
  const receivedCoins = feed.totals.coins || feed.gifts.reduce((total, gift) => total + gift.coinsTotal, 0);
  const pictureName = picture === 'playing' ? 'VIDEO PLAYING' : picture === 'reconnecting' ? 'NO VIDEO · RECONNECTING' : 'CONNECTING TO VIDEO';
  const streamConnection = !live ? 'OFFLINE' : cameraChannel || playbackUrl ? pictureName : 'WAITING FOR PLAYBACK';
  const streamSource = cameraChannel ? 'Browser camera' : playbackUrl ? 'HLS playback' : 'Offline';
  const notice = status || (feedError && loaded ? `Live chat is behind: ${feedError}` : '');
  const video = live && cameraChannel
    ? <DirectCameraViewer channel={cameraChannel} framed={false} immersive onHealthChange={setPicture} onSoundOn={turnSoundOn} />
    : live && playbackUrl
      ? <HlsViewer url={playbackUrl} framed={false} immersive onHealthChange={setPicture} onSoundOn={turnSoundOn} />
      : null;

  return <main className={styles.pov} aria-label="Streamer point of view">
    <div className={frameStyles.canvas} ref={canvasRef} data-orientation={orientation}>
      <StreamBackdrop containerRef={canvasRef} className={frameStyles.backdrop} />
      <div className={frameStyles.video}>{video || <div className={styles.offline}><strong>LIVE STREAM OFFLINE</strong><span>The stream will appear here when the signal starts.</span></div>}</div>
      <div className={styles.videoShade} aria-hidden="true" />
    </div>
    {live && (graphics.length || hasMotion(motion)) ? <GraphicsRenderer graphics={graphics} theme={graphicsTheme} motion={motion} soundOn={soundOn} phoneCompact /> : null}
    {live ? <GiftAnimationLayer gifts={feed.gifts} reactions={feed.reactions} ready={loaded} /> : null}

    <header className={styles.topBar}>
      <div className={styles.statusGroup}>
        <span className={`${styles.liveBadge} ${live ? '' : styles.offlineBadge}`}><i />{!live ? 'OFFLINE' : picture === 'reconnecting' ? 'LIVE · NO VIDEO' : 'LIVE'}</span>
        <span className={styles.viewerPill}><span className={styles.viewerDot} />{count.toLocaleString()} {count === 1 ? 'viewer' : 'viewers'}</span>
        <button className={styles.supportSummary} type="button" onClick={() => setDrawerOpen((current) => !current)} aria-expanded={drawerOpen} aria-controls="streamer-gift-drawer" aria-label={`${receivedGifts} gifts and ${receivedCoins} coins received. ${drawerOpen ? 'Close' : 'Show'} gifts received.`}><Gift size={15} aria-hidden="true" /><span><b>CREATOR VIEW</b><strong>{receivedGifts.toLocaleString()} gifts · {receivedCoins.toLocaleString()} coins</strong></span></button>
      </div>
      <div className={styles.topActions}><div className={styles.optionsWrap}><button className={styles.optionsButton} type="button" onClick={() => setOptionsOpen((current) => !current)} aria-expanded={optionsOpen} aria-controls="streamer-stream-options"><Settings size={17} aria-hidden="true" /><span>Stream status</span></button>{optionsOpen ? <div className={styles.optionsMenu} id="streamer-stream-options" role="status"><strong>Stream options</strong><dl><div><dt>Connection</dt><dd>{streamConnection}</dd></div><div><dt>Source</dt><dd>{streamSource}</dd></div><div><dt>Viewer count</dt><dd>{count.toLocaleString()}</dd></div></dl></div> : null}</div><button className={styles.exitButton} type="button" onClick={onExit} aria-label="Exit Streamer POV and browse catalog"><X size={20} aria-hidden="true" /><span>Browse catalog</span></button></div>
    </header>

    <LiveChatOverlay
      className={styles.chatOverlay}
      lines={feed.chat.map((message) => ({ id: message.id, author: message.author, text: message.body }))}
      pinned={feed.pinned ? { id: feed.pinned.id, author: feed.pinned.author, text: feed.pinned.body } : null}
      composer={{ value: composer, onChange: setComposer, onSubmit: sendChat, placeholder: live ? 'Reply to your audience…' : 'Chat is available when live…', label: 'Live chat message', disabled: !live, sending: busy, inputRef: composerRef }}
      notice={notice ? <p className={chatNoticeClassName} role="status">{notice}</p> : null}
    />

    <LiveActionRail label="Streamer actions">
      <RailButton icon={MessageCircle} label="Chat" ariaLabel="Focus live chat" onClick={() => composerRef.current?.focus()} disabled={!live} />
      <RailButton icon={Gift} label="Gifts" ariaLabel={drawerOpen ? 'Close gifts received' : 'Show gifts received'} onClick={() => setDrawerOpen((current) => !current)} active={drawerOpen} expanded={drawerOpen} controls="streamer-gift-drawer" />
      <LiveShareButton variant="rail" className={railItemClassName} onStatus={setStatus} />
    </LiveActionRail>

    {drawerOpen ? <LiveGiftDrawer id="streamer-gift-drawer" onClose={closeDrawer} supporters={feed.supporters} gifts={feed.gifts} totals={{ coins: receivedCoins, gifts: receivedGifts }} /> : null}
  </main>;
}
