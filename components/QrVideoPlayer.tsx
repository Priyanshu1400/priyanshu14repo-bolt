'use client';

import { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';

/**
 * Starts by itself as soon as the page opens, WITH sound where the browser
 * allows it. Most phones (and many laptops) refuse sound until the visitor
 * has touched the page once; there it plays silently instead, and the first
 * tap anywhere on the page turns the sound on. The big "Tap for sound" button
 * does the same and also restarts the video from the top.
 */
export default function QrVideoPlayer({ src, poster }: { src: string; poster: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  // Try with sound first; if the browser blocks that, play silently.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;

    video.muted = false;
    video
      .play()
      .then(() => {
        if (!cancelled) setMuted(false);
      })
      .catch(() => {
        if (cancelled) return;
        video.muted = true;
        setMuted(true);
        void video.play().catch(() => {});
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // While silent, the visitor's first tap/click/key anywhere turns sound on.
  useEffect(() => {
    if (!muted) return;
    const events = ['pointerup', 'touchend', 'click', 'keydown'] as const;
    const unmute = (e: Event) => {
      // Taps on the button are handled by its own onClick (which also restarts).
      if ((e.target as Element | null)?.closest?.('.qrv__sound')) return;
      const video = videoRef.current;
      if (!video) return;
      video.muted = false;
      void video.play().catch(() => {});
      setMuted(false);
    };
    events.forEach((e) => document.addEventListener(e, unmute, { passive: true }));
    return () => events.forEach((e) => document.removeEventListener(e, unmute));
  }, [muted]);

  const turnSoundOnFromStart = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    video.currentTime = 0;
    void video.play().catch(() => {});
    setMuted(false);
  };

  return (
    <div className="qrv__player">
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        playsInline
        controls={!muted}
        preload="auto"
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
      />
      {muted && (
        <button type="button" className="qrv__sound" onClick={turnSoundOnFromStart}>
          <Volume2 size={22} aria-hidden="true" />
          Tap for sound
        </button>
      )}
    </div>
  );
}
