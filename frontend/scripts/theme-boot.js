// Applies the reader's light / dark choice before the first paint. A classic (not module) script loaded
// with a plain <script src> in <head> of index.html, so it runs synchronously while the page is parsed:
// the CSP (script-src 'self') rules out an inline script, and a module would run only after the body
// has been shown in the wrong palette. It must stay self-contained (no import) and tiny.
//
// The rest — the toggle buttons, following the system while "跟随系统" is on — lives in theme.js, which
// shares the storage key and the colours below (tests/theme.test.js checks they agree).
(function applyStoredTheme() {
  var STORAGE_KEY = "botc-theme";
  // The page background (--paper in styles/theme.css) of each palette, for the browser's own UI.
  var THEME_COLORS = { light: "#f4f5f1", dark: "#121315" };

  var choice = "system";
  try {
    var stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") {
      choice = stored;
    }
  } catch (error) {
    // Storage blocked (private mode, sandbox): follow the system.
  }

  var root = document.documentElement;
  root.setAttribute("data-theme", choice);
  if (choice === "system") {
    return;
  }

  // A fixed palette: the browser chrome and the form controls drawn before the stylesheet arrives
  // should match it, not the system setting the <meta> tags describe.
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var index = 0; index < metas.length; index += 1) {
    metas[index].setAttribute("content", THEME_COLORS[choice]);
  }
  var colorScheme = document.querySelector('meta[name="color-scheme"]');
  if (colorScheme) {
    colorScheme.setAttribute("content", choice);
  }
})();
