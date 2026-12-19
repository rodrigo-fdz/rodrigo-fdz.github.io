/* Portfolio: contacto, pausa de movimiento, película, tramos de texto y escenas 3D.
   El texto y el contacto no esperan a three.js: las escenas se cargan después del evento load. */

const root = document.documentElement;
const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => [...c.querySelectorAll(s)];
const PI = Math.PI, DEG = PI / 180;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const reduced = root.classList.contains("rm");
const no3d = () => root.classList.contains("no3d");
// «compact» = móvil o tableta: modelos montados, sin despiece por scroll y con el motor más ligero.
// La clase la pone el script de la cabecera de index.html; aquí solo se reevalúa al redimensionar.
const compactQuery = () => matchMedia("(max-width: 999px)").matches || matchMedia("(pointer: coarse)").matches;
const compact = () => root.classList.contains("compact");
addEventListener("resize", () => root.classList.toggle("compact", compactQuery()));

// El correo y el teléfono se montan aquí para que los bots que buscan direcciones no los vean en el HTML
$$("[data-u]").forEach((a) => {
  const e = a.dataset.u + "@" + a.dataset.d;
  a.href = "mailto:" + e;
  if (a.hasAttribute("data-show")) a.textContent = e;
});
$$("[data-p]").forEach((a) => {
  const p = a.dataset.p.replace("|", " ");
  a.href = "tel:" + p.replace(/\s/g, "");
  a.textContent = p;
});

/* ---------- Estado de movimiento, película y bucle ---------- */
let paused = reduced;   // con movimiento reducido todo arranca parado
let simT = 0;           // tiempo de simulación de los modelos (no avanza en pausa)
let last = performance.now();
let raf = 0;
let engine = null;

const bar = $(".bar"), hero = $(".hero"), motionBtn = $("#motion");

// El hero (otro módulo, con su propio renderer) es independiente del motor de los proyectos.
// Si hero.js falla o no existe, el texto del hero se queda visible.
import("./hero.js")
  .then((m) => m.mountHero(hero))
  .catch(() => {
    // Sin hero.js: se quita el cargador y se deja el texto a la vista, por debajo de la barra
    $(".hero-loader", hero)?.remove();
    hero.style.paddingTop = "88px";
    hero.setAttribute("data-phase", "ready");
  });

function applyMotion() {
  const label = paused ? "Play motion" : "Pause motion";
  motionBtn.classList.toggle("is-paused", paused);
  motionBtn.setAttribute("aria-label", label);
  $("span", motionBtn).textContent = label;
  document.documentElement.dataset.motion = paused ? "paused" : "playing";
  document.dispatchEvent(new CustomEvent("motionchange", { detail: { paused } }));
  wake();
}
motionBtn.addEventListener("click", () => { paused = !paused; applyMotion(); });
document.addEventListener("visibilitychange", wake);

function wake() { if (!raf) raf = requestAnimationFrame(frame); }
addEventListener("scroll", wake, { passive: true });
addEventListener("resize", wake);

/* ---------- Secciones de lanzamiento: tramos de texto según el progreso ---------- */
const launches = $$(".launch").map((el) => ({
  el, pin: $(".pin", el), stage: $(".stage", el), key: el.dataset.model,
  beats: $$("[data-at]", el), clip: $(".clip", el), p: 0, clipOn: false, inView: false,
}));
const scrubOn = () => !reduced && !no3d() && !compact();

for (const s of launches) {
  if (!s.clip) continue;
  const v = $("video", s.clip);
  s.v = v;
  v.addEventListener("pause", () => { if (!v._auto) v._held = true; v._auto = false; });
  v.addEventListener("play", () => { v._held = false; });
  new IntersectionObserver(([e]) => { s.inView = e.isIntersecting; syncClip(s); }, { threshold: 0.5 }).observe(v);
}
// El vídeo real corre en silencio mientras se ve; si el visitante lo pausa, se queda pausado
function syncClip(s) {
  if (!s.v) return;
  const want = !reduced && s.inView && (s.clipOn || !scrubOn());
  if (want) { if (!s.v._held && s.v.paused) s.v.play().catch(() => {}); }
  else if (!s.v.paused) { s.v._auto = true; s.v.pause(); }
}

