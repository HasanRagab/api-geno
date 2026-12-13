# api-geno Test Suite: Implementation Spec

Status: draft v1.1 (adds YAML spec input support, see Appendix B for the changelog)
Audience: whoever implements the tests (you, a contributor, or an AI agent)
Goal: protect both the generator and the SDKs it produces, on Node, Bun and browsers.

---

## 0. How to read this spec

- Every test case has an **ID** (e.g. `RT-014`). Use the ID in the test title so failures trace back to this document.
- "MUST" means the milestone is not done without it. "SHOULD" means do it unless there is a reason not to.
- **Assumptions** (things not verified against the real code) are marked `ASSUMPTION`. Verify them in M0 and update this spec.

### Known assumptions

| # | Assumption | Verify by |
|---|---|---|
| A1 | `generateClient`, `generateCommonHelper`, `generateHttpAdapter` are importable and return strings or file maps | read `src/index.ts` exports |
| A2 | CLI entry is `src/cli.ts` with `init` and `generate` commands | run `bun src/cli.ts --help` |
| A3 | `OpenAPIConfig` fields: `BASE, TOKEN, USERNAME, PASSWORD, HEADERS, AUTH_SCHEME, API_KEY, API_KEY_NAME, API_KEY_IN, ENCODE_PATH, WITH_CREDENTIALS` | read generated `openapi.config.ts` |
| A4 | `HttpError(status, statusText, body)` constructor shape | read generated `errors.ts` |
| A5 | Generator accepts options `splitServices`, `flat`, `errorStyle`, `strictMode` | read `generateClient` signature |
| A6 | Axios will be removed (decision made), so no axios tests beyond the removal milestone | n/a |
| A7 | `src/parser/openapi.ts` exports `parseOpenAPI(filePath)`, `parseOpenAPIContent(content, source?)`, `detectSpecFormat(content, source?)` and the `SpecFormat` type | read the file after the YAML change lands |
| A8 | YAML is parsed with the `yaml` package (YAML 1.2) using `{ merge: true, logLevel: 'error' }`; `yaml` is a runtime `dependency`, not a devDependency | read `package.json` |
| A9 | `cli.ts` reads specs through `parseOpenAPI` / `parseOpenAPIContent` and passes the path or URL as `source`; URL fetching reads text, not `res.json()` | `grep -rn "res.json\|\.json" src/cli*.ts` |

---

## 1. Stack and conventions

| Concern | Decision |
|---|---|
| Runner | `bun test` (Node job runs the same files through `node --test` compatible shim or Vitest, see 1.3) |
| Language | TypeScript, strict |
| Mock HTTP | `Bun.serve` on port 0 (random free port) |
| Browser tests | Playwright, headless Chromium (Firefox and WebKit as optional jobs) |
| Type-level tests | `tsc` invoked programmatically + `@ts-expect-error` fixtures |
| Snapshots | `bun test` snapshots under `tests/golden/__snapshots__` |
| Mutation testing | Stryker, scheduled only |
| Spec input formats | JSON and YAML (`.json`, `.yaml`, `.yml`, or sniffed), YAML via the `yaml` package |

### 1.1 Folder layout

```
tests/
├── harness/
│   ├── generate.ts          # generateSdk()
│   ├── mock-server.ts       # startMockServer()
│   ├── tsc.ts               # typecheck()
│   ├── load-sdk.ts          # importGenerated()
│   ├── env.ts               # withEnv(), withoutGlobal()
│   └── tmp.ts               # makeTempDir(), cleanup hooks
├── fixtures/
│   ├── specs/               # *.yaml / *.json OpenAPI documents
│   └── expected/            # expected Endpoint[] models (JSON)
├── unit/
├── golden/
├── compile/
├── runtime/
├── types/
├── browser/
├── plugins/
├── cli/
└── release/
```

### 1.2 Naming

- File: `<area>.<topic>.test.ts`
- Test title: `"[RT-014] retries GET on 503 up to RETRIES times"`
- Fixtures: `kebab-case.yaml`, one concern per fixture.

### 1.3 Scripts (package.json)

```
test:unit       bun test tests/unit
test:golden     bun test tests/golden
test:compile    bun test tests/compile
test:runtime    bun test tests/runtime
test:types      bun test tests/types
test:browser    playwright test tests/browser
test:plugins    bun test tests/plugins
test:cli        bun test tests/cli
test:release    bun test tests/release
test            run all except browser and release
test:all        everything
```

Node coverage: run `tests/runtime` and `tests/compile` under Node through a thin loader (`tsx` plus `node:test`), or via Vitest if you prefer one runner for both. Decide in M0, and record the decision here.

---

## 2. Shared harness (build in M0)

These are specs for the helper APIs. Every later test depends on them, so keep them small and stable.

### 2.1 `generateSdk`

```ts
interface GenerateOptions {
  spec: string;                       // fixture name or inline spec object
  splitServices?: boolean;
  flat?: boolean;
  errorStyle?: 'class' | 'shape' | 'both';
  strictMode?: boolean;
  plugins?: unknown[];
}
interface GeneratedSdk {
  dir: string;                        // absolute temp dir
  files: Record<string, string>;      // relative path -> content
  stats: unknown;                     // reporter output
  read(path: string): string;
}
function generateSdk(opts: GenerateOptions): Promise<GeneratedSdk>;
```

