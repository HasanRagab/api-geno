---
"api-geno": patch
---

Fix skipped regeneration: `--dry-run` no longer records a skip hash, and changing `--only` or `--plugin` now regenerates the output. Existing output directories regenerate once after upgrading.
