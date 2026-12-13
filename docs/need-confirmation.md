# api-geno: Full Plan (Current State → Final Product)

Version of plan: 1.0 · Based on repo at v0.0.33

---

## 1. Vision

Turn `api-geno` from "a generator that copy-pastes an HTTP layer into every project" into:

1. **`api-geno`** (dev dependency): CLI + generator from OpenAPI (later AsyncAPI).
2. **`@api-geno/runtime`** (real dependency): an axios-class HTTP client **plus realtime** (SSE, streaming, WebSocket, polling), usable standalone or under generated code.

**Differentiators vs axios**
- Never throws: every call returns a neverthrow `Result`.
- Typed errors (per status code, from the spec).
- Zod validation for requests **and responses**.
- Spec-driven: MIME types, auth, headers, SSE methods are generated from the OpenAPI document.
- One client, multiple transports sharing auth, interceptors, retry, errors.

---

## 2. Assumptions (correct me if wrong)

| # | Assumption | Impact if wrong |
|---|---|---|
| A1 | Solo or tiny team, estimates are one-person weeks | Scale timeline |
| A2 | Still 0.x, breaking generated output is acceptable (ship as `0.1.0`) | Need a migration/compat layer |
| A3 | Few external users | Need deprecation cycle |
| A4 | Node `>=20` supported; global `WebSocket` exists from Node 22 | WebSocket dependency decision |
| A5 | Default service naming becomes `client.users` (matches README) instead of `client.usersService` | Rename scope |
| A6 | Runtime ships as separate package `@api-geno/runtime` in an npm workspace | Subpath export instead |
| A7 | Fetch-only transport (Axios was already removed) | n/a |

---

## 3. Current State Audit

### 3.1 Architecture today
```
src/
  cli.ts (746 lines)        commands: generate, validate, status, init
  index.ts                  runPipeline: parse → plugins → generators
  parser/                   openapi.ts, utils.ts (2.0 / 3.0 / 3.1 / YAML)
  generator/                client, common, errors, http-adapter, types, config, validation, utils
  codegen/builder.ts        CodeBuilder (emits strings)
  plugins/                  plugin.ts, react-query.ts
  models.ts
test/                       12 files (phase1…phase6 naming)
```

Generated output contains: `client.ts`, `services/*`, `types.ts`, `errors.ts`, `http-adapter.ts`, `request-helper.ts`, `openapi.config.ts`.

### 3.2 Stable boundary
Generated services only use `BaseService.call()`, `CallOpts`, `RequiredCallOpts`, and the error types. This is the contract the runtime must preserve (or deliberately version).

### 3.3 Known bugs (fix while porting, each gets a regression test)

| ID | Bug | Location |
|---|---|---|
| B1 | `response.text()` then `response.blob()` on the same response → "body already used", reported as status-0 Network Error | http-adapter |
| B2 | Non-JSON/non-text error responses (e.g. XML 500) hit the "binary" branch and return `ok(blob)` before the `!response.ok` check | http-adapter |
| B3 | `Content-Type: application/json` set on every request including GET (CORS preflights) | common `request()` default |
| B4 | Network failure, HTTP error and parse error all collapse into `HttpError` (status 0 for network); no timeout, no `AbortSignal` | http-adapter |
| B5 | Object query values become `[object Object]`; no OpenAPI `style`/`explode` | common `request()` |
| B6 | `header` and `cookie` parameters in the spec are ignored | generator/client.ts |
| B7 | `updateConfig` mutates the caller's config object | client.ts |
| B8 | README says `client.users`, output has `client.usersService` | README / client.ts |
| B9 | CHANGELOG stops at 0.0.20 while package is 0.0.33 | .changeset |
| B10 | README claims "Axios or Fetch"; code is fetch-only | README |

### 3.4 Model gaps (block the final goals)

| Gap | Where |
|---|---|
| Only one request content type per endpoint | `Endpoint.contentType` |
| Only one success response schema; per-status schemas captured in `responses` but unused | `Endpoint` / client.ts |
| Response content types not modeled (SSE, binary invisible) | parser/openapi.ts |
| Per-endpoint `security` parsed but never emitted | models / generator |
| Header/cookie parameters not emitted | client.ts |
| Method union lacks TRACE/CONNECT/custom | `Endpoint.method` |
| Plugin API can only mutate output strings (`afterGenerate`) | plugins/plugin.ts |

