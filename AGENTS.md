# AGENTS.md

## Project

Interactive 3D clothing rack for a Wix Premium e-commerce homepage.
- Wix Custom Element (`clothing-rack-element.js`)
- Three.js (r128 via CDN)
- GSAP (3.12.2 via CDN)

No physics engine — neighbor "bumping" is faked with GSAP tweens.

## Files

- `clothing-rack-element.js` — Web Component. Loads deps from CDN, builds the rack + garments, handles desktop hover/scroll/click and mobile swipe/tap.
- `velo-homepage.js` — Wix Velo page code. Queries products and wires the `garmentClicked` event.
- `index.html` — Local test harness (optional, opens directly in browser).
- `README.md` — Human-readable overview and install steps.

## How to use in Wix

1. Upload `clothing-rack-element.js` to the site's Public folder.
2. Add a Custom Element to the page. Point it at the uploaded file and tag name `clothing-rack-element`.
3. Paste `velo-homepage.js` into the page's Velo code.
4. Provide real `.glb` models by setting attributes on the custom element, or rely on procedural fallbacks.

## Model attributes (all optional)

- Rack and hanger are always generated from Three.js primitives; no `.glb` is loaded for them.
- `data-model-hoodie`, `data-model-tee`, `data-model-oversized-tee` — Garment blanks.
  - If `data-model-tee` is omitted, the element tries to load `assets/tee.glb` (local preview path).
  - Omitted models fall back to procedural boxes.

## Data contract

Set `data-products` to a JSON array:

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

## Local preview

Open `index.html` in a browser. It seeds sample products and logs the `garmentClicked` event to the console.

## Important implementation notes

