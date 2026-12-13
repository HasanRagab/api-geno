# api-geno

## 0.1.1

### Patch Changes

- 6dd94d8: Fix skipped regeneration: `--dry-run` no longer records a skip hash, and changing `--only` or `--plugin` now regenerates the output. Existing output directories regenerate once after upgrading.
- 21dcfb6: - `generate` takes `input` and `output` from `api-geno.config.json`; the flags are no longer required.
  - `null` in OpenAPI 3.1 form (`anyOf`/`oneOf` with `{"type": "null"}`, `type: ["string", "null"]`) is typed as `| null` instead of losing the type.
  - Inline JSON response schemas and 2xx statuses other than 200/201 now get a type instead of `unknown`.
  - `--no-zod` output no longer references schemas that do not exist, and no longer imports `zod`.
  - Tags with punctuation, such as `Recordings (admin)`, produce valid file and class names.
  - The generated request helper type-checks with `noUncheckedIndexedAccess`.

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