Rules:
- Writes into a unique temp dir, registered for cleanup in `afterAll`.
- Runs the same code path as the CLI (call the library entry, not a re-implementation).
- Throws with the full generator error if generation fails, unless `expectFailure: true`.

### 2.2 `startMockServer`

```ts
interface MockRoute {
  method: string;
  path: string | RegExp;
  respond: (req: RecordedRequest) => MockResponse | Promise<MockResponse>;
}
interface MockResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown | Uint8Array | string;
  delayMs?: number;
  fail?: 'reset' | 'hang' | 'close-after-headers';
}
interface MockServer {
  url: string;
  requests: RecordedRequest[];        // every request received, in order
  route(r: MockRoute): void;
  reset(): void;
  stop(): Promise<void>;
}
```

Rules:
- Records method, URL, headers (lowercased), raw body bytes, parsed JSON when applicable.
- `fail` modes simulate network faults, so retry and timeout tests need no real outages.
- Always started on port 0.

### 2.3 `typecheck`

```ts
function typecheck(dir: string, variant?: TsVariant): Promise<{ ok: boolean; diagnostics: string[] }>;
type TsVariant = 'strict' | 'verbatim' | 'exactOptional' | 'noUncheckedIndex' | 'all';
```

- Uses the TypeScript compiler API, not a shell call, so diagnostics are structured.
- Output type declarations for `neverthrow` and `zod` must resolve (install them as devDependencies).

### 2.4 `importGenerated`

Dynamic-imports the generated `client.ts` from a temp dir and returns `{ ApiClient, services, config helpers }`. Used by runtime tests. Must work on both Bun and Node.

### 2.5 `withEnv` and `withoutGlobal`

Temporarily delete or replace globals (`Buffer`, `btoa`, `FormData`, `AbortSignal.timeout`) to simulate browsers and older runtimes. Restore in `finally`.

### 2.6 Fake time

Use the runner's fake timers for retry/backoff/timeouts. Any test that actually sleeps more than 50 ms is a defect in the test.

---

## 3. Fixture catalogue (M0)

Each fixture has a file in `tests/fixtures/specs/` and, where relevant, an expected model in `tests/fixtures/expected/`.

| File | Purpose | Must contain |
|---|---|---|
| `minimal.yaml` | smoke | one `GET /ping`, 200 JSON |
| `params.yaml` | params | path only, query only, path+query, optional vs required, array query, enum query |
| `bodies.yaml` | bodies | JSON, form-urlencoded, multipart (file + fields + array), no body on POST |
| `responses.yaml` | responses | JSON, text, binary (`application/pdf`), 204, multiple 2xx, error schemas |
| `schemas.yaml` | schema mapping | `$ref` chain, `allOf`, `oneOf`, `anyOf`, enums, nullable, nested arrays, recursive type, `additionalProperties` |
| `auth-bearer.yaml` | auth | bearer security scheme |
| `auth-basic.yaml` | auth | basic scheme |
| `auth-apikey-header.yaml` | auth | apiKey in header |
| `auth-apikey-query.yaml` | auth | apiKey in query |
| `tags.yaml` | service naming | multiple tags, no tags, tags with `/`, `-`, `_`, spaces, unicode |
| `naming-edge.yaml` | method naming | duplicate operationIds, missing operationId, reserved words (`delete`, `class`, `new`), very long paths |
| `deprecated.yaml` | doc comments | deprecated endpoint, long description with newlines |
| `media.yaml` | real world | trimmed copy of your media service spec |
| `assignments.yaml` | real world | trimmed copy of your assignments spec |
| `large.yaml` | stress | public large spec, 500+ operations |
| `invalid-syntax.yaml` | negative | broken YAML |
| `invalid-ref.yaml` | negative | dangling `$ref` |
| `invalid-openapi.yaml` | negative | valid YAML but not OpenAPI |

### 3.1 Format twins

Every valid fixture above exists in **both** formats: `<name>.yaml` is the source of truth and `<name>.json` is generated from it by `bun run fixtures:sync` (convert with the same `yaml` package, then `JSON.stringify(…, null, 2)`). A CI step runs the sync and fails if it produces a diff, so the twins can never drift apart.

### 3.2 YAML-specific fixtures

