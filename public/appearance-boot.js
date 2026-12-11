(function () {
  'use strict';
  try {
    var modes = ['auto', 'light', 'dark'];
    var motionModes = ['auto', 'standard', 'reduce'];
    var query = new URLSearchParams(location.search);
    var queryUi = query.get('ui');
    var ui = queryUi === 'md3' || queryUi === 'winui'
      ? queryUi
      : (/Android/i.test(navigator.userAgent) ? 'md3' : 'winui');

    var preference = query.get('mode');
    if (modes.indexOf(preference) < 0) preference = null;
    if (!preference) {
      try {
        var stored = localStorage.getItem('zhiyu:appearance-mode');
        if (modes.indexOf(stored) >= 0) preference = stored;
      } catch (error) { /* storage may be unavailable */ }
    }
    if (!preference) preference = 'auto';

    var systemDark = false;
    try {
      systemDark = typeof matchMedia === 'function'
        && matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (error) { /* unsupported media queries */ }
    var mode = preference === 'auto' ? (systemDark ? 'dark' : 'light') : preference;

    var motionPreference = query.get('motion');
    if (motionModes.indexOf(motionPreference) < 0) motionPreference = null;
    if (!motionPreference) {
      try {
        var storedMotion = localStorage.getItem('zhiyu:motion-mode');
        if (motionModes.indexOf(storedMotion) >= 0) motionPreference = storedMotion;
      } catch (error) { /* storage may be unavailable */ }
    }
    if (!motionPreference) motionPreference = 'auto';

    var systemReduce = false;
    try {
      systemReduce = typeof matchMedia === 'function'
        && matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (error) { /* unsupported media queries */ }
    var motion = motionPreference === 'auto'
      ? (systemReduce ? 'reduce' : 'standard')
      : motionPreference;

    var root = document.documentElement;
    root.dataset.ui = ui;
    root.dataset.mode = mode;
    root.dataset.motion = motion;
    root.style.colorScheme = mode;

    var colors = {
      md3: { light: '#F7F2FA', dark: '#141218' },
      winui: { light: '#F3F3F3', dark: '#202020' },
    };
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', colors[ui][mode]);
  } catch (error) { /* appearance must never block first paint */ }
}());