function updateText() {
  // En móvil la barra se rellena en cuanto se baja un poco (el robot de puntos cruzaría el nombre)
  bar.classList.toggle("solid", scrollY > (innerWidth <= 560 ? 8 : hero.offsetHeight - 64));
  if (!scrubOn()) return;
  const vh = innerHeight;
  for (const s of launches) {
    const r = s.el.getBoundingClientRect();
    s.p = clamp(-r.top / Math.max(1, r.height - s.pin.offsetHeight));
    const entering = r.top < vh * 0.45;
    for (const b of s.beats) {
      // en móvil los tramos entran antes (progreso más corto) para no dejar huecos en blanco
      const at = parseFloat(b.dataset.at) * (innerWidth <= 999 ? 0.6 : 1);
      const on = at === 0 ? entering : s.p >= at;
      if (b._on === on) continue;
      b._on = on;
      b.classList.toggle("on", on);
      if (b === s.clip) { s.clipOn = on; syncClip(s); }
    }
  }
}

function frame(now) {
  raf = 0;
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!paused) simT += dt;
  updateText();
  if (engine && engine.render(now, dt)) wake();
}

/* ---------- Motor 3D ---------- */
const STATES = 9;      // estados de montaje muestreados para el encuadre
const SM = compact() ? 512 : 2048;   // mapa de sombras

function fail(e) {
  console.warn("3D no disponible, se muestra solo el texto.", e);
  root.classList.add("no3d");
  engine = null;
  wake();
}

async function boot3d() {
  if (no3d()) return;
  try {
    const THREE = await import("three");
    const [{ RoomEnvironment }, MA, MB] = await Promise.all([
      import("three/addons/environments/RoomEnvironment.js"),
      import("./models-a.js"),
      import("./models-b.js"),
    ]);
    engine = createEngine(THREE, RoomEnvironment, { ...MA.MODELS, ...MB.MODELS }, MA.loadCncAssets);
  } catch (e) { fail(e); }
}