| File | Purpose | Must contain |
|---|---|---|
| `minimal.yml` | extension | same content as `minimal.yaml`, `.yml` extension |
| `minimal-noext` | sniffing | YAML content, **no extension** |
| `minimal-noext-json` | sniffing | JSON content, **no extension** |
| `bom.json` | BOM | `minimal` spec saved with a UTF-8 BOM |
| `bom.yaml` | BOM | same, YAML |
| `yaml-anchors.yaml` | anchors | `&anchor`, `*alias`, and `<<:` merge keys reused across operations and schemas |
| `yaml-scalars.yaml` | YAML 1.2 | enum values `yes`, `no`, `on`, `off`, `y`, `n`; unquoted dates (`2024-01-01`) in `default` and `example`; unquoted numeric-looking strings |
| `yaml-numeric-codes.yaml` | response codes | unquoted `200:`, `201:`, `404:` keys |
| `yaml-block-scalars.yaml` | descriptions | multi-line `description` using `|` and `>` |
| `swagger2.yaml` | v2 in YAML | a Swagger 2.0 document (`swagger: "2.0"`) |
| `duplicate-keys.yaml` | negative | the same key twice in one mapping |
| `tabs.yaml` | negative | tab indentation |
| `multi-doc.yaml` | negative | two documents separated by `---` |
| `empty.yaml` | negative | zero bytes |
| `toplevel-array.yaml` | negative | top level is a list |
| `toplevel-scalar.yaml` | negative | top level is a string |
| `missing-version.yaml` | negative | valid mapping, no `openapi` or `swagger` key |
| `alias-bomb.yaml` | security | nested aliases that would expand exponentially ("billion laughs") |
| `proto-pollution.yaml` | security | contains a `__proto__` key and a `constructor` key |
| `wrong-extension.json` | negative | YAML content saved as `.json` |

Acceptance for M0: every non-invalid fixture parses **in both formats**, and every `invalid-*` and negative YAML fixture produces a readable error that names the file.

---

## 4. Unit tests (M8)

### 4.1 Parser: `tests/unit/parser.*.test.ts`

| ID | Case | Assertion |
|---|---|---|
| PA-001 | minimal spec | one endpoint, correct method, path, response ref |
| PA-002 | path + query params | `parameters` has correct `in`, `required`, schema |
| PA-003 | `$ref` chain (3 deep) | resolved to final schema |
| PA-004 | circular `$ref` | does not loop forever, produces named recursive type |
| PA-005 | `allOf` merge | merged properties, required list unioned |
| PA-006 | `oneOf` / `anyOf` | union type in model |
| PA-007 | enum, nullable | literal union, `| null` |
| PA-008 | missing response schema | `responseRef` undefined, warning recorded |
| PA-009 | multiple 2xx | picks documented rule (record the rule here once decided) |
| PA-010 | content types | JSON, form, multipart each set `contentType` |
| PA-011 | invalid inputs (3 fixtures) | throws error naming file and problem; never a raw stack trace |
| PA-012 | YAML and JSON equivalence | for **every** valid fixture, parsing `<name>.yaml` and `<name>.json` gives deeply equal `OpenAPIModel` (see also PY-008) |

### 4.1a YAML input: `tests/unit/parser.yaml.test.ts`

Covers `detectSpecFormat`, `parseOpenAPIContent(content, source?)` and `parseOpenAPI(filePath)`.

**Format detection**

| ID | Case | Assertion |
|---|---|---|
| PY-001 | `.yaml` extension | parsed as YAML |
| PY-002 | `.yml` extension | parsed as YAML |
| PY-003 | uppercase `.YAML` / `.YML` / `.JSON` | extension match is case-insensitive |
| PY-004 | no extension, YAML content | sniffed as YAML |
| PY-005 | no extension, JSON content (`{` first, also after leading whitespace/newlines) | sniffed as JSON |
| PY-006 | URL source with query or fragment (`…/openapi.yaml?token=1#x`) | extension read from the path only, parsed as YAML |
| PY-007 | `.json` extension but YAML content | explicit extension wins, error says "Failed to parse JSON" and names the file (guards against silent wrong guesses) |
| PY-008 | **format equivalence** | for every valid fixture, `.yaml` and `.json` twins give deeply equal models |
| PY-009 | `detectSpecFormat` table | all rows above as a pure-function table test, no I/O |

**Parsing behaviour**

| ID | Case | Assertion |
|---|---|---|
| PY-010 | UTF-8 BOM (JSON and YAML) | parses; BOM stripped |
| PY-011 | anchors, aliases, `<<:` merge keys | resolved to the expanded values in the model |
| PY-012 | unquoted numeric response codes (`200:`) | `responseRef` found; endpoint `responses` keys are strings |
| PY-013 | YAML 1.2 scalars: `yes`, `no`, `on`, `off`, `y`, `n` in enums | remain strings, never booleans |
| PY-014 | unquoted dates in `default` / `example` | remain strings, never `Date` objects |
| PY-015 | block scalars (`|` and `>`) in descriptions | newlines preserved for `|`, folded for `>`; doc comments render correctly |
| PY-016 | Swagger 2.0 in YAML | goes through the v2 path, same model as the JSON twin |
| PY-017 | `servers` / `host+basePath` base URL | same `base` as JSON twin |

**Errors**

| ID | Case | Assertion |
|---|---|---|
| PY-020 | duplicate keys | error, message names the key and includes line/column |
| PY-021 | tab indentation | error with line/column, message names the file |
| PY-022 | multi-document file | error (see D8), never silently uses the first document |
| PY-023 | empty file | error "expected an object at the top level" |
| PY-024 | top-level array and top-level scalar | same error as PY-023 |
| PY-025 | missing `openapi` / `swagger` key | error says `(missing)` and lists supported versions |
| PY-026 | unsupported version (`openapi: 4.0.0`, `swagger: "1.2"`) | error names the version found |
| PY-027 | `parseOpenAPI(filePath)` | passes the path as `source`, so every error above mentions the file |
| PY-028 | invalid JSON | message unchanged in meaning from before the YAML change (no regression for JSON users) |

**Safety**

