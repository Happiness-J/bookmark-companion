#!/bin/sh
# Package Bookmark Companion for a manual GitHub Release install.
# Reads the version from manifest.json and writes
# bookmark-companion-<version>.zip containing only the files Chrome
# needs to load the extension. The zip is never placed inside the repo.
set -eu

cd "$(dirname "$0")/.."

version=$(sed -n 's/^  "version": "\([^"]*\)",$/\1/p' manifest.json)
case "$version" in
  [0-9]*) ;;
  *) echo "could not read version from manifest.json" >&2; exit 1 ;;
esac

out_dir=${1:-"$HOME/chrome-plugin-releases"}
mkdir -p "$out_dir"
out="$out_dir/bookmark-companion-$version.zip"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

cp manifest.json index.html "$stage/"
cp -R src "$stage/src"
cp -R icons "$stage/icons"
find "$stage" -name '.DS_Store' -delete

rm -f "$out"
( cd "$stage" && zip -r -X "$out" manifest.json index.html src icons )

bad=$(zipinfo -1 "$out" | grep -E '(^|/)(tests|docs|node_modules|\.git)(/|$)|^scripts/|package-release\.sh' || true)
if [ -n "$bad" ]; then
  echo "zip contains excluded files:" >&2
  echo "$bad" >&2
  exit 1
fi

zip_version=$(unzip -p "$out" manifest.json | sed -n 's/^  "version": "\([^"]*\)",$/\1/p')
if [ "$zip_version" != "$version" ]; then
  echo "version mismatch: file name $version, manifest inside zip $zip_version" >&2
  exit 1
fi

echo "wrote $out"
echo "manifest version inside zip: $zip_version"
zipinfo -1 "$out"
