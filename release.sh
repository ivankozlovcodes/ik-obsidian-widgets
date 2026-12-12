#!/usr/bin/env bash
# Cuts a release: ./release.sh ["release notes"]
# Builds main.js, runs the tests and the public-leak check, tags the version
# from manifest.json and uploads main.js, manifest.json and styles.css.
# Runs locally because the leak check needs a private deny list.
set -euo pipefail
cd "$(dirname "$0")"

CHECK="${IKW_PUBLIC_CHECK:-$HOME/git/obsidian-config/check-public.sh}"
VERSION="$(node -p 'require("./manifest.json").version')"

[ -z "$(git status --porcelain)" ] || { echo "release: commit or stash changes first" >&2; exit 1; }
node -e 'const v=require("./versions.json"),m=require("./manifest.json"); if(!v[m.version]) { console.error("release: add "+m.version+" to versions.json"); process.exit(1); }'
if git rev-parse -q --verify "refs/tags/$VERSION" >/dev/null; then
  echo "release: tag $VERSION exists; bump manifest.json" >&2
  exit 1
fi
[ -x "$CHECK" ] || { echo "release: leak check not found at $CHECK" >&2; exit 1; }

node build.mjs
node --check main.js
node test/run.mjs
"$CHECK" .

git push origin HEAD
git tag "$VERSION"
git push origin "$VERSION"
gh release create "$VERSION" main.js manifest.json styles.css --title "$VERSION" --notes "${1:-See the commit log.}"
