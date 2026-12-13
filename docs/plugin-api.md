# Plugin API Contract

`pluginApiVersion: 1`

This document defines the public contract for `api-geno` generator plugins. Plugins hook into the generation pipeline to emit extra files, transform endpoints/schemas, or modify the generated output.

## Lifecycle Hooks

Plugins may implement any subset of the following hooks. All hooks are optional. Hooks are synchronous: a returned promise is not awaited.

### `beforeGenerate(api: OpenAPIModel): void`

Called once before any generation begins. Receives the full parsed OpenAPI model. May read or mutate the model (endpoints, schemas, servers, etc.). Mutations here are visible to subsequent hooks and to the generator.

**Use cases:** filtering endpoints by tag, enriching schemas, injecting shared configuration.

### `transformEndpoint(endpoint: Endpoint): Endpoint`

Called once per endpoint, after `beforeGenerate` and the `onlyTags` filter. Receives a single endpoint and must return an endpoint (may be the same or a new object).

**Use cases:** renaming operationIds, adding parameters, changing paths, modifying tags.

### `transformSchema(name: string, schema: Schema): Schema`

Called once per component schema, after this plugin has transformed all endpoints. Receives the schema name and the schema object, must return a schema.

**Use cases:** adding descriptions, changing types, adding discriminators.

### `afterGenerate(files: Record<string, string>, api: OpenAPIModel): void`

Called once after all core files have been generated. Receives the complete output file map (relative path → content) and the parsed OpenAPI model. May add, modify, or delete files.

**Use cases:** emitting hook files (e.g. React Query hooks), adding middleware, writing documentation.

## What a Plugin May Emit

- **Extra files:** Any new file under the output directory (e.g. `hooks.ts`, `middleware.ts`).
- **Extra imports/exports:** May modify existing files to add imports or exports, but must not remove core exports.
- **Model transformations:** May mutate endpoints and schemas via `transformEndpoint`/`transformSchema`; these changes propagate to code generation.

## What a Plugin Must Not Do

- **Mutate shared input outside its hook scope:** Do not mutate `api` or `endpoint` objects outside the hook that receives them.
- **Write outside the output dir:** All emitted paths must stay within the output directory. This is not checked.
- **Overwrite core files:** `client.ts`, `request-helper.ts`, `http-adapter.ts`, `errors.ts`, `types.ts` and `openapi.config.ts`.

## Conflict Resolution

Checked after each `afterGenerate`:

- Adding or modifying a file whose name matches a core file throws, naming the plugin.
- Modifying a file that another plugin added or changed throws, naming both plugins.

Not detected: deleted files, and changes to `services/*` or `coverage-report.md` by a single plugin. A plugin that emits a path an earlier plugin already added is treated as a modification; identical content passes.

**Ordering:** `beforeGenerate` hooks run in registration order. Then, plugin by plugin, `transformEndpoint` and `transformSchema`. Then `afterGenerate` hooks in registration order.

## Error Handling

- Errors thrown by a hook propagate unchanged; the plugin name is not added. The CLI prints the message and exits non-zero (in watch mode it keeps running).
- A plugin with no hooks is harmless and produces no output.

## Plugin Declaration

Every plugin must export an object conforming to the `GeneratorPlugin` interface:

```ts
import type { GeneratorPlugin } from "api-geno";

export const MyPlugin: GeneratorPlugin = {
	name: "my-plugin",
	beforeGenerate(api) { /* ... */ },
	afterGenerate(files, api) { /* ... */ },
};
```

- `name` is required and must be a unique string.
- Register a custom plugin by passing it in the `plugins` array to `generateFromOpenAPI` or `generateFromOpenAPIContent`.
- The CLI `--plugin` flag and `plugins` config key accept built-in plugin names only (`react-query`). Unknown names are skipped with a warning.
- There is no option to disable a registered plugin; leave it out of the list.

## Open Decisions

- **D5 (Plugin trust model/isolation level):** Plugins run in the same process as the generator. They are trusted code; no sandboxing is provided. Plugin authors are responsible for not mutating shared state outside their hooks.