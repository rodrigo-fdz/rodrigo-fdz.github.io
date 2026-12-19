// Modelos 3D compactos del portfolio v2: scanner, aero, plc y cpld.
// Interfaz comun descrita en _work/MODELS-SPEC.md. Todo es funcion pura de (ensamblaje, tiempo).
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const PI = Math.PI;

// Colores del estudio (MODELS-SPEC.md)
const C = {
  white: 0xEEF0EE, graphite: 0x2B2E33, steel: 0xA7ADB4, orange: 0xFF4F1F,
  pcb: 0x1F5B4A, gold: 0xC9A25A, alu: 0xC3C8CD, die: 0x3A4A5A,
  dark: 0x16181B, ledOff: 0x1A1C1F, smd: 0x3B3F45,
};

// ---------- utilidades ----------
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const easeIO = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const rng = seed => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
const mod = (x, n) => ((x % n) + n) % n;

// atajos de geometria
const R = (w, h, d, r = 0.02) => new RoundedBoxGeometry(w, h, d, 3, r);
const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const Cy = (rt, rb, h, seg = 24) => new THREE.CylinderGeometry(rt, rb, h, seg);

// Materiales y texturas de un modelo (se liberan juntos en dispose)
function makeKit() {
  const list = [];
  const track = o => { list.push(o); return o; };
  const std = (color, roughness, metalness = 0, extra = {}) =>
    track(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));
  const tex = (w, h, draw) => {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return track(t);
  };
  const m = {
    white: std(C.white, 0.35, 0), graphite: std(C.graphite, 0.5, 0.3), steel: std(C.steel, 0.3, 0.9),
    orange: std(C.orange, 0.45, 0), pcb: std(C.pcb, 0.6, 0), gold: std(C.gold, 0.4, 0.8),
    alu: std(C.alu, 0.25, 1), dark: std(C.dark, 0.5, 0.2), smd: std(C.smd, 0.6, 0.1),
    ledOn: std(C.orange, 0.5, 0, { emissive: C.orange, emissiveIntensity: 0.35 }),
    ledOff: std(C.ledOff, 0.6, 0.1),
    ledWhite: std(C.white, 0.5, 0, { emissive: C.white, emissiveIntensity: 0.25 }),
  };
  return { m, std, tex, track, dispose() { list.forEach(o => o.dispose()); } };
}

// Una pieza: grupo con su desplazamiento de explosion y su retraso. La geometria estatica
// se junta por material al terminar (finish) para tener pocas mallas.
class Part {
  constructor(rig, parent, offset, delay) {
    this.rig = rig;
    this.group = new THREE.Group();
    parent.add(this.group);
    this.host = this.group;                       // donde se anade la geometria fusionada
    this.base = new THREE.Vector3();
    this.off = new THREE.Vector3(...offset);
    this.delay = delay;
    this.buckets = new Map();
  }
  place(x, y, z) { this.group.position.set(x, y, z); this.base.set(x, y, z); return this; }
  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    let g = geo;
    if (geo.index) { g = geo.toNonIndexed(); geo.dispose(); }
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    if (!this.buckets.has(mat)) this.buckets.set(mat, []);
    this.buckets.get(mat).push(g);
    return this;
  }
  // malla suelta (se anima o lleva su propio material)
  mesh(geo, mat, x = 0, y = 0, z = 0, host = this.group) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    host.add(m);
    this.rig.geos.push(geo);
    return m;
  }
  finish() {
    for (const [mat, list] of this.buckets) {
      const g = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (list.length > 1) list.forEach(x => x.dispose());
      const m = new THREE.Mesh(g, mat);
      m.castShadow = true; m.receiveShadow = !this.noReceive;
      this.host.add(m);
      this.rig.geos.push(g);
    }
    this.buckets.clear();
  }
}

class Rig {
  constructor(kit) { this.kit = kit; this.parts = []; this.geos = []; this.root = new THREE.Group(); this.a = 1; }
  part(offset = [0, 0, 0], delay = 0, parent = this.root) {
    const p = new Part(this, parent, offset, delay);
    this.parts.push(p);
    return p;
  }
  setAssembly(a) {
    this.a = clamp(a);
    for (const p of this.parts) {
      const k = clamp((this.a - p.delay) / 0.4);          // cada pieza tarda 0,4 y empieza en su retraso
      p.group.position.copy(p.base).addScaledVector(p.off, 1 - easeIO(k));
    }
  }
}

// Cierra el modelo: fusiona, escala (lado mayor = 4), centra y apoya en y = 0
function wrap(rig, kit, info) {
  rig.parts.forEach(p => p.finish());
  info.pose(null);
  rig.setAssembly(1);
  const box = new THREE.Box3().setFromObject(rig.root);
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const s = 4 / Math.max(size.x, size.y, size.z);
  rig.root.scale.setScalar(s);
  rig.root.position.set(-c.x * s, -box.min.y * s, -c.z * s);
  const group = new THREE.Group();
  group.add(rig.root);
  let running = false;
  return {
    group, label: info.label, alt: info.alt, view: info.view,
    setAssembly(a) {
      rig.setAssembly(a);
      if (rig.a < 0.98 && running) { info.pose(null); running = false; }
    },
    update(t) {
      if (rig.a >= 0.98) { info.pose(t); running = true; }
      else if (running) { info.pose(null); running = false; }
    },
    dispose() { rig.geos.forEach(g => g.dispose()); kit.dispose(); },
  };
}

