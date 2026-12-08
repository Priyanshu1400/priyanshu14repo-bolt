/**
 * The video the QR code on the pack opens (300mltea.com/tea).
 * Paste the YouTube link here (youtu.be/…, youtube.com/watch?v=… or
 * youtube.com/shorts/…). The video must be Public or Unlisted on YouTube.
 * Leave it empty to show the "Video coming soon" page instead.
 */
export const QR_VIDEO_URL = '';

export interface QrVideo {
  id: string;
  /** Shorts and phone-shot videos are tall (9:16); others are wide (16:9). */
  vertical: boolean;
}

/** Reads the video ID out of a YouTube link, or null if it isn't one. */
export function parseYouTube(url: string): QrVideo | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^(www|m)\./, '');
  const parts = parsed.pathname.split('/').filter(Boolean);
  let id = '';
  let vertical = false;
  if (host === 'youtu.be') {
    id = parts[0] || '';
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') {
      id = parts[1] || '';
      vertical = parts[0] === 'shorts';
    } else {
      id = parsed.searchParams.get('v') || '';
    }
  }
  return /^[A-Za-z0-9_-]{11}$/.test(id) ? { id, vertical } : null;
}

export const qrVideo = parseYouTube(QR_VIDEO_URL);
