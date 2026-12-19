// Portada interactiva: un robot IRB120 dibujado con puntos (WebGL, three.js).
// Exporta mountHero(headerEl). El marcado y los estilos están en index.html y hero.css.
// Los puntos no se calculan aquí: vienen precalculados en hero-points.bin (_work/tools-hero-points.mjs).

const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.min.js";
const CORE_URL = "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.core.min.js";
const BIN_URL = new URL("./hero-points.bin", import.meta.url).href;
const HEAD_BYTES = 132, PT_BYTES = 12;

const PI = Math.PI;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Descarga con progreso real: three y la nube de puntos               */
/* ------------------------------------------------------------------ */
// Lee un archivo en streaming y avisa del progreso. Con maxBytes para al llegar ahí (el móvil solo lee un prefijo).
async function readStream(url, w, onFrac, maxBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status + " " + url);
  const len = +res.headers.get("content-length") || 0;
  // Content-Length es el tamaño comprimido y el lector cuenta bytes ya descomprimidos
  const k = res.headers.get("content-encoding") ? 3.5 : 1;
  const want = maxBytes && len ? Math.min(maxBytes, len * k) : (len ? len * k : w * 1000 * 3);
  const rd = res.body.getReader();
  const parts = []; let got = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); got += value.length;
    onFrac(Math.min(0.98, got / want));
    if (maxBytes && got >= maxBytes) { rd.cancel(); break; }
  }
  const out = new Uint8Array(got); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  onFrac(1);
  return out;
}

async function download(onProgress, maxPoints) {
  const frac = [0, 0, 0], W = [74, 85, 470]; // pesos aproximados en bytes de red (KB)
  const report = () => onProgress((frac[0] * W[0] + frac[1] * W[1] + frac[2] * W[2]) / (W[0] + W[1] + W[2]));
  const set = (i) => (f) => { frac[i] = f; report(); };
  const [, , bin] = await Promise.all([
    // three solo se lee aquí para medir el progreso: si esa lectura falla, import("three") lo cargará igual
    readStream(THREE_URL, W[0], set(0)).catch(() => set(0)(1)),
    readStream(CORE_URL, W[1], set(1)).catch(() => set(1)(1)),
    readStream(BIN_URL, W[2], set(2), HEAD_BYTES + maxPoints * PT_BYTES),
  ]);
  return bin;
}

