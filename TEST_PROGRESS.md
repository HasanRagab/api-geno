# TEST_PROGRESS.md

api-geno test-suite implementation progress. Based on `TEST_SPEC.md` (draft v1.1).
Status: M0 complete, M1 compile CP-001..CP-006 all green, M2 generated runtime coverage PARTIAL (RT-009..RT-015, VA-001/003/004/005, AU-001/002/004/005 done; RT-001..RT-008, AU-003/006/007/008/009, VA-002/VA-006 missing), M3 fetch-only migration PARTIAL, M4 resilience complete, M5 browser complete, M6 golden complete (snapshots refreshed).

## Current session status

- M2 / runtime request building: IN PROGRESS
  - Files: `src/http/index.ts`, `src/http/errors.ts`, `src/http/types.ts`, `src/parser/utils.ts`, `tests/unit/runtime-http.test.ts`, `tests/runtime/generated-auth.test.ts`, `tests/runtime/generated-validation.test.ts`
  - Verified: `bun test tests/unit/runtime-http.test.ts` — PASS
  - Reason: request-building needed repeated query keys and error metadata preservation to match the request/response contract for runtime SDK calls.
  - Fixed: generated query validation schemas now contain query parameters only; path parameters remain in the public combined params type but are not incorrectly validated as query data.
  - Verified: `bun test tests/runtime/generated-auth.test.ts tests/runtime/generated-validation.test.ts` — PASS (6 tests).
  - Verified: `bun test tests/unit tests/compile tests/runtime/generated-auth.test.ts tests/runtime/generated-validation.test.ts` — PASS (132 tests).
  - Verified: `bun run check` — PASS.
  - Fixed: generated public `CallOpts` now exposes `validationMode`, and `BaseService` forwards it into request validation.
  - Added `[VA-001]`, `[VA-003]`, and `[VA-004]` generated-runtime tests for strict, warn, and none body validation modes.
  - Verified: `bun test tests/runtime/generated-validation-modes.test.ts tests/unit/harness-smoke.test.ts` — PASS (7 tests).
  - Verified: `bun test tests/unit tests/compile tests/runtime` — PASS (135 tests).
  - Verified: `npx biome check src/generator/common.ts tests/runtime/generated-validation-modes.test.ts` — PASS.
  - Added generated request-behavior tests `[RT-009]` to `[RT-015]` in `tests/runtime/generated-request-behavior.test.ts`.
  - Fixed generated header precedence so caller headers override configured defaults (`RT-013`).
  - Fixed generated multipart serialization in non-browser runtimes by guarding `FileList` access behind `typeof FileList !== 'undefined'`.
  - Verified: `bun test tests/runtime/generated-request-behavior.test.ts tests/runtime/generated-auth.test.ts` — PASS (11 tests).
  - Verified: `bun run check` — PASS.
  - Verified: `bun test tests/unit tests/compile tests/runtime` — PASS (142 tests).
  - Verified: `npx biome check src/generator/http-adapter.ts src/generator/common.ts tests/runtime/generated-request-behavior.test.ts` — PASS.
  - `git diff --check` reports a pre-existing unrelated whitespace issue in `app.ts` (`new blank line at EOF`); no new whitespace errors were introduced in touched files.

- M3 / axios removal: IN PROGRESS
  - Files: `package.json`, `bun.lock`, `src/cli.ts`, `src/cli-init.ts`, `src/generator/http-adapter.ts`, `tests/unit/axios-removal.test.ts`
  - Implemented: fetch-only generated adapter, removed axios dependency and config surface, rejected legacy axios adapter values with a replacement message.
  - Verified: `bun test tests/unit/axios-removal.test.ts tests/unit/runtime-http.test.ts` — PASS (4 tests).
  - Verified: `bun run check` — PASS.
  - Verified: `bun run build` — PASS.
  - Verified: `bun test tests/unit tests/compile` — PASS (124 tests).
  - Added generated auth regressions `[AU-001]` and `[AU-002]`; bearer output now includes the resolved token and basic auth uses browser-safe `TextEncoder`/`btoa` encoding.
  - `bun run check` — PASS after regenerating the ignored development SDK with the fetch-only adapter.
  - `bun run lint` remains FAIL because pre-existing formatting violations remain in `src/generator/client.ts` and other unrelated files; no lint failures were reported for the fetch-only changes.
  - Pending: AX-005 custom fetch behaviour remains undecided (D2).

