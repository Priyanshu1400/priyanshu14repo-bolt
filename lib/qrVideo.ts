/**
 * The video the QR code on the pack opens (300mltea.com/tea), served from this
 * site's public/video folder. Set to null to show the "Video coming soon" page.
 *
 * To replace the video: put the new MP4 (H.264, with "faststart") in
 * public/video under a NEW file name, and change `src` (a new name makes sure
 * phones don't keep playing a cached copy of the old one).
 */
export const QR_VIDEO: { src: string; poster: string } | null = {
  // 1080p H.264, 5:52, about 90 MB (re-encoded from the 246 MB HEVC original).
  src: '/video/300ml-tea-v1.mp4',
  poster: '/video/300ml-tea-v1-poster.jpg',
};
