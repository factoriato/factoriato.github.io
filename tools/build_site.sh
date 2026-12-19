#!/bin/sh
# Collects the files GitHub Pages publishes into _site/: the page and its assets only (not tools/ or README).
# The Pages workflow runs this; run it locally to see exactly what gets deployed:
#   sh tools/build_site.sh && python3 -m http.server -d _site 8000
set -eu
cd "$(dirname "$0")/.."
rm -rf _site
mkdir _site
cp index.html styles.css main.js _site/
cp -R assets _site/assets
echo "_site: $(find _site -type f | wc -l | tr -d ' ') files"
