import Link from 'next/link';
import VideoComingSoon from '@/components/VideoComingSoon';
import { qrVideo } from '@/lib/qrVideo';

export const metadata = {
  title: 'Watch: 300ml Tea — Wahi ghar wali chai. Kahin bhi.',
  description: 'Watch how to make 300ml Tea — Adrak & Elaichi.',
};

/** Where the QR code on the pack lands (300mltea.com/tea). */
export default function QrVideoPage() {
  if (!qrVideo) return <VideoComingSoon />;

  return (
    <div className="qrv">
      <div className="qrv__inner">
        <span className="qrv__brand">300ml TEA</span>
        <h1 className="qrv__title">Wahi ghar wali chai. Kahin bhi.</h1>

        <div className={`qrv__player${qrVideo.vertical ? ' qrv__player--tall' : ''}`}>
          <iframe
            // Starts by itself. Browsers only allow that with the sound off, so it
            // starts muted and the viewer taps the speaker icon for sound.
            src={`https://www.youtube-nocookie.com/embed/${qrVideo.id}?autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1`}
            title="300ml Tea video"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>

        <div className="qrv__actions">
          <Link href="/product" className="qrv__btn">
            Shop now
          </Link>
          <Link href="/" className="qrv__btn qrv__btn--ghost">
            Explore 300ml Tea
          </Link>
        </div>
      </div>
    </div>
  );
}