### 3.5 Structural problems
- Runtime logic is written as `CodeBuilder` string-emitting code: cannot be type-checked, unit-tested, or read like normal code. **First job: turn it into real `.ts` files.**
- `--error-style` creates 3 generator code paths (class/shape/both).
- `--flat` relies on fragile regex rewriting of import paths.
- Tooling split: tests/release use bun, publish targets Node. CI only tests on bun.
- `src/cli.ts` (746 lines) and `builder.ts` (695 lines) are refactor candidates.
- `app.ts` at repo root is unexplained; `typescript` peer dep may be unnecessary for the CLI.
- Test files named `phase1…phase6` (no phase 5) hide what is covered.

---

## 4. Target Architecture

```
repo/
├── package.json                  workspaces: ["packages/*", "."]
├── src/                          generator + CLI  → published as `api-geno`
└── packages/
    └── runtime/                  → published as `@api-geno/runtime`
        └── src/
            ├── core/             pipeline, request, response, errors, headers, query, client
            ├── mime/             serializer + parser registries
            ├── middleware/       retry, auth, timeout, dedupe, cache, logger (tree-shakable)
            ├── realtime/         sse, stream, ws, poll
            └── service/          BaseService, CallOpts (generated-code contract)
```

**Why a separate package:** the root package depends on `commander` and `ora`; a subpath export would force those on every runtime consumer. Peer dependencies on `zod` and `neverthrow`. Mark `sideEffects: false`.

### 4.1 Core design: middleware pipeline
```ts
type Middleware = (ctx: RequestContext, next: () => Promise<Result<HttpResponse, ClientError>>)
  => Promise<Result<HttpResponse, ClientError>>;
```
Retry, auth, timeout, cache, dedupe, logging are middleware. Transports sit at the end of the chain. Everything optional, core stays small.

### 4.2 Error taxonomy
```ts
type ClientError =
  | HttpError<Status, Body>     // non-2xx; status + typed body
  | NetworkError                // fetch rejected / DNS / offline
  | TimeoutError
  | AbortError
  | ValidationError             // zod: request or response
  | ParseError                  // body could not be parsed per Content-Type
  | SerializeError;             // body could not be serialized
```
Both `class` and `shape` styles ship in the runtime; `--error-style` only changes which types generated code references.

### 4.3 Public API sketch
```ts
import { createClient } from "@api-geno/runtime";

const http = createClient({
  baseURL, headers, timeout: 10_000, auth, retry, fetch /* injectable */,
});
http.use(middleware);

await http.get<User>("/users/1");                    // Result<Response<User>, ClientError>
await http.request({ method: "PROPFIND", url, body }); // any method string

// Realtime, same client, same auth
for await (const evt of http.sse("/events", { parse: Schema })) {}   // AsyncIterable<Result<T,E>>
for await (const row of http.stream("/export", { format: "ndjson" })) {}
const ws = http.ws("/chat", { reconnect: true, heartbeat: 15_000, schema });
ws.state;  // 'connecting' | 'open' | 'reconnecting' | 'closed'
```

---

## 5. Phases

Legend: **Deliverable → Tasks → Done when**. Estimates are solo weeks.

### Phase 0: Safety net (2–3 days)
**Goal:** refactors that change output fail a test.

Tasks
- [ ] P0-1 Golden snapshot tests: generate from all 5 fixtures (`openapi3`, `openapi31`, `swagger2`, `petstore`, `path-and-query-params`) × `error-style` {class, shape, both} × `flat` {on, off}; snapshot to `test/__golden__/`.
- [ ] P0-2 Add CI matrix: Node 20, 22 (run vitest/`bun test` + `node dist/cli.js generate` smoke) alongside bun.
- [ ] P0-3 Type-check generated output in CI (`tsc --noEmit` over `generated/`) for each fixture.
- [ ] P0-4 Fix README (adapter claim B10, `client.users` B8) and settle naming (A5).
- [ ] P0-5 Repair changesets: add missing entries or reset CHANGELOG; document release flow (B9).
- [ ] P0-6 Rename `phase*.test.ts` by topic (`cli-skip.test.ts`, `types-gen.test.ts`, …); remove or explain `app.ts`.
- [ ] P0-7 Decide `typescript` peer dep: keep only if the CLI needs it.
- [ ] P0-8 Size tooling: add `size-limit` and an `npm pack --dry-run` check to CI; record a baseline of the current generated output size (Section 5A).