| ID | Case | Assertion |
|---|---|---|
| PY-030 | alias bomb (`alias-bomb.yaml`) | rejected in under 1 second, no memory blow-up |
| PY-031 | `__proto__` and `constructor` keys | `Object.prototype` is not polluted after parsing (assert on a fresh object) |
| PY-032 | very large YAML (`large.yaml`) | parses within the time budget used for CL-015 |

**External refs** (depends on D9)

| ID | Case | Assertion |
|---|---|---|
| PY-040 | `$ref: ./other.yaml#/components/schemas/X` | resolved, or a clear "external refs are not supported" error, whichever D9 decides; test is `SKIPPED: D9` until decided |
| PY-041 | `$ref` from a JSON spec into a YAML file and the reverse | same behaviour as PY-040 |

### 4.2 Generator utils: `tests/unit/utils.*.test.ts`

| ID | Case | Assertion |
|---|---|---|
| UT-001 | `getServiceName` table | `["media"]` gives `MediaService`, `["user-profile"]` gives `UserProfileService`, `["a/b"]` gives `ABService`, `[]` gives `ApiService`, unicode does not produce invalid identifiers |
| UT-002 | `safeMethodName` collisions | second `getUser` becomes unique, deterministic suffix |
| UT-003 | `safeMethodName` reserved words | never emits a reserved word |
| UT-004 | `schemaToTSType` table | every primitive, array, object, enum, nullable, `$ref` |
| UT-005 | determinism | same input twice gives identical names |

### 4.3 `CodeBuilder`: `tests/unit/builder.*.test.ts`

| ID | Case | Assertion |
|---|---|---|
| CB-001 | indent / dedent | exact whitespace |
| CB-002 | `blank` | no trailing spaces on blank lines |
| CB-003 | `import` vs `importType` | emits `import type` only when requested, merges same-module imports |
| CB-004 | `function`, `method`, `classBlock` | correct signatures, braces, `async`, generics, `extends` |
| CB-005 | `if`, `ifChain`, `forOf`, `tryCatch` | control flow shapes, `else` chains |
| CB-006 | `docComment` | multi-line wrapping, empty lines, `@deprecated` |
| CB-007 | `object` | nested object formatting |
| CB-008 | output parses | for every builder test, the string passes `ts.createSourceFile` with zero syntax diagnostics |

### 4.4 Misc units

| ID | Target | Assertion |
|---|---|---|
| ER-001 | `HttpError` | status, statusText, body preserved; `instanceof` works |
| ER-002 | `formatError` | Zod errors, plain errors, unknown values |
| CF-001 | config merge | defaults, overrides, invalid values rejected |
| RP-001 | reporter | counts, warnings (`no responseRef`, `no body schema`) |

Exit criterion: 90% line coverage on `src/parser`, `src/generator`, `src/codegen`.

---

## 5. Compile tests (M1)

File: `tests/compile/compile.matrix.test.ts`

Parameterised over **fixture × options × tsconfig variant**.

| Dimension | Values |
|---|---|
| fixture | every valid fixture |
| splitServices | true, false |
| flat | true, false |
| errorStyle | class, shape, both |
| strictMode | true, false |
| tsconfig variant | strict, verbatim, exactOptional, noUncheckedIndex |

Trim the full cross product: run **all fixtures** with default options × all tsconfig variants, and **three fixtures** (`minimal`, `params`, `media`) across the full option matrix.

| ID | Assertion |
|---|---|
| CP-001 | `typecheck()` returns zero diagnostics |
| CP-002 | no unused imports in any generated file (lint step, Biome rule `noUnusedImports`) |
| CP-003 | every identifier used by a service is imported (guards `this.call is not a function`-style gaps) |
| CP-004 | every method called on `this` inside a service exists on `BaseService` (parse with the TS API and cross-check) |
| CP-005 | `errorStyle: 'shape'` output references only exported error names |
| CP-006 | generated code has no `any` unless allowlisted |

`CP-004` is the direct regression test for the bug that reached you at runtime.

---

## 6. Runtime tests (M2, M4)

Setup per file: `generateSdk` once in `beforeAll`, start a mock server, build an `ApiClient` with `BASE = server.url`.

### 6.1 Request building: `runtime.request.test.ts`

| ID | Case | Assertion on recorded request |
|---|---|---|
| RT-001 | GET no params | path exact, no body, no content-type |
| RT-002 | path param | `/rooms/abc` |
| RT-003 | path param needing encoding (space, `/`, `?`, unicode) | percent-encoded, one path segment |
| RT-004 | missing path param | returns `err(ValidationError)`, **no request sent** |
| RT-005 | query params | `?a=1&b=x` |
| RT-006 | query undefined and null | omitted |
| RT-007 | query array | repeated keys `?t=a&t=b`, never `a,b` |
| RT-008 | path + query together | path substituted, remainder in query string |
| RT-009 | JSON body | `Content-Type: application/json`, body parses to input |
| RT-010 | form-urlencoded body | correct encoding, header set |
| RT-011 | multipart body | boundary header present, **no manual Content-Type**, fields and file received |
| RT-012 | multipart with array and Blob values | each part present |
| RT-013 | custom headers | merged, caller wins over defaults |
| RT-014 | cookies (Node) | `Cookie: a=1; b=2` |
| RT-015 | empty headers/cookies objects | not sent |

