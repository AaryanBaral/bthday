# Pixel Portrait

A one-page site that draws a round portrait out of 160×160 small colored boxes,
on a pastel background with drifting pixel hearts and sparkles. It starts as
big blurry blocks that sharpen into the final picture, then she blinks, glances
around, and blushes now and then. A small loupe follows the cursor (or finger)
and shows the boxes under it bigger. Tapping anywhere sends up little pixel hearts.

**The photo is never shipped.** A script turns it into a list of box colors
(`src/data/pixels.json`, about 90 KB). That is all the site contains. The
`photos/` folder is git-ignored, so the original photo stays on your machine.

## Requirements

- Node.js 20.19+ or 22.12+
- Python 3 with Pillow (plus OpenCV for automatic face/eye detection)

## Steps

```bash
# 1. Install the web app and the image tools
npm install
python3 -m pip install -r scripts/requirements.txt

# 2. Put the photo at photos/main.jpg (eyes open, looking at the camera),
#    then turn it into box colors
npm run pixels            # same as: python3 scripts/preprocess.py photos/main.jpg

# 3. Check photos/preview.png: the green and pink rectangles should sit
#    on the eyes (see "If the eye boxes are off" below).
#    Check photos/eyes-preview.png: the eyes open, closed, and looking left / right

# 4. Run it
npm run dev               # http://localhost:5173
```

The script prints what it did:

```
crop:    x=91 y=211 size=791 (face detected)
grid:    160x160, frames: open, closed, left, right (drawn: closed, left, right)
colors:  192
eyes:    left [42, 77, 19, 9]  right [89, 65, 23, 12] (auto-detected)
size:    89.6 KB (palette + indices; hex would be 271.8 KB)
```

### If the eye boxes are off

Each box in `photos/preview.png` is 5×5 pixels, so divide pixel positions by 5
to get grid coordinates. Then pass the boxes as `x,y,w,h`. "Left" and "right"
mean the viewer's left and right, as the picture appears on screen.

```bash
python3 scripts/preprocess.py photos/main.jpg --left-eye 42,77,19,9 --right-eye 89,65,23,12
```

If the framing is off, use `--crop x,y,size` (a square, in pixels of the
original photo).

### How the blink and glances are made

From the one photo, the script draws three extra versions of the eyes at full
photo resolution, then shrinks them to boxes like the rest:

- **closed:** the lid is painted from the skin just above and below the eye,
  with a curved lash line
- **left / right:** the iris slides sideways (`GLANCE_SHIFT`, 18% of the eye
  width) and eye-white fills in behind it, clipped by the eyelids

Only the boxes around the eyes are stored for these. `photos/eyes-preview.png`
shows all four side by side. Pass `--no-synth` to skip this; the page then
animates the eyes itself, which looks rougher.

### Optional extra photos

If you have real shots in the **same pose and framing** with her eyes closed,
or looking to the viewer's left or right, they replace the drawn versions:

```bash
python3 scripts/preprocess.py photos/main.jpg --closed photos/closed.jpg --left photos/left.jpg --right photos/right.jpg
```


## Tuning

Every tunable value is in `CONFIG` in [`src/config.js`](src/config.js):
- box gap and rounding, and the circle's size
- the hover loupe's size and zoom
- background colors and the floating hearts and sparkles
- intro length, blur and block sizes (16 → 8 → 4 → 2 → 1)
- how often she blinks and glances, and how long each lasts
- blush strength and color
- hearts
- reduced-motion overrides

The grid size (`GRID = 160`) and palette size are at the top of
[`scripts/preprocess.py`](scripts/preprocess.py). Re-run `npm run pixels`
after changing either.

## How it works

| File | What it does |
|------|--------------|
| `scripts/preprocess.py` | Crops around the face, shrinks to 160×160, reduces to a shared 192-color palette, finds the eyes, draws the closed / left / right eyes, writes `pixels.json` and the previews |
| `src/portrait/engine.js` | Canvas drawing inside the circle, the intro, the blink/glance/blush timing and the hover loupe. After the intro it redraws only when something changed |
| `src/portrait/eyes.js` | Works out every eye box's color mid-blink or mid-glance |
| `src/portrait/pixels.js` | Decodes `pixels.json` and has the color helpers |
| `src/components/` | The React canvas wrapper, the background, and the tap hearts |

The box data is imported as a JSON module, so Vite bundles it into the
JavaScript. There is no `fetch` and nothing to load at runtime. That also means
opening `index.html` directly from disk (`file://`) won't work. Use
`npm run dev` while working, or `npm run build && npm run preview` to see the
production build.

Visitors whose system asks for reduced motion get no intro and calmer, rarer
blinks. Their glances are less frequent, the blush is off, the loupe zooms
less, and the background holds still.

### Checking the animation by hand

Open the page with `?debug` and use the browser console:

```js
portrait.hold({ blink: 0.5 })    // freeze half-closed (blink 0–1, glance ±boxes, blush 0–1)
portrait.hold({ glance: -2 })    // looking to the viewer's left
portrait.release()
portrait.seekIntro(0.3)          // freeze the intro at 30%; seekIntro(null) replays it
portrait.outline(true)           // outline the animated eye and cheek regions
```

## Deploy to Vercel

1. Push this folder to a GitHub repo. `photos/` is ignored, so the photo stays local.
2. In Vercel, **Add New → Project** and import the repo. `vercel.json` sets it
   up as a plain Vite site: build command `npm run build`, output folder `dist`.
   The Python script in `scripts/` only runs on your machine and is not deployed,
   so don't add it as a service.
3. Deploy.

You can also deploy from this folder with `npx vercel`.