// Patillas de un encapsulado QFP/TQFP en ala de gaviota (acero) con su pad dorado en la PCB
function qfpPins(pinPart, padPart, M, o) {
  const { cx, cz, hb, n, pitch, yMid, yBoard } = o;
  const w = o.w, th = o.th, reach = o.reach, foot = o.foot, pad = 0.006;
  const yFoot = yBoard + pad + th / 2;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dz] of dirs) {
    for (let i = 0; i < n; i++) {
      const u = (i - (n - 1) / 2) * pitch;
      // box a distancia d del cuerpo, longitud len en la direccion de la patilla
      const put = (part, mat, d, len, h, y, ww = w) => {
        if (dx !== 0) part.add(B(len, h, ww), mat, cx + dx * d, y, cz + u);
        else part.add(B(ww, h, len), mat, cx + u, y, cz + dz * d);
      };
      put(pinPart, M.steel, hb + reach / 2, reach, th, yMid);                              // sale del cuerpo
      put(pinPart, M.steel, hb + reach - th / 2, th, yMid - yFoot + th, (yMid + yFoot) / 2); // baja
      put(pinPart, M.steel, hb + reach + foot / 2, foot, th, yFoot);                       // pie
      put(padPart, M.gold, hb + reach + foot / 2, foot + 0.04, pad, yBoard + pad / 2, w + 0.016);
    }
  }
}

// Componente SMD (condensador/resistencia) con terminales dorados
function smd(part, M, x, z, ry, yb, len = 0.1, w = 0.05, h = 0.04, mat = M.smd) {
  const e = len * 0.18;
  part.add(B(len - 2 * e, h, w), mat, x, yb + h / 2, z, 0, ry, 0);
  const cs = Math.cos(ry), sn = Math.sin(ry), d = (len - e) / 2;
  for (const s of [-1, 1]) part.add(B(e, h + 0.004, w + 0.004), M.gold, x + s * d * cs, yb + h / 2, z - s * d * sn, 0, ry, 0);
}

// Tira de pines: plastico grafito y pines de acero
function header(part, M, x, yb, z, n, pitch, alongX) {
  const len = n * pitch;
  part.add(alongX ? B(len, 0.09, 0.1) : B(0.1, 0.09, len), M.graphite, x, yb + 0.045, z);
  for (let i = 0; i < n; i++) {
    const u = (i - (n - 1) / 2) * pitch;
    part.add(Cy(0.014, 0.014, 0.2, 8), M.steel, alongX ? x + u : x, yb + 0.1, alongX ? z : z + u);
  }
}

