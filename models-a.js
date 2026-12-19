// Modelos 3D principales del portfolio (célula, invernadero, rover y CNC).
// Interfaz común descrita en _work/MODELS-SPEC.md. Todo es función pura de (ensamblaje, tiempo).
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const PI = Math.PI;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const easeIO = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const mod = (x, n) => ((x % n) + n) % n;
const lerp = (a, b, t) => a + (b - a) * t;

/* ------------------------------------------------------------------ */
/* Utilidades comunes: materiales, geometría fusionada, decals, cables */
/* ------------------------------------------------------------------ */
function makeKit(THREE) {
  const reg = { geos: [], mats: [], texs: [] };
  const M = {};
  const std = (name, color, o = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0, ...o });
    reg.mats.push(m); M[name] = m; return m;
  };
  std("white", "#EEF0EE", { roughness: 0.35 });
  std("graphite", "#3A3E45", { roughness: 0.5, metalness: 0.3 });
  std("steel", "#A7ADB4", { roughness: 0.3, metalness: 0.9 });
  std("orange", "#FF4F1F", { roughness: 0.45 });
  std("pcb", "#1F5B4A", { roughness: 0.6 });
  std("gold", "#C9A25A", { roughness: 0.4, metalness: 0.8 });
  std("pcbRed", "#B3261E", { roughness: 0.6 });
  std("heat", "#2A2D32", { roughness: 0.55, metalness: 0.5 });
  std("tire", "#2A2D32", { roughness: 0.85 });
  std("chip", "#16181B", { roughness: 0.4 });
  std("leaf", "#4E8F5A", { roughness: 0.6, flatShading: true });
  std("alu", "#C3C8CD", { roughness: 0.28, metalness: 0.8 });
  std("soil", "#5A4E43", { roughness: 1 });
  std("water", "#8FB3C8", { roughness: 0.1, transparent: true, opacity: 0.85 });
  M.glass = new THREE.MeshPhysicalMaterial({ color: "#CFE3EE", transmission: 0.7, roughness: 0.05, thickness: 0.05, metalness: 0 });
  reg.mats.push(M.glass);
  M.cable = M.graphite.clone(); M.cable.side = THREE.DoubleSide; reg.mats.push(M.cable);

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

  // Acumula geometrías por material y las fusiona en una malla por material
  class Bag {
    constructor() { this.m = new Map(); }
    addM(geo, mat, m4) {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.clearGroups();
      g.applyMatrix4(m4);
      if (!this.m.has(mat)) this.m.set(mat, []);
      this.m.get(mat).push(g);
      return this;
    }
    add(geo, mat, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
      _e.set(r[0], r[1], r[2]); _q.setFromEuler(_e); _p.set(p[0], p[1], p[2]); _s.set(s[0], s[1], s[2]);
      _m.compose(_p, _q, _s);
      return this.addM(geo, mat, _m);
    }
    build(parent, { cast = true, receive = true } = {}) {
      const out = [];
      for (const [mat, list] of this.m) {
        const g = mergeGeometries(list, false);
        list.forEach((x) => x.dispose());
        reg.geos.push(g);
        const me = new THREE.Mesh(g, mat);
        me.castShadow = cast && mat !== M.glass && mat !== M.water;
        me.receiveShadow = receive;
        parent.add(me); out.push(me);
      }
      this.m.clear();
      return out;
    }
  }

  const mesh = (geo, mat, parent, p = [0, 0, 0], r = [0, 0, 0], cast = true) => {
    reg.geos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(p[0], p[1], p[2]); m.rotation.set(r[0], r[1], r[2]);
    m.castShadow = cast; m.receiveShadow = true;
    parent.add(m); return m;
  };

  const RB = (w, h, d, r = 0.02, seg = 3) =>
    new RoundedBoxGeometry(w, h, d, seg, Math.max(0.0005, Math.min(r, w / 2 - 0.0005, h / 2 - 0.0005, d / 2 - 0.0005)));
  const CY = (rt, rb, h, seg = 32) => new THREE.CylinderGeometry(rt, rb, h, seg);
  const cyl = (r, h, seg = 32) => CY(r, r, h, seg);

  const mkCanvas = (w, h) => {
    if (typeof document !== "undefined") { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
    return new OffscreenCanvas(w, h);
  };
  const canvasTexture = (w, h, draw) => {
    const c = mkCanvas(w, h); draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    reg.texs.push(t); return t;
  };
  // Plano con texto; flat=true lo deja tumbado (cara hacia +y), si no, mirando a +z
  const textDecal = (text, w, h, { fg = "#EEF0EE", size = 0.5, weight = "600", flat = true, cw = 256, ch = 128 } = {}) => {
    const t = canvasTexture(cw, ch, (g, W, H) => {
      g.clearRect(0, 0, W, H); g.fillStyle = fg;
      g.font = `${weight} ${Math.round(H * size)}px Arial, Helvetica, sans-serif`;
      g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, W / 2, H / 2 + H * 0.03);
    });
    const mt = new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    reg.mats.push(mt);
    const geo = new THREE.PlaneGeometry(w, h); reg.geos.push(geo);
    const m = new THREE.Mesh(geo, mt);
    if (flat) m.rotation.x = -PI / 2;
    m.receiveShadow = true;
    return m;
  };

  // Forma extruida con eje z (después se gira si hace falta)
  const extrude = (shape, depth, bevel = 0) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 28 });
    return g;
  };

  // Cable dinámico: tubo que se recalcula entre dos puntos
  class Cable {
    constructor(r = 0.007, N = 26, R = 5) {
      this.N = N; this.R = R; this.r = r;
      this.pos = new Float32Array(N * R * 3); this.nor = new Float32Array(N * R * 3);
      const idx = [];
      for (let i = 0; i < N - 1; i++) for (let j = 0; j < R; j++) {
        const a = i * R + j, b = i * R + ((j + 1) % R), c = (i + 1) * R + j, d = (i + 1) * R + ((j + 1) % R);
        idx.push(a, c, b, b, c, d);
      }
      this.geo = new THREE.BufferGeometry();
      this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
      this.geo.setAttribute("normal", new THREE.BufferAttribute(this.nor, 3));
      this.geo.setIndex(idx);
      reg.geos.push(this.geo);
      this.mesh = new THREE.Mesh(this.geo, M.cable);
      this.mesh.castShadow = true; this.mesh.frustumCulled = false;
      this.curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]);
      this._t = new THREE.Vector3(); this._c = new THREE.Vector3(); this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._ref = new THREE.Vector3();
    }
    set(p0, p1) {
      const pts = this.curve.points;
      const d = p0.distanceTo(p1);
      pts[0].copy(p0);
      pts[1].copy(p0).y += 0.06 + d * 0.05;
      pts[2].copy(p0).lerp(p1, 0.5).y += 0.05 + d * 0.12;
      pts[3].copy(p1).y += 0.06 + d * 0.05;
      pts[4].copy(p1);
      const { N, R, r, pos, nor } = this;
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        this.curve.getPoint(u, this._c); this.curve.getTangent(u, this._t);
        this._ref.set(0, 1, 0); if (Math.abs(this._t.y) > 0.95) this._ref.set(1, 0, 0);
        this._a.crossVectors(this._t, this._ref).normalize();
        this._b.crossVectors(this._t, this._a).normalize();
        for (let j = 0; j < R; j++) {
          const ph = (j / R) * PI * 2, cx = Math.cos(ph), sx = Math.sin(ph);
          const nx = this._a.x * cx + this._b.x * sx, ny = this._a.y * cx + this._b.y * sx, nz = this._a.z * cx + this._b.z * sx;
          const k = (i * R + j) * 3;
          pos[k] = this._c.x + nx * r; pos[k + 1] = this._c.y + ny * r; pos[k + 2] = this._c.z + nz * r;
          nor[k] = nx; nor[k + 1] = ny; nor[k + 2] = nz;
        }
      }
      this.geo.attributes.position.needsUpdate = true; this.geo.attributes.normal.needsUpdate = true;
    }
  }
  // Varios hilos paralelos (por ejemplo, los 4 hilos del ventilador)
  class Bundle {
    constructor(n, parent, r = 0.006) {
      this.cables = []; this.n = n; this.s = 0.0125;
      for (let i = 0; i < n; i++) { const c = new Cable(r); parent.add(c.mesh); this.cables.push(c); }
      this._a = new THREE.Vector3(); this._b = new THREE.Vector3();
    }
    set(p0, p1, side) {
      this.cables.forEach((c, i) => {
        const o = (i - (this.n - 1) / 2) * this.s;
        this._a.copy(p0).addScaledVector(side, o); this._b.copy(p1).addScaledVector(side, o);
        c.set(this._a, this._b);
      });
    }
  }

  // Ensamblaje: cada pieza va de (base + desplazamiento) a base con un retraso propio
  function assembly() {
    const parts = [];
    const api = {
      a: 1, parts,
      add(obj, off = [0, 0, 0], delay = 0) {
        const p = { obj, base: obj.position.clone(), off: new THREE.Vector3(off[0], off[1], off[2]), delay };
        parts.push(p); return p;
      },
      place() {
        for (const p of parts) {
          const e = easeIO((api.a - p.delay) / 0.4);
          p.obj.position.copy(p.base).addScaledVector(p.off, 1 - e);
        }
      },
    };
    return api;
  }

  // Placa Mini-DK2 (PCB verde, LPC1768, cabeceras, USB y Ethernet), centrada, con la cara inferior en y=0
  function miniDK2(sc = 1) {
    const g = new THREE.Group(), bag = new Bag();
    const W = 1.0, D = 0.66, T = 0.04;
    bag.add(RB(W, T, D, 0.02), M.pcb, [0, T / 2, 0]);
    bag.add(RB(0.17, 0.03, 0.17, 0.01), M.chip, [0.1, T + 0.015, 0.0]);
    for (const z of [-0.27, 0.27]) {
      bag.add(RB(0.64, 0.035, 0.05, 0.006), M.chip, [0.0, T + 0.0175, z]);
      for (let i = 0; i < 20; i++) bag.add(RB(0.012, 0.008, 0.012, 0.002, 1), M.gold, [-0.285 + i * 0.03, T + 0.038, z]);
    }
    bag.add(RB(0.14, 0.09, 0.12, 0.01), M.steel, [-W / 2 + 0.1, T + 0.045, -0.15]);
    bag.add(RB(0.18, 0.12, 0.16, 0.01), M.steel, [-W / 2 + 0.12, T + 0.06, 0.12]);
    bag.add(cyl(0.03, 0.025, 16), M.white, [0.3, T + 0.0125, 0.1]);
    bag.add(cyl(0.03, 0.025, 16), M.white, [0.38, T + 0.0125, 0.1]);
    bag.add(RB(0.07, 0.022, 0.03, 0.005), M.steel, [-0.12, T + 0.011, 0.08]);
    for (let i = 0; i < 5; i++) bag.add(RB(0.03, 0.012, 0.016, 0.003), M.chip, [-0.2 + i * 0.045, T + 0.006, -0.12]);
    for (let i = 0; i < 4; i++) bag.add(RB(0.014, 0.008, 0.014, 0.002), M.white, [0.2 + i * 0.03, T + 0.004, -0.12]);
    bag.add(RB(0.5, 0.002, 0.014, 0.0005, 1), M.gold, [0.05, T + 0.001, 0.2]);
    bag.build(g);
    const chipTxt = textDecal("LPC1768", 0.15, 0.05, { size: 0.5, cw: 256, ch: 85 });
    chipTxt.position.set(0.1, T + 0.0305, 0.0); g.add(chipTxt);
    const sil = textDecal("Mini-DK2", 0.32, 0.07, { size: 0.55, cw: 320, ch: 70 });
    sil.position.set(0.18, T + 0.0012, 0.16); g.add(sil);
    g.scale.setScalar(sc);
    return g;
  }

  const dispose = () => {
    reg.geos.forEach((x) => x.dispose()); reg.mats.forEach((x) => x.dispose()); reg.texs.forEach((x) => x.dispose());
  };
  return { THREE, reg, M, Bag, mesh, RB, CY, cyl, canvasTexture, textDecal, extrude, Cable, Bundle, assembly, miniDK2, dispose };
}

