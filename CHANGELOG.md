# api-geno

## 0.1.0

### Minor Changes

- 7a47d99: **Breaking**

  - Removed the axios HTTP adapter. Generated clients use `fetch` only. Remove `adapter: "axios"` from your config and any `AXIOS_INSTANCE` usage, then regenerate.
  - Node.js 20 or newer is now required to run the generator.

  **Added**

  - YAML OpenAPI specs are accepted alongside JSON.
  - Generated clients support a custom `FETCH`, `TIMEOUT`, `RETRY` and request/response `INTERCEPTORS` in `openapi.config`.

  **Fixed**

  - Error responses with a non-JSON, non-text content type now return an error instead of `ok(blob)`.
  - Generated relative imports include `.js` extensions, so output compiles under `moduleResolution: nodenext`.

## 0.0.20

### Patch Changes

- 47048af: changeset