// Convierte el .bin en atributos de GPU (posición dequantizada por eslabón, normal, etc.)
function parsePoints(THREE, bin, maxPoints) {
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  if (String.fromCharCode(bin[0], bin[1], bin[2], bin[3]) !== "HPT1") throw new Error("hero-points.bin no válido");
  const total = dv.getUint32(4, true);
  const n = Math.min(total, maxPoints, Math.floor((bin.length - HEAD_BYTES) / PT_BYTES));
  const off = [], sca = [];
  for (let L = 0; L < 5; L++) {
    const b = 12 + L * 24;
    off.push([dv.getFloat32(b, true), dv.getFloat32(b + 4, true), dv.getFloat32(b + 8, true)]);
    sca.push([dv.getFloat32(b + 12, true), dv.getFloat32(b + 16, true), dv.getFloat32(b + 20, true)]);
  }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  const aLink = new Float32Array(n), aPart = new Float32Array(n), aRand = new Float32Array(n), aShade = new Float32Array(n);
  const jr = mulberry32(5); // aRand viene en 8 bits: se reparte dentro de su escalón para que no haya dos iguales
  for (let i = 0; i < n; i++) {
    const p = HEAD_BYTES + i * PT_BYTES, lp = bin[p + 9], L = lp & 15;
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = off[L][k] + (dv.getInt16(p + k * 2, true) / 32767) * sca[L][k];
    nor[i * 3] = dv.getInt8(p + 6) / 127; nor[i * 3 + 1] = dv.getInt8(p + 7) / 127; nor[i * 3 + 2] = dv.getInt8(p + 8) / 127;
    aLink[i] = L; aPart[i] = lp >> 4;
    aRand[i] = (bin[p + 10] + jr()) / 256;
    aShade[i] = dv.getInt8(p + 11) / 127;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("aLink", new THREE.BufferAttribute(aLink, 1));
  geo.setAttribute("aPart", new THREE.BufferAttribute(aPart, 1));
  geo.setAttribute("aRand", new THREE.BufferAttribute(aRand, 1));
  geo.setAttribute("aShade", new THREE.BufferAttribute(aShade, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 10);
  return { geo, count: n };
}

/* ------------------------------------------------------------------ */
/* Cinemática del IRB120 (medidas de buildCell en models-a.js)         */
/* ------------------------------------------------------------------ */
const H0 = 0.8, A2 = 1.02, A3 = 0.94, DT = 0.34;

function makeRig(THREE) {
  const root = new THREE.Group();
  const link = [];
  link[0] = new THREE.Group(); root.add(link[0]);
  link[1] = new THREE.Group(); link[1].position.set(0, 0.44, 0); link[0].add(link[1]);
  link[2] = new THREE.Group(); link[2].position.set(0, H0 - 0.44, 0); link[1].add(link[2]);
  link[3] = new THREE.Group(); link[3].position.set(A2, 0, 0); link[2].add(link[3]);
  link[4] = new THREE.Group(); link[4].position.set(A3, 0, 0); link[3].add(link[4]);

  // Cinemática inversa: la base gira hacia el objetivo, hombro y codo con 2 eslabones,
  // y la muñeca inclina la herramienta (como si mirara). tip = punta de la herramienta.
  function solve(tip, out) {
    const th = Math.atan2(-tip.z, tip.x);
    const r = Math.hypot(tip.x, tip.z);
    const phi = lerp(-1.4, -0.15, smooth(0.2, 1.5, tip.y)); // inclinación de la herramienta
    const wr = r - DT * Math.cos(phi), wz = tip.y - DT * Math.sin(phi) - H0;
    const D = Math.min(Math.hypot(wr, wz), (A2 + A3) * 0.999);
    const a = Math.acos(clamp((A2 * A2 + D * D - A3 * A3) / (2 * A2 * D), -1, 1));
    const b = Math.acos(clamp((A2 * A2 + A3 * A3 - D * D) / (2 * A2 * A3), -1, 1));
    const q1 = Math.atan2(wz, wr) + a, q2 = -(PI - b);
    out[0] = th; out[1] = q1; out[2] = q2; out[3] = phi - (q1 + q2);
    return out;
  }
  function pose(qs) {
    link[1].rotation.y = qs[0]; link[2].rotation.z = qs[1];
    link[3].rotation.z = qs[2]; link[4].rotation.z = qs[3];
    root.updateMatrixWorld(true);
  }
  return { root, link, solve, pose };
}

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */
const VERT = /* glsl */ `
uniform mat4 uLink[7];
uniform float uTime, uAssemble, uShine, uFlashX, uFlashOn, uBreath, uSizeK, uFade, uRingR;
uniform vec3 uCenter, uRight, uUp, uToCam, uKey, uTargetV;
attribute float aLink, aPart, aRand, aShade;
varying vec3 vCol;
varying float vAlpha;
float h1(float x) { return fract(sin(x * 127.1) * 43758.5453); }
void main() {
  mat4 M = uLink[int(aLink + 0.5)];
  vec3 pw = (M * vec4(position, 1.0)).xyz;
  vec3 nw = normalize(mat3(M) * normal);
  float r2 = fract(aRand * 437.58 + 0.3719);
  float q2 = h1(aRand * 31.7 + 1.3), q3 = h1(aRand * 57.3 + 4.1), q4 = h1(aRand * 13.9 + 9.2);

  // respiración
  pw += nw * sin(uTime * 1.4 + aRand * 60.0) * 0.004 * uBreath;

  // entrada: salen del anillo y vuelan en arco hasta su sitio
  float e0 = clamp((uAssemble - aRand * 0.45) / 0.55, 0.0, 1.0);
  float e = e0 < 0.5 ? 4.0 * e0 * e0 * e0 : 1.0 - pow(-2.0 * e0 + 2.0, 3.0) / 2.0;
  float th = aRand * 6.2831853;
  vec3 start = uCenter + (uRight * cos(th) + uUp * sin(th)) * uRingR;
  vec3 arc = normalize(uToCam + (vec3(q2, q3, q4) - 0.5) * 1.3);
  vec3 p = mix(start, pw, e) + arc * sin(e * 3.14159265) * 0.45;

  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = -mv.z;

  // tinta: luz principal arriba a la izquierda
  float key = max(dot(nw, uKey), 0.0);
  float d = 0.55 + (1.0 - key) * 0.35 + aShade * 0.25;

  // lupa de la diana
  vec2 q = mv.xy * (uTargetV.z / mv.z);
  float dd = length(q - uTargetV.xy);
  float near = exp(-dd * dd * 3.0);

  // lado lejano más claro
  float facing = dot(nw, normalize(cameraPosition - p));
  float side = mix(0.3, 1.0, smoothstep(-0.15, 0.25, facing));

  vec3 rel = p - uCenter;
  float rx = dot(rel, uRight), ry = dot(rel, uUp);
  float isOr = step(0.5, aPart) * step(aPart, 1.5);
  float isTool = step(1.5, aPart) * step(aPart, 2.5);
  float isFloor = step(2.5, aPart);

  // banda diagonal de una sola vez
  float band = ry - rx * 0.5 - uShine;
  float sh = exp(-band * band * 4.0);
  d += sh * 0.45;
  // destello naranja por anillos y herramienta
  float fl = uFlashOn * exp(-(rx - uFlashX) * (rx - uFlashX) * 5.0) * max(isOr, isTool);

  float alpha = clamp(d, 0.0, 1.0) * side * (0.75 + r2 * 0.4);
  alpha *= 1.0 - 0.3 * near;
  alpha = mix(alpha, max(alpha, 0.9), isOr * 0.7);
  alpha *= mix(0.6, 1.0, e) * uFade;
  alpha *= mix(1.0, 0.3, isFloor);
  alpha = clamp(alpha + fl * 0.3, 0.0, 1.0);

  vec3 ink = vec3(0.0863, 0.0941, 0.1059);
  vec3 orange = vec3(1.0, 0.3098, 0.1216);
  vCol = mix(ink, orange, clamp(isOr + fl * 0.9, 0.0, 1.0));
  vAlpha = alpha;

  float size = uSizeK * (0.45 + r2 * r2 * 1.3) / depth;
  size *= (1.0 + 0.5 * near) * (1.0 + 0.9 * sh) * (1.0 + 0.6 * fl);
  gl_PointSize = max(size, 1.0);
}`;

const FRAG = /* glsl */ `
varying vec3 vCol;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5) discard;
  gl_FragColor = vec4(vCol, exp(-16.0 * r * r) * vAlpha);
}`;

const DUST_VERT = /* glsl */ `
uniform float uTime, uSizeK;
attribute vec4 aSeed;
varying float vAlpha;
void main() {
  float sp = 0.03 + 0.05 * aSeed.w;
  float y = mod(aSeed.y * 3.2 + uTime * sp, 3.2) - 0.5;
  vec3 p = vec3((aSeed.x * 2.0 - 1.0) * 3.4 + sin(uTime * 0.3 + aSeed.z * 6.2832) * 0.08, y, (aSeed.z * 2.0 - 1.0) * 1.6);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(uSizeK * (0.6 + aSeed.w) / -mv.z, 1.0);
  vAlpha = (0.06 + 0.1 * aSeed.w) * smoothstep(-0.5, 0.2, y) * (1.0 - smoothstep(2.2, 2.7, y));
}`;

const DUST_FRAG = /* glsl */ `
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5) discard;
  gl_FragColor = vec4(0.0863, 0.0941, 0.1059, exp(-16.0 * r * r) * vAlpha * 2.2);
}`;

/* ------------------------------------------------------------------ */
/* Montaje                                                             */
/* ------------------------------------------------------------------ */
export async function mountHero(hero) {
  const T = window.__heroTest || {};            // solo la página de prueba lo define
  const stage = hero.querySelector(".hero-stage");
  const loader = hero.querySelector(".hero-loader");
  const ringSvg = hero.querySelector(".hero-ring");
  const countEl = hero.querySelector(".hero-count");
  const labelEl = hero.querySelector(".hero-label");
  const hintEl = hero.querySelector(".hero-hint");

  const reducedPref = T.rm !== undefined ? !!T.rm : matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isTouch = T.touch !== undefined ? !!T.touch : matchMedia("(hover: none), (pointer: coarse)").matches;
  const small = isTouch || matchMedia("(max-width: 700px)").matches;
  const N_POINTS = small ? 24500 : 40000;
  const hintNormal = isTouch ? "Scroll to explore" : (hintEl ? hintEl.textContent : "");
  if (isTouch && hintEl) hintEl.textContent = hintNormal;

  // Anillo de 96 puntos
  const NS = "http://www.w3.org/2000/svg";
  const dots = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * 2 * PI - PI / 2;
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", (92 * Math.cos(a)).toFixed(2));
    c.setAttribute("cy", (92 * Math.sin(a)).toFixed(2));
    c.setAttribute("r", "1.6");
    ringSvg.appendChild(c); dots.push(c);
  }
  let shown = 0, target = 0;
  const show = (p) => {
    const n = Math.round(p * 100);
    countEl.textContent = String(n).padStart(3, "0");
    loader.setAttribute("aria-valuenow", String(n));
    const on = Math.round(p * 96);
    for (let i = 0; i < 96; i++) { if (i < on) dots[i].setAttribute("data-on", ""); else dots[i].removeAttribute("data-on"); }
  };
  show(0);
  let easing = true;
  const ease = () => {
    if (!easing) return;
    shown += (target - shown) * 0.2;
    if (target - shown < 0.002) shown = target;
    show(shown);
    requestAnimationFrame(ease);
  };
  requestAnimationFrame(ease);

  if (T.ld !== undefined) { target = shown = +T.ld; show(shown); easing = false; return; } // solo prueba: cargador a medias

  const fail = (err) => {
    console.error("[hero]", err);
    easing = false;
    countEl.textContent = "—";
    labelEl.textContent = "Could not load";
    hero.dataset.failed = "1";
    hero.dataset.phase = "ready";
  };

  let THREE, built, renderer;
  try {
    const bin = await download((f) => { target = Math.max(target, 0.97 * f); }, N_POINTS);
    THREE = await import("three");
    built = parsePoints(THREE, bin, N_POINTS);
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "high-performance" });
  } catch (err) { fail(err); return; }

  easing = false; shown = target = 1; show(1);
  labelEl.textContent = built.count.toLocaleString("en-US") + " dots";
  await sleep(T.t !== undefined ? 50 : 220);
  /* ---- escena ---- */
  const FOV = 30, TAN = Math.tan((FOV / 2) * PI / 180);
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%";
  stage.appendChild(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  const V3 = THREE.Vector3;

  const linkM = []; for (let i = 0; i < 7; i++) linkM.push(new THREE.Matrix4());
  const u = {
    uLink: { value: linkM },
    uTime: { value: 0 }, uAssemble: { value: 0 }, uShine: { value: -10 }, uFlashX: { value: 0 }, uFlashOn: { value: 0 },
    uBreath: { value: 1 }, uSizeK: { value: 1 }, uFade: { value: 0 }, uRingR: { value: 0.3 },
    uCenter: { value: new V3() }, uRight: { value: new V3(1, 0, 0) }, uUp: { value: new V3(0, 1, 0) }, uToCam: { value: new V3(0, 0, 1) },
    uKey: { value: new V3(-0.5, 0.6, 0.7).normalize() }, uTargetV: { value: new V3(1000, 1000, -1) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.NormalBlending,
  });
  const points = new THREE.Points(built.geo, mat);
  points.frustumCulled = false; points.renderOrder = 2;
  scene.add(points);

  // Polvo fino
  const ND = 500, dr = mulberry32(77), seed = new Float32Array(ND * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = dr();
  const dgeo = new THREE.BufferGeometry();
  dgeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ND * 3), 3));
  dgeo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  dgeo.boundingSphere = new THREE.Sphere(new V3(0, 1, 0), 20);
  const du = { uTime: { value: 0 }, uSizeK: { value: 1 } };
  const dust = new THREE.Points(dgeo, new THREE.ShaderMaterial({
    uniforms: du, vertexShader: DUST_VERT, fragmentShader: DUST_FRAG,
    transparent: true, depthWrite: false, depthTest: false,
  }));
  dust.frustumCulled = false; dust.renderOrder = 1;
  scene.add(dust);

  // Diana (div sobre el hero)
  const reticle = document.createElement("div");
  reticle.className = "hero-reticle";
  reticle.setAttribute("aria-hidden", "true");
  hero.appendChild(reticle);

  /* ---- estado ---- */
  const rig = makeRig(THREE);
  const FRAC = T.t !== undefined;          // tiempo congelado (pruebas)
  const snap = FRAC || T.tx !== undefined;
  let W = 1, Hh = 1, Hv = 2.5, dist = 5, barShift = 0, portrait = false;
  // estado de pausa inicial: lo deja site.js en data-motion; si no existe, manda el sistema
  const motionAttr = document.documentElement.dataset.motion;
  let simT = 0, paused = motionAttr ? motionAttr === "paused" : reducedPref, visible = true, last = 0, dirty = true, spS = T.sp !== undefined ? +T.sp : 0;
  let ptr = { in: false, x: 0, y: 0, touch: false, t: -1e9 };
  const tipNow = new V3(0.6, 1.0, 0.7), tipObj = new V3(0.6, 1.0, 0.7), raw = new V3();
  const qs = [0, 0, 0, 0];
  let firstPose = true;                   // la primera vez la punta nace ya en la pose inicial
  let readySet = false, avgMs = 16, frames = 0, drawFrac = 1;
  let az = 0, armPx = 20, zones = [[0, 0, 0, 0], [0, 0, 0, 0]];

  function resize() {
    W = Math.max(1, stage.clientWidth); Hh = Math.max(1, stage.clientHeight);
    renderer.setSize(W, Hh, false);
    const aspect = W / Hh;
    camera.aspect = aspect; camera.updateProjectionMatrix();
    portrait = aspect < 0.9;
    // ~70 % del alto en escritorio; en vertical se amplía lo justo para que quepa entero a lo ancho
    Hv = Math.max(3.0, (portrait ? 2.0 : 3.4) / aspect);
    dist = Hv / (2 * TAN);
    readZones();
    if (portrait) {
      // en vertical el robot se centra en el hueco entre los textos de arriba y la pista de abajo
      const hr = hero.getBoundingClientRect(), hint = hintEl.getBoundingClientRect();
      const top = Math.max(zones[0][3], zones[1][3]) - 24, gap = (top + (hint.top - hr.top)) / 2;
      barShift = (gap - Hh / 2) * (Hv / Hh);
    } else barShift = 32 * (Hv / Hh);          // baja el robot bajo la barra de 64 px
    armPx = 0.17 * Hh / Hv;
    readZones();
    const pxPerUnit = (Hh * renderer.getPixelRatio()) / (2 * TAN);
    u.uSizeK.value = (portrait ? 0.0125 : 0.0115) * pxPerUnit;
    du.uSizeK.value = 0.008 * pxPerUnit;
    u.uRingR.value = 92 * Hv / Hh;
    dirty = true;
  }
  resize();
  new ResizeObserver(() => { resize(); loop(); }).observe(stage);

  const toRad = (d) => d * PI / 180;
  const nH = new V3(), rightH = new V3(), pc = new V3(), floorP = new V3(), tmp = new V3();
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(), nPl = new V3();

  function placeCamera() {
    az = toRad(portrait ? 34 : 22) + toRad(35) * smooth(0, 1, spS);
    const el = toRad(9);
    const cy = 0.95 + barShift;
    const sx = portrait ? 0.25 : 0;   // en vertical el robot se desplaza a la izquierda: el brazo trabaja a su derecha
    const lx = Math.cos(az) * sx, lz = -Math.sin(az) * sx;
    camera.position.set(lx + dist * Math.sin(az) * Math.cos(el), cy + dist * Math.sin(el), lz + dist * Math.cos(az) * Math.cos(el));
    camera.lookAt(lx, cy, lz);
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    nH.set(Math.sin(az), 0, Math.cos(az));
    rightH.set(Math.cos(az), 0, -Math.sin(az));
    pc.set(nH.x * 0.5, 1.0, nH.z * 0.5);
    if (portrait) floorP.set(nH.x * 0.3 + rightH.x * 0.65, 0.22, nH.z * 0.3 + rightH.z * 0.65);
    else floorP.set(nH.x * 0.8 + rightH.x * 0.6, 0.22, nH.z * 0.8 + rightH.z * 0.6);
    u.uCenter.value.set(lx, cy, lz);
    u.uUp.value.set(0, 1, 0).applyQuaternion(camera.quaternion);
    u.uRight.value.set(1, 0, 0).applyQuaternion(camera.quaternion);
    u.uToCam.value.copy(camera.position).sub(u.uCenter.value).normalize();
  }

  const maxR = () => (portrait ? 0.9 : 1.55);
  function clampReach(v) {
    let r = Math.hypot(v.x, v.z);
    if (r < 1e-4) { v.x = nH.x * 0.6; v.z = nH.z * 0.6; r = 0.6; }
    const k = clamp(r, 0.6, maxR()) / r;
    v.x *= k; v.z *= k; v.y = clamp(v.y, 0.15, 1.75);
    return v;
  }

  // Rutina: lemniscata lenta a un lado del robot (hueco entre nombre y frase), con la punta de perfil.
  // En t = 0 coincide con la pose de movimiento reducido y nunca pasa por la pose frontal.
  function routine(t, out) {
    const w = (2 * PI) / (isTouch ? 9 : 16);
    const uu = portrait ? 0.6 + Math.cos(w * t) * 0.25 : 0.7 + Math.cos(w * t) * 0.25;
    const vv = Math.sin(2 * w * t) * (portrait ? 0.25 : 0.3);
    const dz = -0.3;   // detras del plano del centro: el brazo trabaja de perfil
    out.set(pc.x + rightH.x * uu + nH.x * dz, pc.y + vv + (portrait ? -0.05 : 0.1), pc.z + rightH.z * uu + nH.z * dz);
    return out;
  }

  // Zonas de texto (nombre y frase) con margen: ni el brazo ni la herramienta deben cruzarlas
  function readZones() {
    const hr = hero.getBoundingClientRect();
    zones = [".hero-name", ".hero-tag"].map((sel) => {
      const r = hero.querySelector(sel).getBoundingClientRect();
      return [r.left - hr.left - 24, r.top - hr.top - 24, r.right - hr.left + 24, r.bottom - hr.top + 24];
    });
  }
  const jp = [new V3(), new V3(), new V3(), new V3()], pj = new V3();
  // true si hombro-codo-muñeca-punta, proyectados, quedan fuera de las zonas
  function clear(tip) {
    rig.solve(tip, qs); rig.pose(qs);
    jp[0].setFromMatrixPosition(rig.link[2].matrixWorld);
    jp[1].setFromMatrixPosition(rig.link[3].matrixWorld);
    jp[2].setFromMatrixPosition(rig.link[4].matrixWorld);
    jp[3].set(DT, 0, 0).applyMatrix4(rig.link[4].matrixWorld);
    const px = jp.map((p) => { pj.copy(p).project(camera); return [(pj.x * 0.5 + 0.5) * W, (-pj.y * 0.5 + 0.5) * Hh]; });
    for (let i = 0; i < 3; i++) for (let k = 0; k <= 10; k++) {
      const x = lerp(px[i][0], px[i + 1][0], k / 10), y = lerp(px[i][1], px[i + 1][1], k / 10);
      for (const z of zones) if (x > z[0] - armPx && x < z[2] + armPx && y > z[1] - armPx && y < z[3] + armPx) return false;
    }
    return true;
  }
  const home = new V3(), cand = new V3();
  // Acerca el objetivo hacia una posición segura delante del robot hasta que el brazo quede libre
  function constrain(tip) {
    if (clear(tip)) return;
    home.set(nH.x * 0.6, 1.1, nH.z * 0.6);
    let lo = 0, hi = 1;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      cand.lerpVectors(home, tip, mid);
      if (clear(cand)) lo = mid; else hi = mid;
    }
    tip.lerpVectors(home, tip, lo);
  }
  function pointerToPlane(px, py, out) {
    nPl.copy(camera.position).sub(u.uCenter.value).normalize();
    plane.setFromNormalAndCoplanarPoint(nPl, pc);
    ray.setFromCamera({ x: (px / W) * 2 - 1, y: -(py / Hh) * 2 + 1 }, camera);
    if (!ray.ray.intersectPlane(plane, out)) out.copy(pc);
    return out;
  }

  /* ---- punteros ---- */
  const local = (e) => { const r = hero.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  hero.addEventListener("pointermove", (e) => {
    const [x, y] = local(e); ptr.x = x; ptr.y = y;
    if (e.pointerType === "touch") { ptr.touch = true; ptr.t = performance.now(); } else { ptr.touch = false; ptr.in = true; }
  }, { passive: true });
  hero.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    const [x, y] = local(e); ptr.x = x; ptr.y = y; ptr.touch = true; ptr.t = performance.now();
  }, { passive: true });
  hero.addEventListener("pointerup", (e) => { if (e.pointerType === "touch") ptr.t = performance.now(); }, { passive: true });
  hero.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") ptr.in = false; }, { passive: true });
  if (T.tx !== undefined) { ptr.in = true; ptr.touch = false; }

  // en pausa la pista no promete movimiento
  function applyPause() {
    if (paused) hero.setAttribute("data-paused", ""); else { hero.removeAttribute("data-paused"); last = 0; }
    if (hintEl) hintEl.textContent = paused ? (isTouch ? "Tap \u25B6 to move the robot" : "Press Play motion to move the robot") : hintNormal;
    dirty = true; loop();
  }
  document.addEventListener("motionchange", (e) => { paused = !!(e.detail && e.detail.paused); applyPause(); });

  /* ---- bucle ---- */
  let raf = 0;
  const running = () => visible && !document.hidden;
  function loop() { if (!raf && running()) raf = requestAnimationFrame(frame); }
  new IntersectionObserver((es) => { visible = es[es.length - 1].isIntersecting; if (visible) { last = 0; loop(); } }).observe(hero);
  document.addEventListener("visibilitychange", () => { last = 0; loop(); });

  function frame(now) {
    raf = 0;
    if (!running()) return;
    const dtRaw = last ? (now - last) / 1000 : 0.016;
    last = now;
    const dt = Math.min(0.05, dtRaw);
    if (!paused || dirty) {
      update(dt, now);
      renderer.render(scene, camera);
      dirty = false;
      frames++;
      if (frames % 30 === 0) readZones();
      // si va lento, menos puntos (se dibuja un subconjunto aleatorio)
      avgMs = lerp(avgMs, dtRaw * 1000, 0.05);
      if (frames % 60 === 0 && simT > 3 && avgMs > 24 && drawFrac > 0.55) {
        drawFrac *= 0.85; built.geo.setDrawRange(0, Math.floor(built.count * drawFrac));
      }
    }
    if (!paused || dirty) raf = requestAnimationFrame(frame);
  }

  function update(dt, nowMs) {
    const calm = reducedPref && paused;      // modo calmado: pose fija de perfil
    if (!paused && !FRAC) simT += dt;
    const t = FRAC ? +T.t : simT;

    // progreso de scroll del hero (0 arriba, 1 cuando ha salido)
    if (T.sp === undefined && !paused) {
      const r = hero.getBoundingClientRect();
      const sp = clamp(-r.top / Math.max(1, r.height));
      spS = snap ? sp : lerp(spS, sp, 1 - Math.exp(-dt * 6));
    }
    if (calm) spS = T.sp !== undefined ? +T.sp : 0;
    placeCamera();

    // cronología
    const asm = T.a !== undefined ? +T.a : (reducedPref ? 1 : Math.min(1, t / 2.6));
    u.uAssemble.value = asm;
    u.uFade.value = (reducedPref || T.a !== undefined) ? 1 : smooth(0, 0.25, t);
    u.uTime.value = calm ? 0 : t;
    du.uTime.value = calm ? 0 : t;
    u.uBreath.value = calm ? 0 : 1;
    if (reducedPref) u.uShine.value = 20;
    else if (t < 2.3) u.uShine.value = -20;
    else if (t > 4.5) u.uShine.value = 20;
    else u.uShine.value = -2.8 + ((t - 2.3) / 2.2) * 5.8;
    if (!calm && t >= 4.6) {
      const ph = (t - 4.6) % 4.2;
      if (ph < 0.9) { u.uFlashOn.value = Math.sin((ph / 0.9) * PI); u.uFlashX.value = -2.4 + (ph / 0.9) * 4.8; }
      else u.uFlashOn.value = 0;
    } else u.uFlashOn.value = 0;
    if (!readySet && (asm > 0.55 || reducedPref)) { readySet = true; hero.dataset.phase = "ready"; }

    // objetivo
    const sNow = performance.now();
    if (T.tx !== undefined) { ptr.x = +T.tx * W; ptr.y = +T.ty * Hh; }
    const usingPtr = !calm && (ptr.in || (ptr.touch && sNow - ptr.t < 1500));
    if (calm) {
      tipNow.set(nH.x * 0.2 + rightH.x * 0.95, 1.1, nH.z * 0.2 + rightH.z * 0.95);
      raw.copy(tipNow); tipObj.copy(tipNow); firstPose = false;
    } else {
      if (usingPtr) pointerToPlane(ptr.x, ptr.y, raw);
      else { routine(t, raw); raw.lerp(floorP, smooth(0, 0.85, spS)); }
      tipObj.copy(raw); clampReach(tipObj); constrain(tipObj);
      if (!paused) {
        if (snap || firstPose) { tipNow.copy(tipObj); firstPose = false; }
        else { tipNow.addScaledVector(tmp.copy(tipObj).sub(tipNow), 1 - Math.exp(-dt * 4)); constrain(tipNow); }
      }
    }
    rig.solve(tipNow, qs);
    rig.pose(qs);
    for (let i = 0; i < 5; i++) linkM[i].copy(rig.link[i].matrixWorld);
    linkM[5].identity(); linkM[6].identity();

    // diana y lupa
    if (calm) {
      u.uTargetV.value.set(1000, 1000, -1);
    } else {
      tmp.copy(tipObj).applyMatrix4(camera.matrixWorldInverse);
      u.uTargetV.value.copy(tmp);
      tmp.copy(tipObj).project(camera);
      reticle.style.transform = "translate3d(" + ((tmp.x * 0.5 + 0.5) * W).toFixed(1) + "px," + ((-tmp.y * 0.5 + 0.5) * Hh).toFixed(1) + "px,0)";
    }
  }

  applyPause();
  loop();
  // si la pestaña arranca oculta o fuera de vista, el primer fotograma llega al volver
}
