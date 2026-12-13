import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "bun";
import { generateSdk } from "../harness/generate";
import { makeTempDir } from "../harness/tmp";
import { typecheck } from "../harness/tsc";

const json = (schema: unknown) => ({
	description: "ok",
	content: { "application/json": { schema } },
});

function spec(paths: unknown, schemas: unknown = {}) {
	return JSON.stringify({
		openapi: "3.1.0",
		info: { title: "T", version: "1" },
		paths,
		components: { schemas },
	});
}

const getThing = (schema: unknown, status = "200", tags = ["Things"]) => ({
	"/things": {
		get: {
			operationId: "getThing",
			tags,
			responses: { [status]: json(schema) },
		},
	},
});

describe("null in a schema", () => {
	const nullables = {
		type: "object",
		properties: {
			a: { anyOf: [{ type: "string" }, { type: "null" }] },
			b: { type: ["string", "null"] },
			c: { oneOf: [{ $ref: "#/components/schemas/U" }, { type: "null" }] },
			d: { $ref: "#/components/schemas/U", nullable: true },
			e: { type: "array", items: { type: ["integer", "null"] } },
		},
		required: ["a", "b", "c", "d", "e"],
	};
	const source = spec(getThing({ $ref: "#/components/schemas/T" }), {
		T: nullables,
		U: { type: "object", properties: { x: { type: "string" } } },
	});

	test("zod schemas accept null and nothing wider", async () => {
		const sdk = await generateSdk({ spec: source });
		const { TSchema } = await import(path.join(sdk.dir, "types.ts"));
		const ok = { a: null, b: null, c: null, d: null, e: [null, 1] };
		expect(TSchema.safeParse(ok).success).toBe(true);
		for (const key of ["a", "b", "c", "d"]) {
			expect(TSchema.safeParse({ ...ok, [key]: 5 }).success).toBe(false);
		}
	});

	test("types without zod keep the null", async () => {
		const types = (await generateSdk({ spec: source, noZod: true })).read(
			"types.ts",
		);
		expect(types).toContain("a: string | null");
		expect(types).toContain("b: string | null");
		expect(types).toContain("c: U | null");
		expect(types).toContain("d: U | null");
		expect(types).toContain("e: (number | null)[]");
	});
});

describe("response types", () => {
	const item = { type: "object", properties: { id: { type: "string" } } };

	for (const [label, schema, status] of [
		["an unnamed array", { type: "array", items: item }, "200"],
		["an unnamed object", item, "200"],
		["a 202 answer", item, "202"],
	] as const) {
		test(`${label} is typed`, async () => {
			const sdk = await generateSdk({
				spec: spec(getThing(schema, status)),
			});
			const service = sdk.read("services/ThingsService.ts");
			expect(service).toContain("Result<getThingResponse, AppError>");
			expect((await typecheck(sdk.dir)).diagnostics).toEqual([]);
		});
	}
});

describe("--no-zod", () => {
	test("references no schema and needs no zod", async () => {
		const sdk = await generateSdk({
			noZod: true,
			spec: spec({
				"/things": {
					post: {
						operationId: "addThing",
						parameters: [
							{ name: "q", in: "query", schema: { type: "string" } },
						],
						requestBody: json({
							type: "object",
							properties: { id: { type: "string" } },
						}),
						responses: {},
					},
				},
			}),
		});
		const all = Object.values(sdk.files).join("\n");
		expect(all).not.toContain("'zod'");
		expect(all).not.toContain('"zod"');
		expect(all).not.toMatch(/(body|params)Schema: \w+Schema/);
		expect((await typecheck(sdk.dir)).diagnostics).toEqual([]);
	});
});

describe("tag names", () => {
	test("punctuation in a tag gives a valid identifier", async () => {
		const sdk = await generateSdk({
			spec: spec(getThing({ type: "string" }, "200", ["Recordings (admin)"])),
		});
		expect(Object.keys(sdk.files)).toContain(
			"services/RecordingsAdminService.ts",
		);
		expect((await typecheck(sdk.dir)).diagnostics).toEqual([]);
	});
});

describe("generated client under strict settings", () => {
	test("passes noUncheckedIndexedAccess", async () => {
		const sdk = await generateSdk({
			spec: spec(getThing({ type: "string" })),
		});
		expect((await typecheck(sdk.dir, "noUncheckedIndex")).diagnostics).toEqual(
			[],
		);
	});
});

describe("CLI: input and output from the config file", () => {
	const cli = path.resolve("src/cli.ts");

	test("generate needs no flags", () => {
		const dir = makeTempDir();
		fs.writeFileSync(path.join(dir, "spec.json"), spec({}));
		fs.writeFileSync(
			path.join(dir, "api-geno.config.json"),
			JSON.stringify({ input: "spec.json", output: "out" }),
		);
		const run = spawnSync(["bun", "run", cli, "generate"], { cwd: dir });
		expect(run.exitCode).toBe(0);
		expect(fs.existsSync(path.join(dir, "out", "client.ts"))).toBe(true);
	});

	test("generate still says so when there is no input at all", () => {
		const run = spawnSync(["bun", "run", cli, "generate"], {
			cwd: makeTempDir(),
		});
		expect(run.exitCode).not.toBe(0);
		expect(run.stderr.toString() + run.stdout.toString()).toContain(
			"Missing input",
		);
	});
});
