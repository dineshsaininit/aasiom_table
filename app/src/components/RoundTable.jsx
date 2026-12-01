import { useEffect, useState } from 'react';
import { Avatar } from './ui.jsx';
import { stopwatch } from '../lib/format.js';

/** The signature visual: a glowing round table with everyone currently seated around it. */
export default function RoundTable({ people = [], live, startedAt, size = 300, label }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);

  const seats = Math.max(8, people.length);
  const radius = size / 2 - size * 0.08;
  const seatSize = Math.round(size * 0.15);
  const elapsed = startedAt ? (Date.now() - new Date(startedAt).getTime()) / 1000 : 0;

  return (
    <div className={`round-table ${live ? 'live' : ''}`} style={{ width: size, height: size }}>
      <div className="rt-orbit" />
      <div className="rt-orbit two" />
      <div className="rt-surface" style={{ inset: size * 0.2 }}>
        <div className="rt-shine" />
        <div className="rt-center">
          {live ? (
            <>
              <span className="rt-live">
                <i /> LIVE
              </span>
              <strong className="mono">{stopwatch(elapsed)}</strong>
              <small>
                {people.length} seated
              </small>
            </>
          ) : (
            <>
              <strong>{label || 'The Table'}</strong>
              <small>Empty · waiting for you</small>
            </>
          )}
        </div>
      </div>
      {Array.from({ length: seats }).map((_, i) => {
        const angle = (i / seats) * Math.PI * 2 - Math.PI / 2;
        const x = size / 2 + Math.cos(angle) * radius - seatSize / 2;
        const y = size / 2 + Math.sin(angle) * radius - seatSize / 2;
        const person = people[i];
        return (
          <div key={i} className={`rt-seat ${person ? 'taken' : ''}`} style={{ left: x, top: y, width: seatSize, height: seatSize, animationDelay: `${i * 60}ms` }}>
            {person ? <Avatar user={person} size={seatSize} /> : <span className="rt-empty" />}
          </div>
        );
      })}
    </div>
  );
}
