/* Local-only appearance controls. No data client or global application bootstrap. */
(function () {
  'use strict';
  const control = document.getElementById('homeTheme');
  if (!control || !window.GoViewerTheme) return;
  const firstTheme = document.body.dataset.themePref;
  window.GoViewerTheme.init({buttonsRoot: control, fallback: firstTheme});
  window.GoViewerTheme.apply(firstTheme, {buttonsRoot: control, persist: false});
  control.hidden = false;
})();
