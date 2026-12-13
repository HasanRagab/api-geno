---
"api-geno": patch
---

- `generate` takes `input` and `output` from `api-geno.config.json`; the flags are no longer required.
- `null` in OpenAPI 3.1 form (`anyOf`/`oneOf` with `{"type": "null"}`, `type: ["string", "null"]`) is typed as `| null` instead of losing the type.
- Inline JSON response schemas and 2xx statuses other than 200/201 now get a type instead of `unknown`.
- `--no-zod` output no longer references schemas that do not exist, and no longer imports `zod`.
- Tags with punctuation, such as `Recordings (admin)`, produce valid file and class names.
- The generated request helper type-checks with `noUncheckedIndexedAccess`.