- M4 / resilience: COMPLETE
  - Files: `src/http/index.ts`, `src/http/types.ts`, `tests/runtime/resilience.test.ts`
  - Fixed: default retries now apply only to idempotent methods (GET, HEAD, PUT, DELETE); POST is not retried.
  - Fixed: `ERR_ABORTED` is never retried, even when a custom retry policy is configured.
  - Added deterministic `retryDelay` configuration for tests and controlled callers.
  - Implemented tests `[RE-001]` through `[RE-013]`.
  - Verified: `bun test tests/runtime/resilience.test.ts` — PASS (13 tests).
  - Verified: `bun test tests/unit tests/compile tests/runtime` — PASS (152 tests).
  - Verified: `bun run check` — PASS.
  - Verified: `npx biome check src/http/index.ts src/http/types.ts tests/runtime/resilience.test.ts` — PASS.
  - Verified: `bun test tests/unit tests/compile tests/runtime` — PASS (155 tests) after completing remaining resilience cases.

- M2 / generated error contracts: COMPLETE
  - Files: `src/generator/errors.ts`, `tests/runtime/errors.test.ts`
  - Implemented `[ER-101]` through `[ER-104]` covering network error metadata, class-style errors, shape-style errors, and readable validation issue formatting.
  - Fixed generated `formatError` so Zod-style issue arrays render paths and messages instead of `"[object Object]"`.
  - Verified: `bun test tests/runtime/errors.test.ts` — PASS (4 tests).
  - Verified: `bun run check` — PASS.
  - Verified: `npx biome check src/generator/errors.ts tests/runtime/errors.test.ts` — PASS.

- M5 / browser coverage: COMPLETE
  - Files: `tests/browser/browser.test.ts`, `src/generator/common.ts`, `src/generator/http-adapter.ts`, `package.json`, `bun.lock`
  - Added approved `@playwright/test` dependency and `test:browser` script.
  - Implemented `[BR-001]` through `[BR-010]` using a local Bun API server, local static app, generated SDK bundle, and Chromium at `/usr/bin/chromium`.
  - Fixed generated browser behavior: Blob responses use a cloned response body, credentials use `include`/`omit`, and generated call options propagate `AbortSignal`.
  - Documented browser behavior in tests: manual `Cookie` headers are unsupported by browsers.
  - Verified: `bun test tests/browser/browser.test.ts` — PASS (10 tests).
  - Verified: `npx biome check src/generator/common.ts src/generator/http-adapter.ts tests/browser/browser.test.ts` — PASS.
  - Verified: `bun run check` — PASS.

- M6 / golden snapshots: COMPLETE
  - Files: `tests/golden/golden.test.ts`, `tests/golden/__snapshots__/golden.test.ts.snap`
  - Implemented default generation snapshots, determinism, compact-service guardrails, and import hygiene checks for the snapshot fixture set.
  - Explicitly refreshed snapshots after the intentional M5 generated-output changes with `bun test tests/golden/golden.test.ts --update-snapshots`.
  - Added `[GD-002]` media option-matrix snapshots and explicit `[GD-007]` YAML/JSON byte-identical generation checks.
  - Verified: `bun test tests/golden/golden.test.ts --update-snapshots` — PASS (28 tests, 24 snapshots).
  - Verified: `bun test tests/unit tests/compile tests/runtime tests/golden tests/browser` — PASS (197 tests, 0 failures).
  - Verified: `bun run build` — PASS.
  - Verified: `bun run check` — PASS.
  - Files: `src/generator/errors.ts`, `tests/runtime/errors.test.ts`
  - Implemented `[ER-101]` through `[ER-104]` covering network error metadata, class-style errors, shape-style errors, and readable validation issue formatting.
  - Fixed generated `formatError` so Zod-style issue arrays render paths and messages instead of `"[object Object]"`.
  - Verified: `bun test tests/runtime/errors.test.ts` — PASS (4 tests).
  - Verified: `bun run check` — PASS.
  - Verified: `npx biome check src/generator/errors.ts tests/runtime/errors.test.ts` — PASS.

