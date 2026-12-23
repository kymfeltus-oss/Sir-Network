'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import styles from './IntroGate.module.css';

/** Remembers, until the browser closes, that this visitor has been through the intro. app/page.tsx reads the same name. */
const INTRO_COOKIE = 'sir_intro';

/**
 * The opening screen: Sir William in the studio, with his song. Home (children) is not mounted until the visitor enters,
 * so its own video and view counts do not run behind the intro.
 */
export default function IntroGate({ children }: { children: ReactNode }) {
  const [entered, setEntered] = useState(false);
  const [sound, setSound] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const songRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    // Links to a part of the home page, and the old #live style links that home forwards, go straight through.
    if (location.hash) { setEntered(true); return; }
    const video = videoRef.current, song = songRef.current;
    if (video && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) { video.muted = true; void video.play().catch(() => {}); }
    // Most browsers refuse sound before the first tap; the tap handlers below start the song then.
    void song?.play().catch(() => {});
    let resume = false;
    const onVisibility = () => {
      if (!song) return;
      if (document.hidden) { resume = !song.paused; song.pause(); }
      else if (resume) void song.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  function enter() {
    document.cookie = `${INTRO_COOKIE}=1; path=/; SameSite=Lax`;
    songRef.current?.pause();
    setEntered(true);
    window.scrollTo(0, 0);
  }
  function startSong() { void songRef.current?.play().catch(() => {}); }
  function toggleSong() { if (songRef.current?.paused) startSong(); else songRef.current?.pause(); }

  if (entered) return children;
  return (
    <main className={styles.intro}>
      <h1 className={styles.srOnly}>SIR. NETWORK</h1>
      <div className={styles.stage} onClick={startSong}>
        <img className={styles.backdrop} src="/assets/intro/intro-poster.webp" alt="" />
        <video ref={videoRef} className={styles.video} poster="/assets/intro/intro-poster.webp" src="/assets/intro/intro.mp4" muted loop playsInline preload="auto" aria-label="Sir William seated in the SIR. NETWORK studio, the city skyline at night behind him" />
      </div>
      <audio ref={songRef} src="/assets/intro/velvet-room.m4a" loop preload="auto" onPlay={() => setSound(true)} onPause={() => setSound(false)} />
      <div className={styles.actions}>
        <button type="button" className={styles.enter} onClick={enter}>Enter</button>
        <button type="button" className={styles.sound} onClick={toggleSong}>
          {sound ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}{sound ? 'Sound on' : 'Tap for sound'}
        </button>
      </div>
    </main>
  );
}