Done when: golden + generated type-check tests pass on Node 20/22 and bun.

---

### Phase 1: Extract the runtime (1–1.5 weeks)
**Goal:** generated projects stop receiving copy-pasted HTTP code.

Tasks
- [ ] P1-1 Convert repo to npm workspaces; scaffold `packages/runtime` (tsconfig, build, `exports`, `sideEffects:false`, peers `zod`, `neverthrow`).
- [ ] P1-2 Rewrite `http-adapter` logic as real TS in `core/` (behavior-preserving first, bugs later in Phase 2) with unit tests.
- [ ] P1-3 Port `BaseService`, `request`, `splitParams`, `validateData`, `CallOpts`, `RequiredCallOpts`, `CallDescriptor` into `service/`.
- [ ] P1-4 Port errors: ship class + shape variants; export `formatError`.
- [ ] P1-5 Add `RUNTIME_API_VERSION` constant; generated `client.ts` asserts compatibility and fails loudly on mismatch.
- [ ] P1-6 Generator changes: remove `generateHttpAdapter`, `generateCommonHelper`, `generateErrors`; services import from `@api-geno/runtime`. Keep `types.ts`, `client.ts`, `services/*`, trimmed `openapi.config.ts`.
- [ ] P1-7 `--standalone` flag: vendor the runtime source into the output dir (zero-dependency mode). Replaces the regex-based `--flat` rewriting with proper path templating.
- [ ] P1-8 Delete legacy `createMethod`.
- [ ] P1-9 Fix B7 (`updateConfig` copies instead of mutating).
- [ ] P1-10 Update golden snapshots; review that the diff is import lines only.
- [ ] P1-11 Light-package setup (5A): ESM-only build with `tsup`/`esbuild` (`minify`, `treeshake`, `target: es2022`), `sideEffects:false`, subpath `exports` map, no code that runs on import, zero runtime dependencies audit.
- [ ] P1-12 Measure first core size, then lock the budgets in `size-limit`.

Done when: golden diff = import lines only; `--standalone` output compiles with no `@api-geno/runtime` installed.

---

### Phase 2: HTTP engine (2 weeks)
**Goal:** axios-class core, all bugs B1–B6 fixed.

Tasks
- [ ] P2-1 Pipeline + `createClient(defaults)` + `http.use()`; methods `get/post/put/patch/delete/head/options/request`; any method string accepted (PROPFIND, PURGE…).
- [ ] P2-2 Single-read response handling: read body once, choose parser from `Content-Type` (**B1, B2**). Handle `204`/empty body.
- [ ] P2-3 Error taxonomy (Section 4.2) (**B4**). `AbortSignal` support; `timeout` implemented via `AbortSignal.timeout`/controller.
- [ ] P2-4 Headers utility: accepts `Headers | object | tuples`; merge order defaults → instance → request; case-insensitive; `undefined` removes; multi-value (`Set-Cookie`).
- [ ] P2-5 `Content-Type` only when a body exists (**B3**); multipart boundary left to fetch; `Accept` negotiation.
- [ ] P2-6 Serializer registry: JSON & `+json`, `x-www-form-urlencoded`, `multipart/form-data` (File/Blob/stream/arrays), `text/*`, `application/xml`, `octet-stream`, Blob/ArrayBuffer/TypedArray/ReadableStream. `registerSerializer(mime, fn)`.
- [ ] P2-7 Parser registry: JSON/`+json`, text, form-urlencoded, XML (raw or pluggable), blob/arrayBuffer/stream; explicit `responseType` override; `text/event-stream` routes to SSE path.
- [ ] P2-8 Query serializer: arrays, nested objects, OpenAPI `style`/`explode`, custom serializer (**B5**).
- [ ] P2-9 Custom `fetch` injection (testing, edge runtimes). Cookie jar left as optional add-on.
- [ ] P2-10 Response helpers: `Retry-After`, `ETag`, `Link` rel parsers.
- [ ] P2-12 Optional validation adapter (`validate: zodAdapter`) so the core does not import zod; registries filled explicitly, not at import time.
- [ ] P2-11 Regression test per bug B1–B6, plus conformance tests against a local test server (`node:http`).

