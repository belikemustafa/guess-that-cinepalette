/* Legacy palette.html redirect shim -> index.html preserving mode & ?c= challenge links */
(function () {
  var safeSearch = '';
  try {
    var params = new URLSearchParams(window.location.search || '');
    var token = params.get('c');
    if (token && /^[A-Za-z0-9_-]{1,2048}$/.test(token)) {
      safeSearch = '?c=' + encodeURIComponent(token);
    }
  } catch (_e) {}
  var rawHash = (window.location.hash || '').replace(/^#/, '').toLowerCase();
  var targetHash = rawHash === 'stills' ? '#stills' : rawHash === 'challenge' ? '#builder' : '#palette';
  window.location.replace('./index.html' + safeSearch + targetHash);
})();
