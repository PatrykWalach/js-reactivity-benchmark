# Vendored @isograph/pico-js

Vendored copy of `libs/pico-js/src` from `isographlabs/isograph` at
`0b63767875fa0cc0c733f104bdf92afa3363e9da` (PR #1027, branch `pico-js`).
The package is not published to npm (`private: true`, dist-only, requires a
build step), and pnpm cannot install a subpath of a git monorepo, so it is
vendored here as a `file:` dependency instead of a registry version. Upstream
license: MIT. The public API is unchanged; see `src/index.ts`.
