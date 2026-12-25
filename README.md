# 3D Clothing Rack for Wix

Interactive WebGL clothing rack built as a Wix Custom Element. Garments hang on a floating premium metal rod (no floor or cables); hovering pulls a garment forward and slides its neighbors apart (faked with GSAP), while clicking lifts it off the rack and routes to the product page. On phones (< 768px) the rack becomes an infinite swipe carousel through all products, with tap-to-open.

## Stack

- Wix Custom Element (Web Component)
- Three.js r128
- GSAP 3.12.2

No physics engine — neighbor "bumping" is simulated with GSAP tweens.

## Files

| File | Purpose |
|------|---------|
| `clothing-rack-element.js` | The custom element. Self-contained: loads dependencies from CDN, builds scene and interactions. |
| `velo-homepage.js` | Wix Velo page code. Queries products and wires click routing. |
| `index.html` | Local preview harness with sample products. |
| `AGENTS.md` | Repo-specific notes for future agents. |

## Running locally

```bash
python -m http.server 8000
# open http://localhost:8000/index.html
```

## Installing on Wix

1. Upload `clothing-rack-element.js` to your site's **Public** folder.
2. Add a **Custom Element** to the homepage.
   - Tag name: `clothing-rack-element`
   - Source file: the uploaded `clothing-rack-element.js`
3. Paste `velo-homepage.js` into the page's **Page Code** panel.
4. (Optional) Provide custom garment `.glb` models via element attributes:
   - `data-model-hoodie`
   - `data-model-tee`
   - `data-model-oversized-tee`

The rack and hanger are always generated from primitives. If garment models are omitted, procedural shapes are used (the tee defaults to `assets/tee.glb` in local preview).

## Data format

Set the element's `data-products` attribute to a JSON array:

```json
[
  {
    "id": "product-123",
    "garmentType": "tee",
    "color": "#ef4444",
    "productUrl": "/product-page/cool-tee"
  }
]
```

`color` is a plain hex used for the fabric; `textureUrl` is optional and applied when present.

## Behavior

- **Hover**: raycasting pulls the hovered garment forward (`z + 1.5`, stays on the rod) with a slight tilt, facing it based on the sweep direction — left→right shows the front, right→left shows the back; neighbors slide apart (further ones slide less).
- **Scroll**: the mouse wheel cycles the rack (down → next shows front, up → previous shows back) with a short cooldown — but only while the pointer is over the rack, so the rest of the page still scrolls normally.
- **Leave**: moving the cursor off the popped tee (or leaving the rack) returns it to its resting side profile — nothing stays popped.
- **Click**: clicking the active garment plays a smooth "pull and fill" — the rack and other garments drop away while the shirt flies to the camera, drops its hanger, and pushes through the lens to fill the screen with fabric colour before dispatching `garmentClicked` with `{ url }`.
- **Mobile (< 768px)**: the scene switches to a 3-slot infinite carousel over **all** products — the current garment is centred facing front, with its previous and next neighbors at the sides. Swipe left/right to cycle (wrapping in both directions), and tap the centred garment to play the same "pull and fill" transition. Taps on side/hidden garments are ignored. Resizing across the 768px breakpoint swaps between the desktop rack and mobile carousel automatically.

## Current limitations

- Only tee-shirt blanks are rendered (hoodie / oversized-tee map to the tee blank for now).
- Rack and hanger are always procedural primitives (no `.glb`).
- Local preview loads `assets/tee.glb`; in Wix set `data-model-tee` to the uploaded `.glb` URL.
