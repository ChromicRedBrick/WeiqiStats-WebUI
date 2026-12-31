/* Preserve existing archive bookmarks, including unrecognised query values and the fragment. */
(function () {
  'use strict';
  const archiveKeys = ['ed', 'match', 'tab', 'player', 'mode', 'orient', 'scope', 'view', 'filters', 'table_scope',
    'q', 'tournament', 'filter_ed', 'round', 'round_dim', 'status', 'sgf', 'from', 'to', 'unknown', 'sort', 'page'];
  const search = new URLSearchParams(location.search);
  if (!archiveKeys.some(key => search.has(key))) return;
  const target = new URL('tournaments.html', location.href);
  location.replace(target.href + location.search + location.hash);
})();
