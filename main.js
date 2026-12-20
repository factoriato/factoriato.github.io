// Factoriato website: nav border on scroll, scroll reveal and app screenshot galleries.
(function () {
  "use strict";

  var nav = document.querySelector(".nav");
  function onScroll() {
    nav.classList.toggle("is-scrolled", window.scrollY > 8);
  }
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  var items = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-in");
            io.unobserve(entry.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }
    );
    items.forEach(function (el) { io.observe(el); });
  } else {
    items.forEach(function (el) { el.classList.add("is-in"); });
  }

  // App cards: a thumbnail replaces the main screenshot.
  document.querySelectorAll("[data-gallery]").forEach(function (card) {
    var main = card.querySelector(".shot img");
    var buttons = card.querySelectorAll(".thumbs button");
    buttons.forEach(function (button) {
      button.addEventListener("click", function () {
        if (button.getAttribute("aria-pressed") === "true") return;
        buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b === button)); });
        main.classList.add("is-swapping");
        window.setTimeout(function () {
          main.src = button.dataset.src;
          main.alt = button.dataset.alt;
          main.classList.remove("is-swapping");
        }, 150);
      });
    });
  });
})();
