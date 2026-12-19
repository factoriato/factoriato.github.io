<p align="center">
  <img src="assets/brand/factoriato-logo.svg" width="360" alt="Factoriato">
</p>

<p align="center"><strong>Focused apps for desktop and mobile.</strong><br>
Factoriato is a small studio that builds apps that each do one job well.</p>

<p align="center">
  <a href="https://factoriato.github.io/"><strong>Website</strong></a>
</p>

---

## Apps

| | App | What it does | Status |
|---|---|---|---|
| <img src="assets/apps/heft/icon.webp" width="40" alt=""> | [**Heft**](https://factoriato.github.io/heft-page/) | A disk usage analyzer: ranked bars and plain-language advice on what's safe to remove | Coming soon to the Mac App Store |
| <img src="assets/apps/landfall/icon.webp" width="40" alt=""> | [**Landfall**](https://factoriato.github.io/landfall-site/) | Task management for teams that plan in milestones | Coming soon to the Mac App Store |
| <img src="assets/apps/blipwave/icon.webp" width="40" alt=""> | [**Blipwave**](https://factoriato.github.io/blipwave-site/) | A chiptune-style music maker with Smart Transitions between song sections | Coming soon to the Mac App Store |

## About this repository

This repository hosts the Factoriato website ([factoriato.github.io](https://factoriato.github.io/)), deployed with GitHub Pages. It's a static page with its own studio design (Orbitron type, flat greens, hard edges), deliberately different from the app-focused Heft, Landfall and Blipwave sites. Only the page itself is published (`index.html`, `styles.css`, `main.js` and `assets/`, collected by `tools/build_site.sh`).

- `assets/brand/`: the logo and icons, generated from [factoriato/factoriato-assets](https://github.com/factoriato/factoriato-assets).
- `assets/apps/`: each app's icon, copied from its own website.
- `assets/fonts/`: Orbitron, subset to Latin characters as WOFF2, with its SIL Open Font License.
- `tools/og-image.svg` and `tools/favicon-square.svg`: sources of `assets/og-image.png` and `assets/icons/apple-touch-icon.png`.

To preview locally:

```sh
sh tools/build_site.sh && python3 -m http.server -d _site 8000
```

© 2026 Factoriato. All rights reserved.
