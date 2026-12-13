# Plugin API Contract

`pluginApiVersion: 1`

This document defines the public contract for `api-geno` generator plugins. Plugins hook into the generation pipeline to emit extra files, transform endpoints/schemas, or modify the generated output.

## Lifecycle Hooks

Plugins may implement any subset of the following hooks. All hooks are optional.

### `beforeGenerate(api: OpenAPIModel): void | Promise<void>`

Called once before any generation begins. Receives the full parsed OpenAPI model. May read or mutate the model (endpoints, schemas, servers, etc.). Mutations here are visible to subsequent hooks and to the generator.

**Use cases:** filtering endpoints by tag, enriching schemas, injecting shared configuration.

### `transformEndpoint(endpoint: Endpoint): Endpoint | Promise<Endpoint>`

Called once per endpoint, after `beforeGenerate`. Receives a single endpoint and must return an endpoint (may be the same or a new object).

**Use cases:** renaming operationIds, adding parameters, changing paths, modifying tags.

### `transformSchema(name: string, schema: Schema): Schema | Promise<Schema>`

Called once per component schema, after all endpoints have been transformed. Receives the schema name and the schema object, must return a schema.

**Use cases:** adding descriptions, changing types, adding discriminators.

### `afterGenerate(files: Record<string, string>, api: OpenAPIModel): void | Promise<void>`

Called once after all core files have been generated. Receives the complete output file map (relative path → content) and the parsed OpenAPI model. May add, modify, or delete files.

**Use cases:** emitting hook files (e.g. React Query hooks), adding middleware, writing documentation.

## What a Plugin May Emit

- **Extra files:** Any new file under the output directory (e.g. `hooks.ts`, `middleware.ts`).
- **Extra imports/exports:** May modify existing files to add imports or exports, but must not remove core exports.
- **Model transformations:** May mutate endpoints and schemas via `transformEndpoint`/`transformSchema`; these changes propagate to code generation.

## What a Plugin Must Not Do

- **Mutate shared input outside its hook scope:** Do not mutate `api` or `endpoint` objects outside the hook that receives them, except as explicitly allowed by that hook's signature.
- **Write outside the output dir:** All emitted files must be within the generator's output directory.
- **Overwrite core files:** Must not replace files emitted by the generator core (client.ts, request-helper.ts, http-adapter.ts, errors.ts, types.ts, openapi.config.ts). If a plugin attempts to emit a file at a core path, the generator must raise a conflict error.

## Conflict Resolution

- **File path collisions:** If two plugins emit the same relative path, the generator must fail with a clear error naming both plugins and the conflicting path. Plugins are applied in registration order; the collision is detected at emit time.
- **Ordering:** Plugins run in the order they are registered. `beforeGenerate` hooks run in order, then `transformEndpoint`/`transformSchema` run per-item in order, then `afterGenerate` hooks run in order.
- **Plugin-disabled:** A plugin may be disabled via config (e.g. `--no-plugin` or a config flag). When disabled, none of its hooks run and it emits no output.

## Error Handling

- If a plugin hook throws, the generator must catch the error, wrap it with the plugin's name, and exit non-zero. The error message must include the plugin name so the operator can identify the faulty plugin.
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
- The plugin is registered by passing it in the `plugins` array to `generateFromOpenAPI`, `generateFromOpenAPIContent`, or via the CLI `--plugin` flag.

## Open Decisions

- **D5 (Plugin trust model/isolation level):** Plugins run in the same process as the generator. They are trusted code; no sandboxing is provided. Plugin authors are responsible for not mutating shared state outside their hooks.