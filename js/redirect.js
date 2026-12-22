/* Legacy palette.html redirect shim -> index.html preserving mode & ?c= challenge links */
(function () {
  var search = window.location.search || '';
  var rawHash = (window.location.hash || '').replace(/^#/, '').toLowerCase();
  var targetHash = rawHash === 'stills' ? '#stills' : rawHash === 'challenge' ? '#builder' : '#palette';
  window.location.replace('./index.html' + search + targetHash);
})();
