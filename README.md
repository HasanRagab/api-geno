# api-geno

TypeScript API client generator from OpenAPI specs. Produces typed services with [Zod](https://zod.dev) validation and [neverthrow](https://github.com/supermacro/neverthrow) `Result` returns — no thrown exceptions.

```bash
npx api-geno generate -i openapi.yaml -o src/api
npx api-geno generate -i https://api.example.com/openapi.json -o src/api
```

---

## Features

- **File or URL input** — pass a local JSON or YAML file, or a remote spec URL. Supports OpenAPI 3.x and Swagger 2.0
- **Fetch only** — generated code uses the platform `fetch`; no HTTP client dependency
- **Zod validation** — request bodies and query params are validated at runtime (disable with `--no-zod`)
- **neverthrow Results** — every service method returns `Result<T, AppError>` instead of throwing
- **Per-tag services** — endpoints are split into typed service classes by tag (e.g. `UsersService`, `OrdersService`)
- **Smart skip** — hashes inputs + options; skips generation when nothing changed
- **Watch mode** — re-generates on file change, or polls a URL every 5s
- **Format on write** — runs `biome` or `prettier` after writing if available

---

## Requirements

- Node.js 20 or newer to run the generator
- `neverthrow` and `zod` installed in the project that uses the generated code

## Upgrading: axios removed

The axios adapter no longer exists. Remove `adapter: "axios"` from your config file (or set it to `"fetch"`), drop any `AXIOS_INSTANCE` usage, and regenerate.

---

## Installation

```bash
npm install -D api-geno
npm install neverthrow zod
# or
bun add -D api-geno
bun add neverthrow zod
```

---

## Quick start

```bash
# From a local file
npx api-geno generate -i openapi.json -o src/api

# From a URL
npx api-geno generate -i https://petstore3.swagger.io/api/v3/openapi.json -o src/api

# Format output and write a coverage report
npx api-geno generate -i openapi.json -o src/api --format --report

# Watch for changes
npx api-geno generate -i openapi.json -o src/api --watch
```

---

## Generated output

```
src/api/
├── .api-geno.hash      # used to skip unchanged runs
├── client.ts           # ApiClient — holds all service instances
├── services/
│   ├── UsersService.ts
│   └── OrdersService.ts
├── types.ts            # Zod schemas + inferred TypeScript types
├── errors.ts           # AppError, HttpError, ValidationError
├── http-adapter.ts     # fetch implementation
├── openapi.config.ts   # Base URL and auth config
└── request-helper.ts   # BaseService, request pipeline
```

### Using the generated client

```ts
import { ApiClient } from './src/api/client.js';
import { OpenAPI } from './src/api/openapi.config.js';

const client = new ApiClient(OpenAPI);

const result = await client.usersService.getUser({ params: { id: '42' } });

if (result.isOk()) {
  console.log(result.value);
} else {
  console.error(result.error.message);
}
```

Each tag becomes a property named `<tag>Service`; endpoints without a tag land in `apiService`. Methods are named after `operationId` and take `{ params, body, headers, signal }`.

### Configuring auth and base URL

Edit `openapi.config.ts` or override at runtime:

```ts
// Static token
OpenAPI.TOKEN = 'my-token';

// Dynamic token (called before every request)
OpenAPI.TOKEN = () => localStorage.getItem('token');

// Update at runtime
client.updateConfig({ BASE: 'https://api.staging.example.com' });
```

### Transport: custom fetch, timeout, retry, interceptors

```ts
// Custom transport (proxy, logging, test double)
OpenAPI.FETCH = (url, init) => fetch(url, init);

// Milliseconds per attempt, including reading the body
OpenAPI.TIMEOUT = 10_000;

// Off unless set. Retries network errors, timeouts and 408/429/500/502/503/504
// for GET, HEAD, OPTIONS, PUT and DELETE. POST and PATCH are not retried
// unless you list them in `methods`.
OpenAPI.RETRY = { limit: 2, delay: (attempt) => attempt * 500 };

// Refresh a token and replay the request once
OpenAPI.INTERCEPTORS = {
  response: async (response, { url, init }) => {
    if (response.status !== 401) return response;
    init.headers.Authorization = `Bearer ${await refreshToken()}`;
    return fetch(url, init);
  },
};
```

A replay inside an interceptor calls whatever function you use there, so call your own `FETCH` if you set one. Upload/download progress and response streaming are not supported.

---

## CLI reference

| Command | Description |
|---|---|
| `generate` | Generate the client |
| `validate -i <source>` | Report missing or duplicate `operationId`s, untyped responses and untagged endpoints. JSON specs only |
| `status [-o <dir>]` | Show the last generation recorded in an output directory (default `./generated`) |
| `init` | Interactively create `api-geno.config.json` |

### `generate`

```
api-geno generate -i <source> -o <dir> [options]
```

| Flag | Default | Description |
|---|---|---|
| `-i, --input <source>` | config `input` | **Required** (flag or config). File path or URL to an OpenAPI 3.x or Swagger 2.0 spec (JSON or YAML) |
| `-o, --output <dir>` | config `output`, else `./generated` | Output directory |
| `--adapter <adapter>` | `fetch` | HTTP adapter; only `fetch` is supported |
| `--error-style <style>` | `both` | Error types: `class`, `shape`, or `both` |
| `--no-zod` | — | Skip Zod schema generation |
| `--no-split-services` | — | Emit one `ApiService` instead of per-tag classes |
| `--flat` | — | Write all files into a single directory (no `services/` subfolder) |
| `--only <tags>` | all | Generate services for these tags only, comma-separated |
| `--plugin <names>` | — | Enable built-in plugins, comma-separated. Only `react-query` exists (see [Known issues](#known-issues)) |
| `--format` | — | Format output with biome or prettier after writing |
| `--report` | — | Write `coverage-report.md` to the output directory |
| `--verbose` | — | Print per-endpoint details |
| `-f, --force` | — | Regenerate even when nothing changed |
| `--dry-run` | — | Print a summary of the files instead of writing them |
| `-w, --watch` | — | Re-generate on file change, or poll a URL |
| `--poll-interval <ms>` | `5000` | Polling interval for URL inputs |

---

## Config file

`api-geno.config.json` in the current directory supplies defaults. CLI flags take precedence. `-i` and `-o` must still be passed on the command line.

```json
{
  "errorStyle": "shape",
  "format": true,
  "report": true,
  "onlyTags": ["Users"],
  "postGenerate": "npm run typecheck"
}
```

```bash
npx api-geno generate -i openapi.json -o src/api
```

Other keys: `httpAdapter`, `flat`, `noZod`, `splitServices`, `plugins`, `force`, `dryRun`, `watch`, `verbose`, `pollInterval`. `postGenerate` is a shell command run after files are written.

---

## Error styles

| Style | What's generated |
|---|---|
| `both` (default) | Error classes (`AppError`, `HttpError`, `ValidationError`) + shape interfaces |
| `class` | Error classes only |
| `shape` | Shape interfaces and `createAppError`-style factories, no classes (plain objects, no `instanceof`) |

---

## Programmatic API

```ts
import { generateFromOpenAPI, generateFromOpenAPIContent } from 'api-geno';

// From file
const { files, stats } = generateFromOpenAPI('openapi.json', [], {
  httpAdapter: 'fetch',
  errorStyle: 'shape',
});

// From a string (e.g. after fetching a URL yourself)
const fromString = generateFromOpenAPIContent(jsonString, [], {
  onlyTags: ['Users'],
});

// files — Record<string, string> — file path → content
// stats.endpoints, stats.fileCount, stats.durationMs
```

Other options: `flat`, `noZod`, `splitServices`, `report`.

### Plugin API

```ts
import type { GeneratorPlugin } from 'api-geno';

const myPlugin: GeneratorPlugin = {
  name: 'my-plugin',
  transformEndpoint(endpoint) {
    return { ...endpoint, operationId: endpoint.operationId.toLowerCase() };
  },
  afterGenerate(files, api) {
    files['index.ts'] = `export * from './client.js';\n`;
  },
};

generateFromOpenAPI('openapi.json', [myPlugin]);
```

Hooks are synchronous. Custom plugins work through the programmatic API only. See the [plugin API contract](docs/plugin-api.md).

---

## Known issues

- `validate` crashes on YAML specs.
- `api-geno generate` without `-i` and `-o` fails even when the config file sets `input` and `output`.
- The `react-query` plugin emits a `hooks.ts` that does not compile.

---

## Development

Requires [Bun](https://bun.sh).

```bash
bun install                        # install deps + set up git hooks (lefthook)
bunx playwright install chromium   # once, for the browser tests
bun run build                      # compile to dist/
bun run test                       # run tests
bun run verify                     # lint + typecheck + test + build
```

To run the CLI from source: `bun src/cli.ts generate -i <spec> -o <dir>`.

CI also regenerates `./generated` (git-ignored, and included in `bun run check`) before testing:

```bash
bun dist/cli.js generate -i tests/fixtures/specs/types.yaml -o ./generated
```

Git hooks run lint and typecheck on commit, and `verify` on push.

### How generation works

| Step | Code |
|---|---|
| CLI: flags, config file, skip check, writing files | `src/cli.ts` |
| Pipeline: plugin hooks, tag filter, assembling files | `src/index.ts` |
| Parse the spec into `OpenAPIModel` (`src/models.ts`) | `src/parser/` |
| Emit TypeScript, one module per output file | `src/generator/`, `src/codegen/builder.ts` |
| Built-in plugins | `src/plugins/` |

Tests live in `tests/`, spec fixtures in `tests/fixtures/specs/`. After editing a YAML fixture, run `bun run fixtures:sync` to regenerate its JSON twin. `TEST_SPEC.md` defines the test plan and `TEST_PROGRESS.md` tracks it. `TODO.md` is a roadmap, not a description of the current code.

Use [changesets](https://github.com/changesets/changesets) to version changes:

```bash
bun run changeset
```