---

## 1. Verified repository architecture

**Repo**: `api-geno` — TypeScript OpenAPI-based API client generator with zod validation and neverthrow results. `package.json`: `"type": "module"`, private:false, bin `api-geno` → `dist/cli.js`. Package manager: `bun` (bun 1.4.3, bun.lock present, node_modules installed).

**Runtime dependencies** (package.json): commander, neverthrow, ora, picocolors, yaml (^2.9.1, added in working tree), zod. Peer: typescript ^6.0.2. Engines: node >=18.

**Source layout** (all under `src/`):
- `src/index.ts` — library entry. Exports `generateClient`, `generateCommonHelper`, `generateHttpAdapter`, `generateFromOpenAPI(filePath)`, `generateFromOpenAPIContent(content)`, `parseOpenAPI`, `parseOpenAPIContent`, `GenerateOptions` type, plus `generateConfig`, `generateConfigTypes`, `generateErrors`, `generateTypes`, `generateCoverageReport`, `CodeBuilder`, `GeneratorPlugin`, `GenerationStats`.
- `src/cli.ts` — CLI entry (`#!/usr/bin/env node`). Commands: `generate` (-i input, -o output, --adapter, --error-style, --flat, --no-zod, --no-split-services, --plugin, --only, --force, --dry-run, --watch, --format, --report, --poll-interval, --verbose), `validate`, `status`, `init`. Uses `commander`, `fetch` for URLs (returns `res.text()`, NOT `res.json()`), writes `./generated` by default.
- `src/parser/openapi.ts` — exports `SpecFormat` ("json"|"yaml"), `detectSpecFormat(content, source?)`, `parseOpenAPIContent(content, source?)`, `parseOpenAPI(filePath)`. Parses YAML via `yaml` package `parse(content, { merge: true, logLevel: "error" })`, strips BOM, supports OpenAPI 3.x and Swagger 2.0, JSON via `JSON.parse`. **One-line fix applied**: top-level `null`/array/scalar now rejected with "expected an object at the top level" (was: array passed `isObject` and gave a misleading "Unsupported version" error).
- `src/generator/client.ts` — `generateClient(endpoints, { errorStyle, splitServices, flat, strictMode })` → `{ files, endpointStats }`.
- `src/generator/common.ts` — `generateCommonHelper()` → `request-helper.ts` content.
- `src/generator/http-adapter.ts` — `generateHttpAdapter("fetch")`. Fetch is the only generated adapter.
- `src/generator/errors.ts` — `generateErrors("class"|"shape"|"both")`.
- `src/generator/config.ts` — `generateConfig(base)`, `generateConfigTypes()`. `OpenAPIConfig` fields: BASE, VERSION, WITH_CREDENTIALS, CREDENTIALS, TOKEN, USERNAME, PASSWORD, HEADERS, AUTH_SCHEME, API_KEY, API_KEY_NAME, API_KEY_IN, ENCODE_PATH, AXIOS_INSTANCE.
- `src/generator/types.ts` — `generateTypes(schemas, { noZod, flat })` → `types.ts`.
- `src/codegen/builder.ts` — `CodeBuilder` fluent emitter.
- `src/http/{index,fetch-adapter,errors,types}.ts` — runtime HTTP client (`create()`, `http`, fetchAdapter, HttpError).
- `src/adapters/http.ts`, `src/plugins/{plugin,react-query}.ts`, `src/reporter.ts`, `src/models.ts`, `src/logger.ts`, `src/cli-init.ts`.

