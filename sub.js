/* 404 y privacy: correo montado por JS y fondo de señales (si signals.js no existe, queda el fondo liso). */
const root = document.documentElement;
document.querySelectorAll("[data-u]").forEach((a) => {
  const e = a.dataset.u + "@" + a.dataset.d;
  a.href = "mailto:" + e;
  a.textContent = e;
});
const cv = document.getElementById("sig");
if (cv) {
  import("./signals.js")
    .then((m) => {
      const s = m.mountSignals(cv, { dim: 0.55 });
      if (root.classList.contains("rm")) s.setPaused(true);
    })
    .catch(() => {});
}
