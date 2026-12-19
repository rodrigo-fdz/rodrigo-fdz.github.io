/* Portfolio v3: interfaz (contacto, barra, pausa, entradas, paralaje, panel de detalle y fondo de señales).
   No depende de three.js: si el 3D falla, todo esto sigue funcionando. */

clearTimeout(window.__uiT);
const root = document.documentElement;
const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => [...c.querySelectorAll(s)];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const reduced = root.classList.contains("rm");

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

/* ---------- Fondo de señales (lo hace signals.js; si no existe, la portada queda en negro) ---------- */
let sig1 = null, sig2 = null, vis1 = true, vis2 = false;
const syncSig = () => {
  sig1?.setPaused(paused || !vis1);
  sig2?.setPaused(paused || !vis2);
};
const sigMod = import("./signals.js").catch(() => null);
try {
  sigMod.then((m) => {
    if (!m) return;
    try {
      window.__sig = sig1 = m.mountSignals($("#sig"), {});
      syncSig();
    } catch (e) { console.warn("Fondo de la portada no disponible", e); }
  });
} catch (e) { /* sin fondo */ }
// el fondo del pie se monta solo al acercarse
new IntersectionObserver((es, io) => {
  if (!es.some((e) => e.isIntersecting)) return;
  io.disconnect();
  sigMod.then((m) => {
    if (!m) return;
    try { sig2 = m.mountSignals($("#sig2"), { flip: true, dim: 0.6 }); syncSig(); }
    catch (e) { console.warn("Fondo del pie no disponible", e); }
  });
}, { rootMargin: "400px 0px" }).observe($("#contact"));
// los fondos se paran cuando no se ven
new IntersectionObserver((es) => { vis1 = es[es.length - 1].isIntersecting; syncSig(); }).observe($("#top"));
new IntersectionObserver((es) => { vis2 = es[es.length - 1].isIntersecting; syncSig(); }).observe($("#contact"));

/* ---------- Pausa de movimiento ---------- */
let paused = root.dataset.motion === "paused";
const motionBtn = $("#motion");
function applyMotion() {
  root.dataset.motion = paused ? "paused" : "playing";
  motionBtn.setAttribute("aria-pressed", String(paused));
  syncSig();
  document.dispatchEvent(new CustomEvent("motionchange", { detail: { paused } }));
}
motionBtn.addEventListener("click", () => { paused = !paused; applyMotion(); });
applyMotion();

/* ---------- Barra: sombra al bajar y enlace activo ---------- */
const nav = $("#nav");
const navLinks = $$("[data-nav]");
const secWork = $("#work"), secExp = $("#experience"), secContact = $("#contact");
function updateNav() {
  nav.classList.toggle("solid", scrollY > 8);
  const line = innerHeight * 0.4;
  let cur = "home";
  if (secContact.getBoundingClientRect().top <= line) cur = "";
  else if (secExp.getBoundingClientRect().top <= line) cur = "experience";
  else if (secWork.getBoundingClientRect().top <= line) cur = "work";
  for (const a of navLinks) {
    const on = a.dataset.nav === cur;
    a.classList.toggle("on", on);
    if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
  }
}

/* ---------- Rol que rota en la portada ---------- */
const roles = ["automation", "embedded systems", "robotics", "industrial data"];
const roleEl = $("#role");
let ri = 0;
setInterval(() => {
  if (paused || reduced || document.hidden) return;
  ri = (ri + 1) % roles.length;
  roleEl.textContent = roles[ri];
  roleEl.classList.remove("role-in");
  void roleEl.offsetWidth;
  roleEl.classList.add("role-in");
}, 2000);

/* ---------- Entradas al aparecer ---------- */
const rv = $$(".rv");
if (reduced || !("IntersectionObserver" in window)) rv.forEach((e) => e.classList.add("in"));
else {
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    e.target.classList.add("in");
    document.dispatchEvent(new CustomEvent("revealed"));   // el motor 3D sigue pintando mientras se mueve la tarjeta
  }), { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
  rv.forEach((e) => io.observe(e));
}

/* ---------- Paralaje de «Next builds» (solo escritorio y sin movimiento reducido) ---------- */
const next = $("#next");
const cols = $$(".ncol", next);
const wide = matchMedia("(min-width: 1024px)");
function parallax() {
  if (reduced || !wide.matches) { for (const c of cols) c.style.transform = ""; return; }
  const r = next.getBoundingClientRect(), vh = innerHeight;
  if (r.bottom < -vh || r.top > 2 * vh) return;
  const p = clamp(-r.top / Math.max(1, r.height - vh));
  cols[0].style.transform = `translate3d(0,${((0.5 - p) * vh).toFixed(1)}px,0)`;
  cols[1].style.transform = `translate3d(0,${((0.5 - p) * vh * 0.7 + vh * 0.08).toFixed(1)}px,0)`;
}

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; updateNav(); parallax(); });
}
addEventListener("scroll", onScroll, { passive: true });
addEventListener("resize", onScroll);
updateNav();
parallax();

/* ---------- Miniaturas que aún no existen: se queda el fondo de la tarjeta ---------- */
$$("img.thumb").forEach((img) => {
  img.addEventListener("error", () => { img.removeAttribute("src"); img.style.visibility = "hidden"; });
});

/* ---------- Panel de detalle ---------- */
const dlg = $("#dlg"), dbody = $("#dlg-body");
let opener = null;
function openDetail(src) {
  const tpl = $("template.detail", src);
  if (!tpl) return;
  opener = $(".open", src) || src;
  dbody.replaceChildren(tpl.content.cloneNode(true));
  root.classList.add("dlg-open");
  dlg.showModal();
  dlg.scrollTop = 0;
  const v = $("video", dbody);
  if (v && !paused && !reduced) v.play().catch(() => {});
}
dlg.addEventListener("close", () => {
  $$("video", dbody).forEach((v) => v.pause());
  dbody.replaceChildren();
  root.classList.remove("dlg-open");
  opener?.focus();
});
$("#dlg-x").addEventListener("click", () => dlg.close());
dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });   // clic en el fondo oscuro

// Se abre con clic en cualquier parte de la tarjeta (si no ha sido un arrastre) y con Enter/Espacio en el título
for (const el of $$("[data-open]")) {
  let x0 = 0, y0 = 0;
  el.addEventListener("pointerdown", (e) => { x0 = e.clientX; y0 = e.clientY; });
  el.addEventListener("click", (e) => {
    if (e.detail !== 0 && Math.hypot(e.clientX - x0, e.clientY - y0) > 6) return;
    openDetail(el);
  });
}
