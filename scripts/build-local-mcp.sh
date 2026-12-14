#!/usr/bin/env bash
set -euo pipefail

# Build the local Azure MCP server binary from a local checkout of the mcp repository.
# Output defaults to .local/azmcp (gitignored) so local agent tests can set AZMCP_PATH.

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
MCP_SOURCE_DIR="${MCP_SOURCE_DIR:-$ROOT_DIR/../mcp}"
OUT_DIR="${AZMCP_OUT_DIR:-$ROOT_DIR/.local/azmcp}"
PROJECT="$MCP_SOURCE_DIR/servers/Azure.Mcp.Server/src/Azure.Mcp.Server.csproj"

if [[ ! -f "$PROJECT" ]]; then
  printf 'BUILD_MCP_FAIL MCP_SOURCE_DIR is invalid: expected project at %s\n' "$PROJECT" >&2
  exit 1
fi

command -v dotnet >/dev/null 2>&1 || {
  printf 'BUILD_MCP_FAIL dotnet SDK not found on PATH\n' >&2
  exit 1
}

if [[ -n "${AZMCP_RID:-}" ]]; then
  RID="$AZMCP_RID"
else
  os=$(uname -s)
  arch=$(uname -m)
  case "$os:$arch" in
    Darwin:arm64) RID="osx-arm64" ;;
    Darwin:x86_64) RID="osx-x64" ;;
    Linux:aarch64|Linux:arm64) RID="linux-arm64" ;;
    Linux:x86_64) RID="linux-x64" ;;
    *)
      printf 'BUILD_MCP_FAIL unsupported platform %s/%s; set AZMCP_RID\n' "$os" "$arch" >&2
      exit 1
      ;;
  esac
fi

mkdir -p "$OUT_DIR"
dotnet publish "$PROJECT" \
  --runtime "$RID" \
  --self-contained \
  -c Release \
  -o "$OUT_DIR" \
  /p:BuildNative=false \
  /p:PublishAot=false \
  /p:PublishTrimmed=false

find "$OUT_DIR" -name '*.pdb' -delete

BIN="$OUT_DIR/azmcp"
if [[ ! -x "$BIN" ]]; then
  printf 'BUILD_MCP_FAIL expected executable not found: %s\n' "$BIN" >&2
  exit 1
fi

printf '%s\n' "$BIN"