// =====================================================================================
// 1. scanner: microcontrolador QFP-64 + pila de capas de componentes encontrados
// =====================================================================================
export function buildScanner(_T, opts = {}) {
  const kit = makeKit(), M = kit.m, rig = new Rig(kit);
  const YB = 0.12;                                  // cara superior de la PCB

  // Placa pequeña con pads, condensadores, cristal, cabecera y taladros
  const board = rig.part([0, 0, 0], 0.6);
  board.add(R(3.6, 0.12, 3.2, 0.05), M.pcb, 0, 0.06, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    board.add(Cy(0.12, 0.12, 0.004, 24), M.gold, sx * 1.58, YB + 0.002, sz * 1.38);
    board.add(Cy(0.07, 0.07, 0.006, 20), M.dark, sx * 1.58, YB + 0.003, sz * 1.38);
  }
  for (let i = 0; i < 6; i++) smd(board, M, -1 + i * 0.4, -1.3, 0, YB);                   // fila de condensadores
  for (let i = 0; i < 5; i++) smd(board, M, 1.45, -0.9 + i * 0.4, PI / 2, YB, 0.1, 0.05, 0.035, M.dark);
  for (const z of [-0.5, 0, 0.5]) smd(board, M, -1.45, z, PI / 2, YB);
  board.add(R(0.42, 0.13, 0.18, 0.06), M.steel, -1.4, YB + 0.065 + 0.12, 1.15);          // cristal
  for (const s of [-1, 1]) board.add(Cy(0.012, 0.012, 0.12, 8), M.steel, -1.4 + s * 0.12, YB + 0.06, 1.15);
  header(board, M, 0, YB, 1.38, 16, 0.1, true);

  // Encapsulado: base con patillas, tapa, y el die entre ambos
  const BODY = 0.75;                                // medio lado del cuerpo QFP
  const base = rig.part([0, 0.2, 0], 0.15);
  base.add(R(1.5, 0.1, 1.5, 0.02), M.graphite, 0, 0.2, 0);
  base.add(B(1.0, 0.004, 1.0), M.steel, 0, 0.252, 0);
  qfpPins(base, board, M, { cx: 0, cz: 0, hb: BODY, n: 16, pitch: 0.085, yMid: 0.2, yBoard: YB, w: 0.04, th: 0.018, reach: 0.18, foot: 0.12 });

  const lid = rig.part([0, 0.55, 0], 0.3);
  lid.add(R(1.5, 0.12, 1.5, 0.04), M.graphite, 0, 0.31, 0);
  lid.add(Cy(0.045, 0.045, 0.004, 16), M.dark, -0.52, 0.372, 0.52);                        // marca del pin 1

  const dieTex = kit.tex(512, 512, (g, w, h) => {
    g.fillStyle = "#3A4A5A"; g.fillRect(0, 0, w, h);
    const r = rng(7);
    for (let i = 0; i < 16; i++) {                                                         // bloques funcionales
      g.fillStyle = r() > 0.5 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.14)";
      g.fillRect(40 + r() * 330, 40 + r() * 330, 40 + r() * 110, 30 + r() * 90);
    }
    g.strokeStyle = "rgba(190,210,225,0.16)"; g.lineWidth = 1;                             // rejilla fina
    for (let i = 0; i <= w; i += 8) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, h); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
    g.strokeStyle = "rgba(220,230,240,0.45)"; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20);
  });
  const dieMat = kit.std(0xFFFFFF, 0.35, 0.3, { map: dieTex });
  const die = rig.part([0, 1.22, 0], 0);
  die.add(new RoundedBoxGeometry(0.9, 0.04, 0.9, 2, 0.01), dieMat, 0, 0.23, 0);
  for (let i = 0; i < 12; i++) {                                                           // pads de bonding en el borde
    const u = (i - 5.5) * 0.07;
    die.add(B(0.035, 0.006, 0.035), M.gold, u, 0.253, 0.41);
    die.add(B(0.035, 0.006, 0.035), M.gold, u, 0.253, -0.41);
    die.add(B(0.035, 0.006, 0.035), M.gold, 0.41, 0.253, u);
    die.add(B(0.035, 0.006, 0.035), M.gold, -0.41, 0.253, u);
  }

  // Cinco capas translucidas: los componentes de terceros encontrados (sin etiquetas)
  const LY = i => 0.56 + 0.1 * i;
  const FLAG = 2;                                   // la que parecia limpia y no lo estaba
  const layers = [];
  for (let i = 0; i < 5; i++) {
    const tex = kit.tex(256, 256, (g, w, h) => {
      const r = rng(31 + i * 17);
      g.fillStyle = "rgba(238,240,238,0.6)"; g.fillRect(0, 0, w, h);
      g.fillStyle = "rgba(43,46,51,0.85)";
      for (let k = 0; k < 9; k++) {
        const y = 22 + k * 24;
        g.fillRect(18, y, 14, 12);                                                         // marcador de fila
        g.fillRect(42, y, 30 + r() * 150, 12);                                             // barra de fila
      }
      g.strokeStyle = "rgba(43,46,51,0.9)"; g.lineWidth = 5; g.strokeRect(3, 3, w - 6, h - 6);
    });
    const mat = kit.std(C.white, 0.4, 0, { map: tex, transparent: true, opacity: 0.5, depthWrite: false });
    const p = rig.part([0, 1.44 + 0.24 * i, 0], 0.35 + 0.03 * i);
    const mesh = p.mesh(R(1.3, 0.022, 1.3, 0.008), mat, 0, LY(i), 0);
    mesh.castShadow = false; mesh.renderOrder = 1;
    layers.push({ mat });
  }

  // Plano de escaneo (no es una pieza: solo existe con el modelo montado)
  const scanMat = kit.std(C.orange, 0.5, 0, { transparent: true, opacity: 0.3, depthWrite: false });
  const scan = new THREE.Group();
  const scanSlab = new THREE.Mesh(B(1.6, 0.008, 1.6), scanMat);
  scanSlab.renderOrder = 2;
  const edgeGeo = new THREE.EdgesGeometry(B(1.6, 0.008, 1.6));
  const edge = new THREE.LineSegments(edgeGeo, kit.track(new THREE.LineBasicMaterial({ color: C.orange })));
  scan.add(scanSlab, edge);
  rig.root.add(scan);
  rig.geos.push(scanSlab.geometry, edgeGeo);

  const yLo = LY(0) - 0.05, yHi = LY(4) + 0.05;
  const fFlag = (LY(FLAG) - yLo) / (yHi - yLo);
  const tPass = 6 / (2 * PI) * Math.acos(1 - 2 * fFlag);   // instante en que el plano sube por la capa marcada
  const white = new THREE.Color(C.white), orange = new THREE.Color(C.orange);

  return wrap(rig, kit, {
    label: "ferrite-scan – firmware SBOM & vulnerability scanner",
    alt: "Exploded view of a QFP-64 microcontroller on a small green board, with its silicon die and five translucent layers stacked above it while a scan plane sweeps through them.",
    view: { pos: [5.98, 4.43, 8.5], target: [-0.01, 1.39, 0.09], fov: 30 },
    pose(t) {
      if (t === null) {
        scan.visible = false;
        layers.forEach(l => { l.mat.opacity = 0.5; l.mat.color.copy(white); });
        return;
      }
      scan.visible = true;
      const ph = mod(t, 6);
      const f = 0.5 - 0.5 * Math.cos(2 * PI * ph / 6);       // sube y baja en 6 s
      const y = yLo + f * (yHi - yLo);
      scan.position.y = y;
      layers.forEach((l, i) => {
        l.mat.opacity = 0.42 + 0.2 * (1 - smooth(0, 0.07, Math.abs(y - LY(i))));
        l.mat.color.copy(white);
      });
      const k = smooth(tPass, tPass + 0.35, ph) * (1 - smooth(5.3, 6, ph));
      layers[FLAG].mat.color.lerpColors(white, orange, k);
    },
  });
}

