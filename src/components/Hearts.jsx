// Tiny pixel hearts that float up from wherever the page is tapped.

const HEART = [
  '.XX.XX.',
  'XXXXXXX',
  'XXXXXXX',
  '.XXXXX.',
  '..XXX..',
  '...X...',
];

const HEART_RECTS = HEART.flatMap((row, y) =>
  [...row].map((cell, x) => (cell === 'X' ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" /> : null)),
);

export default function Hearts({ hearts, rise, onDone }) {
  return (
    <div className="hearts" aria-hidden="true">
      {hearts.map((h) => (
        <svg
          key={h.id}
          className="heart"
          viewBox="0 0 7 6"
          shapeRendering="crispEdges"
          fill={h.color}
          width={h.size}
          height={(h.size * 6) / 7}
          style={{
            left: h.x - h.size / 2,
            top: h.y - h.size / 2,
            '--drift': `${h.drift}px`,
            '--rise': `${-rise}px`,
            animationDuration: `${h.duration}ms`,
            animationDelay: `${h.delay}ms`,
          }}
          onAnimationEnd={() => onDone(h.id)}
        >
          {HEART_RECTS}
        </svg>
      ))}
    </div>
  );
}
