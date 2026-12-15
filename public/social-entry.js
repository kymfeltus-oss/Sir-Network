(function () {
  function redirectSocialHash() {
    if (location.pathname !== '/' || !/^#social(?:\/|$)/i.test(location.hash || '')) return;
    var view = (location.hash || '#social').replace(/^#social\/?/i, '').split(/[~/?]/)[0].toLowerCase();
    var allowed = ['feed', 'people', 'activity', 'messages', 'stories', 'highlights', 'reels', 'circles', 'drafts', 'schedule', 'polls', 'creator'];
    if (!allowed.includes(view)) view = 'feed';
    location.replace('/social?view=' + encodeURIComponent(view));
  }
  redirectSocialHash();
  window.addEventListener('hashchange', redirectSocialHash);
}());