### 6.2 Responses: `runtime.response.test.ts`

| ID | Case | Assertion |
|---|---|---|
| RS-001 | JSON 200 | `ok(parsed)` |
| RS-002 | text 200 | `ok(string)` |
| RS-003 | 204 empty | `ok(undefined)` |
| RS-004 | binary 200 (`application/pdf`) | `ok(Blob)` with correct bytes, **no "body already used" error** |
| RS-005 | malformed JSON on 200 | `err(HttpError)` with parse message |
| RS-006 | malformed JSON on 500 | `err(HttpError(500))`, body is raw text |
| RS-007 | 400 with JSON error body | `err(HttpError)` with status, statusText, parsed body |
| RS-008 | 401, 403, 404, 409, 422, 500 | status preserved for each |
| RS-009 | very large body (10 MB) | completes, memory sane |

### 6.3 Validation: `runtime.validation.test.ts`

| ID | Case | Assertion |
|---|---|---|
| VA-001 | strict, invalid body | `err(ValidationError)`, no request sent |
| VA-002 | strict, invalid query | `err(ValidationError)`, no request sent |
| VA-003 | warn mode, invalid body | request **is** sent, warning logged |
| VA-004 | none mode | schema never invoked |
| VA-005 | path + query endpoint | **query** validated against query schema; path params not run through it |
| VA-006 | valid input | request sent unchanged |

### 6.4 Auth: `runtime.auth.test.ts`

| ID | Case | Assertion |
|---|---|---|
| AU-001 | bearer | `Authorization: Bearer <t>` |
| AU-002 | basic, ASCII | correct base64 |
| AU-003 | basic, non-ASCII credentials | correct UTF-8 base64 |
| AU-004 | apiKey header | custom header name set |
| AU-005 | apiKey query | appended with `?` or `&` correctly, value encoded |
| AU-006 | token getter (async function) | resolved per request |
| AU-007 | token changes between calls | second request uses new token |
| AU-008 | `HEADERS` as function values | resolved |
| AU-009 | `updateConfig` at runtime | takes effect on next call |

### 6.5 Resilience: `runtime.resilience.test.ts` (M4, fake timers)

| ID | Case | Assertion |
|---|---|---|
| RE-001 | timeout elapses | `err(HttpError(0, /timed out/))`, request aborted server-side |
| RE-002 | response before timeout | success, timer cleared (no leaked handles) |
| RE-003 | GET retried on 503 | attempts = RETRIES + 1 |
| RE-004 | retry on network reset | retried |
| RE-005 | **POST never retried** | exactly one request even on 503 |
| RE-006 | PUT/DELETE retried | idempotent methods retry |
| RE-007 | 4xx (not 429) | never retried |
| RE-008 | 429 retried | yes |
| RE-009 | backoff bounds | delay between attempts never exceeds cap (5 s) and never below half base |
| RE-010 | retries exhausted | final error returned, status of last attempt |
| RE-011 | caller aborts mid-request | `err`, **no retry** |
| RE-012 | caller aborts during backoff wait | stops promptly, no further request |
| RE-013 | timeout + caller signal together | whichever fires first wins |

### 6.6 Error shape: `runtime.errors.test.ts`

| ID | Case | Assertion |
|---|---|---|
| ER-101 | network failure | `HttpError` with status 0 and message |
| ER-102 | `errorStyle: class` | `instanceof` checks pass |
| ER-103 | `errorStyle: shape` | plain objects with discriminant field |
| ER-104 | `formatError` on Zod issues | readable path + message |

---

## 7. Type-level tests (M7)

Directory: `tests/types/`. Generate an SDK from `params.yaml`, then compile small consumer files against it.

Method: each consumer file is a `.ts` string written to the temp dir; the test asserts the **exact diagnostics**.

| ID | Consumer code | Expected |
|---|---|---|
| TY-001 | `svc.getRoom()` (required path param) | error |
| TY-002 | `svc.getRoom({ params: { roomId: 1 } })` | error (number vs string) |
| TY-003 | `svc.getRoom({ params: { roomId: 'a' } })` | OK |
| TY-004 | `svc.list()` (all-optional query) | OK |
| TY-005 | `svc.create({ body: { wrongField: 1 } })` | error |
| TY-006 | `svc.create({ body: valid, extra: 1 })` | error (excess property) |
| TY-007 | `const r = await svc.getRoom(...)`; `r.isOk() ? r.value.id : r.error` | `value` typed as response type, `error` as `AppError` |
| TY-008 | unwrap result without checking | type narrowing enforced by `neverthrow` types |
| TY-009 | endpoint with path + query | combined params type accepts both, rejects unknown keys |
| TY-010 | public types barrel | `CallOpts`, `RequiredCallOpts` exported and structurally as specified |

Rule: use `@ts-expect-error` for negatives, and assert the "unused expect-error" diagnostic does **not** appear (that would mean the negative case compiled).

---

## 8. Golden snapshots (M6)

File: `tests/golden/golden.test.ts`

