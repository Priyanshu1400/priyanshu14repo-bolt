'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

// Browser-only: each round picks a random kitchen scenario, which would never
// match a server-rendered copy and forces React to throw away the page.
const ChaiGameArena = dynamic(
  () => import('@/components/game/ChaiGameArena').then((mod) => mod.ChaiGameArena),
  { ssr: false },
);

export default function GamePage() {
  const router = useRouter();

  return (
    <ChaiGameArena
      onExitGame={() => router.push('/')}
      onGoToStore={() => router.push('/product')}
    />
  );
}