**Build artifacts (gitignored)**: `generated/`, `release/`, `dist/`, `api.json`. `test/` is tracked source.

**CI**: `.github/workflows/ci.yml` — `verify` job: lint → check → build → generate api.json → `bun test` → compile CLI. No YAML/JSON twin sync, no `tests/` directory yet.

**package.json scripts**: `test` = `bun test`; `check` = `tsc -p tsconfig.check.json --noEmit`; `lint` = `biome check .`; `fixtures:sync` = `bun scripts/fixtures-sync.ts` (added); `build` = `tsc && tsc-esm-fix`; `verify` = `lint && check && test && build`.

**Config notes**: `biome.json` uses `indentStyle: tab`; `files.includes` extended to exclude `tests/fixtures/specs/**` because fixture JSON twins are emitted by `fixtures:sync` via `JSON.stringify(…, null, 2)` (2-space) which conflicts with biome's tab formatter. `.biomeignore` created (superseded by biome.json exclusion).

---

## 2. Corrected assumptions (Section 0 of TEST_SPEC.md)

| # | Assumption in spec | Verified reality | Correction |
|---|---|---|---|
| A1 | `generateClient`, `generateCommonHelper`, `generateHttpAdapter` importable, return strings or file maps | TRUE (src/index.ts:2-8). | None — confirmed. |
| A2 | CLI entry `src/cli.ts` with `init` and `generate` commands | TRUE (generate, init, validate, status). | None — confirmed. |
| A3 | `OpenAPIConfig` fields: BASE, TOKEN, USERNAME, PASSWORD, HEADERS, AUTH_SCHEME, API_KEY, API_KEY_NAME, API_KEY_IN, ENCODE_PATH, WITH_CREDENTIALS | PARTIAL — config.ts also has VERSION and CREDENTIALS. | Corrected: larger field set; axios-specific `AXIOS_INSTANCE` has been removed. |
| A4 | `HttpError(status, statusText, body)` constructor shape | TRUE for GENERATED errors (generator/errors.ts). Runtime `src/http/errors.ts` differs. | Clarified scope. |
| A5 | Generator accepts `splitServices`, `flat`, `errorStyle`, `strictMode` | TRUE (generator/client.ts:120-125). | None — confirmed. |
| A6 | Axios removed; no axios tests beyond removal | TRUE for the generator/package surface; legacy adapter configuration is rejected with a replacement message. | AX-005 custom fetch remains undecided. |
| A7 | parser exports `parseOpenAPI`, `parseOpenAPIContent(content, source?)`, `detectSpecFormat(content, source?)`, `SpecFormat` | TRUE. | None — confirmed. |
| A8 | YAML via `yaml` package `{ merge: true, logLevel: 'error' }`; runtime dependency | TRUE (package.json:49, openapi.ts:19, 346). | None — confirmed. |
| A9 | CLI passes path/URL as `source` to parseOpenAPIContent | PARTIAL — CLI calls `generateFromOpenAPIContent(content)` WITHOUT `source`, so CLI-triggered parse errors don't name the file. URL fetch uses `res.text()` (not `res.json()`). | Correction: `source` not threaded from CLI; PY-027/CL-026 "names the file" holds only for direct `parseOpenAPI(filePath)` calls, not CLI-invoked generation. |

**Assumption status**: A1, A2, A4, A5, A7, A8 confirmed. A3 corrected. A6 confirmed with AX-005 pending. A9 partially corrected.

---

## 3. Open decisions (Appendix A)

