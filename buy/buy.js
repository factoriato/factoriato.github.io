// Checkout on an app's page (factoriato.com/<app>/, container [data-buy="<product>"]) and license lookup
// (/license/). `?buy=1` opens the checkout as soon as it is ready (the apps' Buy buttons link there).
// Paddle.js opens the overlay checkout; on `checkout.completed` the page asks the license service
// (services/license) for the signed license of that transaction and shows it. Settings: ./config.js.
(function () {
  "use strict";

  var cfg = window.FACTORIATO_COMMERCE || {};
  var products = cfg.products || {};
  var SAVED = "factoriato.license.";

  function $(sel, root) { return (root || document).querySelector(sel); }
  function setStatus(root, text, isError) {
    var el = $("[data-status]", root);
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("is-error", !!isError);
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function api(path, body) {
    if (!cfg.licenseApi) return Promise.reject(new Error("The license service isn't connected yet. Please write to us and we'll send your license."));
    return fetch(cfg.licenseApi + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        data.status = res.status;
        return data;
      });
    });
  }

  // Shows a license with copy and download buttons.
  function showLicense(root, product, license) {
    var box = $("[data-license-box]", root);
    var area = $("[data-license]", box);
    area.value = license;
    var name = $("[data-product]", box);
    if (name) name.textContent = (products[product] && products[product].name) || product;
    box.hidden = false;
    $("[data-copy]", box).onclick = function () {
      area.select();
      (navigator.clipboard ? navigator.clipboard.writeText(license) : Promise.reject()).catch(function () {
        document.execCommand("copy");
      });
      this.textContent = "Copied";
    };
    $("[data-download]", box).onclick = function () {
      var blob = new Blob([license + "\n"], { type: "text/plain" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = (products[product] && products[product].file) || "Factoriato.license";
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
  }

  // Asks for the license of a fresh transaction, waiting while Paddle finishes processing it.
  function fetchLicense(txn) {
    var attempt = 0;
    function next() {
      attempt++;
      return api("/v1/license", { transaction_id: txn }).then(function (data) {
        if (data.status === 200 && data.license) return data;
        if (data.status === 409 && attempt < 12) return wait(Math.min(10, data.retry_after || 3) * 1000).then(next);
        throw new Error(data.message || "We couldn't prepare your license.");
      });
    }
    return next();
  }

  if (cfg.sandbox) {
    var banner = document.createElement("p");
    banner.className = "sandbox-banner";
    banner.textContent = "Sandbox: test checkout. Use Paddle's test cards; no real money is charged.";
    var main = document.querySelector("main");
    if (main) main.insertBefore(banner, main.firstChild);
  }

  // ---- Checkout page
  var buy = $("[data-buy]");
  if (buy) {
    // An app page names its product (data-buy="heft"); the generic /checkout/ page leaves it empty and
    // learns it from the price that was paid. /checkout/ is also Paddle's default payment link: Paddle.js
    // opens the checkout for a `?_ptxn=` link by itself.
    var pageProduct = buy.getAttribute("data-buy") || "";
    var info = products[pageProduct] || {};
    var button = $("[data-checkout]", buy);
    var offer = $('[data-step="offer"]', buy);
    var done = $('[data-step="done"]', buy);

    function productForPrice(priceId) {
      for (var key in products) if (products[key].priceId && products[key].priceId === priceId) return key;
      return "";
    }

    function planForItems(items) {
      var plans = cfg.plans || {};
      for (var key in plans)
        for (var i = 0; i < items.length; i++) if (plans[key].priceIds.indexOf(items[i].price_id) >= 0) return key;
      return "";
    }

    // A plan tied to an account: no license, the app turns it on by itself (its server got Paddle's notification).
    function showPlan(plan) {
      var p = (cfg.plans || {})[plan];
      if (!p) return false;
      $("[data-done-text]", done).textContent =
        "Your payment went through. Your " + p.name + " plan turns on in a few seconds, in the browser and in the desktop app. Paddle has emailed you a receipt.";
      var back = $("[data-plan-return]", done);
      if (back) {
        var link = $("a", back);
        link.href = p.url;
        link.textContent = "Back to " + p.name.split(" ")[0];
        back.hidden = false;
      }
      return true;
    }

    function finish(txn, product) {
      if (offer && (offer.hasAttribute("data-hide-after-purchase") || !pageProduct)) offer.hidden = true;
      done.hidden = false;
      done.scrollIntoView({ behavior: "smooth", block: "start" });
      $("[data-txn]", done).textContent = txn;
      var saved = localStorage.getItem(SAVED + txn);
      if (saved) {
        $("[data-done-text]", done).textContent = "Here is your license.";
        showLicense(done, localStorage.getItem(SAVED + txn + ".product") || product, saved);
        return;
      }
      var plan = new URLSearchParams(location.search).get("plan");
      if (plan && showPlan(plan)) return;
      if (product === null) {
        // Paid something that isn't a license (an invoice, a card update, a subscription).
        $("[data-done-text]", done).textContent = "Your payment went through. Thank you! Paddle has emailed you a receipt.";
        return;
      }
      fetchLicense(txn).then(function (data) {
        try {
          localStorage.setItem(SAVED + txn, data.license);
          localStorage.setItem(SAVED + txn + ".product", data.product);
        } catch (e) { /* private mode */ }
        $("[data-done-text]", done).textContent = "Your payment went through. Here is your license.";
        showLicense(done, data.product || product, data.license);
      }).catch(function (err) {
        $("[data-done-text]", done).textContent =
          "Your payment went through, but the license isn't ready yet (" + err.message + ") Try again in a minute on Find my license with your email and order ID " + txn + ", or write to us.";
      });
    }

    // Back on the page after a reload: show the license bought here.
    var last = new URLSearchParams(location.search).get("txn");
    if (last && /^txn_[A-Za-z0-9]+$/.test(last)) finish(last, pageProduct);

    var canSell = !!cfg.paddleToken && (!pageProduct || !!info.priceId);
    if (!canSell) {
      if (button) button.disabled = true;
      setStatus(buy, "Checkout opens soon.");
    } else {
      if (button) setStatus(buy, "Loading checkout…");
      var s = document.createElement("script");
      s.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
      s.onload = function () {
        if (cfg.paddleEnv === "sandbox") window.Paddle.Environment.set("sandbox");
        window.Paddle.Initialize({
          token: cfg.paddleToken,
          eventCallback: function (ev) {
            if (ev && ev.name === "checkout.completed" && ev.data && ev.data.transaction_id) {
              var txn = ev.data.transaction_id;
              var items = ev.data.items || [];
              var product = pageProduct;
              if (!product) {
                for (var i = 0; i < items.length && !product; i++) product = productForPrice(items[i].price_id);
                if (!product) product = null;
              }
              var q = new URLSearchParams(location.search);
              q.delete("_ptxn");
              q.set("txn", txn);
              var plan = pageProduct ? "" : planForItems(items);
              if (plan) q.set("plan", plan);
              history.replaceState(null, "", "?" + q.toString());
              window.Paddle.Checkout.close();
              finish(txn, product);
            }
          },
        });
        if (button) button.disabled = false;
        setStatus(buy, "");
        // Opened from the app's Buy button: go straight to the checkout, unless a license is already shown.
        if (button && new URLSearchParams(location.search).get("buy") === "1" && done.hidden) {
          buy.scrollIntoView({ block: "start" });
          openCheckout();
        }
      };
      s.onerror = function () { setStatus(buy, "The checkout couldn't load. Check your connection or ad blocker, then reload.", true); };
      document.head.appendChild(s);
      function openCheckout() {
        window.Paddle.Checkout.open({
          items: [{ priceId: info.priceId, quantity: 1 }],
          customData: { app: pageProduct, entitlement: "pro" },
          settings: { displayMode: "overlay", theme: "light", allowLogout: true },
        });
      }
      if (button) button.addEventListener("click", openCheckout);
    }
  }

  // ---- Find my license
  var form = $("[data-lookup-form]");
  if (form) {
    var root = $("[data-lookup]");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var email = form.email.value.trim();
      var txn = form.txn.value.trim();
      setStatus(form, "Looking…");
      api("/v1/license/lookup", { email: email, transaction_id: txn }).then(function (data) {
        if (data.status === 200 && data.license) {
          setStatus(form, "");
          showLicense(root, data.product, data.license);
        } else if (data.status === 409) {
          setStatus(form, "Your order is still being processed. Try again in a minute.", true);
        } else {
          setStatus(form, data.message || "We couldn't find a license for that email and order ID.", true);
        }
      }).catch(function (err) { setStatus(form, err.message, true); });
    });
  }
})();