- The custom element dynamically injects CDN scripts so it is self-contained (Three.js, GLTFLoader, GSAP). No cannon-es.
- Only **tee** garments are supported right now; all garment types map to the tee blank.
- The tee `.glb` is modelled **right-side up** (neck hole at +Y, hem at -Y — verified from the mesh's accessor bounds); do NOT apply a 180° flip. `spawnGarment` just offsets the shirt down so its neck sits on the hanger shoulder.
- Each garment is a `THREE.Group` with `userData.baseX/baseY/baseZ` saved at spawn; default `rotation.y = -Math.PI / 2` (sideways, front facing **left**).
- Hanger is a realistic extruded profile: `THREE.Shape` (sloping shoulders) + `THREE.ExtrudeGeometry` (wood, `depth: 0.02`, shoulder half-width `0.65`), plus a metal hook (`TorusGeometry` half-arc, radius 0.19, wrapping the rod + `CylinderGeometry` stem). The hook torus keeps its default orientation (hole along local Z) — the garment group's `-π/2` Y-rotation turns that hole onto the world X rod. The wooden body is lowered to local y ≈ -0.65…-1.0 so it's fully enveloped by the shirt; only the metal hook + stem protrude.
- Products can set a plain `color` hex; `textureUrl` is optional (textures off by default during dev).
- Rack is a **suspended** premium rod (no floor/legs/cables): main bar (`CylinderGeometry` radius 0.15, length 14, y=5, horizontal) + two sphere end caps (radius 0.19, x=±7). All share one `MeshPhysicalMaterial` (`0x222222, metalness 1.0, roughness 0.3, clearcoat 0.5, clearcoatRoughness 0.2`).
- Shirt blank is scaled to 3.0m; hanger body sits *inside* the shirt (only the metal hook pokes out of the collar). Shirt materials are forced matte cotton: `roughness 0.9`, `metalness 0.0`.
- Default/sample data has **7** tees; desktop spacing is `1.6` (`baseX` spread across the rod), mobile spawn spacing is `2.0` (only the 3 active slots are visible; hidden items park at `baseY - 12` until they rotate in).
- Renderer: `outputEncoding = THREE.sRGBEncoding` (r128; r152+ uses `outputColorSpace`), `toneMapping = ACESFilmicToneMapping`, `toneMappingExposure = 0.85`; background stored linear via `convertSRGBToLinear()`.
- Lighting: `AmbientLight(0xffffff, 0.4)` + key `DirectionalLight(0xffffff, 1.2)` from `(5,10,5)` (casts shadows) + a procedural PMREM "studio" environment map (bright emissive panels) so the metal actually reflects. No point/rect lights.
- **Desktop interaction (hybrid scroll + hover, no physics):** a single master function `updateRack(newIndex, viewMode)` drives everything — it resets all garments to `baseX` / side profile (`rotation.y = -π/2`, `rotation.x = 0`, `z = 0`), then pops `newIndex` forward (`z = baseZ + 1.5`) with a slight tilt (`rotation.x = -0.15`, **no Y lift** so the hook stays on the rod) and faces it `'front'` (`rotation.y = 0`) or `'back'` (`rotation.y = -π`, clockwise). Neighbours slide along X by `±0.8 / distance` (further = less). `updateRack(-1, 'side')` resets everything. The wheel scrolls the index (down → next + `'front'`, up → prev + `'back'`; from idle down starts at `0`, up starts at `n - 1`) under a 300ms `isScrolling` lock, but **only while the pointer is inside the rack's screen-space "active box"** (`computeScrollZone()` projects the rack bounds; elsewhere the page scrolls normally). `pointermove` raycasts and, tracking the sweep direction, calls `updateRack(index, left→right ? 'front' : 'back')` on a different garment or when the direction flips; when the ray hits nothing it calls `updateRack(-1, 'side')` (so moving off the popped tee returns it to idle); `pointerleave` does the same. Desktop starts idle (`activeGarmentIndex = -1`, nothing popped).
- **Mobile interaction (< 768px):** `isMobile = window.innerWidth < 768` is evaluated before garment generation; all products are included. `updateMobileRack(activeIndex, immediate)` wraps indices modulo garment count and lays out 3 visible slots: active at `(x: 0, z: 1.5, rotationY: 0)`, left `(active - 1 + n) % n` at `(x: -2, z: 0, rotationY: Math.PI / 2)`, right `(active + 1) % n` at `(x: 2, z: 0, rotationY: Math.PI / 2)`. All other garments are parked out of view at `(baseX, baseY - 12, baseZ)` with side rotation. Touch listeners attach to the canvas only (desktop wheel/pointer/click listeners attach to the container only): `touchstart` stores `touchStartX = changedTouches[0].screenX`; `touchend` computes `deltaX = touchStartX - touchEndX`, where `deltaX > 40` goes next, `deltaX < -40` goes previous, and `Math.abs(deltaX) < 10` is treated as a tap that raycasts with `changedTouches[0]` and only opens the centred active garment. `touchmove` prevents default page scrolling on the canvas. Mobile starts on index `0` (active), and second swipes/taps during a transition are ignored.
- **Breakpoint switching:** `onResize` + `ResizeObserver` update camera/renderer; when crossing 768px (while loaded and not mid-transition) they call `rebuildGarments()` and re-run `setupInteractions()` so the layout and input scheme match the new viewport. `attributeChangedCallback` for `data-products` also rebuilds and re-binds listeners when loaded.
- **Shared click timeline:** desktop click and mobile tap both call `runClickTransition(garment)` under the `isTransitioning` lock. It first `gsap.killTweensOf` every garment/rack transform (so lingering hover/scroll/swipe tweens can't teleport), drops the rack + unclicked shirts (`y: -10`), then in one fluid motion pulls the clicked group to `(0, 4, 12)` (chest centred, `x: 0`), faces it front, shrinks the hanger to 0, and finally pushes it past the lens (`x: 0, z: 17, y: 3` — camera z = 16) so the screen fills with fabric. No scale, so nothing expands off-screen. Fires `garmentClicked { url }` on complete.
- **Lifecycle / cleanup:** each garment clones its shirt and hanger materials immediately at spawn (never shares materials with templates). `clearGarments()` kills in-flight garment tweens and disposes only per-garment cloned materials + their maps; shared template geometries stay alive for rebuilds/breakpoint switches. Full `dispose()` marks `_disposed`, cancels the RAF loop, disposes rack/hanger/garment-blank templates (geometry + materials + textures) and the PMREM environment texture once, and removes the canvas. `boot()`/`loadAssets()` bail if the element disconnected during async loading; `setupInteractions()` is idempotent and `teardownInteractions()` removes every desktop + touch listener.
- ResizeObserver + window resize handle both window and container resizing; wheel/touch scrolling on the canvas is prevented.