// Envoltorio común: guarda ensamblaje y tiempo y llama a apply(a, t)
function finish(K, asm, group, apply, { view, label, alt }) {
  const st = { t: 0 };
  const model = {
    group, view, label, alt,
    setAssembly(a) { asm.a = clamp(a); asm.place(); apply(asm.a, st.t); },
    update(t) { st.t = t; apply(asm.a, t); },
    dispose() { K.dispose(); },
  };
  asm.place(); apply(asm.a, 0);
  return model;
}

/* ------------------------------------------------------------------ */
/* 1. Célula robótica de pick-and-place con ventosa                    */
/* ------------------------------------------------------------------ */
export function buildCell(THREE) {
  const K = makeKit(THREE), { M, RB, CY, cyl, Bag, mesh } = K;
  const V = THREE.Vector3;
  const asm = K.assembly();
  const group = new THREE.Group(), root = new THREE.Group();
  const S = 0.8;
  root.scale.setScalar(S); root.position.set(0.475 * S, 0.12 * S, -0.125 * S);
  group.add(root);
  const mkPart = (off, delay, parent = root, pos = [0, 0, 0]) => {
    const g = new THREE.Group(); g.position.set(pos[0], pos[1], pos[2]); parent.add(g); asm.add(g, off, delay); return g;
  };

  // Disposición (unidades del modelo)
  const RX = 0.55, RZ = -0.35;
  const CZ = 0.62, CX0 = -2.95, CX1 = -0.25, BT = 0.56, BW = 0.7;
  const L = CX1 - CX0, CXm = (CX0 + CX1) / 2;
  const PX = -0.6, DR = 0.17, DH = 0.06;
  const SX = 1.75, SZ = 0.62, BASE_TOP = 0.1, PIN_H = 0.46;
  const T = 5.6, VB = 0.3, LIFT = 0.42, TA = 1.3, TG = 1.85, TR = 4.42;
  const TRAVEL = (PX - (CX0 + 0.3)) / VB;

  // Base de la célula
  {
    const g = mkPart([0, 0, 0], 0); const b = new Bag();
    b.add(RB(5.55, 0.12, 2.35, 0.05), M.graphite, [-0.475, -0.06, 0.125]);
    b.build(g);
  }

  // Cinta: patas, rodillos, banda, laterales
  for (const [i, x] of [[0, CX0 + 0.15], [1, CX1 - 0.15]]) {
    const g = mkPart([i ? 0.3 : -0.55, 0.15, 0], 0.05); const b = new Bag();
    for (const s of [-1, 1]) {
      b.add(RB(0.07, BT - 0.08, 0.07, 0.015), M.graphite, [x, (BT - 0.08) / 2, CZ + s * (BW / 2 - 0.02)]);
      b.add(RB(0.13, 0.025, 0.13, 0.01), M.graphite, [x, 0.0125, CZ + s * (BW / 2 - 0.02)]);
    }
    b.add(RB(0.05, 0.05, BW - 0.04, 0.01), M.graphite, [x, BT - 0.2, CZ]);
    b.build(g);
  }
  for (const [i, x] of [[0, CX0], [1, CX1]]) {
    const g = mkPart([i ? 0.3 : -0.55, 0.5, 0], 0.12); const b = new Bag();
    b.add(cyl(0.06, BW, 28), M.steel, [x, BT - 0.06, CZ], [PI / 2, 0, 0]);
    for (const s of [-1, 1]) b.add(cyl(0.035, 0.03, 20), M.graphite, [x, BT - 0.06, CZ + s * (BW / 2 + 0.01)], [PI / 2, 0, 0]);
    b.build(g);
  }
  const beltTex = K.canvasTexture(64, 32, (g, w, h) => { g.fillStyle = "#3A3E45"; g.fillRect(0, 0, w, h); g.fillStyle = "#4A4F57"; g.fillRect(0, 0, 14, h); });
  beltTex.wrapS = THREE.RepeatWrapping; beltTex.repeat.set(L / 0.25, 1);
  const beltMat = new THREE.MeshStandardMaterial({ map: beltTex, roughness: 0.9, metalness: 0 }); K.reg.mats.push(beltMat);
  {
    const g = mkPart([0, 0.85, 0], 0.18);
    mesh(new THREE.BoxGeometry(L, 0.05, BW), beltMat, g, [CXm, BT - 0.025, CZ]);
  }
  for (const [i, s] of [[0, 1], [1, -1]]) {
    const g = mkPart([0, 0.5, s * 0.55], 0.22); const b = new Bag();
    b.add(RB(L + 0.12, 0.12, 0.05, 0.015), M.steel, [CXm, BT - 0.02, CZ + s * (BW / 2 + 0.03)]);
    b.build(g);
  }
  // Tope
  {
    const g = mkPart([0, 1.15, 0], 0.3); const b = new Bag();
    b.add(RB(0.05, 0.1, BW + 0.1, 0.012), M.graphite, [PX + DR + 0.035, BT + 0.05, CZ]);
    b.add(RB(0.01, 0.07, BW - 0.1, 0.004), M.steel, [PX + DR + 0.005, BT + 0.05, CZ]);
    for (const s of [-1, 1]) b.add(RB(0.07, 0.12, 0.06, 0.012), M.graphite, [PX + DR + 0.035, BT + 0.0, CZ + s * (BW / 2 + 0.03)]);
    b.build(g);
  }
  // Fotocélula: emisor, reflector y haz
  const ledOff = M.white, ledOn = M.orange;
  let led;
  {
    const g = mkPart([0, 1.35, 0.45], 0.36); const b = new Bag();
    const z = CZ + BW / 2 + 0.07;
    b.add(RB(0.08, 0.1, 0.07, 0.015), M.graphite, [PX, BT + 0.1, z]);
    b.add(cyl(0.022, 0.02, 20), M.steel, [PX, BT + 0.1, z - 0.04], [PI / 2, 0, 0]);
    b.add(cyl(0.012, 0.1, 12), M.steel, [PX, BT + 0.035, z], [0, 0, 0]);
    b.build(g);
    led = mesh(new THREE.SphereGeometry(0.014, 12, 8), ledOff, g, [PX, BT + 0.162, z], [0, 0, 0], false);
  }
  {
    const g = mkPart([0, 1.35, -0.45], 0.36); const b = new Bag();
    const z = CZ - BW / 2 - 0.06;
    b.add(RB(0.08, 0.1, 0.04, 0.012), M.graphite, [PX, BT + 0.1, z]);
    b.add(RB(0.06, 0.07, 0.006, 0.002), M.white, [PX, BT + 0.1, z + 0.022]);
    b.add(cyl(0.012, 0.1, 12), M.steel, [PX, BT + 0.035, z]);
    b.build(g);
  }
  const beamMat = new THREE.MeshBasicMaterial({ color: "#55595F", transparent: true, opacity: 0.45, depthWrite: false });
  K.reg.mats.push(beamMat);
  const beam = mesh(new THREE.BoxGeometry(0.012, 0.012, BW + 0.14), beamMat, root, [PX, BT + 0.1, CZ], [0, 0, 0], false);

  // Robot (6 ejes con aspecto IRB120; resuelto con base, hombro, codo y muñeca vertical)
  const H0 = 0.8, A2 = 1.02, A3 = 0.94, DT = 0.34;
  const robot = new THREE.Group(); robot.position.set(RX, 0, RZ); root.add(robot);
  {
    const g = mkPart([0, 0, 0], 0.08, robot); const b = new Bag();
    b.add(CY(0.44, 0.5, 0.14, 48), M.graphite, [0, 0.07, 0]);
    b.add(CY(0.33, 0.38, 0.3, 48), M.white, [0, 0.29, 0]);
    for (let i = 0; i < 6; i++) { const a = i * PI / 3; b.add(cyl(0.02, 0.03, 12), M.steel, [Math.cos(a) * 0.42, 0.155, Math.sin(a) * 0.42]); }
    b.build(g);
  }
  // Aro y tapas de las juntas en grafito; solo la junta que más se mueve en cada momento se pone naranja (ver apply)
  const jcol = [0, 1, 2, 3].map(() => { const m = M.graphite.clone(); K.reg.mats.push(m); return m; });
  const jw = [0, 0, 0, 0]; let jPrevT = 0;
  const cGraf = new THREE.Color("#3A3E45"), cAcc = new THREE.Color("#FF4F1F");
  const j1 = mkPart([0, 0.35, 0], 0.2, robot, [0, 0.44, 0]);
  {
    const b = new Bag();
    b.add(CY(0.31, 0.33, 0.14, 48), M.white, [0, 0.07, 0]);
    b.add(new THREE.TorusGeometry(0.325, 0.02, 10, 56), jcol[0], [0, 0.145, 0], [PI / 2, 0, 0]);
    b.add(RB(0.46, 0.42, 0.56, 0.1), M.white, [-0.04, 0.34, 0]);
    b.build(j1);
  }
  const j2 = mkPart([0, 0.4, 0], 0.3, j1, [0, H0 - 0.44, 0]);
  {
    const b = new Bag();
    b.add(cyl(0.2, 0.6, 40), M.graphite, [0, 0, 0], [PI / 2, 0, 0]);
    for (const s of [-1, 1]) b.add(cyl(0.215, 0.04, 40), jcol[1], [0, 0, s * 0.31], [PI / 2, 0, 0]);
    b.add(RB(A2 + 0.1, 0.26, 0.3, 0.09), M.white, [A2 / 2, 0, 0]);
    b.build(j2);
  }
  const j3 = mkPart([0.42, 0, 0], 0.4, j2, [A2, 0, 0]);
  {
    const b = new Bag();
    b.add(cyl(0.16, 0.46, 36), M.graphite, [0, 0, 0], [PI / 2, 0, 0]);
    for (const s of [-1, 1]) b.add(cyl(0.17, 0.03, 36), jcol[2], [0, 0, s * 0.235], [PI / 2, 0, 0]);
    b.add(RB(A3, 0.19, 0.22, 0.07), M.white, [A3 / 2, 0, 0]);
    b.add(RB(0.32, 0.25, 0.27, 0.08), M.white, [0.1, 0.04, 0]);
    b.build(j3);
  }
  const j5 = mkPart([0.3, 0, 0], 0.5, j3, [A3, 0, 0]);
  {
    const b = new Bag();
    b.add(cyl(0.1, 0.26, 32), M.graphite, [0, 0, 0], [PI / 2, 0, 0]);
    for (const s of [-1, 1]) b.add(cyl(0.105, 0.025, 32), jcol[3], [0, 0, s * 0.135], [PI / 2, 0, 0]);
    b.add(cyl(0.045, DT - 0.06, 20), M.steel, [(DT - 0.06) / 2, 0, 0], [0, 0, PI / 2]);
    b.add(CY(0.05, 0.1, 0.07, 28), M.tire, [DT - 0.035, 0, 0], [0, 0, PI / 2]);
    b.build(j5);
  }
  function ik(p) {
    const dx = p.x - RX, dz = p.z - RZ, r = Math.hypot(dx, dz), z = p.y + DT - H0;
    const D = Math.min(Math.hypot(r, z), (A2 + A3) * 0.999);
    const a = Math.acos((A2 * A2 + D * D - A3 * A3) / (2 * A2 * D)), b = Math.acos((A2 * A2 + A3 * A3 - D * D) / (2 * A2 * A3));
    const q2 = Math.atan2(z, r) + a, q3 = -(PI - b);
    return [Math.atan2(-dz, dx), q2, q3, -PI / 2 - (q2 + q3)];
  }

  // Soporte de apilado: base, guía (pasador de acero) y columna
  {
    const g = mkPart([0.65, 0.1, 0], 0.08); const b = new Bag();
    b.add(RB(0.6, BASE_TOP, 0.6, 0.03), M.white, [SX, BASE_TOP / 2, SZ]);
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.add(cyl(0.015, 0.012, 12), M.steel, [SX + dx * 0.24, BASE_TOP + 0.006, SZ + dz * 0.24]);
    b.build(g);
  }
  {
    const g = mkPart([0.65, 0.9, 0], 0.22); const b = new Bag();
    b.add(cyl(0.028, PIN_H, 16), M.steel, [SX, BASE_TOP + PIN_H / 2, SZ]);
    b.add(CY(0.0, 0.028, 0.03, 16), M.steel, [SX, BASE_TOP + PIN_H + 0.015, SZ]);
    b.build(g);
  }
  {
    const g = mkPart([0.65, 0.5, 0.55], 0.3); const b = new Bag();
    b.add(RB(0.14, 0.95, 0.12, 0.025), M.white, [SX + 0.26, BASE_TOP + 0.475, SZ + 0.2]);
    b.add(RB(0.3, 0.07, 0.12, 0.02), M.white, [SX + 0.14, BASE_TOP + 0.7, SZ + 0.2]);
    b.add(RB(0.3, 0.07, 0.12, 0.02), M.white, [SX + 0.14, BASE_TOP + 0.3, SZ + 0.2]);
    b.build(g);
  }

  // Discos de grafito (con agujero para el pasador)
  const shape = new THREE.Shape(); shape.absarc(0, 0, DR, 0, PI * 2, false);
  const hole = new THREE.Path(); hole.absarc(0, 0, 0.04, 0, PI * 2, true); shape.holes.push(hole);
  const discGeo = new THREE.ExtrudeGeometry(shape, { depth: DH - 0.012, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 28 });
  discGeo.rotateX(-PI / 2); discGeo.translate(0, 0.006 - DH / 2, 0); K.reg.geos.push(discGeo);
  const discMat = new THREE.MeshStandardMaterial({ color: "#3A3E45", roughness: 0.35, metalness: 0.3 }); K.reg.mats.push(discMat);
  const pool = [];
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(discGeo, discMat); m.castShadow = true; m.receiveShadow = true; m.visible = false; root.add(m); pool.push(m);
  }

  // Cinemática del ciclo
  const P = new V(PX, BT + DH, CZ), Pu = P.clone().setY(P.y + LIFT);
  const QU = new V(SX, BASE_TOP + PIN_H + DH + 0.08, SZ);
  const qv = (k, o) => o.set(SX, BASE_TOP + (k + 1) * DH, SZ);
  const ease = (s) => (s <= 0 ? 0 : s >= 1 ? 1 : s * s * (3 - 2 * s));
  const transfer = (p, q, s, o) => {
    const a0 = Math.atan2(p.z - RZ, p.x - RX), a1 = Math.atan2(q.z - RZ, q.x - RX);
    const r0 = Math.hypot(p.x - RX, p.z - RZ), r1 = Math.hypot(q.x - RX, q.z - RZ);
    const da = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)), e = ease(s), a = a0 + da * e, r = r0 + (r1 - r0) * e;
    return o.set(RX + r * Math.cos(a), p.y + (q.y - p.y) * e + Math.sin(PI * e) * 0.18, RZ + r * Math.sin(a));
  };
  const lin = (p, q, s, o) => o.copy(p).lerp(q, ease(s));
  const tmpQ = new V();
  function tip(g, o) {
    const n = Math.floor(g / T), u = g - n * T, k = mod(n, 6);
    if (u < 1.3) return transfer(QU, Pu, u / 1.3, o);
    if (u < 1.75) return lin(Pu, P, (u - 1.3) / 0.45, o);
    if (u < 2) return o.copy(P);
    if (u < 2.45) return lin(P, Pu, (u - 2) / 0.45, o);
    if (u < 3.85) return transfer(Pu, QU, (u - 2.45) / 1.4, o);
    const q = qv(k, tmpQ);
    if (u < 4.3) return lin(QU, q, (u - 3.85) / 0.45, o);
    if (u < 4.55) return o.copy(q);
    if (u < 5) return lin(q, QU, (u - 4.55) / 0.45, o);
    return o.copy(QU);
  }
  const tp = new V(), tq = new V();
  function discs(g, live) {
    for (const d of pool) d.visible = false;
    let atPick = false;
    if (!live) return atPick;
    const n0 = Math.max(0, Math.floor((g - TR - 5 * T - 1.8) / T) - 1), n1 = Math.ceil((g + TRAVEL - TA) / T) + 1;
    for (let n = n0; n <= n1; n++) {
      const d = pool[mod(n, 16)], ta = n * T + TA, tg = n * T + TG, tr = n * T + TR;
      if (g < ta - TRAVEL) continue;
      let s = 1;
      if (g < tg) {
        const x = Math.min(PX, PX - VB * (ta - g));
        d.position.set(x, BT + DH / 2, CZ); s = Math.min(1, (g - ta + TRAVEL) / 0.5);
        if (x > PX - 0.2) atPick = true;
      } else if (g < tr) {
        tip(g, tp); d.position.set(tp.x, tp.y - DH / 2, tp.z);
      } else {
        const b = Math.floor(n / 6) * 6, clear = (b + 5) * T + TR + 0.9;
        qv(mod(n, 6), tq); d.position.set(tq.x, tq.y - DH / 2, tq.z);
        s = 1 - easeIO((g - clear) / 0.7);
      }
      d.visible = s > 0.01; d.scale.setScalar(Math.max(s, 0.001));
    }
    return atPick;
  }

  const home = [0, PI / 2, 0, 0], liveTip = new V(), tipA = new V(), tipB = new V();
  function apply(a, t) {
    const live = a >= 0.98, g = live ? t : 0, w = smooth((a - 0.8) / 0.18);
    const q = ik(tip(g, liveTip));
    // junta más rápida: velocidades angulares por diferencia finita; solo la primera se tiñe de naranja
    const sp = [0, 0, 0, 0];
    if (live) {
      const qa = ik(tip(g - 0.05, tipA)), qb = ik(tip(g + 0.05, tipB));
      for (let i = 0; i < 4; i++) sp[i] = Math.abs(Math.atan2(Math.sin(qb[i] - qa[i]), Math.cos(qb[i] - qa[i])));
    }
    // gana solo la más rápida; el color se desliza hacia su objetivo para que no parpadee al cambiar
    const spMax = Math.max(...sp, 1e-6), kw = Math.max(0.15, 1 - Math.exp(-clamp(Math.abs(t - jPrevT), 0, 0.1) * 10));
    jPrevT = t;
    for (let i = 0; i < 4; i++) {
      jw[i] += ((live && sp[i] >= spMax * 0.999 ? 1 : 0) - jw[i]) * kw;
      jcol[i].color.lerpColors(cGraf, cAcc, jw[i]);
    }
    j1.rotation.y = lerp(home[0], q[0], w); j2.rotation.z = lerp(home[1], q[1], w);
    j3.rotation.z = lerp(home[2], q[2], w); j5.rotation.z = lerp(home[3], q[3], w);
    const atPick = discs(g, live);
    beltTex.offset.x = live ? -(g * VB) / 0.25 : 0;
    led.material = atPick ? ledOn : ledOff;
    beamMat.opacity = atPick ? 0.9 : 0.45;
    beamMat.color.set(atPick ? "#FF4F1F" : "#55595F");   // el haz solo es naranja cuando detecta
    beam.visible = a > 0.9; beam.scale.set(1, smooth((a - 0.9) / 0.1) + 0.001, 1);
  }
  return finish(K, asm, group, apply, {
    view: { pos: [3.4, 2.7, 5.2], target: [0, 0.45, 0], fov: 30 },
    label: "Robotic pick-and-place cell",
    alt: "A six-axis industrial robot with a suction cup takes graphite discs from a conveyor belt at a photoelectric sensor and stacks them on a vertical post.",
  });
}