Done when: runtime works standalone with no generator; all B1–B6 tests green; bundle size budget recorded (e.g. core < 10 kB min+gzip).

---

### Phase 3: Reliability and auth middleware (1–1.5 weeks)
Tasks
- [ ] P3-1 `retry`: exponential backoff + jitter; retry on 429/5xx/network; respect `Retry-After`; idempotent methods only by default; per-request override; `Idempotency-Key` support.
- [ ] P3-2 `auth`: bearer, basic, API key (header/query/cookie), async token providers.
- [ ] P3-3 Token refresh on 401 with a single shared in-flight refresh; replay original request once.
- [ ] P3-4 `dedupe` identical in-flight GETs.
- [ ] P3-5 `cache`: TTL, ETag/`If-None-Match` revalidation, pluggable store.
- [ ] P3-6 `logger`/debug hook, request IDs, hook points for OpenTelemetry.
- [ ] P3-7 Optional `{ throwOnError: true }` wrapper for people who prefer exceptions.
- [ ] P3-9 Each middleware ships as its own subpath module within its size budget (≤ 1 kB each, cache ≤ 1.5 kB).
- [ ] P3-8 Migrate the legacy `AUTH_SCHEME/TOKEN/API_KEY` config into auth middleware (keep config shape working).

Done when: fake-timer tests cover backoff, refresh race (N parallel 401s → 1 refresh), dedupe.

---

### Phase 4: Spec-driven generation (2 weeks)
**Goal:** the spec drives MIME types, errors, security, headers.

Tasks
- [ ] P4-1 Extend `models.ts`: `requestBodies: Record<mime, Schema>`, `responses: Record<status, Record<mime, Schema>>`, header/cookie params, per-endpoint `security`, method union incl. TRACE/CONNECT.
- [ ] P4-2 Parser updates (OpenAPI 3.x and Swagger 2 `produces`/`consumes`): capture all content types and all response statuses; stop collapsing to first/`application/json`.
- [ ] P4-3 Generate response Zod schemas; runtime validates responses (`validate: { request, response }`, opt-out, `strict | warn | none`).
- [ ] P4-4 Typed errors per status: `Result<User, HttpError<404, NotFoundBody> | HttpError<422, ValidationBody> | ClientError>`. Keep `--errors simple` fallback (plain `AppError`) to avoid heavy signatures.
- [ ] P4-5 MIME-aware methods: each generated method picks serializer + `responseType` per endpoint; multi-content-type bodies expose a typed `contentType` option.
- [ ] P4-6 Header and cookie parameters emitted in `CallOpts` (**B6**).
- [ ] P4-7 Security: emit per-endpoint security descriptors; auto-wire `securitySchemes` (apiKey, http bearer/basic) to auth middleware; oauth2/openIdConnect → token provider hook.
- [ ] P4-8 Multipart/file upload methods with typed `File | Blob` fields.
- [ ] P4-9 Compose schemas: `allOf`, `oneOf`/`anyOf`, discriminated unions, external `$ref`s (coverage report flags unsupported).
- [ ] P4-10 `validate` command: richer diagnostics (unresolved refs, missing response schemas, unsupported constructs).
- [ ] P4-11 Light output (5A.3): import only the serializers/parsers/middleware the spec needs; pre-compile path templates; add `--zod=all|requests|none`; collapse error styles to one default in the generated path.
- [ ] P4-12 Track generated bytes per endpoint against the ~100–150 byte budget.

Done when: your LMS spec generates and type-checks with per-status errors; golden tests updated and reviewed.

---

