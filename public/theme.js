// Applies the saved look (light/dark, text size) before the page draws, so there is no flash.
(function () {
  function get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function apply() {
    var pref = get("br.theme", "auto");
    var dark = pref === "dark" || (pref === "auto" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.dataset.scale = get("br.scale", "normal");
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", dark ? "#1b1526" : "#5b2a86");
  }
  window.brApplyPrefs = apply;
  apply();
  if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", apply);
})();
