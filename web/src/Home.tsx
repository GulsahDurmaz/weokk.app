import { homeState } from '@weok/shared';

export function Home() {
  const circles = homeState();

  return (
    <main className="home">
      <div className="horizon">
        {circles.map((circle) => (
          <div key={circle.section} className="circle" role="img" aria-label={circle.section} />
        ))}
      </div>
    </main>
  );
}