| ID | Case | Assertion |
|---|---|---|
| GD-001 | each fixture, default options | all generated files match snapshots |
| GD-002 | option matrix on `media` | one snapshot set per combination |
| GD-003 | determinism | generate twice, byte-identical, including file order |
| GD-004 | **duplication guard** | no service method exceeds 12 lines; `headers`/`cookies` spread appears 0 times in service files |
| GD-005 | import hygiene | no service imports `HttpError`, `ValidationError`, `formatError`, `err`, `ok` |
| GD-006 | generated header | every file starts with the "generated, do not edit" banner (if you adopt one) |
| GD-007 | **format independence** | for every valid fixture, generating from the `.yaml` twin and the `.json` twin gives byte-identical output in every file (snapshots are stored once, not per format) |

Process rules:
- Snapshot updates are done with an explicit command (`bun test --update-snapshots`) and reviewed in the PR diff.
- Snapshots contain no absolute paths, timestamps or machine-specific data (normalise in the harness).

---

## 9. Axios removal (M3)

| ID | Case | Assertion |
|---|---|---|
| AX-001 | generated output | contains no `axios` string, no `AXIOS_INSTANCE` reference |
| AX-002 | `package.json` of the tool | no `axios` dependency |
| AX-003 | generated SDK in a project without `axios` installed | compiles and runs |
| AX-004 | old config with axios option | clear error message naming the removed option and the replacement |
| AX-005 | custom fetch (replacement for `AXIOS_INSTANCE`) | if implemented: injected `fetch` is used for every request |
| AX-006 | old generated code (using `createMethod`) with new runtime | still works until the deprecation is removed |

---

## 10. Browser tests (M5)

Directory: `tests/browser/`, Playwright.

Setup: build a tiny app (Vite or esbuild) importing the generated SDK, serve it, run the mock server with CORS headers.

| ID | Case | Assertion |
|---|---|---|
| BR-001 | basic GET | renders data |
| BR-002 | no Node globals used | page has no `ReferenceError: Buffer` |
| BR-003 | basic auth | `btoa` path produces correct header |
| BR-004 | multipart upload | real `File` object received by server |
| BR-005 | blob download | `Blob` size and type correct |
| BR-006 | CORS failure | surfaces as `err(HttpError(0, ...))`, no uncaught exception |
| BR-007 | `WITH_CREDENTIALS` | cookie sent when true, not sent when false |
| BR-008 | manual `Cookie` header | decision recorded: documented as unsupported; test asserts the chosen behaviour |
| BR-009 | abort via `AbortController` | request cancelled |
| BR-010 | bundle check | built bundle contains no `node:` imports; unused services are tree-shaken |

Jobs: Chromium required, Firefox and WebKit as non-blocking.

---

## 11. Plugin system (M9)

### 11.1 Contract (write this down before testing)

Document, in `docs/plugin-api.md`, with `pluginApiVersion: 1`:

- lifecycle hooks (parse, per-endpoint, per-service, finalize)
- what a plugin may emit (extra files, extra imports, extra exports)
- what it must not do (mutate shared input, write outside the output dir)
- how conflicts are resolved (file path collisions, ordering)

### 11.2 Conformance kit

Ship `testPlugin(plugin, options)` that any author can call from their own tests.

| ID | Check performed by the kit |
|---|---|
| PL-001 | plugin declares name and supported `pluginApiVersion` |
| PL-002 | running twice gives identical output (deterministic) |
| PL-003 | input endpoints are not mutated (deep-freeze input in the test) |
| PL-004 | emitted files all inside the output dir, none overwrite core files |
| PL-005 | output with plugin enabled passes the M1 compile gate |
| PL-006 | plugin throwing produces an error naming the plugin; generator exits non-zero |
| PL-007 | plugin with no hooks is harmless |

### 11.3 Interaction tests

| ID | Case | Assertion |
|---|---|---|
| PL-101 | two plugins, both emit different files | both present |
| PL-102 | two plugins emit the same path | clear conflict error |
| PL-103 | order A,B vs B,A | defined, documented behaviour |
| PL-104 | plugin disabled via config | no output |

### 11.4 React-query plugin

| ID | Case | Assertion |
|---|---|---|
| RQ-001 | output compiles with `@tanstack/react-query` types | zero diagnostics |
| RQ-002 | GET endpoint becomes a query hook | hook name, query key shape documented |
| RQ-003 | mutation endpoint becomes a mutation hook | `mutate` calls the service |
| RQ-004 | hook renders: loading, success | verified with `@testing-library/react` + mock server |
| RQ-005 | hook error state | error is the `AppError`, not a thrown exception |
| RQ-006 | refetch and invalidation | key-based invalidation works |
| RQ-007 | query keys include params | different params give different cache entries |

---

## 12. CLI and integration (M10)

Each test runs the CLI as a **subprocess** in a fresh temp dir.

