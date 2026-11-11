// Applies the saved theme before first paint. A same-origin file (not inline)
// so the strict Content-Security-Policy can stay script-src 'self'.
(function () {
  try {
    var t = localStorage.getItem("ra-theme");
    var dark = t === "dark" || (t !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    if (dark) document.documentElement.classList.add("dark");
  } catch (e) {}
})();
