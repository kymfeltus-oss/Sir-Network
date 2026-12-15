(function () {
  "use strict";
  window.__sirIntegratedLive = true;
  function isLiveHash(value) {
    return value === "#live" || value === "#live/join";
  }
  function redirectLiveHash() {
    if (isLiveHash(window.location.hash)) window.location.replace("/live");
  }
  redirectLiveHash();
  document.addEventListener("click", function (event) {
    var target = event.target;
    var link = target && target.closest ? target.closest("a[href]") : null;
    if (!link || !isLiveHash(link.getAttribute("href") || "")) return;
    event.preventDefault();
    window.location.assign("/live");
  }, true);
}());