| ID | Case | Assertion |
|---|---|---|
| CL-001 | `init` in empty dir | config file created, valid |
| CL-002 | `init` where config exists | does not overwrite without flag |
| CL-003 | `generate` from local YAML | expected file tree, exit 0 |
| CL-004 | `generate` from local JSON | same output as YAML |
| CL-005 | `generate` from URL (mock server) | works, follows redirect |
| CL-006 | URL returns 404 / timeout / HTML | exit non-zero, readable message |
| CL-007 | missing file | exit non-zero, message includes path |
| CL-008 | invalid spec fixtures | message includes line/ref where possible |
| CL-009 | every CLI flag | each changes output as documented |
| CL-010 | invalid config values | validation message, non-zero exit |
| CL-011 | idempotence | run twice, second run produces no diff |
| CL-012 | stale files | files from a previous run that no longer apply are removed (or reported, per your decision) |
| CL-013 | **user journey** | `init`, `generate`, compile output, run a call against mock server, all in one test |
| CL-014 | reporter output | summary counts match endpoints; warnings listed |
| CL-015 | `large.yaml` | completes within a time budget (set after first measurement) |
| CL-016 | `generate` from a `.yml` file | works, same file tree as the `.yaml` and `.json` twins |
| CL-017 | `generate` from a file with no extension (YAML, then JSON content) | sniffed correctly, exit 0 |
| CL-018 | URL ending in `.yaml?token=…` served by the mock server | parsed as YAML |
| CL-019 | URL with no extension, `Content-Type: application/x-yaml` (also `text/yaml`, `application/yaml`) | parsed as YAML via sniffing, exit 0 |
| CL-020 | URL with no extension, `Content-Type: application/json` | parsed as JSON |
| CL-021 | URL returns an HTML error page with status 200 | error says the content is neither valid JSON nor YAML OpenAPI, names the URL |
| CL-022 | file picker / glob / extension check (if the CLI has one) | accepts `.yaml`, `.yml` and `.json`, rejects other extensions with a message listing the supported ones |
| CL-023 | `init` output and `--help` text | mention that JSON and YAML are supported; any generated config example uses a spec path that works for both |
| CL-024 | **cross-format idempotence** | `generate` from `x.yaml`, then from `x.json`, into two dirs: `diff -r` is empty |
| CL-025 | wrong extension (`wrong-extension.json`) | non-zero exit, message names the file and says it failed as JSON |
| CL-026 | multi-document YAML, duplicate keys, tabs | non-zero exit, readable message with line/column, no stack trace |

---

## 13. Release gates (M11)

| ID | Case | Assertion |
|---|---|---|
| RL-001 | `npm pack` | tarball contains `dist`, types, templates; no tests or fixtures |
| RL-002 | install tarball in empty project | CLI binary runs |
| RL-003 | generate + call from the installed package | success |
| RL-004 | `exports` map | ESM and CJS entry points both import (if both are shipped) |
| RL-005 | type declarations | consumer project compiles against shipped `.d.ts` |
| RL-006 | minimum runtime | smoke run on the minimum supported Node version |
| RL-007 | `yaml` is declared under `dependencies` | installing the tarball in an empty project and running `generate` on a `.yaml` spec works (catches a devDependency-only import) |
| RL-008 | bundle of the CLI | `yaml` is either bundled or resolvable at runtime on Node and Bun |

---

## 14. Regression register

Every historical bug gets a permanent, named test. Start with these:

| ID | Bug | Test that guards it |
|---|---|---|
| REG-001 | `this.call is not a function` (runtime helper missing `call`) | CP-003, CP-004, RT-002 |
| REG-002 | missing path param sent as `/undefined` | RT-004 |
| REG-003 | path params validated against the query schema | VA-005 |
| REG-004 | `validationMode` destructured but ignored | VA-003, VA-004 |
| REG-005 | blob read after `text()` consumed the body | RS-004 |
| REG-006 | array query params joined as `a,b` | RT-007 |
| REG-007 | required path params but `opts` optional (call with no args compiled) | TY-001 |
| REG-008 | `Buffer` used in browser for basic auth | BR-002, BR-003, AU-003 |
| REG-009 | unused imports emitted in every service | CP-002, GD-005 |
| REG-010 | tests covering `generated/` were not type-checked (tsconfig excluded it) | CP-001 (explicit `typecheck(dir)` on the output dir) |
| REG-011 | parser accepted JSON only (`JSON.parse` on every input), YAML specs failed with a JSON syntax error | PY-001 to PY-008, CL-016, CL-018 |
| REG-012 | YAML 1.1 style coercion would turn enum values like `no` or `on` into booleans | PY-013 |
| REG-013 | YAML and JSON twins could produce different models or different generated code | PY-008, GD-007, CL-024 |
| REG-014 | extension guess could silently pick the wrong parser | PY-007, CL-025 |

Rule: a new bug is not closed until a test with a `REG-` ID exists in the lowest layer that could have caught it.

---

## 15. CI specification

### 15.1 Jobs

| Job | Command | Matrix |
|---|---|---|
| lint | `biome check` | ubuntu |
| unit | `bun test tests/unit` | ubuntu |
| compile | `bun test tests/compile` | ubuntu |
| golden | `bun test tests/golden` | ubuntu |
| runtime-bun | `bun test tests/runtime` | ubuntu, macOS |
| runtime-node | same files via Node runner | Node 20 (minimum), Node LTS, Node current |
| types | `bun test tests/types` | ubuntu |
| browser | `playwright test` | Chromium required; Firefox, WebKit non-blocking |
| plugins | `bun test tests/plugins` | ubuntu |
| cli | `bun test tests/cli` | ubuntu, windows (path handling) |
| release | `bun test tests/release` | on tags and release branches only |
| mutation | `stryker run` | weekly schedule |

