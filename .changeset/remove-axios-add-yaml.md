---
"api-geno": minor
---

**Breaking**

- Removed the axios HTTP adapter. Generated clients use `fetch` only. Remove `adapter: "axios"` from your config and any `AXIOS_INSTANCE` usage, then regenerate.
- Node.js 20 or newer is now required to run the generator.

**Added**

- YAML OpenAPI specs are accepted alongside JSON.

**Fixed**

- Generated relative imports include `.js` extensions, so output compiles under `moduleResolution: nodenext`.
