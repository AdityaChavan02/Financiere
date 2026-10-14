// Applies the saved theme before first paint (no light/dark flash). External file so the page can
// run under a strict Content-Security-Policy with no inline scripts.
try {
  var t = localStorage.getItem("financer.theme");
  var dark = t === "dark" || ((!t || t === "system") && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
} catch (e) {}
