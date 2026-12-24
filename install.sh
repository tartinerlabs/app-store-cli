#!/usr/bin/env bash
# Installs asc and aso from the latest GitHub release into ~/.local/bin:
#   curl -fsSL https://raw.githubusercontent.com/tartinerlabs/app-store-cli/main/install.sh | bash
set -euo pipefail

fail() {
  echo "install.sh: $1" >&2
  exit 1
}

# In a function, so that bash runs nothing if the download of this script stops partway.
main() {
  local releases="https://github.com/tartinerlabs/app-store-cli/releases"
  local directory="$HOME/.local/bin"
  local file tool

  [ "$(uname -sm)" = "Darwin arm64" ] ||
    fail "releases are for Macs with Apple silicon. Build from source instead: https://github.com/tartinerlabs/app-store-cli#from-source"

  mkdir -p "$directory"
  # In the same folder, so that mv replaces each file in one step. Not local: the trap runs after main ends.
  temporary=$(mktemp -d "$directory/.app-store-cli.XXXXXX")
  trap 'rm -rf "$temporary"' EXIT

  echo "Downloading asc and aso..."
  for file in SHA256SUMS asc-darwin-arm64 aso-darwin-arm64; do
    curl -fsSL -o "$temporary/$file" "$releases/latest/download/$file" ||
      fail "could not download $file from $releases. Nothing was installed."
  done
  # One at a time: shasum -c passes over a file that SHA256SUMS does not list.
  for tool in asc aso; do
    (cd "$temporary" && grep " $tool-darwin-arm64\$" SHA256SUMS | shasum -a 256 -c - >/dev/null) ||
      fail "$tool does not match its checksum. Nothing was installed."
  done

  # asc last: if this stops after aso, the old asc can still finish with asc update.
  for tool in aso asc; do
    chmod 755 "$temporary/$tool-darwin-arm64"
    # Replaces a link itself, not the file it points to.
    mv -f "$temporary/$tool-darwin-arm64" "$directory/$tool"
  done
  echo "Installed asc and aso $("$directory/asc" --version) in $directory."

  case ":$PATH:" in
    *":$directory:"*) ;;
    *) echo "Add it to your PATH: export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
  esac
}

main
