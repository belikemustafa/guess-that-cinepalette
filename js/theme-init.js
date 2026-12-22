/* Zero-FOUC theme bootstrapper (runs synchronously in <head>, CSP script-src 'self') */
(function () {
  try {
    var theme = 'dark';
    var raw = localStorage.getItem('cinepalette_v1_state');
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.prefs && ['dark', 'light', 'system'].includes(parsed.prefs.theme)) {
        theme = parsed.prefs.theme;
      }
    } else {
      var legacy = localStorage.getItem('cinespotle_v4_state');
      if (legacy) {
        var lp = JSON.parse(legacy);
        if (lp && lp.prefs && lp.prefs.themeId === 'matinee-ivory') {
          theme = 'light';
        }
      }
    }
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.content = theme === 'system' ? 'light dark' : theme;
    }
  } catch (_err) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();
