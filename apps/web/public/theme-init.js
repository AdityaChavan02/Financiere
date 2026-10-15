// Applies the saved mode and theme before first paint (no flash). An external file so the page can run
// under a strict Content-Security-Policy with no inline scripts.
try {
  var t = localStorage.getItem("financer.theme");
  var dark = t === "dark" || ((!t || t === "system") && matchMedia("(prefers-color-scheme: dark)").matches);
  var root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  var raw = localStorage.getItem("financer.theme.vars");
  if (raw) {
    var vars = JSON.parse(raw)[dark ? "dark" : "light"];
    for (var k in vars) root.style.setProperty(k, vars[k]);
    root.dataset.themeApplied = "1";
  }
} catch (e) {}
