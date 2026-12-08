'use client';

import { useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';

/**
 * Plays by itself as soon as the page opens. Phone and laptop browsers only
 * allow that with the sound off, so it starts muted with a big "Tap for sound"
 * button; one tap turns the sound on (and restarts the video from the top).
 */
export default function QrVideoPlayer({ src, poster }: { src: string; poster: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  const turnSoundOn = () => {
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
        autoPlay
        muted={muted}
        playsInline
        controls={!muted}
        preload="auto"
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
      />
      {muted && (
        <button type="button" className="qrv__sound" onClick={turnSoundOn}>
          <Volume2 size={22} aria-hidden="true" />
          Tap for sound
        </button>
      )}
    </div>
  );
}