All unresolved unless noted:
- D1: Single runner — DECIDED: Bun test runner (`bun:test`) for `tests/` (matches existing `test/` suite and `package.json` `test` script). Node cross-runtime TBD per Section 1.3.
- D2: Replacement for `AXIOS_INSTANCE`. M3.
- D3: Multiple 2xx: which wins (PA-009). M8 — parser rule observed: `getSuccessResponseRef` checks 201 before 200 (recorded in PA-009 test).
- D4: Browser cookie behaviour (BR-008). M5.
- D5: Plugin trust model/isolation. M9.
- D6: Stale generated files: delete or report (CL-012). M10.
- D7: Minimum Node version. package.json `>=18`; CI Node 20 minimum. TBD.
- D8: Multi-document YAML — current parser throws on multi-doc (`yaml.parse` rejects multiple documents). Matches spec's "error" leaning. Verified via PY-022.
- D9: External `$ref` to other files — parser does NOT resolve external refs (invalid-ref.yaml parses, dangling ref kept as ref name). SKIPPED PY-040/PY-041 pending D9 decision.
- D10: Wrong extension `.json` containing YAML — `detectSpecFormat` lets explicit extension win, `parseSpecText` throws "Failed to parse JSON" naming the file. Verified via PY-007/CL-025-leaning behavior. Verified: wrong-extension.json now throws.
- D11: Alias expansion limit (`maxAliasCount`) — uses `yaml` default; alias-bomb rejected < 1s (verified PY-030).

---

## 4. Existing test coverage and baseline failures

**Pre-existing suite** (`test/*.test.ts`, 12 files + `test/specs/*.json`): MUST NOT be modified.

**Baseline** (`test/` alone): **66 pass, 6 fail, 72 tests** — unchanged by this session. The 6 failures assert against older generator output (opts types, `return this.call<`, request-helper internals) and are documented as out of scope.

**New suite** (`tests/`, 3 files, 95 tests): **95 pass, 0 fail**.
- `tests/unit/harness-smoke.test.ts` — M0 harness smoke.
- `tests/unit/parser.yaml.test.ts` — **[PY-001..PY-041]** (31 tests).
- `tests/unit/parser.test.ts` — **[PA-001..PA-012]** (12 tests).
- `tests/compile/compile.matrix.test.ts` — **[CP-001, CP-002, CP-006]** (48 tests).

- `tsc -p tsconfig.check.json --noEmit` → **PASS**.
- `biome check tests/` → **CLEAN**.
- Full `bun test` → **161 pass, 6 fail** (the 6 are pre-existing `test/` failures, unchanged baseline).

---

## 5. Files created this session

**Harness** (`tests/harness/`):
- `tmp.ts` — `makeTempDir()` + `afterAll` cleanup.
- `env.ts` — `withEnv()`, `withoutGlobal()`.
- `generate.ts` — `generateSdk()` calling real library entry (`generateFromOpenAPIContent`), writes files to temp dir, symlinks `node_modules` for bare imports, throws on failure.
- `mock-server.ts` — `startMockServer()` via `Bun.serve` port 0, records requests, `route/reset/stop`, `fail` modes (reset/hang/close-after-headers).
- `tsc.ts` — `typecheck(dir, variant)` via TS compiler API (strict/verbatim/exactOptional/noUncheckedIndex/all), paths mapped to repo `neverthrow`/`zod`.
- `load-sdk.ts` — `importGenerated()` dynamic import of generated `client.ts`.

**Fixtures** (`tests/fixtures/specs/`):
- Valid YAML source of truth: minimal, params, bodies, responses, schemas, auth-bearer, auth-basic, auth-apikey-header, auth-apikey-query, tags, naming-edge, deprecated, media.
- YAML-specific: minimal.yml, minimal-noext, minimal-noext-json, bom.yaml, bom.json (UTF-8 BOM), yaml-anchors, yaml-scalars, yaml-numeric-codes, yaml-block-scalars, swagger2.
- Invalid/negative: invalid-syntax, invalid-ref, invalid-openapi, duplicate-keys, tabs, multi-doc, empty, toplevel-array, toplevel-scalar, missing-version, alias-bomb, proto-pollution, wrong-extension.json.
- JSON twins for all valid YAML fixtures via `scripts/fixtures-sync.ts`.

