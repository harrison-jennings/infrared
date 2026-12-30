// Shows the status page's times in the visitor's own time zone, and keeps "Last updated" honest
// while the page stays open. The page is complete without it: times are then in the page's
// configured zone, as rendered on the server.
(function () {
  "use strict";

  var STALE_MS = 5 * 60 * 1000;
  var formats = {
    time: { hour: "numeric", minute: "2-digit" },
    date: { weekday: "short", day: "numeric", month: "short" },
    datetime: {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    },
  };

  function zoneName(date) {
    var part = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
      .formatToParts(date)
      .find(function (p) {
        return p.type === "timeZoneName";
      });
    return part ? part.value : "";
  }

  function localise() {
    document.querySelectorAll("time[data-t]").forEach(function (element) {
      var date = new Date(element.getAttribute("datetime"));
      var format = formats[element.getAttribute("data-t")];
      if (isNaN(date.getTime()) || !format) return;
      var text = new Intl.DateTimeFormat(undefined, format).format(date);
      element.textContent = element.hasAttribute("data-zone") ? text + " " + zoneName(date) : text;
    });
    var note = document.querySelector("[data-zone-note]");
    if (note) note.textContent = "Times are in your time zone (" + zoneName(new Date()) + ").";
  }

  function minutesAgo(ms) {
    var minutes = Math.max(1, Math.round(ms / 60000));
    return minutes < 120 ? minutes + " minutes ago" : Math.round(minutes / 60) + " hours ago";
  }

  function checkStale() {
    var updated = document.querySelector("[data-generated]");
    if (!updated) return;
    var age = Date.now() - new Date(updated.getAttribute("data-generated")).getTime();
    var ago = updated.querySelector("[data-ago]");
    if (isNaN(age) || !ago) return;
    var stale = age > STALE_MS;
    updated.classList.toggle("late", stale);
    ago.textContent = stale ? " · " + minutesAgo(age) : "";
  }

  localise();
  checkStale();
  setInterval(checkStale, 30000);
})();