/* ------------------------------------------------------------------ */
/* 2. Sistema de monitorización y control de invernadero                */
/* ------------------------------------------------------------------ */
export function buildGreenhouse(THREE) {
  const K = makeKit(THREE), { M, RB, CY, cyl, Bag, mesh } = K;
  const V = THREE.Vector3;
  const asm = K.assembly();
  const group = new THREE.Group(), root = new THREE.Group();
  const S = 1.15;
  root.scale.setScalar(S); root.position.set(0.26 * S, 0, -0.46 * S);
  group.add(root);
  const mkPart = (off, delay, pos = [0, 0, 0]) => {
    const g = new THREE.Group(); g.position.set(pos[0], pos[1], pos[2]); root.add(g); asm.add(g, off, delay); return g;
  };
  const GL = 2.2, HW = 0.7, WH = 0.35, RH = 0.65, DEL = (25 * PI) / 180;
  const yAt = (th) => WH + RH * Math.sin(th), zAt = (th) => HW * Math.cos(th);

  // Cama de cultivo con plantas (se queda en el suelo)
  {
    const g = mkPart([0, 0, 0], 0.04); const b = new Bag();
    b.add(RB(2.0, 0.1, 1.3, 0.02), M.graphite, [0, 0.05, 0]);
    b.add(RB(1.92, 0.03, 1.22, 0.01), M.soil, [0, 0.105, 0]);
    const plants = [[-0.8, 0.1, 1], [-0.35, -0.25, 0.85], [0.4, -0.25, 1.1], [0.8, 0.2, 0.9]];
    for (const [x, z, h] of plants) {
      b.add(cyl(0.012, 0.18 * h, 6), M.leaf, [x, 0.12 + 0.09 * h, z]);
      for (let k = 0; k < 5; k++) {
        const a = k * PI * 0.4, r = 0.06 * h;
        b.add(new THREE.IcosahedronGeometry(0.075 * h, 0), M.leaf, [x + Math.cos(a) * r, 0.2 + 0.05 * k * h, z + Math.sin(a) * r], [k, a, 0], [1, 0.6, 1]);
      }
    }
    b.build(g);
  }
  // Arco: marco de aluminio y cubierta de vidrio
  {
    const g = mkPart([0, 1.0, 0], 0.25); const b = new Bag(); const gb = new Bag();
    for (const s of [-1, 1]) b.add(RB(GL, 0.05, 0.05, 0.01), M.alu, [0, 0.025, s * HW]);
    for (const s of [-1, 1]) b.add(RB(0.05, 0.05, 2 * HW, 0.01), M.alu, [s * GL / 2, 0.025, 0]);
    for (let i = 0; i < 5; i++) {
      const x = -GL / 2 + (i * GL) / 4;
      const rib = new THREE.TorusGeometry(HW, 0.016, 8, 40, PI); rib.rotateY(PI / 2); rib.scale(1, RH / HW, 1); rib.translate(x, WH, 0);
      b.addM(rib, M.alu, new THREE.Matrix4());
      for (const s of [-1, 1]) b.add(cyl(0.015, WH - 0.05, 8), M.alu, [x, 0.05 + (WH - 0.05) / 2, s * HW]);
    }
    for (const th of [PI / 4, 3 * PI / 4, PI / 2 - DEL, PI / 2 + DEL]) b.add(cyl(0.012, GL, 8), M.alu, [0, yAt(th), zAt(th)], [0, 0, PI / 2]);
    for (const th of [0, PI]) b.add(cyl(0.012, GL, 8), M.alu, [0, yAt(th), zAt(th)], [0, 0, PI / 2]);
    b.build(g);
    const shell = (t0, t1) => {
      const c = new THREE.CylinderGeometry(HW, HW, GL, 36, 1, true, t0, t1 - t0);
      c.rotateZ(PI / 2); c.scale(1, RH / HW, 1); c.translate(0, WH, 0); return c;
    };
    const idm = new THREE.Matrix4();
    gb.addM(shell(0, PI / 2 - DEL), M.glass, idm); gb.addM(shell(PI / 2 + DEL, PI), M.glass, idm);
    const strip = (x) => new THREE.BoxGeometry(0.6, 0.01, 2 * HW * Math.sin(DEL) - 0.01);
    gb.add(strip(), M.glass, [0.8, yAt(PI / 2 - DEL), 0]); gb.add(strip(), M.glass, [-0.8, yAt(PI / 2 - DEL), 0]);
    for (const s of [1, -1]) gb.add(new THREE.PlaneGeometry(GL, WH - 0.05), M.glass, [0, (WH + 0.05) / 2, s * HW], [0, s > 0 ? 0 : PI, 0]);
    const sh = new THREE.Shape(); sh.moveTo(-HW, 0.05); sh.lineTo(HW, 0.05); sh.lineTo(HW, WH);
    for (let i = 1; i <= 24; i++) { const th = (i / 24) * PI; sh.lineTo(HW * Math.cos(th), WH + RH * Math.sin(th)); }
    sh.lineTo(-HW, 0.05);
    const eg = new THREE.ShapeGeometry(sh);
    gb.add(eg, M.glass, [GL / 2, 0, 0], [0, PI / 2, 0]); gb.add(eg, M.glass, [-GL / 2, 0, 0], [0, -PI / 2, 0]);
    gb.build(g);
  }
  // Ventana cenital con servo
  const hingeY = yAt(PI / 2 - DEL), hingeZ = -HW * Math.sin(DEL), winW = 0.98, winD = 2 * HW * Math.sin(DEL);
  const win = mkPart([0, 2.2, 0], 0.5, [0, hingeY, hingeZ]);
  {
    const b = new Bag();
    b.add(RB(winW, 0.02, 0.025, 0.006), M.alu, [0, 0, 0.0125]);
    b.add(RB(winW, 0.02, 0.025, 0.006), M.alu, [0, 0, winD - 0.0125]);
    for (const s of [-1, 1]) b.add(RB(0.025, 0.02, winD, 0.006), M.alu, [s * (winW / 2 - 0.0125), 0, winD / 2]);
    b.add(cyl(0.05, 0.02, 24), M.orange, [0.56, 0, 0], [0, 0, PI / 2]);
    b.add(RB(0.03, 0.02, 0.13, 0.006), M.orange, [0.53, 0, 0.065]);
    b.add(cyl(0.012, 0.6, 10), M.steel, [0, 0, 0], [0, 0, PI / 2]);
    b.build(win);
    const gl = new THREE.BoxGeometry(winW - 0.05, 0.008, winD - 0.03); K.reg.geos.push(gl);
    mesh(gl, M.glass, win, [0, 0, winD / 2], [0, 0, 0], false);
  }
  const servo = mkPart([0, 1.5, 0], 0.4, [0.64, hingeY, hingeZ]);
  {
    const b = new Bag();
    b.add(RB(0.2, 0.08, 0.1, 0.015), M.graphite, [0.1, 0.035, 0]);
    b.add(RB(0.04, 0.012, 0.2, 0.004), M.graphite, [0.1, -0.003, 0]);
    b.add(cyl(0.022, 0.04, 16), M.steel, [-0.015, 0, 0], [0, 0, PI / 2]);
    for (const s of [-1, 1]) b.add(cyl(0.012, 0.02, 10), M.steel, [0.1, 0.01, s * 0.085]);
    b.build(servo);
  }
  // Ventilador de 4 hilos en el testero
  const fanPos = [GL / 2 + 0.03, 0.46, 0.05];
  const fan = mkPart([1.1, 0, 0], 0.3, fanPos);
  const fanRot = new THREE.Group(); fanRot.rotation.y = PI / 2; fan.add(fanRot);
  const blades = new THREE.Group(); fanRot.add(blades);
  {
    const fsh = new THREE.Shape(); const h = 0.18;
    fsh.moveTo(-h, -h); fsh.lineTo(h, -h); fsh.lineTo(h, h); fsh.lineTo(-h, h); fsh.closePath();
    const hl = new THREE.Path(); hl.absarc(0, 0, 0.165, 0, PI * 2, true); fsh.holes.push(hl);
    const fg = K.extrude(fsh, 0.04, 0.005); fg.translate(0, 0, -0.02);
    const b = new Bag(); b.add(fg, M.graphite);
    b.add(RB(0.06, 0.02, 0.05, 0.005), M.white, [0, -0.17, 0.0]);
    b.build(fanRot);
    const bb = new Bag();
    bb.add(cyl(0.055, 0.05, 24), M.graphite, [0, 0, 0], [PI / 2, 0, 0]);
    bb.add(cyl(0.02, 0.055, 16), M.steel, [0, 0, 0], [PI / 2, 0, 0]);
    const m4 = new THREE.Matrix4(), rz = new THREE.Matrix4(), tr = new THREE.Matrix4(), ry = new THREE.Matrix4();
    const bl = RB(0.07, 0.115, 0.008, 0.003);
    for (let i = 0; i < 7; i++) {
      rz.makeRotationZ((i * 2 * PI) / 7); tr.makeTranslation(0, 0.1, 0); ry.makeRotationY(0.55);
      m4.copy(rz).multiply(tr).multiply(ry);
      bb.addM(bl, M.white, m4);
    }
    bb.build(blades);
  }
  // Sensor LM35 (encapsulado TO-92) en una varilla
  const sensor = mkPart([0, 0.75, 1.0], 0.45, [0.0, 0, 0.45]);
  {
    const b = new Bag();
    b.add(cyl(0.012, 0.4, 10), M.steel, [0, 0.37, -0.06]);
    b.add(RB(0.07, 0.05, 0.06, 0.01), M.graphite, [0, 0.55, -0.03]);
    const d = new THREE.Shape(); d.absarc(0, 0, 0.045, 0, PI, false);
    const dg = new THREE.ExtrudeGeometry(d, { depth: 0.09, bevelEnabled: false, curveSegments: 20 });
    dg.rotateX(-PI / 2); dg.translate(0, 0.575, 0.0);
    b.addM(dg, M.chip, new THREE.Matrix4());
    for (const x of [-0.025, 0, 0.025]) b.add(cyl(0.005, 0.15, 6), M.steel, [x, 0.5, 0.012]);
    b.build(sensor);
    const lm = K.textDecal("LM35", 0.08, 0.05, { flat: false, size: 0.5, cw: 256, ch: 160 });
    lm.position.set(0, 0.62, 0.002); sensor.add(lm);
  }
  // Depósito de agua con nivel visible
  const tank = mkPart([-0.8, 0.0, 0], 0.1, [-1.75, 0, 0.4]);
  {
    const b = new Bag();
    b.add(RB(0.6, 0.05, 0.6, 0.015), M.graphite, [0, 0.025, 0]);
    b.add(cyl(0.255, 0.04, 32), M.steel, [0, 0.07, 0]);
    b.add(cyl(0.255, 0.05, 32), M.steel, [0, 0.69, 0]);
    b.add(cyl(0.05, 0.05, 16), M.graphite, [0, 0.74, 0]);
    b.build(tank);
  }
  {
    // El depósito: pared de vidrio y agua hasta 60 %
    const gtank = new THREE.CylinderGeometry(0.24, 0.24, 0.6, 40, 1, true); K.reg.geos.push(gtank);
    mesh(gtank, M.glass, tank, [0, 0.38, 0], [0, 0, 0], false);
    const wg = new THREE.CylinderGeometry(0.228, 0.228, 0.36, 40); K.reg.geos.push(wg);
    mesh(wg, M.water, tank, [0, 0.27, 0], [0, 0, 0], false);
    const tb = new Bag();
    for (const y of [0.15, 0.3, 0.45, 0.6]) tb.add(cyl(0.244, 0.006, 40), M.steel, [0, y, 0]);
    tb.add(cyl(0.02, 0.3, 10), M.steel, [0.3, 0.04, 0], [0, 0, PI / 2]);
    tb.build(tank);
  }
  // Placa Mini-DK2 delante del invernadero
  const board = mkPart([0, 0, 0.9], 0.1, [0.15, 0.04, 1.3]);
  {
    const bd = K.miniDK2(1); board.add(bd);
    const b = new Bag();
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.add(cyl(0.02, 0.04, 10), M.steel, [dx * 0.42, -0.02, dz * 0.27]);
    b.build(board);
  }
  // Altavoz de la alarma (DAC)
  const spk = mkPart([0.7, 0.2, 0.9], 0.15, [1.2, 0, 1.3]);
  {
    const b = new Bag();
    b.add(cyl(0.13, 0.1, 36), M.graphite, [0, 0.05, 0]);
    b.add(CY(0.035, 0.1, 0.03, 24), M.steel, [0, 0.11, 0]);
    b.add(cyl(0.12, 0.012, 36), M.steel, [0, 0.102, 0]);
    b.add(cyl(0.012, 0.03, 10), M.gold, [0.145, 0.04, 0.02]);
    b.add(cyl(0.012, 0.03, 10), M.gold, [0.145, 0.04, -0.02]);
    b.build(spk);
  }
  // Cables (dinámicos: siguen a sus piezas aunque estén desmontadas)
  const cabS = new K.Bundle(3, root), cabF = new K.Bundle(4, root), cabV = new K.Bundle(3, root), cabA = new K.Bundle(2, root);
  const sideX = new V(1, 0, 0), sideZ = new V(0, 0, 1);
  const p0 = new V(), p1 = new V();
  const at = (part, x, y, z, out) => out.set(part.obj.position.x + x, part.obj.position.y + y, part.obj.position.z + z);
  const partOf = (g) => asm.parts.find((q) => q.obj === g);
  const pBoard = partOf(board), pSensor = partOf(sensor), pFan = partOf(fan), pServo = partOf(servo), pSpk = partOf(spk);

  // Comportamiento: ciclo de 12 s, ventana con histéresis y ventilador de velocidad variable
  const CYC = 12, MAXA = (35 * PI) / 180;
  const winAngle = (u) => {
    if (u < 1.5) return 0;
    if (u < 2.7) return MAXA * easeIO((u - 1.5) / 1.2);
    if (u < 8.2) return MAXA;
    if (u < 9.9) return MAXA * (1 - easeIO((u - 8.2) / 1.7));
    return 0;
  };
  const fanW = (u) => lerp(5, 22, smooth((u - 1.0) / 1.6) * (1 - smooth((u - 8.8) / 2.0)));
  const NS = 600, table = new Float32Array(NS + 1);
  for (let i = 0; i < NS; i++) { const u0 = (i / NS) * CYC; table[i + 1] = table[i] + fanW(u0 + CYC / NS / 2) * (CYC / NS); }
  const fanAngle = (t) => {
    const n = Math.floor(t / CYC), u = t - n * CYC, f = (u / CYC) * NS, i = Math.min(NS - 1, Math.floor(f));
    return n * table[NS] + table[i] + (table[i + 1] - table[i]) * (f - i);
  };
  function apply(a, t) {
    const live = a >= 0.98, tt = live ? t : 0;
    win.rotation.x = -winAngle(mod(tt, CYC));
    blades.rotation.z = -fanAngle(tt);
    // hilos entre la placa y cada elemento
    at(pBoard, -0.3, 0.07, -0.3, p0); at(pSensor, 0, 0.43, 0.012, p1); cabS.set(p0, p1, sideX);
    at(pBoard, 0.0, 0.07, -0.3, p0); at(pFan, 0, -0.18, 0.0, p1); cabF.set(p0, p1, sideZ);
    at(pBoard, 0.25, 0.07, -0.3, p0); at(pServo, 0.2, 0.035, 0, p1); cabV.set(p0, p1, sideZ);
    at(pBoard, 0.46, 0.07, 0.12, p0); at(pSpk, 0.15, 0.04, 0, p1); cabA.set(p0, p1, sideZ);
  }
  return finish(K, asm, group, apply, {
    view: { pos: [3.5, 2.7, 5.0], target: [0, 0.45, 0], fov: 30 },
    label: "Greenhouse monitoring & control system",
    alt: "An arched glass greenhouse with a servo-driven roof window, a fan in the end wall, an LM35 temperature sensor and a water tank, wired to an LPC1768 development board and an alarm speaker.",
  });
}

