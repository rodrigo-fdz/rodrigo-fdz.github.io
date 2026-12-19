// Fondo "señales y circuitos": retícula de osciloscopio, pistas de PCB, pulsos de señal,
// trazas de instrumento y viñeta. Todo es función pura del tiempo y de una semilla fija.
// Uso: const s = mountSignals(canvas, { flip, dim, t }); s.setPaused(bool); s.destroy();

const SEED = 20260;
const MARGIN = 24;          // margen de los lienzos prerenderizados (cubre el paralaje)
const MAX_DPR = 1.5;
const FRAME_MS = 1000 / 30;

// ---------- utilidades ----------
function rng(seed) {                  // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const lerp = (a, b, k) => a + (b - a) * k;

// Colores del gradiente de los pulsos: cola #4E85BF -> cabeza #89AACC
const TAIL = [78, 133, 191], HEAD = [137, 170, 204];
const mix = k => `${Math.round(lerp(TAIL[0], HEAD[0], k))},${Math.round(lerp(TAIL[1], HEAD[1], k))},${Math.round(lerp(TAIL[2], HEAD[2], k))}`;

// ---------- instrumentos ----------
// Cada función devuelve un valor entre -1 y 1 para u en [0,1] (posición en la traza)
const instruments = [
  // senoidal
  { fx: [0.04, 0.58], fy: 0.15, amp: 0.045, period: 11, dur: 6.5, off: 0,
    f: (u, c) => Math.sin(u * Math.PI * 2 * 5 + c * 1.3) },
  // PWM con ciclo de trabajo que varía despacio
  { fx: [0.42, 0.96], fy: 0.88, amp: 0.028, period: 13, dur: 7, off: 4.5,
    f: (u, c) => {
      const duty = 0.5 + 0.22 * Math.sin(u * 5 + c);
      return ((u * 14) % 1) < duty ? 1 : -1;
    } },
  // respuesta al escalón de un sistema de 2.º orden (zeta = 0,25)
  { fx: [0.06, 0.5], fy: 0.79, amp: 0.06, period: 15, dur: 7.5, off: 8,
    f: u => {
      const z = 0.25, wn = 22, tt = u, wd = wn * Math.sqrt(1 - z * z);
      const y = 1 - Math.exp(-z * wn * tt) * (Math.cos(wd * tt) + (z / Math.sqrt(1 - z * z)) * Math.sin(wd * tt));
      return y * 1.6 - 1.3;              // centrada en la banda
    }, ref: true },
];

// ---------- montaje ----------
export function mountSignals(canvas, opts = {}) {
  const flip = !!opts.flip;
  const dim = clamp(opts.dim || 0);
  const fixedT = typeof opts.t === "number" ? opts.t : null;
  const ctx = canvas.getContext("2d");

  const mqReduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const mqCoarse = window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;

  let W = 0, H = 0, dpr = 1;
  let gridCv = null, pcbCv = null, vignette = null, glow = null;
  let traces = [], pulses = [];
  let paused = false, visible = true, tabHidden = document.hidden, destroyed = false;
  let raf = 0, last = 0, clock = 0;
  let px = 0, py = 0, tx = 0, ty = 0;           // paralaje suavizado y objetivo
  const stats = { frames: 0, total: 0, max: 0 };

  const reduced = () => paused || (mqReduce && mqReduce.matches);

  // Sprite radial para el brillo de los pulsos
  function makeGlow() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(200,225,255,1)");
    gr.addColorStop(0.25, "rgba(137,170,204,0.55)");
    gr.addColorStop(1, "rgba(78,133,191,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    return c;
  }

  function offscreen(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * dpr);
    c.height = Math.ceil(h * dpr);
    const g = c.getContext("2d");
    g.scale(dpr, dpr);
    return [c, g];
  }

  // ---------- capa 1: fondo y retícula ----------
  function buildGrid() {
    const [c, g] = offscreen(W + 2 * MARGIN, H + 2 * MARGIN);
    g.fillStyle = "#0A0A0A";
    g.fillRect(0, 0, W + 2 * MARGIN, H + 2 * MARGIN);
    g.translate(MARGIN, MARGIN);
    const div = 80, minor = 16;
    // la retícula se centra en la pantalla, como en un osciloscopio
    const x0 = W / 2 - Math.ceil((W / 2 + MARGIN) / div) * div;
    const y0 = H / 2 - Math.ceil((H / 2 + MARGIN) / div) * div;
    g.strokeStyle = "#1F1F1F";
    g.lineWidth = 1;
    g.beginPath();
    for (let x = x0; x <= W + MARGIN; x += div) { g.moveTo(Math.round(x) + 0.5, -MARGIN); g.lineTo(Math.round(x) + 0.5, H + MARGIN); }
    for (let y = y0; y <= H + MARGIN; y += div) { g.moveTo(-MARGIN, Math.round(y) + 0.5); g.lineTo(W + MARGIN, Math.round(y) + 0.5); }
    g.stroke();
    // marcas menores sobre cada línea mayor
    g.beginPath();
    for (let x = x0; x <= W + MARGIN; x += div) {
      for (let y = y0; y <= H + MARGIN; y += minor) { g.moveTo(Math.round(x) - 2.5, Math.round(y) + 0.5); g.lineTo(Math.round(x) + 3.5, Math.round(y) + 0.5); }
    }
    for (let y = y0; y <= H + MARGIN; y += div) {
      for (let x = x0; x <= W + MARGIN; x += minor) { g.moveTo(Math.round(x) + 0.5, Math.round(y) - 2.5); g.lineTo(Math.round(x) + 0.5, Math.round(y) + 3.5); }
    }
    g.stroke();
    gridCv = c;
  }

  // ---------- capa 2: pistas de PCB ----------
  function buildTraces() {
    const r = rng(SEED);
    const small = W < 700;
    const cell = 20;
    const cx = W / 2, cy = H / 2;
    // distancia normalizada al centro (0 en el centro, 1 en el borde de la elipse)
    const dist = (x, y) => Math.hypot((x - cx) / (W / 2), (y - cy) / (H / 2));
    const hole = small ? 0.3 : 0.42;                      // zona vacía para el nombre
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const attempts = Math.round((W * H) / 7000 * (small ? 0.9 : 1));   // en móvil el área ya es ~4 veces menor
    const out = [];

    for (let n = 0; n < attempts; n++) {
      // el generador siempre consume lo mismo para que la semilla sea estable
      const sx = Math.round(r() * (W / cell)) * cell, sy = Math.round(r() * (H / cell)) * cell;
      const keep = r(), d0 = Math.floor(r() * 4), nSeg = 3 + Math.floor(r() * 5);
      const lens = [], turns = [];
      for (let i = 0; i < nSeg; i++) { lens.push(3 + Math.floor(r() * 9)); turns.push(r() < 0.5 ? 1 : 3); }
      const wTrace = r() < 0.7 ? 1 : 2, shade = r(), viaR = r();

      const d = dist(sx, sy);
      if (d < hole || keep > 0.1 + 0.9 * smooth(hole, 1.0, d)) continue;

      const pts = [[sx, sy]];
      let dir = d0, x = sx, y = sy, dead = false;
      for (let i = 0; i < nSeg && !dead; i++) {
        const [dx, dy] = dirs[dir];
        const len = lens[i] * cell;
        const nx = x + dx * len, ny = y + dy * len;
        const last = i === nSeg - 1;
        // comprobación a lo largo del tramo (se corta al entrar en el hueco o salir de la pantalla)
        let endLen = len, ok = true;
        for (let s = cell; s <= len; s += cell) {
          const qx = x + dx * s, qy = y + dy * s;
          if (qx < -MARGIN || qx > W + MARGIN || qy < -MARGIN || qy > H + MARGIN || dist(qx, qy) < hole) { endLen = s - cell; ok = false; break; }
        }
        if (!ok) {
          if (endLen > 0) pts.push([x + dx * endLen, y + dy * endLen]);
          dead = true; break;
        }
        // codo a 45°: se corta una celda antes y se sale una celda después
        const nd = (dir + turns[i]) % 4, [ex, ey] = dirs[nd];
        if (last) { pts.push([nx, ny]); break; }
        pts.push([nx - dx * cell, ny - dy * cell]);
        x = nx + ex * cell; y = ny + ey * cell;
        pts.push([x, y]);
        dir = nd;
        if (dist(x, y) < hole) { dead = true; }
      }
      if (pts.length < 2) continue;
      // longitudes acumuladas
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      if (cum[cum.length - 1] < cell * 4) continue;
      out.push({ pts, cum, len: cum[cum.length - 1], w: wTrace, shade, viaR, vias: [] });
    }
    traces = out;

    // vías: en los extremos y en algunos codos; pads rectangulares en algunos finales
    const rv = rng(SEED + 7);
    for (const tr of traces) {
      tr.endPad = rv() < 0.3;
      tr.vias.push({ s: tr.len, x: tr.pts[tr.pts.length - 1][0], y: tr.pts[tr.pts.length - 1][1], r: 3 + rv() * 1.5 });
      if (rv() < 0.6) tr.vias.push({ s: 0, x: tr.pts[0][0], y: tr.pts[0][1], r: 2.5 + rv() * 1.5 });
      for (let i = 2; i < tr.pts.length - 1; i += 2) {
        if (rv() < 0.28) tr.vias.push({ s: tr.cum[i], x: tr.pts[i][0], y: tr.pts[i][1], r: 2.5 + rv() * 1.5 });
      }
    }

    // pulsos: como mucho 34 en escritorio (17 en móvil), uno por pista
    const rp = rng(SEED + 99);
    const order = traces.map((t, i) => i).filter(i => traces[i].len > 160);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rp() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const nP = Math.min(order.length, small ? 17 : 34);
    pulses = [];
    for (let k = 0; k < nP; k++) {
      const tr = traces[order[k]];
      const dur = 2 + rp() * 3;                 // 2-5 s en cruzar la pista
      const gap = 0.6 + rp() * 6;
      pulses.push({ tr, dur, cycle: dur + gap, off: rp() * (dur + gap), frozenAt: 0.2 + rp() * 0.6 });
    }
  }

  function buildPcb() {
    const [c, g] = offscreen(W + 2 * MARGIN, H + 2 * MARGIN);
    g.translate(MARGIN, MARGIN);
    g.lineJoin = "round";
    g.lineCap = "butt";
    for (const tr of traces) {
      const k = tr.shade;
      const grey = Math.round(31 + k * 11);           // #1F1F1F .. #2A2A2A
      g.strokeStyle = `rgb(${grey},${grey},${grey})`;
      g.lineWidth = tr.w;
      g.beginPath();
      tr.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.stroke();
    }
    for (const tr of traces) {
      const grey = Math.round(31 + tr.shade * 11);
      for (const v of tr.vias) {
        g.fillStyle = "#0A0A0A";
        g.strokeStyle = `rgb(${grey + 4},${grey + 4},${grey + 4})`;
        g.lineWidth = 1.5;
        g.beginPath(); g.arc(v.x, v.y, v.r, 0, Math.PI * 2); g.fill(); g.stroke();
        g.fillStyle = `rgb(${grey},${grey},${grey})`;
        g.beginPath(); g.arc(v.x, v.y, 1, 0, Math.PI * 2); g.fill();
      }
      if (tr.endPad) {
        const p = tr.pts[tr.pts.length - 1];
        g.fillStyle = "#2A2A2A";
        g.fillRect(p[0] - 6, p[1] - 4, 12, 8);
        g.fillStyle = "#0A0A0A";
        g.fillRect(p[0] - 2, p[1] - 1, 4, 2);
      }
    }
    pcbCv = c;
  }

  function buildVignette() {
    // degradado radial unitario; se escala a elipse al pintar
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, "rgba(10,10,10,0.82)");
    g.addColorStop(0.45, "rgba(10,10,10,0.62)");
    g.addColorStop(1, "rgba(10,10,10,0)");
    vignette = g;
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    if (w === W && h === H && canvas.width === Math.round(w * dpr)) return;
    W = w; H = h;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    glow = glow || makeGlow();
    buildTraces();
    buildGrid();
    buildPcb();
    buildVignette();
    drawNow();
  }

  // ---------- dibujo de un fotograma ----------
  function pointAt(tr, s) {
    const cum = tr.cum, pts = tr.pts;
    s = clamp(s, 0, tr.len);
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const k = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
    return [lerp(pts[i - 1][0], pts[i][0], k), lerp(pts[i - 1][1], pts[i][1], k)];
  }

  function drawInstruments(t, frozen) {
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    for (const ins of instruments) {
      const x0 = ins.fx[0] * W, x1 = ins.fx[1] * W, yc = ins.fy * H, a = ins.amp * H;
      const span = x1 - x0;
      const tc = t + ins.off;
      const cyc = Math.floor(tc / ins.period);
      const ph = tc - cyc * ins.period;
      let head, fade;
      if (frozen) { head = 0.78; fade = 1; }
      else {
        head = clamp(ph / ins.dur);
        // entra suave, se mantiene y se desvanece al final del ciclo
        fade = smooth(0, 0.4, ph) * (1 - smooth(ins.dur + 1.0, ins.period - 0.5, ph));
      }
      if (fade < 0.01) continue;
      const xh = x0 + span * head;
      // eje de la banda
      ctx.strokeStyle = `rgba(137,170,204,${0.06 * fade})`;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, yc + 0.5); ctx.lineTo(x1, yc + 0.5); ctx.stroke();
      if (ins.ref) {
        ctx.save();
        ctx.setLineDash([2, 6]);
        ctx.strokeStyle = `rgba(137,170,204,${0.14 * fade})`;
        const yr = yc - a * 0.3;
        ctx.beginPath(); ctx.moveTo(x0, yr); ctx.lineTo(x1, yr); ctx.stroke();
        ctx.restore();
      }
      // traza con degradado: tenue en la cola y más viva en la cabeza
      const gr = ctx.createLinearGradient(x0, 0, Math.max(xh, x0 + 1), 0);
      gr.addColorStop(0, "rgba(137,170,204,0)");
      gr.addColorStop(1, `rgba(137,170,204,${0.28 * fade})`);
      ctx.strokeStyle = gr;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const step = ins.ref ? 3 : 2;
      let started = false;
      for (let x = x0; x <= xh; x += step) {
        const y = yc - a * ins.f((x - x0) / span, cyc);
        if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
      }
      ctx.stroke();
      // punto del haz
      if (head < 1 && !frozen) {
        const y = yc - a * ins.f(head, cyc);
        ctx.fillStyle = `rgba(137,170,204,${0.35 * fade})`;
        ctx.beginPath(); ctx.arc(xh, y, 2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  function drawPulses(t, frozen) {
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    const TRAIL = 100, N = 8;
    for (const p of pulses) {
      const tr = p.tr;
      let frac, env;
      if (frozen) { frac = p.frozenAt; env = 1; }
      else {
        const ph = (t + p.off) % p.cycle;
        if (ph > p.dur) { p.head = -1; continue; }
        frac = ph / p.dur;
        env = smooth(0, 0.08, frac) * (1 - smooth(0.92, 1, frac));
      }
      const head = frac * tr.len;
      p.head = head;
      // estela
      let prev = pointAt(tr, head);
      for (let k = 1; k <= N; k++) {
        const s = head - (k * TRAIL) / N;
        if (s < 0 && head - ((k - 1) * TRAIL) / N <= 0) break;
        const cur = pointAt(tr, s);
        const q = 1 - k / (N + 1);
        ctx.strokeStyle = `rgba(${mix(q)},${(0.85 * q * q * env).toFixed(3)})`;
        ctx.lineWidth = 0.8 + 1.4 * q;
        ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(cur[0], cur[1]); ctx.stroke();
        prev = cur;
      }
      // cabeza con brillo
      const hp = pointAt(tr, head);
      ctx.globalAlpha = 0.9 * env;
      ctx.drawImage(glow, hp[0] - 11, hp[1] - 11, 22, 22);
      ctx.globalAlpha = 1;
      // vías encendidas al paso del pulso
      const speed = tr.len / p.dur;
      for (const v of tr.vias) {
        const d = head - v.s;
        if (d < -14 || d > speed * 1.6) continue;
        const gl = (d < 0 ? 1 + d / 14 : Math.exp(-d / (speed * 0.5))) * env;
        if (gl < 0.04) continue;
        ctx.globalAlpha = 0.75 * gl;
        ctx.drawImage(glow, v.x - v.r * 3.2, v.y - v.r * 3.2, v.r * 6.4, v.r * 6.4);
        ctx.globalAlpha = gl;
        ctx.strokeStyle = "rgba(137,170,204,0.9)";
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(v.x, v.y, v.r, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function drawFrame(t, frozen) {
    if (!gridCv) return;
    const ox = frozen ? 0 : px, oy = frozen ? 0 : py;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (flip) ctx.setTransform(dpr, 0, 0, -dpr, 0, H * dpr);
    // retícula (paralaje corto) y pistas (paralaje largo)
    ctx.drawImage(gridCv, -MARGIN - ox * 4, -MARGIN - oy * 4, W + 2 * MARGIN, H + 2 * MARGIN);
    ctx.drawImage(pcbCv, -MARGIN - ox * 12, -MARGIN - oy * 12, W + 2 * MARGIN, H + 2 * MARGIN);
    ctx.save();
    ctx.translate(-ox * 12, -oy * 12);
    drawPulses(t, frozen);
    ctx.restore();
    drawInstruments(t, frozen);
    // viñeta: centro más oscuro
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(W * 0.6, H * 0.62);
    ctx.fillStyle = vignette;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    if (dim > 0) { ctx.fillStyle = `rgba(10,10,10,${dim})`; ctx.fillRect(0, 0, W, H); }
  }

  function drawNow() {
    if (fixedT !== null) drawFrame(fixedT, reduced());
    else drawFrame(clock, reduced());
  }

  // ---------- bucle ----------
  function shouldRun() {
    return !destroyed && visible && !tabHidden && !reduced() && fixedT === null;
  }

  function loop(now) {
    raf = 0;
    if (!shouldRun()) { last = 0; return; }
    raf = requestAnimationFrame(loop);
    if (last && now - last < FRAME_MS - 2) return;      // máximo ~30 fps
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    clock += dt;
    if (!(mqCoarse && mqCoarse.matches)) {
      const k = 1 - Math.exp(-dt * 4);
      px += (tx - px) * k; py += (ty - py) * k;
    }
    const t0 = performance.now();
    drawFrame(clock, false);
    const ms = performance.now() - t0;
    stats.frames++; stats.total += ms; if (ms > stats.max) stats.max = ms;
  }

  function kick() {
    if (!raf && shouldRun()) raf = requestAnimationFrame(loop);
    if (!shouldRun()) drawNow();
  }

  // ---------- eventos ----------
  const onMove = e => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    tx = (e.clientX / window.innerWidth - 0.5) * 2;
    ty = (e.clientY / window.innerHeight - 0.5) * 2;
    if (flip) ty = -ty;
  };
  const onVis = () => { tabHidden = document.hidden; kick(); };
  const onMq = () => kick();
  window.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("visibilitychange", onVis);
  if (mqReduce && mqReduce.addEventListener) mqReduce.addEventListener("change", onMq);

  const ro = new ResizeObserver(() => { resize(); kick(); });
  ro.observe(canvas);
  const io = new IntersectionObserver(entries => { visible = entries[entries.length - 1].isIntersecting; kick(); });
  io.observe(canvas);

  resize();
  kick();

  return {
    setPaused(p) { paused = !!p; kick(); drawNow(); },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVis);
      if (mqReduce && mqReduce.removeEventListener) mqReduce.removeEventListener("change", onMq);
    },
    // ayuda para medir: ms medios y máximos de dibujo por fotograma
    getStats() { return { frames: stats.frames, avgMs: stats.frames ? stats.total / stats.frames : 0, maxMs: stats.max }; },
  };
}