// =====================================================================================
// 2. aero: plataforma de 2 grados de libertad con viga y dos helices
// =====================================================================================
export function buildAero(_T, opts = {}) {
  const kit = makeKit(), M = kit.m, rig = new Rig(kit);
  const PY = 1.7;                                   // altura del pivote

  // Base cuadrada de grafito con patas y conector
  const base = rig.part([0, 0, 0], 0.6);
  base.noReceive = true;                            // sin sombras propias sobre la base
  base.add(R(2.4, 0.14, 2.4, 0.05), M.graphite, 0, 0.13, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    base.add(Cy(0.13, 0.13, 0.06, 20), M.dark, sx * 0.95, 0.03, sz * 0.95);
    base.add(Cy(0.05, 0.05, 0.02, 12), M.steel, sx * 1.0, 0.21, sz * 1.0);
  }
  base.add(R(0.42, 0.09, 0.22, 0.02), M.dark, -0.7, 0.245, 1.0);
  base.add(R(0.36, 0.05, 0.2, 0.02), M.steel, 0.1, 0.225, 1.0);

  // Poste vertical con brida
  const post = rig.part([0, 0.55, 0], 0.3);
  post.add(Cy(0.3, 0.32, 0.06, 32), M.steel, 0, 0.23, 0);
  post.add(Cy(0.1, 0.1, 1.26, 24), M.white, 0, 0.89, 0);
  post.add(Cy(0.14, 0.14, 0.05, 24), M.steel, 0, 1.5, 0);

  // Conjunto de viga: se mueve hacia arriba junto, y dentro giran guiñada y cabeceo
  const beamLift = rig.part([0, 1.3, 0], 0.1);
  const yaw = new THREE.Group();
  yaw.position.set(0, PY, 0);
  beamLift.group.add(yaw);
  const pitch = new THREE.Group();
  yaw.add(pitch);

  const hub = rig.part([0, 0, 0], 0, yaw);                                  // cubo de guiñada y horquilla
  hub.add(Cy(0.2, 0.2, 0.2, 32), M.graphite, 0, -0.08, 0);
  hub.add(Cy(0.21, 0.21, 0.03, 32), M.steel, 0, -0.17, 0);
  for (const s of [-1, 1]) hub.add(R(0.34, 0.46, 0.05, 0.02), M.graphite, 0, 0.08, s * 0.23);

  const beam = rig.part([0, 0, 0], 0, pitch);                              // viga horizontal y eje de cabeceo
  beam.add(R(0.5, 0.34, 0.36, 0.06), M.graphite, 0, 0, 0);
  beam.add(Cy(0.07, 0.07, 0.6, 20), M.steel, 0, 0, 0, PI / 2);
  beam.add(Cy(0.14, 0.14, 0.03, 28), M.orange, 0, 0, 0.275, PI / 2);
  beam.add(R(2.7, 0.12, 0.16, 0.04), M.white, 0, 0, 0);
  for (const s of [-1, 1]) beam.add(R(0.2, 0.16, 0.2, 0.03), M.graphite, s * 1.3, 0, 0);

  // Jaula de proteccion: dos aros finos de grafito unidos por barras, con rejilla (aro y radios) arriba y abajo.
  // El motor va sujeto por tres tirantes; el eje es y local
  const shroud = (p) => {
    for (const y of [-0.12, 0.12]) {
      p.add(new THREE.TorusGeometry(0.5, 0.02, 10, 48), M.graphite, 0, y, 0, PI / 2);
      p.add(new THREE.TorusGeometry(0.26, 0.01, 8, 32), M.graphite, 0, y, 0, PI / 2);
      for (let k = 0; k < 4; k++) p.add(B(0.98, 0.014, 0.014), M.graphite, 0, y, 0, 0, k * PI / 4, 0);
    }
    for (let k = 0; k < 10; k++) {
      const a = k * 2 * PI / 10;
      p.add(Cy(0.012, 0.012, 0.24, 8), M.graphite, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
    }
    p.add(Cy(0.09, 0.09, 0.2, 24), M.graphite, 0, -0.03, 0);
    for (let k = 0; k < 3; k++) {
      const a = k * 2 * PI / 3;
      p.add(B(0.42, 0.03, 0.04), M.graphite, Math.cos(a) * 0.29, -0.06, -Math.sin(a) * 0.29, 0, a, 0);
    }
  };
  // Helice de 2 palas con paso, centrada en su eje
  const blades = (p) => {
    p.add(Cy(0.05, 0.05, 0.06, 20), M.steel, 0, 0.07, 0);
    for (const s of [-1, 1]) p.add(B(0.4, 0.012, 0.11), M.steel, s * 0.25, 0.07, 0, s * 0.3, 0, 0);
  };
  // delantera (izquierda, eje vertical) y trasera (derecha, eje horizontal)
  const ends = [{ s: -1, rot: 0 }, { s: 1, rot: PI / 2 }];
  const spins = [];
  for (const e of ends) {
    const sh = rig.part([e.s * 0.7, 0, 0], 0.2, pitch).place(e.s * 1.75, 0, 0);
    sh.group.rotation.x = e.rot;
    shroud(sh);
    const pr = rig.part([e.s * 1.75, 0, 0], 0.05, pitch).place(e.s * 1.75, 0, 0);
    pr.group.rotation.x = e.rot;
    const spin = new THREE.Group();
    pr.group.add(spin);
    pr.host = spin;
    blades(pr);
    spins.push({ spin, dir: -e.s });
  }

  return wrap(rig, kit, {
    label: "Pendulum identification & aero rig control",
    alt: "Exploded view of a 2-DOF aero rig: a square base, a vertical post, a pivoting beam and two propellers inside cylindrical shrouds.",
    view: { pos: [7.62, 4.13, 8.51], target: [0.38, 1.29, -0.28], fov: 30 },
    pose(t) {
      if (t === null) {
        yaw.rotation.y = 0; pitch.rotation.z = 0;
        spins.forEach(s => { s.spin.rotation.y = 0; });
        return;
      }
      const tau = mod(t, 8);
      // respuesta amortiguada que se repite cada 8 s (primer pico de unos 20 grados)
      pitch.rotation.z = (25.4 * PI / 180) * Math.exp(-0.55 * tau) * Math.sin(2 * PI * 0.55 * tau);
      yaw.rotation.y = (30 * PI / 180) * Math.sin(2 * PI * t / 10);
      spins.forEach(s => { s.spin.rotation.y = s.dir * t * 55; });
    },
  });
}

// =====================================================================================
// 3. plc: carril DIN con fuente, CPU y dos modulos de E/S + cilindro neumatico con valvula
// =====================================================================================
export function buildPlc(_T, opts = {}) {
  const kit = makeKit(), M = kit.m, rig = new Rig(kit);
  const RY = 1.0, D = 0.9, H = 1.4, Z0 = 0.07;       // altura del carril, fondo y alto de modulo, z frontal del carril
  const CY = 1.0, CZ = 0.4;                          // eje del cilindro
  const STROKE = 0.5;
  const leds = { psu: null, cpu: [], inp: [], out: [] };

  const led = (p, x, y, z, mat = M.ledOff) => {
    const m = p.mesh(B(0.045, 0.045, 0.012), mat, x, y, z);
    m.castShadow = false;
    return m;
  };

  // Panel de montaje, carril DIN de acero y canaleta
  const panel = rig.part([0, 0, 0], 0.6);
  panel.add(R(5.8, 1.9, 0.06, 0.02), kit.std(C.steel, 0.5, 0), 0, 1.05, 0);
  for (const s of [-1, 1]) panel.add(R(0.5, 0.12, 0.5, 0.02), M.graphite, s * 2.4, 0.06, 0);
  panel.add(B(3.6, 0.3, 0.01), M.steel, -1.15, RY, 0.035);
  panel.add(B(3.6, 0.25, 0.02), M.steel, -1.15, RY, 0.05);
  panel.add(R(3.6, 0.2, 0.27, 0.02), M.graphite, -1.1, 1.87, 0.165);
  for (const x of [-2.8, 0.5]) {                                            // tornillos del carril y la canaleta
    panel.add(Cy(0.045, 0.045, 0.02, 12), M.dark, x, RY, 0.07, PI / 2);
    panel.add(Cy(0.045, 0.045, 0.02, 12), M.steel, x - 0.1, 1.87, 0.31, PI / 2);
  }

  // Modulos: x0 = inicio, w = ancho
  const body = (p, x0, w, mat) => p.add(R(w, H, D, 0.03), mat, x0 + w / 2, RY, Z0 + D / 2);
  const ZF = Z0 + D;
  const screws = (p, cx, y, n, w) => {
    for (let i = 0; i < n; i++) {
      const u = (i - (n - 1) / 2) * (w / n);
      p.add(Cy(0.035, 0.035, 0.02, 12), M.steel, cx + u, y, ZF + 0.115, PI / 2);
    }
  };

  // Fuente de alimentacion (grafito)
  {
    const x0 = -2.65, w = 0.85, cx = x0 + w / 2;
    const p = rig.part([0, 0.2, 1.0], 0.1);
    body(p, x0, w, M.graphite);
    for (let k = 0; k < 4; k++) p.add(B(w - 0.22, 0.02, 0.012), M.dark, cx, RY + 0.44 - k * 0.05, ZF + 0.004);
    p.add(B(w - 0.16, 0.36, 0.01), M.white, cx, RY + 0.08, ZF + 0.004);
    p.add(B(w - 0.14, 0.34, 0.1), M.white, cx, RY - 0.46, ZF + 0.05);
    screws(p, cx, RY - 0.46, 3, w - 0.2);
    leds.psu = led(p, cx, RY + 0.62, ZF + 0.006);
  }
  // CPU (blanco industrial)
  {
    const x0 = -1.78, w = 0.7, cx = x0 + w / 2;
    const p = rig.part([0, 0.45, 1.05], 0.2);
    body(p, x0, w, M.white);
    p.add(B(w - 0.1, 0.5, 0.02), M.alu, cx, RY - 0.35, ZF + 0.01);
    p.add(B(0.22, 0.1, 0.02), M.dark, cx, RY - 0.2, ZF + 0.025);
    p.add(B(0.3, 0.04, 0.02), M.dark, cx, RY + 0.02, ZF + 0.01);
    p.add(Cy(0.07, 0.07, 0.03, 20), M.steel, cx - 0.15, RY - 0.48, ZF + 0.03, PI / 2);
    for (let c = 0; c < 2; c++) for (let r = 0; r < 3; r++)
      leds.cpu.push(led(p, cx + (c ? 0.12 : -0.12), RY + 0.62 - r * 0.09, ZF + 0.006));
  }
  // Modulo de entradas (blanco) y de salidas (grafito) con 16 LEDs y borneras
  const ioModule = (x0, w, mat, blockMat, offY, offZ, delay, arr) => {
    const cx = x0 + w / 2;
    const p = rig.part([0, offY, offZ], delay);
    body(p, x0, w, mat);
    p.add(B(w - 0.14, 0.3, 0.12), blockMat, cx, RY - 0.4, ZF + 0.06);
    for (let r = 0; r < 2; r++) screws(p, cx, RY - 0.34 - r * 0.12, 4, w - 0.2);
    for (let c = 0; c < 2; c++) for (let r = 0; r < 8; r++)
      arr.push(led(p, cx + (c ? 0.12 : -0.12), RY + 0.64 - r * 0.075, ZF + 0.006));
    return p;
  };
  ioModule(-1.06, 0.62, M.white, M.dark, 0.7, 1.1, 0.3, leds.inp);
  const outP = ioModule(-0.42, 0.62, M.white, M.dark, 0.95, 1.15, 0.4, leds.out);
  outP.add(B(0.54, 0.82, 0.004), M.graphite, -0.11, RY + 0.3, ZF + 0.002);      // frontal de grafito
  outP.add(R(0.12, H, D, 0.03), M.white, 0.28, RY, Z0 + D / 2);          // tapa final

  // Cilindro neumatico de doble efecto, por su eje: culata trasera, camisa, culata delantera y vastago
  const XB = 1.6, LB = 1.2;                         // centro y largo de la camisa
  const xr = XB - LB / 2 - 0.06, xf = XB + LB / 2 + 0.07;
  const rear = rig.part([-0.5, 0, 0], 0.0);
  rear.add(R(0.12, 0.44, 0.44, 0.03), M.graphite, xr, CY, CZ);
  rear.add(Cy(0.045, 0.045, 0.09, 12), M.steel, xr, CY + 0.265, CZ);
  const barrel = rig.part([0, 0, 0], 0.15);
  barrel.add(Cy(0.19, 0.19, LB, 32), M.steel, XB, CY, CZ, 0, 0, PI / 2);
  for (const s of [-1, 1]) barrel.add(Cy(0.2, 0.2, 0.03, 32), M.graphite, XB + s * (LB / 2 - 0.05), CY, CZ, 0, 0, PI / 2);
  for (const sy of [-1, 1]) for (const sz of [-1, 1])
    barrel.add(Cy(0.02, 0.02, LB + 0.26, 8), M.steel, XB, CY + sy * 0.17, CZ + sz * 0.17, 0, 0, PI / 2);
  for (const x of [XB - 0.35, XB + 0.35]) barrel.add(R(0.14, 0.3, 0.22, 0.02), M.graphite, x, CY, 0.14);
  const front = rig.part([0.5, 0, 0], 0.0);
  front.add(R(0.14, 0.44, 0.44, 0.03), M.graphite, xf, CY, CZ);
  front.add(Cy(0.09, 0.09, 0.06, 20), M.steel, xf + 0.1, CY, CZ, 0, 0, PI / 2);
  front.add(Cy(0.045, 0.045, 0.09, 12), M.steel, xf, CY + 0.265, CZ);
  const rod = rig.part([1.6, 0, 0], 0.05);
  const rodMove = new THREE.Group();
  rod.group.add(rodMove);
  rod.host = rodMove;
  const RT = xf + 0.07 + 0.12;                       // punta del vastago recogido
  rod.add(Cy(0.055, 0.055, 0.9, 20), M.steel, RT - 0.45, CY, CZ, 0, 0, PI / 2);
  rod.add(R(0.14, 0.17, 0.12, 0.03), M.steel, RT + 0.06, CY, CZ);
  rod.add(Cy(0.035, 0.035, 0.14, 12), M.dark, RT + 0.06, CY, CZ, PI / 2);

  // Electrovalvula 5/2 sobre el panel con sus dos bobinas y los tubos a las culatas
  const VX = 1.6, VY = 1.75, VZ = 0.2;
  const valve = rig.part([0, 0.85, 0.2], 0.25);
  valve.add(R(0.8, 0.32, 0.32, 0.04), M.graphite, VX, VY, VZ);
  for (const s of [-1, 1]) {
    valve.add(Cy(0.14, 0.14, 0.24, 24), M.alu, VX + s * 0.52, VY, VZ, 0, 0, PI / 2);
    valve.add(Cy(0.145, 0.145, 0.05, 24), M.steel, VX + s * 0.665, VY, VZ, 0, 0, PI / 2);
  }
  valve.add(Cy(0.035, 0.035, 0.06, 12), M.steel, VX, VY + 0.18, VZ);
  for (const dx of [-0.3, -0.15, 0, 0.15, 0.3]) valve.add(Cy(0.04, 0.04, 0.06, 12), M.dark, VX + dx, VY - 0.19, VZ);
  for (const dx of [-0.3, 0.3]) valve.add(Cy(0.05, 0.05, 0.1, 14), M.steel, VX + dx, VY - 0.25, VZ);
  valve.add(Cy(0.05, 0.05, 0.12, 14), M.steel, VX, VY - 0.28, VZ);
  const tubes = rig.part([0, 0.85, 0.2], 0.25);
  const tube = pts => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), 48, 0.03, 8);
  tubes.add(tube([[1.45, 1.53, 0.2], [1.45, 1.44, 0.2], [1.3, 1.4, 0.26], [1.05, 1.4, 0.36], [xr, 1.38, CZ], [xr, 1.31, CZ]]), M.graphite);
  tubes.add(tube([[1.75, 1.53, 0.2], [1.75, 1.44, 0.2], [1.9, 1.4, 0.26], [2.15, 1.4, 0.36], [xf, 1.38, CZ], [xf, 1.31, CZ]]), M.graphite);

  const setLed = (m, on) => { m.material = on ? M.ledOn : M.ledOff; };

  return wrap(rig, kit, {
    label: "PLC, electro-pneumatic & motor control",
    alt: "Control panel with a DIN rail carrying a power supply, a PLC CPU and two I/O modules, next to a double-acting pneumatic cylinder with its 5/2 solenoid valve; the modules and the cylinder separate in the exploded view.",
    view: { pos: [5.33, 3.56, 8.6], target: [0.55, 0.92, 0.23], fov: 30 },
    pose(t) {
      if (t === null) {
        rodMove.position.x = 0;
        leds.psu.material = M.ledOff;
        [...leds.cpu, ...leds.inp, ...leds.out].forEach(l => setLed(l, false));
        return;
      }
      const ph = mod(t, 4);                          // salir 1 s, esperar 1 s, volver 1 s, esperar 1 s
      let s = 0;
      if (ph < 1) s = smooth(0, 1, ph);
      else if (ph < 2) s = 1;
      else if (ph < 3) s = 1 - smooth(2, 3, ph);
      rodMove.position.x = STROKE * s;
      leds.psu.material = M.ledWhite;
      leds.cpu.forEach((l, i) => setLed(l, i === 0));         // RUN
      leds.inp.forEach((l, i) => setLed(l, (i === 0 && s < 0.02) || (i === 1 && s > 0.98)));   // finales de carrera
      leds.out.forEach((l, i) => setLed(l, (i === 0 && ph < 2) || (i === 1 && ph >= 2)));      // bobinas avance/retroceso
    },
  });
}