function createEngine(THREE, RoomEnvironment, BUILDERS, loadCncAssets) {
  const canvas = $("#gl");
  const light = compact();   // en móvil: sin antialias, píxeles a 1,5 como mucho y sombra sencilla
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !light, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, light ? 1.5 : 1.75));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = light ? THREE.PCFShadowMap : THREE.VSMShadowMap;   // VSM: sombra de contacto suave (pesa)
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  pm.dispose();

  let CW = 0, CH = 0;
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w !== CW || h !== CH) { CW = w; CH = h; renderer.setSize(w, h, false); }
  }
  addEventListener("resize", resize);
  resize();

  // Un elemento por escenario: los cuatro principales y las cuatro filas compactas
  const items = [];
  for (const s of launches) items.push({ kind: "main", key: s.key, sec: s, el: s.el, stage: s.stage });
  $$(".row").forEach((el) => items.push({ kind: "row", key: el.dataset.model, el, stage: $(".stage", el) }));
  for (const it of items) {
    Object.assign(it, { built: false, drag: 0, vel: 0, dragging: false, spin: 0, cut: 0, runStart: null, t0: null, trig: false });
    attachDrag(it);
  }

  /* --- construcción de cada escena --- */
  let cncAssets;
  async function build(it) {
    let assets;
    if (it.key === "cnc") {
      cncAssets = cncAssets || loadCncAssets(new URL("./", import.meta.url)).catch((e) => { console.warn("CNC assets", e); });
      assets = await cncAssets;
    }
    const m = BUILDERS[it.key](THREE, { assets });
    const scene = new THREE.Scene();
    scene.environment = env;
    scene.environmentIntensity = 0.5;
    const key = new THREE.DirectionalLight("#FFF4E8", 2.4);
    key.position.set(-1.6, 11, 1.4);   // casi cenital: la sombra cae bajo la pieza
    key.castShadow = true;
    key.shadow.mapSize.set(SM, SM);
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 10;
    key.shadow.blurSamples = 16;
    const fill = new THREE.DirectionalLight("#E8F0FF", 0.5);
    fill.position.set(6, 3, 4);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.17 }));
    floor.rotation.x = -PI / 2;
    floor.receiveShadow = true;
    scene.add(key, fill, new THREE.HemisphereLight("#FFFFFF", "#CFC8BC", 0.5), floor, m.group);
    it.m = m;
    it.scene = scene;
    it.cam = new THREE.PerspectiveCamera(m.view.fov, 1, 0.1, 120);
    const dx = m.view.pos[0] - m.view.target[0], dy = m.view.pos[1] - m.view.target[1], dz = m.view.pos[2] - m.view.target[2];
    it.el0 = Math.atan2(dy, Math.hypot(dx, dz));
    it.az0 = Math.atan2(dx, dz);
    computeStates(it);
    it.built = true;
    wake();
  }

  // Puntos de encuadre por estado de montaje: esquinas de la caja de cada pieza, reducidas a
  // sus puntos extremos en muchas direcciones (modelos principales) o a un cilindro (filas, que giran)
  const DIRS = (() => {
    const d = [];
    for (const el of [-30, 10, 50]) for (let i = 0; i < 20; i++) {
      const az = (i / 20) * 2 * PI;
      d.push(Math.cos(el * DEG) * Math.sin(az), Math.sin(el * DEG), Math.cos(el * DEG) * Math.cos(az));
    }
    d.push(0, 1, 0, 0, -1, 0);
    return d;
  })();
  const visibleDeep = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const _v = new THREE.Vector3();
  function collect(m, out) {
    m.group.updateMatrixWorld(true);
    m.group.traverse((o) => {
      if (!(o.isMesh || o.isLine || o.isPoints) || !o.geometry || !visibleDeep(o)) return;
      let b;
      if (o.isInstancedMesh) { o.computeBoundingBox(); b = o.boundingBox; }
      else { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b = o.geometry.boundingBox; }
      if (!b || b.isEmpty()) return;
      for (let i = 0; i < 8; i++) {
        _v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(o.matrixWorld);
        out.push(_v.x, _v.y, _v.z);
      }
    });
  }
  function support(src) {
    const n = src.length / 3, K = DIRS.length / 3, out = new Float32Array(K * 3);
    for (let k = 0; k < K; k++) {
      const dx = DIRS[k * 3], dy = DIRS[k * 3 + 1], dz = DIRS[k * 3 + 2];
      let best = -Infinity, bi = 0;
      for (let i = 0; i < n; i++) {
        const d = src[i * 3] * dx + src[i * 3 + 1] * dy + src[i * 3 + 2] * dz;
        if (d > best) { best = d; bi = i; }
      }
      out.set([src[bi * 3], src[bi * 3 + 1], src[bi * 3 + 2]], k * 3);
    }
    return out;
  }
  function ring(src) {
    let R = 0, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < src.length; i += 3) {
      R = Math.max(R, Math.hypot(src[i], src[i + 2]));
      y0 = Math.min(y0, src[i + 1]);
      y1 = Math.max(y1, src[i + 1]);
    }
    const out = [];
    for (const y of [y0, y1]) for (let i = 0; i < 24; i++) out.push(R * Math.cos(i / 24 * 2 * PI), y, R * Math.sin(i / 24 * 2 * PI));
    return new Float32Array(out);
  }
  function computeStates(it) {
    const m = it.m;
    it.states = [];
    for (let s = 0; s < STATES; s++) {
      // en móvil el modelo siempre está montado: se calcula solo el último estado y se repite
      if (compact() && s < STATES - 1) continue;
      m.setAssembly(s / (STATES - 1));
      m.update(0);
      const pts = [];
      collect(m, pts);
      if (s === STATES - 1) for (let t = 1.5; t <= 15; t += 1.5) { m.update(t); collect(m, pts); }
      const arr = Float32Array.from(pts);
      it.states[s] = (it.kind === "main" ? support(arr) : ring(arr));
    }
    if (compact()) for (let s = 0; s < STATES - 1; s++) it.states[s] = it.states[STATES - 1];
    m.setAssembly(0);
    m.update(0);
    it.buf = new Float32Array(it.states[0].length);
    it.xs = new Float32Array(it.states[0].length / 3);
    it.ys = new Float32Array(it.xs.length);
    it.zs = new Float32Array(it.xs.length);
  }

  /* --- encuadre: la cámara mira en la dirección de la vista y se aleja lo justo para que quepa --- */
  function fitCamera(it, a, az, aspect, zoom, margin) {
    const f = a * (STATES - 1), i0 = Math.min(STATES - 2, Math.floor(f)), u = f - i0;
    const A = it.states[i0], B = it.states[i0 + 1], P = it.buf, n = P.length / 3;
    for (let i = 0; i < P.length; i++) P[i] = A[i] + (B[i] - A[i]) * u;
    const cel = Math.cos(it.el0), dx = cel * Math.sin(az), dy = Math.sin(it.el0), dz = cel * Math.cos(az);
    const L = Math.max(1e-6, Math.hypot(dx, dz));
    const rx = dz / L, rz = -dx / L, ux = -dx * dy / L, uy = L, uz = -dz * dy / L;
    const tH = Math.tan(it.m.view.fov * DEG / 2), tW = tH * aspect;
    const { xs, ys, zs } = it;
    let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, zm = 0;
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      xs[i] = x * rx + z * rz;
      ys[i] = x * ux + y * uy + z * uz;
      zs[i] = x * dx + y * dy + z * dz;
      mnx = Math.min(mnx, xs[i]); mxx = Math.max(mxx, xs[i]);
      mny = Math.min(mny, ys[i]); mxy = Math.max(mxy, ys[i]);
      zm += zs[i];
    }
    zm /= n;
    let cx = (mnx + mxx) / 2, cy = (mny + mxy) / 2, D = 0;
    for (let it2 = 0; it2 < 6; it2++) {
      D = 0;
      for (let i = 0; i < n; i++) {
        const need = zs[i] + Math.max(Math.abs(xs[i] - cx) / (margin * tW), Math.abs(ys[i] - cy) / (margin * tH));
        if (need > D) D = need;
      }
      if (it2 === 5) break;
      let ax = Infinity, bx = -Infinity, ay = Infinity, by = -Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.max(0.05, D - zs[i]);
        const nx = (xs[i] - cx) / (d * tW), ny = (ys[i] - cy) / (d * tH);
        ax = Math.min(ax, nx); bx = Math.max(bx, nx); ay = Math.min(ay, ny); by = Math.max(by, ny);
      }
      cx += (ax + bx) / 2 * tW * (D - zm);
      cy += (ay + by) / 2 * tH * (D - zm);
    }
    D *= zoom;
    const tx = cx * rx + cy * ux, ty = cy * uy, tz = cx * rz + cy * uz;
    it.cam.position.set(tx + D * dx, ty + D * dy, tz + D * dz);
    it.cam.lookAt(tx, ty, tz);
  }

  /* --- arrastre: gira ±25° y vuelve con un muelle amortiguado --- */
  function attachDrag(it) {
    const st = it.stage;
    st.addEventListener("pointerdown", (e) => {
      if (!it.built || (e.pointerType === "mouse" && e.button !== 0)) return;
      it.dragging = true; it.px = e.clientX; it.d0 = it.drag; it.vel = 0;
      st.setPointerCapture(e.pointerId);
      st.classList.add("grabbing");
    });
    st.addEventListener("pointermove", (e) => {
      if (!it.dragging) return;
      const w = st.getBoundingClientRect().width;
      it.drag = clamp(it.d0 + (e.clientX - it.px) / (w * 0.5) * 25 * DEG, -25 * DEG, 25 * DEG);
      wake();
    });
    const end = () => { if (!it.dragging) return; it.dragging = false; st.classList.remove("grabbing"); wake(); };
    st.addEventListener("pointerup", end);
    st.addEventListener("pointercancel", end);
    st.addEventListener("lostpointercapture", end);
  }

  /* --- construir cuando la sección está a 1,5 pantallas; las filas se montan al verse el 40 % --- */
  const queue = [];
  let busy = false;
  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const it = queue.shift();
      try { await build(it); }
      catch (e) { console.warn("No se pudo construir " + it.key, e); it.el.classList.add("nomodel"); wake(); }
      await new Promise((r) => setTimeout(r, 16));
    }
    busy = false;
  }
  const buildIO = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    buildIO.unobserve(e.target);
    queue.push(e.target._it);
    pump();
  }), { rootMargin: "150% 0px" });
  const rowIO = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    rowIO.unobserve(e.target);
    e.target._it.trig = true;
    wake();
  }), { threshold: 0.4 });
  // En móvil se libera lo que queda a más de 4 pantallas; si se vuelve, se reconstruye al acercarse
  function release(it) {
    it.scene.traverse((o) => {
      o.geometry?.dispose();
      for (const mt of [].concat(o.material || [])) {
        for (const v of Object.values(mt)) if (v && v.isTexture) v.dispose();
        mt.dispose();
      }
      o.shadow?.dispose?.();
      if (o.isInstancedMesh) o.dispose();
    });
    it.built = false;
    it.m = it.scene = it.cam = it.states = null;
    it.runStart = null;
    buildIO.observe(it.el);
  }
  const farIO = new IntersectionObserver((es) => es.forEach((e) => {
    const it = e.target._it;
    if (!e.isIntersecting && it.built && compact()) release(it);
  }), { rootMargin: "400% 0px" });
  for (const it of items) {
    it.el._it = it;
    farIO.observe(it.el);
    buildIO.observe(it.el);
    if (it.kind === "row") rowIO.observe(it.el);
  }

  /* --- pintado: un solo renderer y un viewport/scissor por escenario visible --- */
  let lastDraw = -1e9, lastDrawY = -1;
  function render(now, dt) {
    // en móvil: ~30 fps, salvo mientras se hace scroll (el modelo tiene que seguir a su escenario)
    const still = reduced || compact();
    if (compact() && now - lastDraw < 30 && scrollY === lastDrawY) return true;
    lastDraw = now;
    lastDrawY = scrollY;
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    let any = false, more = false;
    for (const it of items) {
      if (!it.built) continue;
      const r = it.stage.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= CH || r.right <= 0 || r.left >= CW || r.width < 2 || r.height < 2) continue;
      any = true;
      let a, az, zoom = 1, margin;
      if (it.kind === "main") {
        const p = still ? 0.5 : it.sec.p;
        a = still ? 1 : smooth(0.05, 0.5, p);
        az = it.az0 + (-35 + 45 * p) * DEG - it.drag;
        zoom = 1 - 0.07 * p;
        margin = 0.84;
        // el vídeo real se pone a la derecha del escenario: el modelo se encuadra en el hueco que queda
        if (it.sec.clip) {
          let target = 0;
          // en pantalla estrecha el vídeo va bajo el escenario (en el flujo): el modelo ocupa todo el ancho
          if (innerWidth > 999 && (it.sec.clipOn || still)) target = clamp(r.right - it.sec.clip.getBoundingClientRect().left + 24, 0, r.width * 0.6);
          if (Math.abs(target - it.cut) > 0.5) { it.cut += (target - it.cut) * (1 - Math.exp(-dt * 6)); more = true; }
          else it.cut = target;
        }
      } else {
        if (it.trig && it.t0 === null) it.t0 = now;
        a = still ? 1 : it.t0 === null ? 0 : easeOutExpo((now - it.t0) / 1600);
        if (a < 1 && it.t0 !== null) more = true;
        if (!paused && a >= 0.98) it.spin += 0.15 * dt;
        az = it.az0 + it.spin - it.drag;
        margin = 0.88;
      }
      // muelle de vuelta tras soltar
      if (!it.dragging && (it.drag !== 0 || it.vel !== 0)) {
        it.vel += (-90 * it.drag - 9 * it.vel) * dt;
        it.drag += it.vel * dt;
        if (Math.abs(it.drag) < 1e-4 && Math.abs(it.vel) < 1e-3) { it.drag = 0; it.vel = 0; }
        else more = true;
      }
      it.m.setAssembly(a);
      if (a >= 0.98) {
        if (it.runStart === null) it.runStart = simT;
        it.m.update(simT - it.runStart);
      } else { it.runStart = null; it.m.update(0); }
      const w = Math.max(2, r.width - it.cut);
      it.cam.aspect = w / r.height;
      it.cam.updateProjectionMatrix();
      fitCamera(it, a, az, it.cam.aspect, zoom, margin);
      const y = CH - r.bottom;
      renderer.setViewport(r.left, y, w, r.height);
      renderer.setScissor(r.left, y, w, r.height);
      renderer.render(it.scene, it.cam);
    }
    return more || (any && !paused && !document.hidden);
  }

  return { render };
}

updateText();
applyMotion();
if (document.readyState === "complete") boot3d();
else addEventListener("load", boot3d, { once: true });
