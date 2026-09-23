#!/usr/bin/env bash
set -euo pipefail

# Regenerates the shared core. The core is the napi-rs crate in
# packages/libs/restate-sdk-shared-core-native:
#   - Node/Deno/Bun use the native .node addon (built by that package's normal `build`, and shipped
#     as per-platform npm packages produced in CI by `napi create-npm-dirs`/`prepublish`);
#   - Cloudflare Workers / edge use the same crate compiled to threadless wasm32-wasip1, published as
#     the `@restatedev/restate-sdk-shared-core-native-wasm32-wasip1` package. `build:wasm` builds the
#     wasm + loaders straight into that package's directory.

SELF_PATH=${BASH_SOURCE[0]:-"$(command -v -- "$0")"}
PROJECT_ROOT="$(cd "$(dirname "$SELF_PATH")/.." && pwd)"

pushd "$PROJECT_ROOT/packages/libs/restate-sdk-shared-core-native"
pnpm run build:wasm
popd
