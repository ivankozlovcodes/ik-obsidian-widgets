#!/usr/bin/env bash
# Cuts a release: ./release.sh
# Builds main.js, runs the tests and the public-leak check, then tags the
# version from manifest.json and pushes the tag. The release workflow
# (.github/workflows/release.yml) builds again and publishes main.js,
# manifest.json and styles.css. The leak check runs here because it needs a
# private deny list.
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
echo "release: tag $VERSION pushed; the release workflow builds and publishes it"
