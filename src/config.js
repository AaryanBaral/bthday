// Every tunable value for the portrait lives here.
// Times are in milliseconds. Grid size comes from src/data/pixels.json
// (set GRID in scripts/preprocess.py and re-run it to change it).

export const CONFIG = {
  // Look of each box
  box: {
    gap: 0.001,        // empty space between boxes, as a fraction of a box (at least half a device px)
    radius: 0.01,     // corner rounding, as a fraction of a box
  },

  // On-screen size of the round portrait
  layout: {
    maxSize: 820,    // CSS px, diameter of the circle
    margin: 28,      // CSS px kept free on each side of the screen (room for the ring and glow)
  },

  // A small round loupe follows the cursor (or finger) and shows the boxes bigger
  hover: {
    radius: 60,      // CSS px, size of the loupe
    grow: 0.65,      // how much bigger the boxes look inside the loupe (0.65 = 65% bigger)
    follow: 0.28,    // how fast the bulge catches up with the cursor each frame (0–1)
    fadeIn: 160,     // time for the bulge to appear
    fadeOut: 260,    // time for it to settle back after the cursor leaves
  },

  // Page background: drifting pastel glows plus little pixel hearts and sparkles
  background: {
    base: '#fff1f4',
    glows: ['#ffc2d4', '#d8c9ff', '#ffdcb8', '#c4e6ff'],
    floaters: 34,                 // how many hearts and sparkles drift around
    floaterColors: ['#ff8fab', '#ffb3c6', '#c9a7ff', '#ffc773', '#ff6b8b', '#9fd3ff'],
    pixel: [2, 4],                // CSS px per floater pixel (min, max)
    rise: [6, 18],                // CSS px per second they drift upward (min, max)
  },

  // Blurry-to-sharp intro
  intro: {
    duration: 3000,
    levels: [16, 8, 4, 2, 1], // boxes merged per block side, coarse to fine
    popIn: 0.3,            // share of the intro spent popping in the coarsest blocks
    popInEach: 0.35,       // how long one block takes to pop in, as a share of popIn
    settle: 0.08,          // share of the intro held sharp at the very end
    crossfade: 0.6,        // share of each level step spent cross-fading to the next level
    maxBlur: 20,           // CSS px of blur at the start; eases down to 0
  },

  // Blinking
  blink: {
    minGap: 2500,
    maxGap: 6000,
    close: 90,             // lid moving down
    hold: 30,              // fully closed
    open: 110,             // lid moving up
    doubleChance: 0.25,    // chance a blink is a quick double blink
    doubleGap: 110,        // pause between the two blinks of a double
    closedAt: 0.75,        // where the closed lash line rests (share of eye-box height from the top)
    lidCurve: 0.25,        // how much the closed lash line curves (share of eye height)
    lashDarkness: 0.75,    // how far the lid edge is pulled toward the darkest eye color
  },

  // Looking left or right
  glance: {
    minGap: 5000,
    maxGap: 10000,
    minHold: 800,
    maxHold: 1500,
    shift: 0.15,           // how far the iris moves, as a share of eye width (procedural mode)
    stepTime: 55,          // time per one-box step while the eyes move
    firstDelay: 2500,      // wait after the intro before the first glance can happen
  },

  // Soft blush pulse on the cheeks
  blush: {
    enabled: true,
    minGap: 8000,
    maxGap: 16000,
    duration: 1800,
    strength: 0.3,         // max mix toward the blush color
    color: [255, 105, 130],
    // Cheek placement relative to each eye box (in eye widths / heights)
    offsetX: 0,            // outward from the eye center
    offsetY: 1.6,          // eye heights below the bottom of the eye
    radiusX: 0.62,         // eye widths
    radiusY: 0.42,         // eye widths
  },

  // Hearts on click / tap
  hearts: {
    perTap: 4,
    max: 40,
    minSize: 12,           // CSS px
    maxSize: 22,
    minDuration: 1200,
    maxDuration: 1900,
    rise: 110,             // CSS px they float up
    drift: 40,             // CSS px of sideways wander
    colors: ['#ff6b8b', '#ff8fab', '#ffb3c6', '#f25c84'],
  },

  // Used instead of the values above when the visitor prefers reduced motion
  reducedMotion: {
    skipIntro: true,
    blink: { minGap: 7000, maxGap: 12000, close: 160, hold: 60, open: 200, doubleChance: 0 },
    glance: { minGap: 12000, maxGap: 20000 },
    blush: { enabled: false },
    hover: { grow: 0.4 },
  },
};
