#!/usr/bin/env python3
"""Builds the site's inner pages (terms, privacy, refunds, buy, license) from pages/*.html.

Each source file starts with a comment header, then the page body:

    <!--
    path: terms/
    title: Terms of Sale and Use
    description: One sentence for search engines.
    scripts: /buy/config.js /buy/buy.js     (optional, deferred)
    -->
    <h1>…</h1> …

The output (`<path>index.html`) is committed, so the Pages workflow only copies files.
Run after editing a page:  python3 tools/pages.py
"""
from pathlib import Path
import html
import re

ROOT = Path(__file__).resolve().parent.parent

TEMPLATE = """<!doctype html>
<html lang="en" class="no-js">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title} · Factoriato</title>
  <meta name="description" content="{description}">
  <link rel="canonical" href="https://factoriato.com/{path}">
  <meta name="theme-color" content="#f4f6f1">
  <meta name="color-scheme" content="only light">
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/icons/favicon-32.png">
  <link rel="icon" type="image/png" sizes="64x64" href="/assets/icons/favicon-64.png">
  <link rel="apple-touch-icon" href="/assets/icons/apple-touch-icon.png">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/pages.css">
  <script>document.documentElement.classList.replace('no-js', 'js');</script>
{scripts}</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>

  <header class="nav is-scrolled" id="top">
    <div class="wrap nav-inner">
      <a class="nav-logo" href="/" aria-label="Factoriato home">
        <img src="/assets/brand/factoriato-logo.svg" alt="Factoriato" width="160" height="27">
      </a>
      <nav aria-label="Primary">
        <ul class="nav-links">
          <li class="hide-sm"><a href="/#apps">Apps</a></li>
          <li><a class="nav-cta" href="/">Home</a></li>
        </ul>
      </nav>
    </div>
  </header>

  <main id="main" class="page">
    <div class="wrap doc">
{body}
    </div>
  </main>

  <footer class="footer">
    <div class="wrap footer-inner">
      <div class="footer-bottom">
        <p>© 2026 Factoriato</p>
        <ul>
          <li><a href="/pricing/">Pricing</a></li>
          <li><a href="/terms/">Terms</a></li>
          <li><a href="/privacy/">Privacy</a></li>
          <li><a href="/refunds/">Refunds</a></li>
          <li><a href="/license/">Find my license</a></li>
          <li><a href="mailto:rjcollavo@gmail.com">Contact</a></li>
        </ul>
      </div>
    </div>
  </footer>
</body>
</html>
"""

HEADER = re.compile(r"\A\s*<!--(.*?)-->\s*", re.S)


def build(src: Path) -> Path:
    text = src.read_text(encoding="utf-8")
    m = HEADER.match(text)
    if not m:
        raise SystemExit(f"{src}: missing header comment")
    meta = {}
    for line in m.group(1).strip().splitlines():
        key, _, value = line.partition(":")
        meta[key.strip()] = value.strip()
    body = text[m.end():].rstrip()
    scripts = "".join(f'  <script src="{s}" defer></script>\n' for s in meta.get("scripts", "").split())
    page = TEMPLATE.format(
        title=html.escape(meta["title"]),
        description=html.escape(meta["description"]),
        path=meta["path"],
        scripts=scripts,
        body="\n".join("      " + line if line else "" for line in body.splitlines()),
    )
    out = ROOT / meta["path"] / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    return out


if __name__ == "__main__":
    for src in sorted((ROOT / "pages").glob("*.html")):
        print(build(src).relative_to(ROOT))
