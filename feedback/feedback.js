// Feedback form (factoriato.com/feedback/). The apps link here with ?app=heft&v=0.1.2&os=macOS%2015.3&cat=help,
// which preselects the app and category and adds the version and OS to the message. Sent to services/feedback
// through factoriato.com's own server (/api/feedback/), which turns it into a private GitHub issue.
(function () {
  "use strict";
  var API = "/api/feedback/v1/feedback";
  var APPS = { heft: "Heft", blipwave: "Blipwave", landfall: "Landfall", other: "" };
  var CATEGORIES = { feedback: 1, feature: 1, help: 1 };

  function $(sel, root) { return (root || document).querySelector(sel); }

  var form = $("[data-feedback-form]");
  if (!form) return;
  var done = $("[data-feedback-done]");
  var status = $("[data-status]", form);
  var message = $("[data-message]", form);
  var count = $("[data-count]", form);
  var optional = $("[data-email-optional]", form);
  var button = $("button[type=submit]", form);
  var shownAt = Date.now();

  var q = new URLSearchParams(location.search);
  var app = (q.get("app") || "").toLowerCase();
  var cat = (q.get("cat") || "").toLowerCase();
  var version = (q.get("v") || "").slice(0, 64);
  var os = (q.get("os") || "").slice(0, 64);
  if (APPS.hasOwnProperty(app)) form.app.value = app;
  if (CATEGORIES.hasOwnProperty(cat)) form.category.value = cat;
  if (version || os) {
    var meta = $("[data-meta]", form);
    meta.textContent = "Sent with: " + [APPS[app] && version ? APPS[app] + " " + version : version, os].filter(Boolean).join(" · ");
    meta.hidden = false;
  }

  function setStatus(text, isError) {
    status.textContent = text || "";
    status.classList.toggle("is-error", !!isError);
  }

  function updateCount() { count.textContent = message.value.length + " / 5000"; }

  // Help requests need an email to answer.
  function updateEmail() {
    var help = form.category.value === "help";
    form.email.required = help;
    optional.textContent = help ? "(needed so we can answer you)" : "(optional, if you'd like an answer)";
  }

  // A native select can't show images: the chosen app's icon sits next to it.
  var icon = $("[data-app-icon]", form);
  function updateIcon() {
    var option = form.app.selectedOptions[0];
    var src = option && option.getAttribute("data-icon");
    if (src) icon.src = src;
    icon.hidden = !src;
  }

  message.addEventListener("input", updateCount);
  form.addEventListener("change", function () { updateEmail(); updateIcon(); });
  updateCount();
  updateEmail();
  updateIcon();

  function check() {
    if (!form.app.value) return "Choose the app your message is about.";
    if (!form.category.value) return "Choose a topic.";
    if (message.value.trim().length < 10) return "Please write a little more.";
    var email = form.email.value.trim();
    if (form.category.value === "help" && !email) return "Leave your email so we can answer you.";
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "That email address doesn't look right.";
    return "";
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var problem = check();
    if (problem) { setStatus(problem, true); return; }
    button.disabled = true;
    setStatus("Sending…");
    var email = form.email.value.trim();
    fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        app: form.app.value,
        category: form.category.value,
        message: message.value,
        email: email,
        version: version,
        os: os,
        website: form.website.value,
        elapsed: Date.now() - shownAt,
      }),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.message || "Your message couldn't be sent. Please try again in a few minutes.");
        setStatus("");
        $("[data-done-reply]", done).hidden = !email;
        form.hidden = true;
        done.hidden = false;
        done.scrollIntoView({ block: "nearest" });
      });
    }).catch(function (err) {
      // fetch rejects with a TypeError when the network is down.
      setStatus(err instanceof TypeError ? "You seem to be offline. Please try again." : err.message, true);
    }).then(function () { button.disabled = false; });
  });

  $("[data-again]", done).addEventListener("click", function () {
    message.value = "";
    updateCount();
    shownAt = Date.now();
    done.hidden = true;
    form.hidden = false;
    message.focus();
  });
})();
