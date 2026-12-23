// Checkout settings for factoriato.com/buy/… and /license/. Everything here is public by design.
// - paddleToken: Paddle › Developer tools › Authentication › Client-side tokens ("live_…" or "test_…").
//   Empty = the Buy buttons stay disabled with "Checkout opens soon".
// - paddleEnv: "production" for live_ tokens, "sandbox" for test_ tokens.
// - licenseApi: the license service (services/license), without a trailing slash.
// Add ?sandbox=1 to a page URL to use the sandbox block instead (test cards, no real money).
(function () {
  var live = {
    paddleEnv: "production",
    paddleToken: "live_cb99e768e1dfe8df96aed6c2afa",
    // Served by factoriato.com's own server, which forwards to the Cloudflare Worker (see services/license/README.md).
    licenseApi: "/api/license",
    products: {
      heft: { name: "Heft Pro", priceId: "pri_01ma9z71yfsspxz6mcw4ag51me", file: "Heft-Pro.license" },
      blipwave: { name: "Blipwave Pro", priceId: "pri_01ma9z8879nkmysygvamhwkg6m", file: "Blipwave-Pro.license" },
    },
  };
  var sandbox = {
    paddleEnv: "sandbox",
    paddleToken: "test_cf9dc2980601c4bec9e9a3ab1f2",
    // `npm run dev:sandbox` in services/license, or the deployed sandbox worker.
    licenseApi: "http://localhost:8787",
    products: {
      heft: { name: "Heft Pro", priceId: "pri_01maa31nb01rmagfhr7xt5ebzc", file: "Heft-Pro.license" },
      blipwave: { name: "Blipwave Pro", priceId: "pri_01maa31nmcffem8mztfwzmetm0", file: "Blipwave-Pro.license" },
    },
  };
  var useSandbox = new URLSearchParams(location.search).get("sandbox") === "1";
  window.FACTORIATO_COMMERCE = useSandbox ? sandbox : live;
  window.FACTORIATO_COMMERCE.sandbox = useSandbox;
})();
