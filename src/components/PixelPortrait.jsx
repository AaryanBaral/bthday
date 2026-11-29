import { useEffect, useRef } from 'react';
import { createPortrait } from '../portrait/engine.js';

/** The canvas portrait. All drawing and animation happens in portrait/engine.js. */
export default function PixelPortrait({ data, reducedMotion }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const portrait = createPortrait(canvasRef.current, data, { reducedMotion });
    // Debug controls for checking the animation by hand: open the page with ?debug
    if (new URLSearchParams(window.location.search).has('debug')) window.portrait = portrait.api;
    return () => portrait.destroy();
  }, [data, reducedMotion]);

  return <canvas ref={canvasRef} className="portrait" role="img" aria-label="Pixel portrait" />;
}