// =====================================================================================
// 4. cpld: placa de desarrollo con TQFP, display de 7 segmentos, pulsadores y cristal
// =====================================================================================
export function buildCpld(_T, opts = {}) {
  const kit = makeKit(), M = kit.m, rig = new Rig(kit);
  const SH = 0.42, YB = SH + 0.1;                    // altura de los separadores y cara superior de la placa
  const CHIP = [-0.7, -0.25], DISP = [0.85, -0.35];  // posiciones (x, z)
  const HC = 0.5;                                    // medio lado del cuerpo TQFP

  // Textura de serigrafia de la placa (z hacia abajo en el lienzo = hacia delante)
  const SCALE = 300;
  const silk = kit.tex(1024, 720, (g, w, h) => {
    const px = x => (x + 1.7) * SCALE, py = z => (z + 1.2) * SCALE;
    g.strokeStyle = "rgba(238,240,238,0.85)"; g.fillStyle = "rgba(238,240,238,0.9)"; g.lineWidth = 3;
    g.strokeRect(px(CHIP[0] - 0.7), py(CHIP[1] - 0.7), 1.4 * SCALE, 1.4 * SCALE);
    g.strokeRect(px(DISP[0] - 0.53), py(DISP[1] - 0.68), 1.06 * SCALE, 1.36 * SCALE);
    g.beginPath(); g.arc(px(CHIP[0] - 0.62), py(CHIP[1] + 0.62), 7, 0, 2 * PI); g.fill();
    g.font = "bold 26px sans-serif"; g.textAlign = "center";
    g.fillText("START", px(-1.15), py(0.62));
    g.fillText("STOP", px(-0.55), py(0.62));
    g.fillText("JTAG", px(1.05), py(0.62));
  });
  const silkMat = kit.std(0xFFFFFF, 0.6, 0, { map: silk, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });

  // Placa PCB con cabeceras, SMD, cristal, pulsadores, conector JTAG y tornillos
  const board = rig.part([0, 0.65, 0], 0.3);
  board.add(R(3.4, 0.1, 2.4, 0.05), M.pcb, 0, SH + 0.05, 0);
  board.add(new THREE.PlaneGeometry(3.4, 2.4).rotateX(-PI / 2), silkMat, 0, YB + 0.0015, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) board.add(Cy(0.07, 0.07, 0.035, 16), M.steel, sx * 1.55, YB + 0.0175, sz * 1.0);
  header(board, M, 0, YB, -1.07, 14, 0.1, true);
  header(board, M, 1.55, YB, -0.2, 12, 0.1, false);
  for (let i = 0; i < 8; i++) smd(board, M, -1.3 + i * 0.15, 0.62 - 0.0, 0, YB, 0.1, 0.05, 0.04, i % 3 ? M.smd : M.dark);
  for (let i = 0; i < 4; i++) smd(board, M, 1.3, 0.25 + i * 0.18, PI / 2, YB);
  board.add(R(0.46, 0.13, 0.17, 0.06), M.steel, 0.2, YB + 0.065, 0.92);                    // cristal de cuarzo
  for (const s of [-1, 1]) board.add(Cy(0.012, 0.012, 0.1, 8), M.steel, 0.2 + s * 0.12, YB + 0.02, 0.92);
  [[-1.15, M.white], [-0.55, M.dark]].forEach(([x, cap]) => {                                // pulsadores START / STOP
    board.add(R(0.34, 0.1, 0.34, 0.03), M.graphite, x, YB + 0.05, 0.92);
    board.add(Cy(0.11, 0.11, 0.09, 24), cap, x, YB + 0.145, 0.92);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) board.add(B(0.04, 0.02, 0.04), M.steel, x + sx * 0.2, YB + 0.01, 0.92 + sz * 0.12);
  });
  board.add(B(0.62, 0.14, 0.26), M.graphite, 1.05, YB + 0.07, 0.92);                         // conector de programacion 2x5
  board.add(B(0.5, 0.01, 0.16), M.dark, 1.05, YB + 0.142, 0.92);
  for (let r = 0; r < 2; r++) for (let i = 0; i < 5; i++)
    board.add(Cy(0.012, 0.012, 0.07, 8), M.steel, 1.05 + (i - 2) * 0.1, YB + 0.17, 0.92 + (r - 0.5) * 0.1);

  // Chip TQFP con calcomania "CPLD"
  const chip = rig.part([0, 1.3, 0], 0.15);
  const chipTop = YB + 0.01 + 0.1;
  chip.add(R(2 * HC, 0.1, 2 * HC, 0.02), M.graphite, CHIP[0], YB + 0.06, CHIP[1]);
  const chipTex = kit.tex(256, 256, (g, w, h) => {
    g.fillStyle = "#EEF0EE"; g.font = "bold 70px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("CPLD", w / 2, h / 2);
    g.beginPath(); g.arc(34, h - 34, 11, 0, 2 * PI); g.fill();
  });
  const chipMat = kit.std(0xFFFFFF, 0.5, 0, { map: chipTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  chip.add(new THREE.PlaneGeometry(2 * HC - 0.1, 2 * HC - 0.1).rotateX(-PI / 2), chipMat, CHIP[0], chipTop + 0.002, CHIP[1]);
  qfpPins(chip, board, M, { cx: CHIP[0], cz: CHIP[1], hb: HC, n: 25, pitch: 0.036, yMid: YB + 0.06, yBoard: YB, w: 0.018, th: 0.012, reach: 0.12, foot: 0.07 });

  // Display de un digito con punto decimal
  const disp = rig.part([0, 1.95, 0], 0);
  const dx = DISP[0], dz = DISP[1], DT = YB + 0.3;
  disp.add(R(0.95, 0.3, 1.25, 0.04), M.dark, dx, YB + 0.15, dz);
  disp.add(B(0.84, 0.012, 1.12), kit.std(0x0B0C0E, 0.2, 0.1), dx, DT + 0.002, dz);
  for (let r = 0; r < 2; r++) for (let i = 0; i < 5; i++)
    disp.add(Cy(0.014, 0.014, 0.12, 8), M.steel, dx + (i - 2) * 0.1, YB - 0.06, dz + (r ? 0.5 : -0.5));

  const segOn = M.ledOn, segOff = kit.std(0x131518, 0.5, 0.1);
  const hexShape = (len, th) => {
    const s = new THREE.Shape();
    s.moveTo(-len / 2, 0); s.lineTo(-len / 2 + th / 2, th / 2); s.lineTo(len / 2 - th / 2, th / 2);
    s.lineTo(len / 2, 0); s.lineTo(len / 2 - th / 2, -th / 2); s.lineTo(-len / 2 + th / 2, -th / 2);
    return s;
  };
  const ext = s => new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false }).rotateX(-PI / 2);
  const gH = ext(hexShape(0.32, 0.075)), gV = ext(hexShape(0.32, 0.075));
  gV.rotateY(PI / 2);
  rig.geos.push(gH, gV);
  const cx = dx - 0.06, cz = dz - 0.02, ww = 0.2, hh = 0.38;
  // orden: a b c d e f g
  const segDef = [
    [gH, 0, -hh], [gV, ww, -hh / 2], [gV, ww, hh / 2], [gH, 0, hh], [gV, -ww, hh / 2], [gV, -ww, -hh / 2], [gH, 0, 0],
  ];
  const segs = segDef.map(([g, u, v]) => {
    const m = new THREE.Mesh(g, segOff);
    m.position.set(cx + u, DT + 0.007, cz + v);
    m.castShadow = false;
    disp.group.add(m);
    return m;
  });
  const dp = new THREE.Mesh(Cy(0.04, 0.04, 0.012, 16), segOff);
  dp.position.set(cx + 0.36, DT + 0.013, cz + 0.4);
  disp.group.add(dp);
  rig.geos.push(dp.geometry);
  const digits = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];
  const showDigit = n => {
    const on = digits[n];
    segs.forEach((m, i) => { m.material = on.includes("abcdefg"[i]) ? segOn : segOff; });
  };

  // Separadores de aluminio: en explosion se quedan abajo y la placa sube
  const stand = rig.part([0, 0, 0], 0.5);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    stand.add(Cy(0.1, 0.1, SH, 6), M.alu, sx * 1.55, SH / 2, sz * 1.0);
    stand.add(Cy(0.055, 0.055, 0.03, 12), M.steel, sx * 1.55, 0.015, sz * 1.0);
  }

  return wrap(rig, kit, {
    label: "Digital design in VHDL",
    alt: "Exploded view of a green CPLD development board: a TQFP chip marked CPLD, a one-digit seven-segment display, two push buttons, a crystal, a programming header and four aluminium stand-offs.",
    view: { pos: [5.78, 4.62, 7.93], target: [-0.04, 1.18, -0.05], fov: 30 },
    pose(t) {
      if (t === null) { showDigit(0); dp.material = segOff; return; }
      showDigit(Math.floor(mod(t, 10)));              // BCD de 0 a 9 a 1 Hz
      dp.material = segOff;
    },
  });
}

export const MODELS = { scanner: buildScanner, aero: buildAero, plc: buildPlc, cpld: buildCpld };
