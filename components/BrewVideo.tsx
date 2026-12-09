'use client';

import { useRef, useState } from 'react';
import { QR_VIDEO } from '@/lib/qrVideo';

/** The "how to brew" video and its thumbnail (a frame from the video itself). */
const BREW_VIDEO = {
  src: QR_VIDEO?.src ?? '/video/300ml-tea-v1.mp4',
  thumb: '/video/how-to-brew-thumb.jpg',
  length: '5:52',
};

/**
 * "Watch How to Brew" on the home and shop pages. Shows a thumbnail until the
 * visitor presses play; only then does the video start downloading, and since
 * they tapped, it plays with sound.
 */
export default function BrewVideo() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  const play = () => {
    setPlaying(true);
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    void video.play().catch(() => {
      // Very rare: the browser refused sound. Play silently; the controls can unmute.
      video.muted = true;
      void video.play().catch(() => {});
    });
  };

  return (
    <div className={`brew-video${playing ? ' is-playing' : ''}`}>
      <video
        ref={videoRef}
        src={BREW_VIDEO.src}
        poster={BREW_VIDEO.thumb}
        preload="none"
        playsInline
        controls={playing}
      />

      {!playing && (
        <button type="button" className="brew-video__cover" onClick={play} aria-label="Play the How to Brew video">
          <img src={BREW_VIDEO.thumb} alt="" className="brew-video__thumb" />
          <span className="brew-video__shade" aria-hidden="true" />
          <span className="brew-video__play" aria-hidden="true">
            <svg viewBox="0 0 12 14"><path d="M0 0v14l12-7z" /></svg>
          </span>
          <span className="brew-video__text" aria-hidden="true">
            <span className="brew-video__eyebrow">300ml Tea · How to brew</span>
            <span className="brew-video__title">One pouch. Two perfect cups.</span>
          </span>
          <span className="brew-video__time" aria-hidden="true">{BREW_VIDEO.length}</span>
        </button>
      )}
    </div>
  );
}