/* ------------------------------------------------------------------ */
/* 3. Robot móvil con odometría por encoders                            */
/* ------------------------------------------------------------------ */
export function buildRover(THREE) {
  const K = makeKit(THREE), { M, RB, CY, cyl, Bag, mesh } = K;
  const asm = K.assembly();
  const group = new THREE.Group(), root = new THREE.Group();
  const S = 1.6;
  root.scale.setScalar(S); group.add(root);
  const rv = new THREE.Group(); root.add(rv);
  const mkPart = (off, delay, pos = [0, 0, 0], parent = rv) => {
    const g = new THREE.Group(); g.position.set(pos[0], pos[1], pos[2]); parent.add(g); asm.add(g, off, delay); return g;
  };
  const AX = -0.05, AY = 0.235, WZ = 0.45, WR = 0.235;

  // Cinta de la trayectoria (cuadrado de 1,2) en el suelo
  {
    const b = new Bag();
    for (const s of [-1, 1]) {
      b.add(RB(1.26, 0.004, 0.03, 0.001, 1), M.orange, [0, 0.002, s * 0.6]);
      b.add(RB(0.03, 0.004, 1.26, 0.001, 1), M.orange, [s * 0.6, 0.002, 0]);
    }
    b.build(root, { cast: false });
  }
  // Motores con reductora, soportes y ejes
  {
    const g = mkPart([0, 0, 0], 0.0); const b = new Bag();
    for (const sd of [-1, 1]) {
      b.add(cyl(0.07, 0.16, 28), M.graphite, [AX, AY, sd * 0.2], [PI / 2, 0, 0]);
      b.add(cyl(0.05, 0.02, 20), M.steel, [AX, AY, sd * 0.115], [PI / 2, 0, 0]);
      b.add(RB(0.16, 0.12, 0.07, 0.015), M.graphite, [AX, AY, sd * 0.31]);
      b.add(cyl(0.015, 0.2, 10), M.steel, [AX, AY, sd * 0.42], [PI / 2, 0, 0]);
      b.add(RB(0.15, 0.02, 0.22, 0.005), M.steel, [AX, 0.318, sd * 0.2]);
    }
    b.build(g);
  }
  // Rueda loca delantera
  {
    const g = mkPart([0.6, 0, 0], 0.05); const b = new Bag();
    b.add(cyl(0.03, 0.2, 14), M.graphite, [0.47, 0.24, 0]);
    b.add(cyl(0.062, 0.05, 24), M.steel, [0.47, 0.115, 0]);
    b.add(new THREE.SphereGeometry(0.06, 20, 14), M.steel, [0.47, 0.06, 0]);
    b.build(g);
  }
  // Chasis con las horquillas de los sensores de encoder
  {
    const g = mkPart([0, 0.3, 0], 0.15); const b = new Bag();
    b.add(RB(1.15, 0.05, 0.66, 0.02), M.graphite, [0, 0.365, 0]);
    for (const [x, z] of [[-0.5, -0.28], [0.5, -0.28], [-0.5, 0.28], [0.5, 0.28]]) b.add(cyl(0.014, 0.012, 12), M.steel, [x, 0.396, z]);
    for (const sd of [-1, 1]) {
      b.add(RB(0.05, 0.012, 0.07, 0.003), M.graphite, [AX, 0.345, sd * 0.345]);
      b.add(RB(0.05, 0.016, 0.07, 0.004), M.graphite, [AX, 0.347, sd * 0.37]);
      for (const o of [-1, 1]) b.add(RB(0.05, 0.045, 0.014, 0.003), M.graphite, [AX, 0.318, sd * 0.37 + o * 0.025]);
    }
    b.build(g);
  }
  // Ruedas y discos de encoder: giran juntos (eje z)
  const wheels = [], encs = [];
  const wsh = new THREE.Shape(); wsh.absarc(0, 0, 0.155, 0, PI * 2, false);
  for (let i = 0; i < 5; i++) { const h = new THREE.Path(), a = (i * 2 * PI) / 5; h.absarc(Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0.036, 0, PI * 2, true); wsh.holes.push(h); }
  const hubG = K.extrude(wsh, 0.08); hubG.translate(0, 0, -0.04);
  const esh = new THREE.Shape(); esh.absarc(0, 0, 0.1, 0, PI * 2, false);
  { const h = new THREE.Path(); h.absarc(0, 0, 0.02, 0, PI * 2, true); esh.holes.push(h); }
  for (let i = 0; i < 16; i++) {
    const a = (i * 2 * PI) / 16, c = Math.cos(a), s = Math.sin(a), r0 = 0.062, r1 = 0.088, w = 0.011, h = new THREE.Path();
    const pt = (r, o) => [c * r - s * o, s * r + c * o];
    const [a0, a1] = pt(r0, -w), [b0, b1] = pt(r1, -w), [c0, c1] = pt(r1, w), [d0, d1] = pt(r0, w);
    h.moveTo(a0, a1); h.lineTo(b0, b1); h.lineTo(c0, c1); h.lineTo(d0, d1); h.closePath(); esh.holes.push(h);
  }
  const encG = K.extrude(esh, 0.012); encG.translate(0, 0, -0.006);
  for (const sd of [-1, 1]) {
    const w = mkPart([0, 0, sd * 0.7], 0.3, [AX, AY, sd * WZ]); const b = new Bag();
    const tire = new THREE.TorusGeometry(WR - 0.045, 0.045, 14, 44);
    b.add(tire, M.tire, [0, 0, 0], [0, 0, 0], [1, 1, 1.15]);
    b.add(hubG, M.white, [0, 0, 0]);
    b.add(cyl(0.035, 0.1, 18), M.steel, [0, 0, 0], [PI / 2, 0, 0]);
    b.add(cyl(0.05, 0.014, 18), M.graphite, [0, 0, sd * 0.045], [PI / 2, 0, 0]);
    b.build(w); wheels.push(w);
    const e = mkPart([0, 0, sd * 0.35], 0.22, [AX, AY, sd * 0.37]); const eb = new Bag();
    eb.add(encG, M.graphite, [0, 0, 0]);
    eb.add(cyl(0.025, 0.02, 14), M.steel, [0, 0, 0], [PI / 2, 0, 0]);
    eb.build(e); encs.push(e);
  }
  // Módulo L298N (PCB rojo, disipador negro)
  {
    const g = mkPart([0, 0.6, 0], 0.4, [-0.28, 0.39, 0]); const b = new Bag();
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.add(cyl(0.012, 0.03, 8), M.steel, [dx * 0.13, 0.015, dz * 0.13]);
    b.add(RB(0.3, 0.016, 0.3, 0.01), M.pcbRed, [0, 0.038, 0]);
    b.add(RB(0.15, 0.03, 0.15, 0.008), M.heat, [0.02, 0.07, 0]);
    for (let i = 0; i < 6; i++) b.add(RB(0.15, 0.07, 0.012, 0.003, 2), M.heat, [0.02, 0.13, -0.065 + i * 0.026]);
    for (const z of [-0.09, 0, 0.09]) b.add(RB(0.05, 0.05, 0.06, 0.008), M.white, [-0.12, 0.071, z]);
    for (const z of [-0.09, 0, 0.09]) b.add(cyl(0.012, 0.01, 8), M.steel, [-0.12, 0.099, z]);
    b.add(cyl(0.025, 0.05, 14), M.steel, [0.1, 0.071, 0.1]);
    b.add(cyl(0.025, 0.05, 14), M.steel, [0.1, 0.071, -0.1]);
    b.build(g);
    const t = K.textDecal("L298N", 0.12, 0.04, { size: 0.55, cw: 256, ch: 85 }); t.position.set(-0.02, 0.0475, 0.125); g.add(t);
  }
  // Portapilas
  {
    const g = mkPart([0, 0.6, 0], 0.4, [0.3, 0.39, 0]); const b = new Bag();
    b.add(RB(0.36, 0.1, 0.22, 0.02), M.graphite, [0, 0.05, 0]);
    for (const z of [-0.07, -0.023, 0.023, 0.07]) b.add(RB(0.3, 0.004, 0.034, 0.002, 1), M.heat, [0, 0.102, z]);
    b.add(RB(0.045, 0.03, 0.025, 0.006), M.white, [0.14, 0.115, 0.07]);
    b.build(g);
  }
  // Placa Mini-DK2 sobre separadores
  const MS = 0.74;
  {
    const g = mkPart([0, 1.0, 0], 0.5, [0, 0.66, 0]);
    g.add(K.miniDK2(MS));
    const b = new Bag();
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      b.add(cyl(0.02, 0.27, 10), M.steel, [dx * 0.31, -0.135, dz * 0.2]);
      b.add(cyl(0.028, 0.012, 6), M.steel, [dx * 0.31, -0.264, dz * 0.2]);
    }
    b.build(g);
  }
  // Módulo Bluetooth y altavoz sobre la placa
  {
    const g = mkPart([-0.3, 1.45, 0], 0.6, [-0.25, 0.7, 0.12]); const b = new Bag();
    b.add(RB(0.1, 0.012, 0.24, 0.004), M.pcb, [0, 0.006, 0]);
    b.add(RB(0.08, 0.022, 0.12, 0.004), M.steel, [0, 0.023, 0.03]);
    for (let i = 0; i < 6; i++) b.add(cyl(0.005, 0.02, 6), M.gold, [-0.04 + i * 0.016, 0.004, -0.115]);
    b.build(g);
  }
  {
    const g = mkPart([0.3, 1.45, 0], 0.6, [0.22, 0.7, 0.0]); const b = new Bag();
    b.add(cyl(0.085, 0.05, 28), M.graphite, [0, 0.025, 0]);
    b.add(CY(0.025, 0.07, 0.025, 20), M.steel, [0, 0.062, 0]);
    b.add(cyl(0.08, 0.008, 28), M.steel, [0, 0.054, 0]);
    b.build(g);
  }

  // Trayectoria: cuadrado de 1,2 con rectas y giros de 90 grados en el sitio (16 s)
  const corners = [[-0.6, 0.6], [0.6, 0.6], [0.6, -0.6], [-0.6, -0.6]];
  const TS = 2.4, TT = 1.6, LEG = 4, SIDE = 1.2, HALF = WZ;
  function pathState(t) {
    const n = Math.floor(t / 16), u = t - n * 16, leg = Math.min(3, Math.floor(u / LEG)), v = u - leg * LEG;
    const s = v < TS ? easeIO(v / TS) * SIDE : SIDE, turn = v >= TS ? easeIO((v - TS) / TT) * (PI / 2) : 0;
    const psi = leg * (PI / 2) + turn, dir = [Math.cos(leg * PI / 2), -Math.sin(leg * PI / 2)];
    const x = corners[leg][0] + dir[0] * s, z = corners[leg][1] + dir[1] * s;
    const perLeg = [SIDE - HALF * PI / 2, SIDE + HALF * PI / 2], k = n * 4 + leg;
    const dL = k * perLeg[0] + s - HALF * turn, dR = k * perLeg[1] + s + HALF * turn;
    return { x, z, psi, dL, dR };
  }
  function apply(a, t) {
    const live = a >= 0.98, st = pathState(live ? t : 0), w = smooth((a - 0.85) / 0.13);
    rv.position.set(lerp(0, st.x, w), 0, lerp(0, st.z, w)); rv.rotation.y = st.psi;
    // izquierda = -z; girar hacia delante (+x) es girar en negativo alrededor de z
    wheels[0].rotation.z = encs[0].rotation.z = -st.dL / WR;
    wheels[1].rotation.z = encs[1].rotation.z = -st.dR / WR;
  }
  return finish(K, asm, group, apply, {
    view: { pos: [3.2, 2.5, 4.2], target: [0, 0.3, 0], fov: 30 },
    label: "Mobile robot with encoder odometry",
    alt: "A differential-drive robot with two geared DC motors, slotted encoder discs with fork sensors, an L298N driver, a battery holder and an LPC1768 board drives around a square marked on the floor.",
  });
}