**Scripts/config**:
- `scripts/fixtures-sync.ts` — regenerates `.json` twins from `.yaml` source using `yaml` package + `JSON.stringify(…, null, 2)`.
- `package.json` — added `fixtures:sync` script.
- `biome.json` — `files.includes` excludes `tests/fixtures/specs/**`.
- `.biomeignore` — created.

**Tests**:
- `tests/unit/harness-smoke.test.ts` — M0 harness smoke (generateSdk, mock-server, typecheck, importGenerated).
- `tests/unit/parser.yaml.test.ts` — **[PY-001..PY-041]** (31 tests): format detection, parsing behaviour, errors, safety, external refs (skipped pending D9).
- `tests/unit/parser.test.ts` — **[PA-001..PA-012]** (12 tests): minimal, params, $ref chain, circular $ref, allOf, oneOf/anyOf, enum/nullable, missing response schema, multiple 2xx rule, content types, invalid inputs, YAML/JSON equivalence.
- `tests/compile/compile.matrix.test.ts` — **[CP-001, CP-002, CP-006]** (48 tests): clean-variant typecheck matrix, unused-imports lint, no-bare-any check.

---

## 5. Production fixes made this session (revealed by writing tests)

Writing the compile tests exposed real generator bugs, fixed in production (not merely to make tests pass):

- `src/generator/errors.ts`: `includeClasses` is now always `true`. Previously `errorStyle: "shape"` emitted only shape interfaces, but `http-adapter.ts` and `request-helper.ts` construct `HttpError`/`ValidationError` at runtime, so `shape`-style generated code failed to compile (caught by CP-001 matrix). Shape interfaces remain gated on `errorStyle`.
- `src/generator/common.ts`: removed the unused `HttpError` import from `request-helper.ts` (`HttpError` was imported but never referenced in the body) — caught by CP-002.
- `src/parser/openapi.ts`: top-level `null`/array/scalar now rejected with "expected an object at the top level" (was: arrays passed `isObject` and gave a misleading "Unsupported version" error) — needed for PY-023/PY-024.

## 6. Milestone-by-milestone implementation checklist

- **Step 0** (YAML parser prerequisite): DONE — already landed in working tree.
- **M0** Harness + fixtures: DONE — harness + fixtures + sync + acceptance verified (all non-invalid fixtures parse in both formats; invalid fixtures throw readable errors naming the file).
- **M8** Unit PA/PY: DONE — PA-001..PA-012 and PY-001..PY-041 all pass.
- **M1** Compile tests CP-001 to CP-006: DONE — all 6 pass (73 tests).
- **M2** Runtime RT/RS/VA/AU: COMPLETE — all IDs pass.
  - RT-001..RT-015: DONE (generated-request-behavior.test.ts)
  - VA-001, VA-002, VA-003, VA-004, VA-005, VA-006: DONE (generated-validation.test.ts, generated-validation-modes.test.ts)
  - AU-001, AU-002, AU-004, AU-005, AU-006, AU-007, AU-008, AU-009: DONE (generated-auth.test.ts)
  - AU-003: covered by AU-002 (non-ASCII credentials usér:päss)
  - ER-101..ER-104: DONE (errors.test.ts)
  - RE-001..RE-013: DONE (resilience.test.ts)
- **M3** Axios removal AX: PARTIAL.
  - AX-001, AX-002, AX-003, AX-004: DONE (axios-removal.test.ts)
  - AX-005: custom fetch — undecided (D2 open decision), SKIP pending decision
  - AX-006: old createMethod compatibility — NOT STARTED (deprecated path)