### 15.2 Order and gating

1. lint, then unit and compile in parallel
2. golden, types, runtime-bun, runtime-node, plugins, cli in parallel
3. browser
4. release (only on release refs)

A red job in steps 1 to 3 blocks merge.

### 15.3 Thresholds

| Metric | Threshold |
|---|---|
| line coverage `src/parser`, `src/generator`, `src/codegen` | 90% |
| coverage of generated runtime templates (measured through runtime tests) | 100% of branches that matter, tracked by listing which RT/RS/VA/AU/RE IDs exist |
| flaky test policy | a test that fails then passes on retry is quarantined within one day and fixed within a week |
| suite duration target | unit + compile + golden under 2 minutes; runtime under 3 minutes |

---

## 16. Implementation order (what to build first)

0. **Prerequisite:** land the YAML parser change (`yaml` dependency, `detectSpecFormat`, `parseOpenAPIContent(content, source?)`), because the fixtures are authored in YAML and the JSON twins are generated from them.
1. **M0** harness and fixtures (Sections 2, 3), including the `fixtures:sync` script and its CI diff check.
2. **M1** compile tests CP-001 to CP-006 (Section 5).
3. **M2** runtime RT, RS, VA, AU (Section 6.1 to 6.4), Node and Bun.
4. **M3** axios removal AX (Section 9).
5. **M4** resilience RE (Section 6.5).
6. **M5** browser BR (Section 10).
7. **M6** golden GD (Section 8).
8. **M7** types TY (Section 7).
9. **M8** unit PA, UT, CB, ER, CF, RP (Section 4).
10. **M9** plugins PL, RQ (Section 11).
11. **M10** CLI CL (Section 12).
12. **M11** release RL and CI hardening (Sections 13, 15).

---

## 17. Definition of done (whole suite)

- Every ID in this document exists as a test, or is marked `SKIPPED: <reason>` here.
- All REG items pass and are linked to a test.
- CI is green on the full matrix.
- A new contributor can run `bun install && bun run test` and get a result without extra setup.
- This spec is updated whenever a test is added, removed or renamed.

---

## Appendix A: Open decisions

| # | Decision | Needed by |
|---|---|---|
| D1 | Single runner (Vitest) or Bun + Node shim | M0 |
| D2 | Replacement for `AXIOS_INSTANCE` (custom `fetch` option, or none) | M3 |
| D3 | Multiple 2xx responses: which one wins (PA-009) | M8 |
| D4 | Browser cookie behaviour (BR-008) | M5 |
| D5 | Plugin trust model and isolation level | M9 |
| D6 | Stale generated files: delete or report (CL-012) | M10 |
| D7 | Minimum Node version (spec assumes 20) | M4 |
| D8 | Multi-document YAML: error (spec assumes this) or use the first document with a warning (PY-022, CL-026) | M8 |
| D9 | External `$ref` to other files (`./other.yaml#/...`): support, or fail with a clear message (PY-040, PY-041) | M8 |
| D10 | Wrong extension (`.json` containing YAML): fail (spec assumes this) or fall back to the other parser (PY-007, CL-025) | M8 |
| D11 | Alias expansion limit for YAML (`maxAliasCount`): keep the library default or set an explicit value (PY-030) | M8 |

---

## Appendix B: Changelog

### v1.1: YAML spec input

- Added assumptions A7 to A9 (parser exports, `yaml` package, CLI reads through the parser with a `source`).
- Stack table: spec input formats row.
- Section 3: format twin policy (`fixtures:sync`, CI diff check) and 20 YAML-specific fixtures, including security fixtures (alias bomb, prototype pollution).
- Section 4.1: `PA-012` now covers every fixture pair.
- New Section 4.1a: `PY-001` to `PY-041` (detection, parsing behaviour, errors, safety, external refs).
- Golden: `GD-007` (YAML and JSON give byte-identical output).
- CLI: `CL-016` to `CL-026` (`.yml`, no extension, URLs with query strings and YAML content types, HTML error pages, cross-format idempotence, error messages).
- Release gates: `RL-007`, `RL-008` (`yaml` must be a runtime dependency).
- Regression register: `REG-011` to `REG-014`.
- Implementation order: step 0 (land the parser change first).
- Open decisions: `D8` to `D11`.

### v1: initial spec

- Defined the test-suite goals, stack, conventions, folder layout, and test scripts.
- Specified the shared test harness APIs for SDK generation, mock HTTP servers, TypeScript type-checking, generated-SDK imports, environment overrides, and fake time.
- Added the initial OpenAPI fixture catalogue and expected-model conventions.
- Defined parser, generator utility, code-builder, error, config, and reporter unit tests.
- Added generated-code compile checks, runtime request/response/validation/auth tests, resilience tests, and error-shape tests.
- Added consumer-facing type tests and deterministic golden snapshots.
- Specified Axios-removal checks, browser coverage, plugin conformance and React Query plugin tests.
- Added CLI/integration tests, package release gates, regression tracking, CI jobs, coverage thresholds, and the implementation milestone order.
- Established the definition of done: every test ID must exist or have an explicit skip reason, regressions must be covered, CI must pass, and the spec must stay synchronized with the suite.