### Phase 5: Streaming and SSE (1–1.5 weeks)
Tasks
- [ ] P5-1 `stream()`: chunked body → `AsyncIterable<Result<T, E>>`; NDJSON, text lines, raw bytes.
- [ ] P5-2 `sse()` built on fetch streaming (not `EventSource`): custom headers, POST bodies, auth; spec-compliant parser (`event`, `data`, `id`, `retry`, multi-line data, comments).
- [ ] P5-3 Auto-reconnect with `Last-Event-ID`, backoff, `retry:` field, max attempts, `AbortSignal`.
- [ ] P5-4 Per-message Zod validation yielding `Result` per event (never throws).
- [ ] P5-5 Streaming uploads (`ReadableStream` body, `duplex: "half"` on Node).
- [ ] P5-6 Generator: endpoints with `text/event-stream` responses produce typed `sse()` methods (depends on P4-2).
- [ ] P5-8 `sse` and `stream` shipped as separate subpath entries; verify a REST-only bundle does not include them (SSE ≤ 1.5 kB).
- [ ] P5-7 Backpressure and cancellation tests (`break` out of `for await` closes the connection).

Done when: SSE works against a local server with dropped-connection resume; generated typed SSE method compiles.

---

### Phase 6: WebSocket and polling (1.5–2 weeks)
Tasks
- [ ] P6-1 **Decision:** Node 22+ → global `WebSocket`; Node 20 → optional peer `ws`. Implement an injectable `WebSocketImpl`.
- [ ] P6-2 `ws()` client: state machine (`connecting | open | reconnecting | closed`), `onStatusChange`, reconnect with backoff+jitter, heartbeat/ping, offline send queue (bounded), subprotocols, auth on connect (header via `ws`, token via query/subprotocol for browsers).
- [ ] P6-3 Typed messages: outgoing validated with Zod, incoming parsed + validated; event emitter + `AsyncIterable` interfaces; `Result` for send/parse failures.
- [ ] P6-4 `poll()` / long-polling: interval, backoff, stop condition, shared retry/auth middleware.
- [ ] P6-6 `ws` and `poll` as separate subpath entries; lazy-load the WebSocket implementation (WS client ≤ 2 kB).
- [ ] P6-5 Test with an in-process WS server: reconnect, queue flush, heartbeat timeout, abort.

Done when: all realtime transports share one `createClient` config (auth, interceptors, retry) and pass reconnect tests on Node 20 and 22.

---

### Phase 7: Plugins, docs, release (1 week)
Tasks
- [ ] P7-1 Upgrade plugin API: hooks to add/extend services, register extra files, inject middleware, transform spec before parse. Keep `afterGenerate` for compatibility. Port `react-query` onto the new API.
- [ ] P7-2 Config file `api-geno.config.ts` (typed `defineConfig`), alongside existing JSON config.
- [ ] P7-3 New plugins (stretch): SWR, TanStack variants, MSW mock handlers.
- [ ] P7-4 Docs: README rewrite (HTTP, realtime, auth, MIME, errors, plugins, standalone mode), `examples/` folder (REST, SSE, WebSocket, standalone runtime), migration guide 0.0.x → 0.1.0.
- [ ] P7-5 Release: changeset for `0.1.0` of both packages; configure fixed or linked versioning; provenance; verify `npm pack` contents and `exports` maps.
- [ ] P7-7 Publish the size table in the README; lock all budgets in CI; add a "keeping it light" contributor note (5A.4).
- [ ] P7-6 Refactor leftovers: split `cli.ts` into command modules; split `builder.ts` if still large.

Done when: fresh project can `npm i -D api-geno && npm i @api-geno/runtime`, generate, and use HTTP + SSE + WS following only the README.

---

### Phase 8 (after release, optional)
- AsyncAPI input (`--asyncapi events.yaml`) for typed WebSocket channels.
- Add-on packages: `@api-geno/msgpack`, `cbor`, `protobuf`.
- Upload/download progress, rate limiting, concurrency limits, OpenTelemetry package.
- gRPC-web / GraphQL transports (only if demand).

---

## 5A. Size and Performance (cross-cutting, applies to every phase)

**Goal:** the runtime stays "light as a star": you only pay bytes for features you import.

### 5A.1 Principles
1. **Opt-in everything.** Features are plain functions in subpath exports, not methods on a fat client.
2. **Zero runtime dependencies.** Native `fetch`, `AbortSignal.timeout`, `URLSearchParams`, `TextDecoder`, `ReadableStream`. `zod` and `neverthrow` are peer dependencies.
3. **Move work to build time.** The generator emits only what the spec uses; the runtime does not parse or branch on things the generator already knows.
4. **Measure in CI.** A size budget that fails the build, not a guideline.