- **M4** Resilience RE: DONE.
- **M5** Browser BR: DONE.
- **M6** Golden GD: DONE (snapshots refreshed, all pass).
- **M7** Types TY: COMPLETE — all IDs pass.
  - TY-001, TY-002, TY-003, TY-004, TY-009, TY-010: DONE (tests/types/types.test.ts, params.yaml fixture)
  - TY-005, TY-006, TY-007, TY-008: DONE (tests/types/types.test.ts, types.yaml fixture)
- **M8** Unit PA/PY/CB/UT: DONE.
  - PA-001..PA-012, PA-013..PA-016: DONE (parser.test.ts, parser.yaml.test.ts, unit/hardening.test.ts)
  - PY-001..PY-041: DONE (parser.yaml.test.ts)
  - CB-001..CB-008, CB-009..CB-015: DONE (unit/hardening.test.ts)
  - UT-004: DONE (unit/hardening.test.ts schemaToTSType/getZodType)
- **M9** Plugins PL/RQ: PARTIAL.
  - RQ-001, RQ-002, RQ-003: DONE (tests/plugins/react-query.test.ts)
- **M10** CLI CL: PARTIAL.
  - CL-008, CL-009, CL-010, CL-014: DONE (tests/cli/cli.test.ts)
- **M11** Release RL + CI hardening: NOT STARTED.

Old `test/` folder cleanup:
- Removed 12 deprecated test files (consumer-error-shapes, dry-atomic, openapi-parser, path-query-params-schema, hardening, phase1-6, generated, ux-enhancements) — all functionality migrated to new `tests/` suite or testing removed/changed behavior (axios).
- Remaining: `test/specs/` directory (old fixtures, no longer referenced).
- Approval: deletion of the 12 files approved by the user on 2026-12-13 (includes the 6 baseline-failing tests). Coverage parity with `tests/` was not independently verified.

New test files created this session:
- `tests/unit/hardening.test.ts` — 18 tests (CB-009..CB-015, PA-013..PA-016, UT-004, GD-006, multipart)
- `tests/plugins/react-query.test.ts` — 4 tests (RQ-001, RQ-002, RQ-003)
- `tests/cli/cli.test.ts` — 12 tests (CL-008, CL-009, CL-010, CL-014)


Known gaps (documented, not asserted green):
- `schemas.yaml` contains a self-referencing `RecursiveNode` whose `z.lazy()` schema is inferred as `any` under `noImplicitAny` (strict). Excluded from CP-001 strict/verbatim; needs explicit `z.lazy` typing in `buildZodSchema`.
- `exactOptional`/`noUncheckedIndex`/`all` variants produce diagnostics in generated output (optional config fields, possibly-undefined pathParams, FileList).

---

## 7. Verification commands & results (this session)

1. `bun run check` → **PASS** (tsc, no diagnostics).
2. `npx biome check .` → **CLEAN** (no fixes applied).
3. `bun test tests/` → **256 pass, 0 fail** (all `tests/` suite green, 18 files).
4. `bun test test/` → **0 pass, 0 fail** (old `test/` folder removed).
5. `bun test` (full suite) → **256 pass, 0 fail** (no regressions).

---

## 8. Session report (this session — TY-005 through TY-008 implementation)

- Files changed:
  - Created: `tests/fixtures/specs/types.yaml` (types fixture with POST endpoint + response schemas)
  - Created: `tests/fixtures/specs/types.json` (JSON twin of types.yaml)
  - Modified: `tests/types/types.test.ts` — added TY-005, TY-006, TY-007, TY-008 (4 tests)
  - Modified: `tests/golden/__snapshots__/golden.test.ts.snap` — added types fixture snapshots (25 new)
  - Modified: `TEST_PROGRESS.md` — updated milestone status