/* ------------------------------------------------------------------ */
/* 4. Cinemática de robot y mecanizado CNC (pieza real del STEP)       */
/* ------------------------------------------------------------------ */
function b64Bytes(s) {
  if (typeof atob === "function") { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  return new Uint8Array(Buffer.from(s, "base64"));
}
const b64F32 = (s) => { const u = b64Bytes(s); return new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4); };

export async function loadCncAssets(baseUrl) {
  const get = async (f) => { const r = await fetch(new URL(f, baseUrl).href); if (!r.ok) throw new Error(f + " " + r.status); return r.json(); };
  const [cncPart, cncToolpath] = await Promise.all([get("cnc-part.json"), get("cnc-toolpath.json")]);
  return { cncPart, cncToolpath };
}

export function buildCnc(THREE, { assets } = {}) {
  const K = makeKit(THREE), { M, RB, CY, cyl, Bag, mesh } = K;
  const V = THREE.Vector3;
  const asm = K.assembly();
  const group = new THREE.Group(), root = new THREE.Group();
  group.add(root);
  const mkPart = (off, delay, pos = [0, 0, 0], parent = root) => {
    const g = new THREE.Group(); g.position.set(pos[0], pos[1], pos[2]); parent.add(g); asm.add(g, off, delay); return g;
  };
  const cp = assets && assets.cncPart ? assets.cncPart : null;
  const bb = cp ? cp.bbox : [-35, -35, 0, 35, 35, 20];
  const cxm = (bb[0] + bb[3]) / 2, cym = (bb[1] + bb[4]) / 2, zmin = bb[2];
  const s = 3 / Math.max(bb[3] - bb[0], bb[4] - bb[1]);
  const pH = (bb[5] - bb[2]) * s, HX = ((bb[3] - bb[0]) / 2) * s, HZ = ((bb[4] - bb[1]) / 2) * s;
  const vTop = 0.3;

  // Mordaza de grafito: base fija, mordaza fija y mordaza móvil con husillo
  {
    const g = mkPart([0, 0, 0], 0.0); const b = new Bag();
    b.add(RB(4.4, vTop, HZ * 2 + 0.5, 0.04), M.graphite, [0, vTop / 2, 0]);
    for (const z of [-1, 1]) b.add(cyl(0.045, 4.2, 16), M.steel, [0, vTop + 0.045, z * (HZ - 0.3)], [0, 0, PI / 2]);
    for (const x of [-2.0, 2.0]) for (const z of [-1, 1]) b.add(cyl(0.07, 0.04, 16), M.steel, [x, vTop + 0.02, z * (HZ + 0.1)]);
    b.build(g);
  }
  const jh = 0.42, jt = 0.45;
  {
    const g = mkPart([-1.0, 0, 0], 0.1); const b = new Bag();
    b.add(RB(jt, jh, HZ * 2 + 0.2, 0.03), M.graphite, [-HX - jt / 2, vTop + jh / 2, 0]);
    b.add(RB(0.05, jh - 0.1, HZ * 2 - 0.1, 0.01), M.steel, [-HX - 0.025, vTop + jh / 2 + 0.02, 0]);
    b.add(RB(jt + 0.3, 0.2, HZ * 2 + 0.2, 0.03), M.graphite, [-HX - jt / 2 - 0.15, vTop + 0.1, 0]);
    b.build(g);
  }
  {
    const g = mkPart([1.0, 0, 0], 0.1); const b = new Bag();
    b.add(RB(jt, jh, HZ * 2 + 0.2, 0.03), M.graphite, [HX + jt / 2, vTop + jh / 2, 0]);
    b.add(RB(0.05, jh - 0.1, HZ * 2 - 0.1, 0.01), M.steel, [HX + 0.025, vTop + jh / 2 + 0.02, 0]);
    b.add(RB(jt + 0.3, 0.2, HZ * 2 + 0.2, 0.03), M.graphite, [HX + jt / 2 + 0.15, vTop + 0.1, 0]);
    b.build(g);
  }
  {
    const g = mkPart([1.6, 0, 0], 0.2); const b = new Bag();
    const x0 = HX + jt + 0.2;
    b.add(RB(0.3, 0.3, 0.35, 0.04), M.graphite, [x0 + 0.1, vTop + 0.15, 0]);
    b.add(cyl(0.055, 0.7, 16), M.steel, [x0 + 0.55, vTop + 0.15, 0], [0, 0, PI / 2]);
    b.add(cyl(0.035, 1.0, 12), M.steel, [x0 + 0.9, vTop + 0.15, 0], [PI / 2, 0, 0]);
    b.add(cyl(0.06, 0.08, 12), M.steel, [x0 + 0.9, vTop + 0.15, 0.5], [PI / 2, 0, 0]);
    b.add(cyl(0.06, 0.08, 12), M.steel, [x0 + 0.9, vTop + 0.15, -0.5], [PI / 2, 0, 0]);
    b.build(g);
  }

  // Pieza mecanizada (malla del STEP) o bloque genérico
  const partG = mkPart([0, 1.5, 0], 0.3, [0, vTop, 0]);
  if (cp) {
    const pos = b64F32(cp.positions), nor = b64Bytes(cp.normals), n = pos.length / 3;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
      P[3 * i] = (x - cxm) * s; P[3 * i + 1] = (z - zmin) * s; P[3 * i + 2] = -(y - cym) * s;
      const i8 = new Int8Array(nor.buffer, nor.byteOffset, nor.byteLength);
      N[3 * i] = i8[3 * i] / 127; N[3 * i + 1] = i8[3 * i + 2] / 127; N[3 * i + 2] = -i8[3 * i + 1] / 127;
    }
    const ib = b64Bytes(cp.indices);
    const idx = cp.indexType === "uint32" ? new Uint32Array(ib.buffer, ib.byteOffset, ib.byteLength / 4) : new Uint16Array(ib.buffer, ib.byteOffset, ib.byteLength / 2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(P, 3)); geo.setAttribute("normal", new THREE.BufferAttribute(N, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    // orientación de caras: la transformación (x,y,z)->(x,z,-y) es un giro, no invierte nada
    mesh(geo, M.alu, partG);
  } else {
    mesh(RB(HX * 2, pH, HZ * 2, 0.05), M.alu, partG, [0, pH / 2, 0]);
  }

  // Trayectoria de la herramienta
  let segs = assets && assets.cncToolpath ? assets.cncToolpath.segments : null;
  const align = assets && assets.cncToolpath && assets.cncToolpath.alignToPart ? assets.cncToolpath.alignToPart : [0, 0, 20];
  const toolsD = (assets && assets.cncToolpath && assets.cncToolpath.tools) || {};
  if (!segs) { // trayectoria genérica: contorno cuadrado de 60 mm
    const sq = [-30, -30, -8, 30, -30, -8, 30, 30, -8, -30, 30, -8, -30, -30, -8];
    segs = [{ rapid: true, tool: 5, pts: [0, 0, 14, -30, -30, 14, -30, -30, 3] }, { rapid: false, tool: 5, pts: [-30, -30, 3, ...sq] }, { rapid: true, tool: 5, pts: [-30, -30, -8, -30, -30, 14] }];
  }
  // Intervalos: A (inicio), B (fin), si corta, herramienta, peso (tiempo) acumulado
  const IA = [], IB = [], ICUT = [], ITOOL = [], CUM = [];
  let acc = 0, firstPt = null;
  const toW = (x, y, z, o) => o.set((x + align[0] - cxm) * s, vTop + (z + align[2] - zmin) * s, -(y + align[1] - cym) * s);
  for (const sg of segs) {
    const p = typeof sg.pts === "string" ? b64F32(sg.pts) : sg.pts;
    for (let k = 1; k < p.length / 3; k++) {
      const A = toW(p[3 * k - 3], p[3 * k - 2], p[3 * k - 1], new V()), B = toW(p[3 * k], p[3 * k + 1], p[3 * k + 2], new V());
      if (!firstPt) firstPt = A.clone();
      const len = A.distanceTo(B); if (len < 1e-6) continue;
      acc += len * (sg.rapid ? 0.2 : 1);
      IA.push(A); IB.push(B); ICUT.push(!sg.rapid); ITOOL.push(sg.tool); CUM.push(acc);
    }
  }
  const NI = IA.length, TOTAL = acc;
  const cutBefore = new Int32Array(NI + 1); let nc = 0;
  for (let i = 0; i < NI; i++) { cutBefore[i] = nc; if (ICUT[i]) nc++; }
  cutBefore[NI] = nc;

  // Línea naranja: un prisma fino por cada tramo de corte (se dibuja hasta donde ha llegado la fresa)
  const RW = 0.014;
  const writePrism = (arr, o, A, B) => {
    const d = new V().subVectors(B, A); const len = d.length() || 1e-6; d.divideScalar(len);
    const ref = Math.abs(d.y) < 0.9 ? new V(0, 1, 0) : new V(1, 0, 0);
    const n1 = new V().crossVectors(d, ref).normalize().multiplyScalar(RW), n2 = new V().crossVectors(d, n1).normalize().multiplyScalar(RW);
    const a = A.clone().addScaledVector(d, -RW * 0.6), b = B.clone().addScaledVector(d, RW * 0.6);
    const cs = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    for (let r = 0; r < 2; r++) for (let j = 0; j < 4; j++) {
      const q = r ? b : a, k = o + (r * 4 + j) * 3;
      arr[k] = q.x + n1.x * cs[j][0] + n2.x * cs[j][1]; arr[k + 1] = q.y + n1.y * cs[j][0] + n2.y * cs[j][1]; arr[k + 2] = q.z + n1.z * cs[j][0] + n2.z * cs[j][1];
    }
  };
  const prismIdx = (base) => { const r = []; for (let j = 0; j < 4; j++) { const a = base + j, b = base + ((j + 1) % 4), c = base + 4 + j, d = base + 4 + ((j + 1) % 4); r.push(a, b, c, b, d, c); } return r; };
  const lineMat = new THREE.MeshStandardMaterial({ color: "#FF4F1F", roughness: 0.45, side: THREE.DoubleSide }); K.reg.mats.push(lineMat);
  const lp = new Float32Array(nc * 24), li = [];
  { let c = 0; for (let i = 0; i < NI; i++) if (ICUT[i]) { writePrism(lp, c * 24, IA[i], IB[i]); li.push(...prismIdx(c * 8)); c++; } }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute("position", new THREE.BufferAttribute(lp, 3)); lg.setIndex(li); lg.computeVertexNormals(); lg.setDrawRange(0, 0);
  const lineMesh = mesh(lg, lineMat, root, [0, 0, 0], [0, 0, 0], false); lineMesh.frustumCulled = false;
  const dp = new Float32Array(24), dg = new THREE.BufferGeometry();
  dg.setAttribute("position", new THREE.BufferAttribute(dp, 3)); dg.setIndex(prismIdx(0)); K.reg.geos.push(dg);
  const partial = new THREE.Mesh(dg, lineMat); partial.frustumCulled = false; partial.visible = false; root.add(partial);

  // Herramienta: fresa de acero en portaherramientas blanco (origen en la punta)
  const tool = mkPart([0, 2.4, 0], 0.5, [0, 1.8, 0]);
  const cutter = new THREE.Group(); tool.add(cutter);
  {
    const b = new Bag();
    b.add(cyl(0.2, 0.55, 28), M.steel, [0, 0.275, 0]);
    for (let i = 0; i < 4; i++) { const a = i * PI / 2 + 0.3; b.add(RB(0.03, 0.55, 0.03, 0.008, 1), M.heat, [Math.cos(a) * 0.198, 0.275, Math.sin(a) * 0.198], [0, -a, 0]); }
    b.build(cutter);
    const b2 = new Bag();
    b2.add(cyl(0.2, 0.3, 28), M.steel, [0, 0.7, 0]);
    b2.add(cyl(0.34, 0.16, 32), M.graphite, [0, 0.9, 0]);
    b2.add(CY(0.34, 0.55, 0.45, 40), M.white, [0, 1.2, 0]);
    b2.add(cyl(0.6, 0.1, 40), M.white, [0, 1.5, 0]);
    b2.add(cyl(0.12, 0.3, 20), M.steel, [0, 1.7, 0]);
    b2.build(tool);
  }
  const pTool = asm.parts.find((q) => q.obj === tool);

  // Comportamiento: bucle de 20 s sobre la trayectoria real (los rápidos pasan 5 veces más deprisa)
  const LOOP = 20, RUN = 17.5, HOLD = 19.0;
  const tip = new V(), tmp = new V();
  function find(u) { let lo = 0, hi = NI - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (CUM[m] >= u) hi = m; else lo = m + 1; } return lo; }
  function apply(a, t) {
    const live = a >= 0.98, tt = live ? mod(t, LOOP) : 0;
    let drawn = 0, doPartial = false, toolD = 10;
    if (NI === 0) { return; }
    if (tt < HOLD) {
      const u = clamp(tt / RUN) * TOTAL, j = find(u), w0 = j ? CUM[j - 1] : 0, f = clamp((u - w0) / (CUM[j] - w0));
      tip.copy(IA[j]).lerp(IB[j], f);
      drawn = cutBefore[j];
      if (ICUT[j] && f > 0) { doPartial = true; writePrism(dp, 0, IA[j], tip); dg.attributes.position.needsUpdate = true; dg.computeVertexNormals(); }
      if (tt >= RUN) { drawn = nc; doPartial = false; tip.copy(IB[NI - 1]); }
      toolD = toolsD[ITOOL[j]] || 10;
    } else {
      drawn = nc; tip.copy(IB[NI - 1]).lerp(firstPt, easeIO((tt - HOLD) / (LOOP - HOLD)));
    }
    lg.setDrawRange(0, drawn * 24); partial.visible = doPartial;
    const sc = clamp(toolD / 10, 0.5, 1.6); cutter.scale.set(sc, 1, sc);
    pTool.base.copy(tip); asm.place();
  }
  return finish(K, asm, group, apply, {
    view: { pos: [5.2, 4.2, 7.0], target: [0, 1.0, 0], fov: 30 },
    label: "Robot kinematics & CNC machining",
    alt: "His own machined aluminium part from the CAD-CAM practice held in a vise while an end mill follows the real toolpath, leaving an orange line behind it.",
  });
}

export const MODELS = { cell: buildCell, greenhouse: buildGreenhouse, rover: buildRover, cnc: buildCnc };