### 5A.2 Package layout for tree-shaking
```
@api-geno/runtime            core: request, errors, headers, query, JSON
@api-geno/runtime/retry
@api-geno/runtime/auth
@api-geno/runtime/cache
@api-geno/runtime/dedupe
@api-geno/runtime/logger
@api-geno/runtime/mime/xml       (and other optional MIME modules)
@api-geno/runtime/sse
@api-geno/runtime/stream
@api-geno/runtime/ws
@api-geno/runtime/poll
```
Rules:
- `"sideEffects": false`; ESM-only output with `.d.ts` (add CJS only on demand).
- No code that runs on import. Serializers/parsers are registered explicitly, never at module load.
- Realtime is a separate entry: REST-only users never load WebSocket/SSE code.
- Rare paths (XML parser, cache store, WebSocket impl) use dynamic `import()`.
- Optional validation adapter (`validate: zodAdapter`) so the core need not import zod.

### 5A.3 Generator-side savings
- Emit only the serializers, parsers and middleware the spec needs (no multipart endpoints → no multipart code imported).
- Generated services stay thin descriptors: `this.call({ path, method, ... })`, so output compresses well.
- Pre-compile paths (`` `/users/${id}` ``) instead of parsing `{id}` templates at runtime.
- Zod modes: `--zod=all | requests | none` (Zod is the largest piece of generated output).
- Collapse error styles: one default in the runtime; `class | shape | both` removed from the generated path.

### 5A.4 Build and CI settings
- Bundle with `tsup`/`esbuild`: `minify`, `treeshake`, `target: es2022`.
- `size-limit` in CI with budgets below; PRs that exceed a budget fail.
- `npm pack --dry-run` check in CI: only `dist` (+ README/LICENSE) ships.
- Bundle analysis (`esbuild --analyze`) documented for contributors.

### 5A.5 Size budgets (min+gzip)

| Piece | Budget |
|---|---|
| Core (request, errors, headers, query, JSON) | ≤ 5 kB |
| Each middleware (retry, auth, dedupe, logger) | ≤ 1 kB |
| Cache middleware | ≤ 1.5 kB |
| SSE | ≤ 1.5 kB |
| WebSocket client | ≤ 2 kB |
| Generated service code | ~100–150 bytes per endpoint |

Budgets are targets to confirm after the first measurements in Phase 1, then locked in CI.

### 5A.6 Runtime performance rules
- Read the response body once (also fixes B1).
- Avoid copying headers/option objects at every middleware step.
- Stream large responses instead of buffering them.
- Dedupe, cache and logging cost nothing unless enabled.

### 5A.7 Where the work lands
| Task | Phase |
|---|---|
| size-limit + pack check in CI, baseline measurement | 0 |
| Subpath exports, `sideEffects:false`, ESM-only, no import-time side effects | 1 |
| Zero-dependency audit; validation adapter | 1–2 |
| Per-middleware modules, lazy-loaded rare paths | 2–3 |
| Generate-only-what-the-spec-uses, Zod modes, pre-compiled paths | 4 |
| `sse`/`ws`/`poll` as separate entries, budget checks | 5–6 |
| Lock budgets, publish size table in README | 7 |

---

## 6. Timeline

| Phase | Scope | Solo estimate | Depends on |
|---|---|---|---|
| 0 | Safety net | 2–3 days | none |
| 1 | Extract runtime | 1–1.5 wk | 0 |
| 2 | HTTP engine | 2 wk | 1 |
| 3 | Reliability + auth | 1–1.5 wk | 2 |
| 4 | Spec-driven generation | 2 wk | 2 (3 for auth wiring) |
| 5 | Streaming + SSE | 1–1.5 wk | 2, 4 for generated SSE |
| 6 | WebSocket + polling | 1.5–2 wk | 2, 3 |
| 7 | Plugins, docs, release | 1 wk | all |
| **Total** | | **≈ 11–14 weeks** | |

Critical path: 0 → 1 → 2 → 4. Phases 3, 5, 6 can reorder or overlap after Phase 2 (a second contributor could take 5/6 while you do 4).