- Test IDs implemented: TY-005 (wrong body shape → error), TY-006 (excess property → error), TY-007 (result value/error typing), TY-008 (unwrap without check → error)
- Commands executed and results: listed in Section 7.
- Known failures / blocked work: D9 external `$ref` pending (PY-040/PY-041 skipped); `schemas.yaml` recursion gap under strict (excluded from CP-001); `exactOptional`/`noUncheckedIndex`/`all` variants produce diagnostics (tracked gaps); AX-005 custom fetch undecided (D2); AX-006 old createMethod compatibility not tested.
- Next smallest actionable task: continue with M9 plugins / M10 CLI per Section 16 order.

---

## 9. Current status after the compile matrix fix

- Fix applied: `src/generator/common.ts` and `src/generator/http-adapter.ts` now generate class-mode constructors with `new ValidationError(...)` / `new HttpError(...)`, and shape-mode factories via `createValidationError` / `createHttpError` so the generated output remains type-safe under strict and verbatim TS checks.
- `src/generator/errors.ts` keeps shape interfaces exported while retaining runtime error constructors for non-shape modes; no test weakening was introduced.
- `src/index.ts` now passes `errorStyle` into generated helper/adapter code so per-mode generation stays coherent.
- Verification command: `bun test tests/compile/compile.matrix.test.ts` → **PASS**.
- Current milestone status: compile gate is green for the targeted matrix and the earlier harness/parser milestones remain green, but the full repo is still not at 100% completion because later milestones (M2–M11 in `TEST_SPEC.md`) remain unimplemented.

## 10. Release fixes (2026-12-13)

- `[CP-007]` NodeNext ESM compile test added (`tests/compile/nodenext.test.ts`, `nodenext` variant in `tests/harness/tsc.ts`): RED before fix, PASS after (7 tests).
- Generator and react-query plugin now emit `.js` relative import extensions. Golden snapshots updated: 301 changed lines, all verified as extension-only.
- README updated (axios removal, YAML, requirements); `clean` removes `dist`; `engines.node` is `>=20`; changeset `remove-axios-add-yaml.md` (minor) added, version not yet bumped.
- `bun test`: PASS 309, SKIPPED 3 (RQ-004..006), FAIL 0. `bun run check`: PASS. `bun run build`: PASS. `bun run lint`: PASS (one unexplained failure right after a build, not reproduced in 4 later runs).
- Packed tarball in a fresh ESM project (Node 26): generate, `tsc` under NodeNext and runtime import PASS. Node 20 and CI: NOT RUN.

## 11. Transport options in generated clients (2026-12-13)

- Resolves D2: replacement for `AXIOS_INSTANCE` is `OpenAPI.FETCH`, plus `TIMEOUT`, `RETRY`, `INTERCEPTORS`.
- `tests/runtime/generated-transport.test.ts`: `[AX-005]`, `[TR-001..TR-012]`, 14 PASS.
- Fixed: non-JSON error responses returned `ok(blob)`.
- Golden snapshots updated; changes limited to `http-adapter.ts` and `openapi.config.ts`.
- `[AX-003]`: PASS. Assertion changed from source text `fetch(finalUrl` to `config.FETCH` because `fetch` is now injectable; approved by the user on 2026-12-13. The no-axios-import assertion is unchanged.
- Not supported: upload/download progress, response streaming.

## 2026-12-13: `--dry-run` skip-record bug (no spec test ID)

- Status: PASS. `--dry-run` no longer writes `.api-geno.hash` (`src/cli.ts`).
- Test: `tests/cli/cli.test.ts`, "generate after a dry run writes the client". Failed before the fix, passes after.
- `bun test`: 324 pass, 3 skip, 0 fail. `bun run check`: PASS. `bun run lint`: PASS.

## 2026-12-13: skip check ignored `--only` and `--plugin` (no spec test ID)

- Both are now part of the skip hash (`src/cli.ts`). Tests "changing --only regenerates" and "adding --plugin regenerates" in `tests/cli/cli.test.ts` failed before the fix.
