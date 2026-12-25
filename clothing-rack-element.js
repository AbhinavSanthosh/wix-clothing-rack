/**
 * ClothingRackElement
 * Wix Custom Element: interactive 3D clothing rack.
 *
 * Usage in Velo:
 *   $w('#rackElement').setAttribute('data-products', JSON.stringify(products));
 *
 * Dispatches:
 *   garmentClicked { detail: { url } }
 */
class ClothingRackElement extends HTMLElement {
  static get observedAttributes() {
    return [
      'data-products',
      'data-model-hoodie',
      'data-model-tee',
      'data-model-oversized-tee'
    ];
  }

  constructor() {
    super();

    // Runtime refs
    this.container = null;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.clock = null;
    this.raycaster = null;
    this.pointer = null;

    // Interaction state
    this.garments = []; // { id, productUrl, group, mesh, hanger, baseX, baseY, baseZ, index }
    this.activeGarmentIndex = -1;   // -1 = none active; otherwise the popped-out garment index
    this.activeViewMode = 'side';   // 'front' | 'back' | 'side'
    this.isScrolling = false;       // brief lock so hover doesn't fight the wheel
    this.isTransitioning = false;   // locks the scene during the click transition
    this.lastClientX = null;        // last pointer X, for hover direction
    this.scrollZone = null;         // screen rect where the wheel is active
    this.isLoaded = false;
    this._disposed = false;
    this._rafId = null;

    // Mobile / touch interaction state (screens under 768px use an infinite
    // 3-slot carousel over all garments).
    this.isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    this.touchStartX = 0;
    this.touchEndX = 0;
    this._onWheel = null;
    this._onPointerMove = null;
    this._onPointerLeave = null;
    this._onClick = null;
    this._onTouchStart = null;
    this._onTouchMove = null;
    this._onTouchEnd = null;
    this._onTouchCancel = null;

    // Garment blank URLs (override via element attributes or fall back to procedural shapes).
    // Rack and hanger are always generated from primitives.
    this.modelUrls = {
      hoodie: this.getAttribute('data-model-hoodie') || '',
      tee: this.getAttribute('data-model-tee') || '',
      oversizedTee: this.getAttribute('data-model-oversized-tee') || ''
    };

    // Shared loaders / managers
    this.textureLoader = null;
    this.gltfLoader = null;
    this.assets = {
      rack: null,
      hanger: null,
      garmentBlanks: {} // garmentType -> THREE.Group
    };
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  connectedCallback() {
    this.style.display = 'block';
    this.style.width = '100%';
    this.style.height = '100vh';

    this.container = document.createElement('div');
    this.container.style.width = '100%';
    this.container.style.height = '100%';
    this.container.style.position = 'relative';
    this.appendChild(this.container);

    // Loading overlay (removed once assets + first product batch ready)
    this.loadingOverlay = document.createElement('div');
    this.loadingOverlay.textContent = 'Loading rack...';
    Object.assign(this.loadingOverlay.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: '#121212',
      color: '#eee',
      fontFamily: 'sans-serif',
      fontSize: '14px',
      pointerEvents: 'none',
      zIndex: '10'
    });
    this.container.appendChild(this.loadingOverlay);

    this.loadDependencies().then(() => this.boot());

    this._onResize = this.onResize.bind(this);
    window.addEventListener('resize', this._onResize);

    // Interaction listeners are bound in boot() once mobile vs desktop is known:
    // desktop uses wheel/hover/click, mobile uses touch gestures on the canvas.
    this.container.style.touchAction = 'none';

    // Resize observer catches container-only size changes (e.g. Wix layout shifts)
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.onResize());
      this._resizeObserver.observe(this.container);
    }
  }

  disconnectedCallback() {
    window.removeEventListener('resize', this._onResize);
    this.teardownInteractions();
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this.dispose();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (name === 'data-products') {
      this.products = this.parseProducts(newValue);
      if (this.isLoaded) {
        this.rebuildGarments();
        this.setupInteractions();
      }
    }
    if (name.startsWith('data-model-')) {
      const key = name.replace('data-model-', '').replace('oversized-tee', 'oversizedTee');
      this.modelUrls[key] = newValue || '';
    }
  }

  // ---------------------------------------------------------------------------
  // Dependency loading
  // ---------------------------------------------------------------------------

  async loadDependencies() {
    const deps = [
      { name: 'THREE', src: 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js' },
      { name: 'GLTFLoader', src: 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js' },
      { name: 'GSAP', src: 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js' }
    ];

    for (const dep of deps) {
      if (typeof window[dep.name] !== 'undefined') continue;
      await this.injectScript(dep.src);
    }

    if (window.THREE && !window.THREE.GLTFLoader) {
      console.warn('[ClothingRackElement] GLTFLoader did not attach to THREE');
    }
  }

  injectScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(s);
    });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  async boot() {
    if (this._disposed) return;
    this.initThree();
    await this.loadAssets();
    if (this._disposed) return;

    this.products = this.parseProducts(this.getAttribute('data-products'));
    if (!this.products.length) {
      console.log('[ClothingRackElement] No data-products provided; using default sample products.');
      this.products = this.defaultProducts();
    }
    this.buildRack();
    this.rebuildGarments();
    this.setupInteractions();
    this.computeScrollZone();

    this.isLoaded = true;
    if (this.loadingOverlay) {
      this.loadingOverlay.style.opacity = '0';
      setTimeout(() => this.loadingOverlay.remove(), 300);
    }

    this.animate();
  }

  initThree() {
    const width = this.clientWidth || window.innerWidth;
    const height = this.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    // Stored in linear space so it renders as the intended #121212 in sRGB output.
    this.scene.background = new THREE.Color(0x121212).convertSRGBToLinear();

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    this.camera.position.set(0, 2.5, 16);
    this.camera.lookAt(0, 2.5, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // sRGB output + filmic tone mapping (r128 API; r152+ uses outputColorSpace/SRGBColorSpace).
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    this.container.appendChild(this.renderer.domElement);

    // Balanced studio lighting: soft ambient fill + a single key directional.
    const ambient = new THREE.AmbientLight(0xffffff, 0.4);
    this.scene.add(ambient);

    // Main key light: above, in front, and to the side for fabric fold shadows.
    const dir = new THREE.DirectionalLight(0xffffff, 1.2);
    dir.position.set(5, 10, 5);
    dir.castShadow = true;
    dir.shadow.mapSize.width = 1024;
    dir.shadow.mapSize.height = 1024;
    dir.shadow.camera.near = 0.5;
    dir.shadow.camera.far = 25;
    dir.shadow.bias = -0.001;
    this.scene.add(dir);

    // Reflective environment so the metal actually reads as metal.
    this.buildEnvironment();

    this.textureLoader = new THREE.TextureLoader();
    this.gltfLoader = new window.THREE.GLTFLoader();

    this.clock = new THREE.Clock();
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
  }

  // Build a small procedural "studio" environment map. Metalness = 1.0 materials
  // reflect their surroundings, so without this the chrome would read as flat black.
  buildEnvironment() {
    if (!this.renderer || typeof THREE.PMREMGenerator !== 'function') return;
    try {
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x0a0a0a);

      const addPanel = (w, h, color, pos) => {
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(w, h),
          new THREE.MeshBasicMaterial({ color })
        );
        mesh.position.set(pos[0], pos[1], pos[2]);
        mesh.lookAt(0, 0, 0);
        envScene.add(mesh);
        return mesh;
      };

      // Emissive softbox-style panels that will streak across the chrome.
      addPanel(16, 5, new THREE.Color(0xffffff).multiplyScalar(6), [0, 9, 0]);   // top strip
      addPanel(9, 7, new THREE.Color(0xffffff).multiplyScalar(3), [-7, 3, 6]);   // left softbox
      addPanel(9, 7, new THREE.Color(0xffffff).multiplyScalar(2), [7, 3, 5]);    // right softbox
      addPanel(22, 12, new THREE.Color(0x445577).multiplyScalar(1.5), [0, 0, -9]); // cool backdrop

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envMap = pmrem.fromScene(envScene, 0.04).texture;
      this.scene.environment = envMap;

      envScene.traverse((o) => {
        if (o.isMesh) {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        }
      });
      pmrem.dispose();
    } catch (err) {
      console.warn('[ClothingRackElement] Environment map generation skipped:', err);
    }
  }

  // ---------------------------------------------------------------------------
  // Asset loading
  // ---------------------------------------------------------------------------

  async loadAssets() {
    const loadGltf = (url) =>
      new Promise((resolve) => {
        if (!url) return resolve(null);
        this.gltfLoader.load(url, (gltf) => resolve(gltf.scene), undefined, () => resolve(null));
      });

    // Rack and hangers are always generated from primitives (no external GLB).
    this.assets.rack = this.buildProceduralRack();
    this.assets.hanger = this.buildProceduralHanger();

    // For now only tee blanks are supported.
    const url = this.modelUrls.tee || 'assets/tee.glb';
    const teeModel = url ? await loadGltf(url) : null;
    if (this._disposed) return;

    if (teeModel) {
      // Scale to a consistent garment height (rack top bar is now at y=5).
      const box = new THREE.Box3().setFromObject(teeModel);
      const size = new THREE.Vector3();
      box.getSize(size);
      if (size.y > 0.001) {
        teeModel.scale.setScalar(3.0 / size.y);
      }
    }

    this.assets.garmentBlanks = {
      tee: teeModel || this.buildProceduralGarment('tee')
    };
  }

  buildProceduralRack() {
    // Suspended premium rod: a single thick bar hung from the ceiling by cables.
    // No floor or legs — the rack floats.
    const group = new THREE.Group();

    // High-end dark chrome / gunmetal.
    const metalMat = new THREE.MeshPhysicalMaterial({
      color: 0x222222,
      metalness: 1.0,
      roughness: 0.3,
      clearcoat: 0.5,
      clearcoatRoughness: 0.2
    });

    const BAR_Y = 5;          // rod centre height (garments hang here)
    const BAR_R = 0.15;       // rod radius
    const BAR_LENGTH = 14;    // total rod length along X
    const BAR_HALF = BAR_LENGTH / 2;
    const CAP_R = BAR_R + 0.04; // polished end-cap radius

    // Main rod (horizontal along X).
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(BAR_R, BAR_R, BAR_LENGTH, 48), metalMat);
    rod.rotation.z = Math.PI / 2;
    rod.position.y = BAR_Y;
    rod.castShadow = true;
    rod.receiveShadow = true;
    group.add(rod);

    // Polished end caps (ball finials) so the rod doesn't read as a hollow pipe.
    const capGeo = new THREE.SphereGeometry(CAP_R, 32, 16);
    [BAR_HALF, -BAR_HALF].forEach((x) => {
      const cap = new THREE.Mesh(capGeo, metalMat);
      cap.position.set(x, BAR_Y, 0);
      cap.castShadow = true;
      cap.receiveShadow = true;
      group.add(cap);
    });

    return group;
  }

  buildProceduralHanger() {
    const group = new THREE.Group();

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.6, metalness: 0.05 });
    const metalMat = new THREE.MeshPhysicalMaterial({
      color: 0xd8d8d8,
      metalness: 1.0,
      roughness: 0.15,
      clearcoat: 0.6,
      clearcoatRoughness: 0.1
    });

    // Group origin = rack bar centre (radius 0.15). Metal hook wraps the bar.
    // The garment group later rotates -PI/2 around Y, so the hook torus is left in
    // its default orientation (hole along local Z); after that rotation its hole
    // runs along the world X bar and the arch curves over the top of the rod.
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.03, 16, 48, Math.PI), metalMat);
    hook.castShadow = true;
    group.add(hook);

    // Stem from the hook down to the body (lengthened to reach the lowered body).
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.65, 16), metalMat);
    stem.position.y = -0.325;
    stem.castShadow = true;
    group.add(stem);

    // Hanger body: extruded 2D profile with sloping shoulders. Narrowed and thinned,
    // and lowered so the wood is fully enveloped by the shirt's collar — only the
    // metal hook + stem poke out of the neck hole.
    const W = 0.65; // shoulder half-width (narrower so tips stay inside the fabric)
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.65);    // top centre (under the hook)
    shape.lineTo(W, -0.85);    // slope down to right shoulder edge
    shape.lineTo(W, -1.00);    // right edge thickness
    shape.lineTo(-W, -1.00);   // bottom edge across
    shape.lineTo(-W, -0.85);   // left edge thickness
    shape.lineTo(0, -0.65);    // slope back up to top centre
    shape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.02,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.005,
      bevelSegments: 2
    });
    const body = new THREE.Mesh(bodyGeo, woodMat);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    return group;
  }

  buildProceduralGarment(type) {
    const group = new THREE.Group();
    let w, h, d, color;

    switch (type) {
      case 'hoodie':
        w = 0.42; h = 0.62; d = 0.12; color = 0xcc4444;
        break;
      case 'oversizedTee':
      case 'oversized-tee':
        w = 0.48; h = 0.58; d = 0.09; color = 0x44cc88;
        break;
      default:
        w = 0.42; h = 0.58; d = 0.08; color = 0x4488cc;
    }

    const geo = new THREE.BoxGeometry(w, h, d, 4, 6, 2);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = -h / 2 - 0.02;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    return group;
  }

  // ---------------------------------------------------------------------------
  // Data parsing
  // ---------------------------------------------------------------------------

  defaultProducts() {
    return [
      { id: 'default-1', garmentType: 'tee', color: '#ef4444', productUrl: '/product-page/tee-1' },
      { id: 'default-2', garmentType: 'tee', color: '#3b82f6', productUrl: '/product-page/tee-2' },
      { id: 'default-3', garmentType: 'tee', color: '#22c55e', productUrl: '/product-page/tee-3' },
      { id: 'default-4', garmentType: 'tee', color: '#f59e0b', productUrl: '/product-page/tee-4' },
      { id: 'default-5', garmentType: 'tee', color: '#8b5cf6', productUrl: '/product-page/tee-5' },
      { id: 'default-6', garmentType: 'tee', color: '#ec4899', productUrl: '/product-page/tee-6' },
      { id: 'default-7', garmentType: 'tee', color: '#14b8a6', productUrl: '/product-page/tee-7' }
    ];
  }

  parseProducts(raw) {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      console.warn('[ClothingRackElement] Invalid data-products JSON', e);
      return [];
    }
  }

  // ---------------------------------------------------------------------------
  // Scene construction
  // ---------------------------------------------------------------------------

  buildRack() {
    if (!this.assets.rack) return;

    this.assets.rack.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    // Rack parts already have absolute positions; keep the group at the origin.
    this.scene.add(this.assets.rack);
  }

  clearGarments() {
    const hasGsap = typeof gsap !== 'undefined';

    // Dispose only per-garment cloned materials (and their unique textures).
    // Geometries are shared with the blank/hanger templates and are disposed
    // once in dispose(), not per garment.
    const disposeMaterials = (node) => {
      node.traverse((child) => {
        if (!child.isMesh || !child.material) return;
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach((mat) => {
          if (!mat) return;
          if (mat.map) mat.map.dispose();
          mat.dispose();
        });
      });
    };

    for (const g of this.garments) {
      // Stop in-flight swipe/hover/drop tweens before removing the group.
      if (hasGsap) {
        gsap.killTweensOf(g.group.position);
        gsap.killTweensOf(g.group.rotation);
        if (g.hanger) gsap.killTweensOf(g.hanger.scale);
      }
      if (this.scene) this.scene.remove(g.group);
      if (g.mesh) disposeMaterials(g.mesh);
      if (g.hanger) disposeMaterials(g.hanger);
    }
    this.garments = [];
  }

  rebuildGarments() {
    this.clearGarments();
    if (!this.products.length) return;

    // Mobile view (< 768px) uses an infinite 3-slot carousel over ALL products;
    // desktop shows all garments inline along the rod.
    const isMobile = window.innerWidth < 768;
    this.isMobile = isMobile;

    // Mobile uses the full product list in an infinite 3-slot circular carousel
    // (active in the centre, previous on the left, next on the right).
    const spacing = isMobile ? 2.0 : 1.6;
    const totalWidth = (this.products.length - 1) * spacing;
    const startX = -totalWidth / 2;

    this.products.forEach((product, index) => {
      this.spawnGarment(product, startX + index * spacing, index);
    });

    if (isMobile) {
      // Mobile always has a centred active item (the carousel's current index).
      this.updateMobileRack(0, true);
    } else {
      // Desktop starts idle — no garment popped out.
      this.activeGarmentIndex = -1;
      this.activeViewMode = 'side';
    }
  }

  spawnGarment(product, x, index) {
    // For now every garment uses the tee blank regardless of garmentType.
    const blank = this.assets.garmentBlanks.tee;

    // Group is the pivot point at the rack bar centre.
    const group = new THREE.Group();

    // Shirt: the tee.glb is modelled right-side up (neck hole at +Y, hem at -Y),
    // so no flip is needed — just offset it down so its neck sits on the hanger.
    const shirt = blank.clone();
    // Clone the shirt materials immediately (not just in the async texture path)
    // so every garment owns its materials from the start and clearGarments() can
    // safely dispose them without touching the shared blank template.
    shirt.traverse((child) => {
      if (child.isMesh && child.material) {
        child.material = child.material.clone();
        child.material.map = null;
        child.material.roughness = 0.9;
        child.material.metalness = 0.0;
        child.material.needsUpdate = true;
      }
    });
    const shirtBox = new THREE.Box3().setFromObject(shirt);
    const SHOULDER_Y = -0.3; // collar sits just below the hook so the hanger hides inside the shirt
    shirt.position.y = SHOULDER_Y - shirtBox.max.y;
    group.add(shirt);

    // Hanger at the group origin (hook rests on the bar). Clone its materials too,
    // so each garment's hanger can be faded / scaled independently during a click.
    const hanger = this.assets.hanger.clone();
    hanger.traverse((child) => {
      if (child.isMesh && child.material) {
        child.material = child.material.clone();
        child.material.needsUpdate = true;
      }
    });
    group.add(hanger);

    // Plain colour (or texture if provided) — materials were cloned above, so
    // garments never share/overwrite, and behave like matte cotton.
    const color = product.color ? new THREE.Color(product.color) : null;
    const applyColor = () => {
      shirt.traverse((child) => {
        if (child.isMesh && child.material) {
          child.material.map = null;
          child.material.roughness = 0.9;
          child.material.metalness = 0.0;
          child.material.needsUpdate = true;
          if (color) child.material.color.copy(color);
        }
      });
    };

    if (product.textureUrl && this.textureLoader) {
      this.textureLoader.load(
        product.textureUrl,
        (texture) => {
          texture.flipY = false;
          texture.encoding = THREE.sRGBEncoding; // r128 equivalent of texture.colorSpace = SRGBColorSpace
          shirt.traverse((child) => {
            if (child.isMesh && child.material) {
              child.material.map = texture;
              child.material.roughness = 0.9;
              child.material.metalness = 0.0;
              child.material.needsUpdate = true;
            }
          });
        },
        undefined,
        () => applyColor()
      );
    } else {
      applyColor();
    }

    group.position.set(x, 5, 0);
    group.rotation.y = -Math.PI / 2; // hang sideways by default, front facing left
    this.scene.add(group);

    // Store base positions so garments always know where they belong.
    group.userData.baseX = x;
    group.userData.baseY = 5;
    group.userData.baseZ = 0;

    // Store metadata on the group's userData so raycaster can identify it
    group.userData.garmentId = product.id;
    group.userData.index = index;
    shirt.traverse((child) => {
      if (child.isMesh) child.userData = { garmentId: product.id, index };
    });

    this.garments.push({
      id: product.id,
      productUrl: product.productUrl,
      type: 'tee',
      group,
      mesh: shirt,
      hanger,
      baseX: x,
      baseY: 5,
      baseZ: 0,
      index
    });
  }

  // ---------------------------------------------------------------------------
  // Interaction
  // ---------------------------------------------------------------------------

  // Bind the input scheme for the current viewport: wheel/hover/click on desktop,
  // touch swipe/tap on the canvas for mobile. Safe to call again after a breakpoint
  // switch or a rebuild from data-products changes.
  setupInteractions() {
    this.teardownInteractions();

    if (this.isMobile) {
      const canvas = this.renderer && this.renderer.domElement;
      if (!canvas) return;
      this._onTouchStart = this.onTouchStart.bind(this);
      this._onTouchMove = this.onTouchMove.bind(this);
      this._onTouchEnd = this.onTouchEnd.bind(this);
      this._onTouchCancel = this.onTouchCancel.bind(this);
      canvas.addEventListener('touchstart', this._onTouchStart, { passive: true });
      canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
      canvas.addEventListener('touchend', this._onTouchEnd, { passive: false });
      canvas.addEventListener('touchcancel', this._onTouchCancel, { passive: true });
      return;
    }

    if (!this.container) return;
    this._onWheel = this.onWheel.bind(this);
    this._onPointerMove = this.onPointerMove.bind(this);
    this._onPointerLeave = this.onPointerLeave.bind(this);
    this._onClick = this.onClick.bind(this);
    this.container.addEventListener('wheel', this._onWheel, { passive: false });
    this.container.addEventListener('pointermove', this._onPointerMove);
    this.container.addEventListener('pointerleave', this._onPointerLeave);
    this.container.addEventListener('click', this._onClick);
  }

  teardownInteractions() {
    if (this.container) {
      if (this._onWheel) this.container.removeEventListener('wheel', this._onWheel);
      if (this._onPointerMove) this.container.removeEventListener('pointermove', this._onPointerMove);
      if (this._onPointerLeave) this.container.removeEventListener('pointerleave', this._onPointerLeave);
      if (this._onClick) this.container.removeEventListener('click', this._onClick);
    }
    const canvas = this.renderer && this.renderer.domElement;
    if (canvas) {
      if (this._onTouchStart) canvas.removeEventListener('touchstart', this._onTouchStart);
      if (this._onTouchMove) canvas.removeEventListener('touchmove', this._onTouchMove);
      if (this._onTouchEnd) canvas.removeEventListener('touchend', this._onTouchEnd);
      if (this._onTouchCancel) canvas.removeEventListener('touchcancel', this._onTouchCancel);
    }
    this._onWheel = null;
    this._onPointerMove = null;
    this._onPointerLeave = null;
    this._onClick = null;
    this._onTouchStart = null;
    this._onTouchMove = null;
    this._onTouchEnd = null;
    this._onTouchCancel = null;
  }

  onResize() {
    if (!this.camera || !this.renderer || !this.container) return;
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);

    // Crossing the 768px breakpoint swaps between the full desktop rack and the
    // 3-item mobile carousel (and swaps the input listeners to match).
    const isMobileNow = window.innerWidth < 768;
    if (this.isLoaded && !this.isTransitioning && isMobileNow !== this.isMobile) {
      this.rebuildGarments();
      this.setupInteractions();
    }

    this.computeScrollZone();
  }

  // Screen-space rectangle around the rack. The wheel only cycles garments while the
  // pointer is inside this zone, so the rest of the page can still scroll normally.
  computeScrollZone() {
    if (!this.camera || !this.container) return;
    const rect = this.container.getBoundingClientRect();

    const corners = [
      [-7.5, 1.0, -1.6], [7.5, 1.0, -1.6], [-7.5, 6.0, -1.6], [7.5, 6.0, -1.6],
      [-7.5, 1.0, 1.6], [7.5, 1.0, 1.6], [-7.5, 6.0, 1.6], [7.5, 6.0, 1.6]
    ];
    const v = new THREE.Vector3();
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const [x, y, z] of corners) {
      v.set(x, y, z).project(this.camera);
      const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left;
      const sy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
      l = Math.min(l, sx); r = Math.max(r, sx);
      t = Math.min(t, sy); b = Math.max(b, sy);
    }
    this.scrollZone = { left: l, top: t, right: r, bottom: b };
  }

  onWheel(event) {
    if (this.isTransitioning || this.isScrolling || !this.garments.length) return;

    // Only hijack the wheel inside the rack's active box; elsewhere let the page scroll.
    if (this.scrollZone) {
      const inside = event.clientX >= this.scrollZone.left && event.clientX <= this.scrollZone.right &&
                     event.clientY >= this.scrollZone.top && event.clientY <= this.scrollZone.bottom;
      if (!inside) return;
    }
    event.preventDefault();

    const isScrollingDown = event.deltaY > 0;
    const n = this.garments.length;
    let next;
    if (this.activeGarmentIndex < 0) {
      // Idle (nothing popped): down starts at the first garment, up at the last.
      next = isScrollingDown ? 0 : n - 1;
    } else {
      next = isScrollingDown
        ? (this.activeGarmentIndex + 1) % n
        : (this.activeGarmentIndex - 1 + n) % n;
    }

    // Scroll only picks the index + view mode; the master function does the rest.
    this.updateRack(next, isScrollingDown ? 'front' : 'back');

    // Brief lock so a resting cursor can't immediately override the scroll.
    this.isScrolling = true;
    setTimeout(() => { this.isScrolling = false; }, 300);
  }

  pickGarment(event) {
    if (!this.pointer || !this.raycaster || !this.camera || !this.container) return null;

    const rect = this.container.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const targets = [];
    this.garments.forEach((g) => {
      g.mesh.traverse((child) => {
        if (child.isMesh) targets.push(child);
      });
    });

    const intersects = this.raycaster.intersectObjects(targets, false);
    if (!intersects.length) return null;
    const hitId = intersects[0].object.userData.garmentId;
    return this.garments.find((g) => g.id === hitId) || null;
  }

  // Master state + animation function. Called by BOTH scroll and hover, so the two
  // inputs never fight: it resets every garment, then applies one active view.
  //   newIndex: garment index to pop, or -1 for none.
  //   viewMode: 'front' | 'back' | 'side'.
  updateRack(newIndex, viewMode) {
    this.activeGarmentIndex = newIndex;
    this.activeViewMode = viewMode;
    const hasActive = newIndex >= 0 && viewMode !== 'side';

    this.garments.forEach((g) => {
      let x = g.baseX;
      let z = g.baseZ;
      let rotationY = -Math.PI / 2; // side profile (face left)
      let rotationX = 0;

      if (hasActive && g.index === newIndex) {
        // Active: pop forward + tilt (no Y lift, so the hook stays on the rod).
        z = g.baseZ + 1.5;
        rotationX = -0.15;
        rotationY = viewMode === 'front' ? 0 : -Math.PI; // back = clockwise
      } else if (hasActive) {
        // Neighbour: slide away from the active item along the bar.
        const direction = g.index < newIndex ? -1 : 1;
        const distance = Math.abs(g.index - newIndex);
        const slide = Math.max(0.3, 0.8 / distance);
        x = g.baseX + direction * slide;
      }
      // else: no active → every garment rests at baseX / side profile.

      gsap.to(g.group.position, { x, y: g.baseY, z, duration: 0.4, ease: 'power2.out' });
      gsap.to(g.group.rotation, { y: rotationY, x: rotationX, duration: 0.4, ease: 'power2.out' });
    });
  }

  // Mobile layout: 3 visible slots rotating through ALL garments in a circular
  // buffer, so the carousel loops infinitely (indices wrap modulo garment count).
  //   active : centre (x = 0), pulled forward (z = 1.5), facing front (rotationY = 0)
  //   left   : (active - 1 + n) % n at x = -2, z = 0, side profile (rotationY = Math.PI / 2)
  //   right  : (active + 1) % n     at x = +2, z = 0, side profile (rotationY = Math.PI / 2)
  // Every other garment is parked below the viewport until it rotates into a slot.
  updateMobileRack(activeIndex, immediate = false) {
    const total = this.garments.length;
    if (!total) return;

    const index = ((activeIndex % total) + total) % total;
    this.activeGarmentIndex = index;
    this.activeViewMode = 'front';

    const leftIndex = (index - 1 + total) % total;
    const rightIndex = (index + 1) % total;

    const slots = new Map();
    slots.set(index, { x: 0, z: 1.5, rotationY: 0 });
    if (total > 1) slots.set(leftIndex, { x: -2, z: 0, rotationY: Math.PI / 2 });
    if (total > 2) slots.set(rightIndex, { x: 2, z: 0, rotationY: Math.PI / 2 });

    this.garments.forEach((garment, i) => {
      const slot = slots.get(i);
      const position = slot
        ? { x: slot.x, y: garment.baseY, z: slot.z }
        : { x: garment.baseX, y: garment.baseY - 12, z: garment.baseZ }; // parked off-screen
      const rotation = slot
        ? { x: 0, y: slot.rotationY, z: 0 }
        : { x: 0, y: -Math.PI / 2, z: 0 };

      // Kill in-flight swipe tweens so fast successive swipes never fight.
      gsap.killTweensOf(garment.group.position);
      gsap.killTweensOf(garment.group.rotation);

      if (immediate) {
        gsap.set(garment.group.position, position);
        gsap.set(garment.group.rotation, rotation);
      } else {
        gsap.to(garment.group.position, { ...position, duration: 0.4, ease: 'power2.out' });
        gsap.to(garment.group.rotation, { ...rotation, duration: 0.4, ease: 'power2.out' });
      }
    });
  }

  onPointerMove(event) {
    // Don't let a resting cursor fight a scroll animation or the click transition.
    if (this.isScrolling || this.isTransitioning) return;

    const deltaX = this.lastClientX == null ? 0 : event.clientX - this.lastClientX;
    this.lastClientX = event.clientX;

    const garment = this.pickGarment(event);
    if (!garment) {
      // Mouse moved off the active tee → return it to its idle side profile.
      if (this.activeGarmentIndex !== -1) {
        this.updateRack(-1, 'side');
      }
      return;
    }

    // Hover direction: left→right shows the front, right→left shows the back.
    const viewMode = deltaX >= 0 ? 'front' : 'back';
    if (garment.index !== this.activeGarmentIndex || (deltaX !== 0 && viewMode !== this.activeViewMode)) {
      this.updateRack(garment.index, viewMode);
    }
  }

  onPointerLeave() {
    this.lastClientX = null;
    // Mouse left the rack → reset everything to the side profile (nothing active).
    if (!this.isScrolling && !this.isTransitioning) {
      this.updateRack(-1, 'side');
    }
  }

  // ---------------------------------------------------------------------------
  // Mobile touch controls: swipe = circular carousel, tap = open active garment
  // ---------------------------------------------------------------------------

  onTouchStart(event) {
    if (this.isTransitioning) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;
    this.touchStartX = touch.screenX;
  }

  onTouchMove(event) {
    // Keep the page from scrolling while swiping the carousel on the canvas.
    if (event.cancelable) event.preventDefault();
  }

  onTouchCancel() {
    this.touchStartX = 0;
    this.touchEndX = 0;
  }

  onTouchEnd(event) {
    if (this.isTransitioning) return;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!touch) return;

    this.touchEndX = touch.screenX;
    const deltaX = this.touchStartX - this.touchEndX;

    const total = this.garments.length;
    if (!total) return;
    const current = this.activeGarmentIndex < 0 ? 0 : this.activeGarmentIndex;

    if (deltaX > 40) {
      // Swiped left → next garment in the circular buffer (wraps over all garments).
      const activeIndex = (current + 1) % total;
      this.updateMobileRack(activeIndex);
    } else if (deltaX < -40) {
      // Swiped right → previous garment in the circular buffer.
      const activeIndex = (current - 1 + total) % total;
      this.updateMobileRack(activeIndex);
    } else if (Math.abs(deltaX) < 10) {
      // Tap: raycast at the touch point; only the centred active T-shirt opens.
      const garment = this.pickGarment(touch);
      if (garment && garment.index === this.activeGarmentIndex) {
        this.runClickTransition(garment);
      }
    }
  }

  onClick(event) {
    if (this.isTransitioning || this.isScrolling) return;

    const garment = this.pickGarment(event);
    if (!garment) return;
    // Only the active garment opens its product page.
    if (garment.index !== this.activeGarmentIndex) return;

    this.runClickTransition(garment);
  }

  // Shared "pull and fill" click timeline — used by desktop click and mobile tap.
  runClickTransition(garment) {
    if (this.isTransitioning) return;

    // Lock the scene: wheel + hover + further clicks/taps are ignored until redirect.
    this.isTransitioning = true;

    const group = garment.group;
    const hanger = garment.hanger;
    const others = this.garments.filter((g) => g !== garment);

    // Kill any lingering hover/scroll tweens so the click starts cleanly. (Using
    // `overwrite: true` on the tweens below would make the sequenced click tweens
    // kill each other and reintroduce the teleport, so we kill explicitly instead.)
    this.garments.forEach((g) => {
      gsap.killTweensOf(g.group.position);
      gsap.killTweensOf(g.group.rotation);
      gsap.killTweensOf(g.hanger.scale);
    });
    if (this.assets.rack) gsap.killTweensOf(this.assets.rack.position);

    // Drop the rack and the unclicked shirts in one independent, parallel motion.
    if (this.assets.rack) {
      gsap.to(this.assets.rack.position, { y: -10, duration: 1, ease: 'power2.inOut' });
    }
    others.forEach((g) => {
      gsap.to(g.group.position, { y: -10, duration: 1, ease: 'power2.inOut' });
    });

    const tl = gsap.timeline({
      onComplete: () => {
        this.dispatchEvent(
          new CustomEvent('garmentClicked', {
            detail: { url: garment.productUrl },
            bubbles: true,
            composed: true
          })
        );
      }
    });

    // One fluid pull to the camera: centre the chest (not the collar), face front,
    // and shrink the hanger away.
    tl.to(group.position, { x: 0, y: 4.0, z: 12, duration: 0.8, ease: 'power2.out' }, 0);
    tl.to(group.rotation, { x: 0, y: 0, z: 0, duration: 0.8, ease: 'power2.out' }, 0);
    tl.to(hanger.scale, { x: 0, y: 0, z: 0, duration: 0.4 }, 0);

    // Camera penetration wipe: push the shirt past the lens (camera z = 16) so the
    // screen fills with the fabric colour — no scale, so nothing expands off-screen.
    // `x: 0` is re-stated explicitly so the shirt stays pinned to the screen centre
    // as it approaches (never drifting back toward its rack slot).
    tl.to(group.position, { x: 0, z: 17, y: 3.0, duration: 0.6, ease: 'power2.in' }, 0.8);
  }

  // ---------------------------------------------------------------------------
  // Loop
  // ---------------------------------------------------------------------------

  animate() {
    if (!this.renderer || this._disposed) return;
    this._rafId = requestAnimationFrame(() => this.animate());
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._disposed = true;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    this.clearGarments();

    if (typeof gsap !== 'undefined' && this.assets.rack) {
      gsap.killTweensOf(this.assets.rack.position);
    }

    // Dispose a material along with any textures it owns (except the shared
    // environment texture, which is released once below).
    const disposeMaterial = (mat) => {
      if (!mat) return;
      Object.keys(mat).forEach((key) => {
        const value = mat[key];
        if (value && value.isTexture && value !== this.scene.environment) {
          value.dispose();
        }
      });
      mat.dispose();
    };
    const disposeTree = (root) => {
      if (!root) return;
      root.traverse((child) => {
        if (!child.isMesh) return;
        if (child.geometry) child.geometry.dispose();
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach(disposeMaterial);
      });
    };

    // Template geometries/materials are shared by all garment clones, so they
    // are released here (not per garment in clearGarments).
    disposeTree(this.assets.rack);
    disposeTree(this.assets.hanger);
    Object.keys(this.assets.garmentBlanks).forEach((key) => {
      disposeTree(this.assets.garmentBlanks[key]);
    });
    this.assets.rack = null;
    this.assets.hanger = null;
    this.assets.garmentBlanks = {};

    if (this.scene) {
      if (this.scene.environment && this.scene.environment.isTexture) {
        this.scene.environment.dispose();
      }
      this.scene.environment = null;
    }

    if (this.renderer) {
      this.renderer.dispose();
      if (this.container && this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
    }

    this.isLoaded = false;
  }
}

customElements.define('clothing-rack-element', ClothingRackElement);