### Milestone releases
| Version | Content |
|---|---|
| 0.1.0-alpha | Phases 0–1: runtime extracted, same behavior |
| 0.1.0-beta | Phases 2–3: new HTTP engine, retry, auth |
| 0.2.0 | Phase 4: spec-driven types, errors, MIME, security |
| 0.3.0 | Phases 5–6: SSE, streaming, WebSocket, polling |
| 1.0.0 | Phase 7: stable plugin API, docs, migration guide, API freeze |

---

## 7. Testing Strategy

| Layer | Tool / approach |
|---|---|
| Generator golden tests | snapshot generated files per fixture × options |
| Generated code compiles | `tsc --noEmit` over generated output in CI |
| Runtime unit tests | pure functions (headers, query, parsers, backoff) |
| Runtime integration | local `node:http` + `ws` servers; no network |
| Time-dependent logic | fake timers (retry, heartbeat, reconnect) |
| Type tests | `expectTypeOf` / `tsd` for `Result` and per-status error types |
| Cross-runtime | CI matrix: Node 20, Node 22, bun (and optionally Deno/edge smoke) |
| Size budget | fail CI if core exceeds the budget |
| Real-spec check | generate from your LMS spec on every PR |

Rule: every bug in Section 3.3 gets a failing test before the fix.

---

## 8. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Typed per-status errors make signatures heavy | `--errors simple` fallback; default decided after trying on the LMS spec |
| Runtime/generator version skew | `RUNTIME_API_VERSION` check; linked versioning; clear error message |
| Scope creep from "all MIME types" | Core: JSON, form, multipart, text, XML-raw, binary. Everything else via registries/add-ons |
| WebSocket differences (browser vs Node, auth headers) | Injectable impl; document auth options per environment |
| Breaking generated output for existing users | Golden-diff review, migration guide, `--standalone` for conservative users |
| Bun/Node divergence | Node CI matrix from Phase 0 |
| Size creeps up as features land | `size-limit` budgets fail CI; every feature is a separate subpath module |
| Large refactor stalls | Each phase is releasable; Phase 1 requires zero behavior change |

---

## 9. Decisions Needed (with my defaults)

| # | Decision | Default |
|---|---|---|
| D1 | Service naming `client.users` vs `client.usersService` | `client.users` (matches README; breaking, fine at 0.x) |
| D2 | Runtime package name/scope | `@api-geno/runtime` |
| D3 | WebSocket support | Node 22 global; `ws` optional peer for Node 20 |
| D4 | Result-only or also exceptions | Result default; `throwOnError` opt-in |
| D5 | Per-status typed errors default on? | On with `--errors simple` fallback (confirm after Phase 4 trial) |
| D6 | AsyncAPI timing | Post-1.0 |
| D7 | Cookie jar | Optional add-on, not core |
| D8 | Zod coupling | Peer dependency; validation adapter so the core can run without zod |
| D9 | Module format | ESM-only; add CJS only if users ask |

---

## 10. Definition of Done for 1.0

- [ ] `@api-geno/runtime` usable standalone as an axios alternative (HTTP, all methods, headers, MIME registries, interceptors/middleware, timeout/abort, retry, auth).
- [ ] Realtime: SSE, NDJSON/streaming, WebSocket, polling, with reconnect, sharing client config.
- [ ] Generator emits typed services with request + response validation, per-status errors, MIME-aware methods, security wiring, typed SSE.
- [ ] All bugs B1–B10 fixed with tests.
- [ ] CI: Node 20/22 + bun, golden tests, generated-code type-check, size budget.
- [ ] Docs, examples, migration guide, changelog consistent with released versions.
- [ ] Size budgets (5A.5) enforced in CI; REST-only bundle contains no realtime code; zero runtime dependencies.
- [ ] Stable plugin API with `react-query` ported.

---

## 11. Immediate Next Steps (this week)

1. Confirm assumptions A1–A7 and decisions D1–D3.
2. Start Phase 0: P0-1 (golden tests) and P0-2 (Node CI matrix) first.
3. Add `size-limit` and record the baseline (P0-8) so every later phase is measured.
4. Create tickets for Phase 1 from the task list above; I can expand each into file moves, public type signatures and a test list.