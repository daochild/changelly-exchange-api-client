# AGENTS.md

## Project scope
- This repository is a small TypeScript library for Changelly Exchange API v2, not an app or service.
- The public surface is the `Changelly` class in `src/index.ts`; most changes should preserve its constructor and method names.
- Packaging is build-output-first: published files come from `dist/src/**/*`, and both `main`/`types` in `package.json` point at `dist/src/index`.

## Code layout
- `src/index.ts`: all runtime behavior lives here — request signing, JSON-RPC envelope creation, HTTP calls, and public API methods.
- `src/typing/changelly.types.ts`: Changelly-specific request/response/domain types.
- `src/typing/rpc.types.ts`: shared JSON-RPC response shape.
- `test/index.ts`: Mocha tests; includes one pure static check and live API initialization/call checks.

## Architecture and data flow
- Every public instance method is a thin wrapper around the private `_request(method, params)` helper in `src/index.ts`.
- `_request()` builds a JSON-RPC 2.0 message with random UUID-like `id`, signs the exact JSON payload, and POSTs to `Changelly.url` via `axios`.
- Authentication is Changelly-specific: constructor accepts `apiKey` plus a **hex-encoded PKCS#8 DER private key** and converts it with `crypto.createPrivateKey(...)`.
- Signature generation uses `crypto.sign("sha256", Buffer.from(JSON.stringify(message)), ...)` and sends it in `X-Api-Signature`; keep payload serialization/signing logic aligned.
- Success path resolves `response.data.result`; API errors reject `response.data.error`; transport errors reject `error.message` when the error is from Axios.
- Several methods intentionally pre-validate empty arrays before making a request, e.g. `getPairsParams`, `getFixRate`, and `getFixRateForAmount` throw `Error("Pairs empty")`.

## Type and import conventions
- Source imports local TypeScript modules using `.js` suffixes (for example `./typing/changelly.types.js`); preserve that pattern so compiled CommonJS output resolves correctly.
- `ChangellyResponse<T>` extends the generic JSON-RPC shape and narrows `result`; when adding methods, define/extend types first in `src/typing/*` and then expose them from `src/index.ts`.
- The library favors explicit interfaces over inline object types for Changelly payloads.

## Verified workflows
- Install: `npm install`
- Build: `npm run build`
- Type-check: `npm run typecheck`
- Test: `npm test`
- `npm test` currently includes live credential-dependent checks from `test/index.ts`; set `CHANGELLY_API_KEY` and `CHANGELLY_PRIVATE_KEY` in the environment or `.env` first.
- Without valid secrets, the static KYC-message test passes but constructor/API tests fail while reading the private key or calling the API.

## Project-specific gotchas
- `package.json` contains a `debug` script that calls `watch-debug`, but no `watch-debug` script exists; do not rely on `npm run debug` without fixing scripts first.
- Formatting is controlled by `.prettierrc`: 4 spaces, semicolons, trailing commas, `arrowParens: avoid`.
- `.npmignore` excludes `src` and `test`, so edits affecting consumers must be reflected in build output expectations rather than relying on raw source shipping.
- This repo now uses `package.json` `overrides` to pin safe transitive versions (notably `diff` and `serialize-javascript`); preserve those unless you intentionally rework the dependency tree.

## When making changes
- Keep the library single-entry design unless there is a strong reason to split runtime code from `src/index.ts`.
- Prefer small wrapper methods that delegate to `_request()` instead of duplicating HTTP/signing logic.
- If you add a new Changelly RPC method, mirror the existing pattern: define request/response types, add a thin public method, and keep parameter names aligned with Changelly’s API field names (`from`, `to`, `amountFrom`, etc.).
