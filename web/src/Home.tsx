import { homeState } from '@weok/shared';
import type { Me } from '@weok/shared';
import { navigate } from './nav.ts';

export function Home({ me }: { me: Me }) {
  const circles = homeState();

  return (
    <main className="home">
      <button className="dot corner" aria-label="Settings" onClick={() => navigate('/settings')}>
        {me.member.initial}
      </button>
      <div className="horizon">
        {circles.map((circle) => (
          <div key={circle.section} className="circle" role="img" aria-label={circle.section} />
        ))}
      </div>
    </main>
  );
}
