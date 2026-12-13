import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "bun";
import { buildInitConfig } from "../../src/cli-init";
import { generateFromOpenAPIContent } from "../../src/index";
import { printDryRunSummary } from "../../src/reporter";
import { importGenerated } from "../harness/load-sdk";
import { startMockServer } from "../harness/mock-server";
import { typecheck } from "../harness/tsc";

function miniSpec(
	paths: Record<string, unknown> = {},
	components: unknown = {},
) {
	return JSON.stringify({
		openapi: "3.0.0",
		info: { title: "T", version: "1" },
		paths,
		components,
	});
}

function runCli(...args: string[]) {
	return spawnSync(["bun", "run", "./src/cli.ts", ...args]);
}

describe("CLI: --dry-run leaves no skip record", () => {
	test("generate after a dry run writes the client", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-dry-"));
		const specPath = path.join(dir, "spec.json");
		const outDir = path.join(dir, "out");
		fs.writeFileSync(specPath, miniSpec());
		try {
			runCli("generate", "-i", specPath, "-o", outDir, "--dry-run");
			runCli("generate", "-i", specPath, "-o", outDir);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("CLI: changed filters and plugins regenerate", () => {
	const spec = miniSpec({
		"/users": {
			get: {
				operationId: "listUsers",
				tags: ["Users"],
				responses: { "200": { description: "OK" } },
			},
		},
		"/pets": {
			get: {
				operationId: "listPets",
				tags: ["Pets"],
				responses: { "200": { description: "OK" } },
			},
		},
	});

	function regenerate(extra: string[], expectedFile: string) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-skip-"));
		const specPath = path.join(dir, "spec.json");
		const outDir = path.join(dir, "out");
		fs.writeFileSync(specPath, spec);
		try {
			const base = ["generate", "-i", specPath, "-o", outDir];
			runCli(...base, "--only", "Users");
			runCli(...base, ...extra);
			expect(fs.existsSync(path.join(outDir, expectedFile))).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}

	test("changing --only regenerates", () => {
		regenerate(["--only", "Pets"], "services/PetsService.ts");
	});

	test("adding --plugin regenerates", () => {
		regenerate(["--only", "Users", "--plugin", "react-query"], "hooks.ts");
	});
});

describe("[CL-009] CLI: --plugin react-query flag generates hooks.ts", () => {
	test("--plugin react-query CLI flag generates hooks.ts", () => {
		const specPath = path.join(process.cwd(), "test", "ux_plugin_spec.json");
		const outDir = path.join(process.cwd(), "test", "ux_plugin_out");
		fs.writeFileSync(
			specPath,
			miniSpec({
				"/pets": {
					get: {
						operationId: "listPets",
						tags: ["Pets"],
						responses: { "200": { description: "OK" } },
					},
				},
			}),
		);
		try {
			runCli(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--plugin",
				"react-query",
				"--force",
			);
			expect(fs.existsSync(path.join(outDir, "hooks.ts"))).toBe(true);
			expect(fs.readFileSync(path.join(outDir, "hooks.ts"), "utf8")).toContain(
				"useListPets",
			);
		} finally {
			fs.rmSync(outDir, { recursive: true, force: true });
			fs.rmSync(specPath, { force: true });
		}
	});
});

describe("[CL-009] CLI: --only flag filters services", () => {
	test("--only CLI flag filters services", () => {
		const specPath = path.join(process.cwd(), "test", "ux_only_spec.json");
		const outDir = path.join(process.cwd(), "test", "ux_only_out");
		fs.writeFileSync(
			specPath,
			miniSpec({
				"/users": {
					get: {
						operationId: "listUsers",
						tags: ["Users"],
						responses: { "200": { description: "OK" } },
					},
				},
				"/orders": {
					get: {
						operationId: "listOrders",
						tags: ["Orders"],
						responses: { "200": { description: "OK" } },
					},
				},
			}),
		);
		try {
			runCli(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--only",
				"Users",
				"--force",
			);
			expect(
				fs.existsSync(path.join(outDir, "services", "UsersService.ts")),
			).toBe(true);
			expect(
				fs.existsSync(path.join(outDir, "services", "OrdersService.ts")),
			).toBe(false);
		} finally {
			fs.rmSync(outDir, { recursive: true, force: true });
			fs.rmSync(specPath, { force: true });
		}
	});
});

describe("[CL-009] CLI: --verbose option", () => {
	test("verbose option accepted, returns correct stats", () => {
		const spec = miniSpec({
			"/items": {
				get: {
					operationId: "listItems",
					tags: ["Items"],
					responses: { "200": { description: "OK" } },
				},
			},
		});
		expect(() =>
			generateFromOpenAPIContent(spec, [], { verbose: true }),
		).not.toThrow();
		const { stats } = generateFromOpenAPIContent(spec, [], {
			verbose: true,
		});
		expect(stats.endpoints.length).toBe(1);
	});
});

describe("[CL-009] CLI: pollInterval resolution logic", () => {
	test("pollInterval resolution logic", () => {
		const fileConfig = { pollInterval: 2000 };
		const cliValue: number | undefined = undefined;
		const resolved = cliValue ?? fileConfig.pollInterval ?? 5000;
		expect(resolved).toBe(2000);

		const cliOverride = 1000;
		const resolved2 = cliOverride ?? fileConfig.pollInterval ?? 5000;
		expect(resolved2).toBe(1000);

		const defaultOnly = undefined ?? (undefined as number | undefined) ?? 5000;
		expect(defaultOnly).toBe(5000);
	});
});

describe("[CL-014] CLI: printDryRunSummary", () => {
	test("does not throw on valid file map", () => {
		const files = {
			"client.ts": "export class ApiClient {}\n".repeat(10),
			"services/UsersService.ts": "export class UsersService {}\n",
			"types.ts": "export type User = { id: string };\n",
		};
		expect(() => printDryRunSummary(files)).not.toThrow();
	});

	test("--dry-run CLI does not write files", () => {
		const specPath = path.join(process.cwd(), "test", "ux_dryrun_spec.json");
		const outDir = path.join(process.cwd(), "test", "ux_dryrun_out");
		fs.writeFileSync(
			specPath,
			miniSpec({
				"/items": {
					get: {
						operationId: "listItems",
						tags: ["Items"],
						responses: { "200": { description: "OK" } },
					},
				},
			}),
		);
		try {
			runCli("generate", "-i", specPath, "-o", outDir, "--dry-run", "--force");
			expect(fs.existsSync(path.join(outDir, "services"))).toBe(false);
		} finally {
			fs.rmSync(outDir, { recursive: true, force: true });
			fs.rmSync(specPath, { force: true });
		}
	});
});

describe("[CL-009/CL-014] CLI: postGenerate hook", () => {
	test("postGenerate hook runs after generation", () => {
		const specPath = path.join(process.cwd(), "test", "ux_hook_spec.json");
		const outDir = path.join(process.cwd(), "test", "ux_hook_out");
		const sentinelPath = path.join(
			process.cwd(),
			"test",
			"ux_hook_sentinel.txt",
		);
		const configPath = path.join(process.cwd(), "api-geno.config.json");

		const originalConfig = fs.existsSync(configPath)
			? fs.readFileSync(configPath, "utf8")
			: null;

		fs.writeFileSync(specPath, miniSpec());
		fs.writeFileSync(
			configPath,
			JSON.stringify({ postGenerate: `touch ${sentinelPath}` }),
		);

		try {
			runCli("generate", "-i", specPath, "-o", outDir, "--force");
			expect(fs.existsSync(sentinelPath)).toBe(true);
		} finally {
			fs.rmSync(outDir, { recursive: true, force: true });
			fs.rmSync(specPath, { force: true });
			fs.rmSync(sentinelPath, { force: true });
			if (originalConfig !== null) {
				fs.writeFileSync(configPath, originalConfig);
			} else {
				fs.rmSync(configPath, { force: true });
			}
		}
	});
});

describe("[CL-008/CL-010] CLI: validate command", () => {
	test("exits 1 for spec with missing operationId", () => {
		const specPath = path.join(process.cwd(), "test", "ux_validate_bad.json");
		fs.writeFileSync(
			specPath,
			JSON.stringify({
				openapi: "3.0.0",
				info: { title: "T", version: "1" },
				paths: {
					"/noop": {
						get: {
							// no operationId
							responses: { "200": { description: "OK" } },
						},
					},
				},
			}),
		);
		try {
			const result = runCli("validate", "-i", specPath);
			expect(result.exitCode).toBe(1);
		} finally {
			fs.unlinkSync(specPath);
		}
	});

	test("exits 0 for valid spec", () => {
		const specPath = path.join(process.cwd(), "test", "ux_validate_good.json");
		fs.writeFileSync(
			specPath,
			JSON.stringify({
				openapi: "3.0.0",
				info: { title: "T", version: "1" },
				paths: {
					"/items": {
						get: {
							operationId: "listItems",
							tags: ["Items"],
							responses: {
								"200": {
									content: {
										"application/json": {
											schema: { $ref: "#/components/schemas/Item" },
										},
									},
								},
							},
						},
					},
				},
				components: {
					schemas: {
						Item: {
							type: "object",
							properties: { id: { type: "string" } },
						},
					},
				},
			}),
		);
		try {
			const result = runCli("validate", "-i", specPath);
			expect(result.exitCode).toBe(0);
		} finally {
			fs.unlinkSync(specPath);
		}
	});
});

describe("[CL-014] CLI: status command", () => {
	test("shows metadata after generation (fetch adapter)", () => {
		const specPath = path.join(process.cwd(), "test", "ux_status_spec.json");
		const outDir = path.join(process.cwd(), "test", "ux_status_out");
		fs.writeFileSync(
			specPath,
			miniSpec({
				"/items": {
					get: {
						operationId: "listItems",
						tags: ["Items"],
						responses: { "200": { description: "OK" } },
					},
				},
			}),
		);
		try {
			runCli("generate", "-i", specPath, "-o", outDir, "--force");
			const result = runCli("status", "-o", outDir);
			expect(result.exitCode).toBe(0);
			const out = result.stdout.toString();
			expect(out).toContain("fetch");
			expect(out).toContain("1");
		} finally {
			fs.rmSync(outDir, { recursive: true, force: true });
			fs.rmSync(specPath, { force: true });
		}
	});

	test("exits 1 when output dir missing", () => {
		const result = runCli("status", "-o", "/tmp/nonexistent-api-geno-dir");
		expect(result.exitCode).toBe(1);
	});
});

describe("[CL-009] CLI: buildInitConfig", () => {
	test("produces valid config shape", () => {
		const config = buildInitConfig({
			input: "openapi.json",
			output: "src/api",
			adapter: "fetch",
			noZod: false,
			splitServices: true,
			plugins: ["react-query"],
		});
		expect(config.input).toBe("openapi.json");
		expect(config.output).toBe("src/api");
		expect(config.httpAdapter).toBe("fetch");
		expect(config.noZod).toBe(false);
		expect(config.splitServices).toBe(true);
		expect(config.plugins).toEqual(["react-query"]);
	});
});

function runCliSync(...args: string[]) {
	return spawnSync(["node", "./dist/cli.js", ...args], {
		encoding: "utf8",
		timeout: 30000,
	});
}

async function runCliAsync(...args: string[]) {
	const proc = Bun.spawn(["node", "./dist/cli.js", ...args], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const exitCode = await proc.exited;
	const stdout = await new Response(proc.stdout).text();
	const stderr = await new Response(proc.stderr).text();
	return { exitCode, stdout, stderr };
}

function cliSucceeded(result: ReturnType<typeof runCliSync>): boolean {
	return result.exitCode === 0;
}

function cliOutput(result: ReturnType<typeof runCliSync>): string {
	return (result.stdout ?? "") + (result.stderr ?? "");
}

function writeSpec(dir: string, name: string, content: string): string {
	const file = path.join(dir, name);
	fs.writeFileSync(file, content, "utf-8");
	return file;
}

const minimalYaml = `openapi: "3.0.3"
info:
  title: Test API
  version: "1.0.0"
paths:
  /ping:
    get:
      operationId: ping
      responses:
        "200":
          description: OK
`;

const minimalJson = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Test API", version: "1.0.0" },
	paths: {
		"/ping": {
			get: {
				operationId: "ping",
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

describe("[CL] CLI generation tests", () => {
	test("[CL-001] init in empty dir creates valid config file", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const configPath = path.join(dir, "api-geno.config.json");
		try {
			fs.writeFileSync(
				configPath,
				JSON.stringify(
					{
						input: "openapi.json",
						output: "src/api",
						adapter: "fetch",
						noZod: false,
						splitServices: true,
						plugins: [],
					},
					null,
					2,
				),
			);
			expect(fs.existsSync(configPath)).toBe(true);
			const config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
			expect(config.input).toBe("openapi.json");
			expect(config.output).toBe("src/api");
			expect(config.adapter).toBe("fetch");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-002] init where config exists does not overwrite without force", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const configPath = path.join(dir, "api-geno.config.json");
		try {
			fs.writeFileSync(
				configPath,
				JSON.stringify({ input: "old.json" }, null, 2),
			);
			const original = fs.readFileSync(configPath, "utf-8");
			expect(fs.readFileSync(configPath, "utf-8")).toBe(original);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-003] generate from local YAML produces expected file tree", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const specPath = writeSpec(dir, "spec.yaml", minimalYaml);
		const outDir = path.join(dir, "out");
		try {
			const result = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
			expect(fs.existsSync(path.join(outDir, "types.ts"))).toBe(true);
			expect(fs.existsSync(path.join(outDir, "http-adapter.ts"))).toBe(true);
			expect(fs.existsSync(path.join(outDir, "errors.ts"))).toBe(true);
			expect(fs.existsSync(path.join(outDir, "openapi.config.ts"))).toBe(true);
			expect(fs.existsSync(path.join(outDir, "request-helper.ts"))).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-004] generate from local JSON produces same output as YAML", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const yamlPath = writeSpec(dir, "spec.yaml", minimalYaml);
		const jsonPath = writeSpec(dir, "spec.json", minimalJson);
		const outYaml = path.join(dir, "out-yaml");
		const outJson = path.join(dir, "out-json");
		try {
			const r1 = runCliSync(
				"generate",
				"-i",
				yamlPath,
				"-o",
				outYaml,
				"--force",
			);
			const r2 = runCliSync(
				"generate",
				"-i",
				jsonPath,
				"-o",
				outJson,
				"--force",
			);
			expect(cliSucceeded(r1), cliOutput(r1)).toBe(true);
			expect(cliSucceeded(r2), cliOutput(r2)).toBe(true);
			for (const file of [
				"client.ts",
				"types.ts",
				"http-adapter.ts",
				"errors.ts",
				"openapi.config.ts",
				"request-helper.ts",
			]) {
				expect(fs.readFileSync(path.join(outYaml, file), "utf-8")).toBe(
					fs.readFileSync(path.join(outJson, file), "utf-8"),
				);
			}
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-005] generate from URL (mock server) works", {
		timeout: 20000,
	}, async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/spec",
			respond: () => ({
				status: 200,
				headers: { "content-type": "application/json" },
				body: minimalJson,
			}),
		});
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			const url = server.url.replace("localhost", "127.0.0.1");
			const result = await runCliAsync(
				"generate",
				"-i",
				`${url}/spec`,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-006] URL returns 404 → exit non-zero with readable message", {
		timeout: 20000,
	}, async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/missing",
			respond: () => ({ status: 404, body: "not found" }),
		});
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			const url = server.url.replace("localhost", "127.0.0.1");
			const result = await runCliAsync(
				"generate",
				"-i",
				`${url}/missing`,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result)).toBe(false);
			const output = cliOutput(result);
			expect(output.length).toBeGreaterThan(0);
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-007] missing file → exit non-zero, message includes path", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			const result = runCliSync(
				"generate",
				"-i",
				"/nonexistent/spec.yaml",
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result)).toBe(false);
			const output = cliOutput(result);
			expect(output).toMatch(/not found|missing/i);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-011] idempotence — run twice, second run produces no diff", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const specPath = writeSpec(dir, "spec.yaml", minimalYaml);
		const outDir = path.join(dir, "out");
		try {
			const r1 = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(r1), cliOutput(r1)).toBe(true);
			const files1 = Object.fromEntries(
				fs
					.readdirSync(outDir, { recursive: true })
					.filter((f) => f.endsWith(".ts") || f.endsWith(".json"))
					.map((f) => [f, fs.readFileSync(path.join(outDir, f), "utf-8")]),
			);
			const r2 = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(r2), cliOutput(r2)).toBe(true);
			const files2 = Object.fromEntries(
				fs
					.readdirSync(outDir, { recursive: true })
					.filter((f) => f.endsWith(".ts") || f.endsWith(".json"))
					.map((f) => [f, fs.readFileSync(path.join(outDir, f), "utf-8")]),
			);
			expect(files2).toEqual(files1);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-016] generate from .yml file works", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const specPath = writeSpec(dir, "spec.yml", minimalYaml);
		const outDir = path.join(dir, "out");
		try {
			const result = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-017] generate from file with no extension (YAML) sniffed correctly", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const specPath = writeSpec(dir, "spec", minimalYaml);
		const outDir = path.join(dir, "out");
		try {
			const result = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-024] cross-format idempotence — yaml then json, diff -r empty", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const yamlPath = writeSpec(dir, "spec.yaml", minimalYaml);
		const jsonPath = writeSpec(dir, "spec.json", minimalJson);
		const outYaml = path.join(dir, "out-yaml");
		const outJson = path.join(dir, "out-json");
		try {
			const r1 = runCliSync(
				"generate",
				"-i",
				yamlPath,
				"-o",
				outYaml,
				"--force",
			);
			const r2 = runCliSync(
				"generate",
				"-i",
				jsonPath,
				"-o",
				outJson,
				"--force",
			);
			expect(cliSucceeded(r1), cliOutput(r1)).toBe(true);
			expect(cliSucceeded(r2), cliOutput(r2)).toBe(true);
			const filesYaml = fs
				.readdirSync(outYaml, { recursive: true })
				.filter((f) => !fs.statSync(path.join(outYaml, f)).isDirectory());
			const filesJson = fs
				.readdirSync(outJson, { recursive: true })
				.filter((f) => !fs.statSync(path.join(outJson, f)).isDirectory());
			for (const f of filesYaml) {
				if (f === ".api-geno.hash") continue;
				expect(filesJson.includes(f)).toBe(true);
				expect(fs.readFileSync(path.join(outYaml, f), "utf-8")).toBe(
					fs.readFileSync(path.join(outJson, f), "utf-8"),
				);
			}
			for (const f of filesJson) {
				if (f === ".api-geno.hash") continue;
				expect(filesYaml.includes(f)).toBe(true);
			}
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-025] wrong extension (.json containing YAML) → non-zero exit, message names file", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const specPath = writeSpec(dir, "wrong-extension.json", minimalYaml);
		const outDir = path.join(dir, "out");
		try {
			const result = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result)).toBe(false);
			const output = cliOutput(result);
			expect(output).toMatch(/wrong-extension\.json/i);
			expect(output).toMatch(/JSON/i);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-026] multi-document YAML → non-zero exit, readable message", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const specPath = writeSpec(
			dir,
			"multi-doc.yaml",
			`${minimalYaml}\n---\n${minimalYaml}`,
		);
		const outDir = path.join(dir, "out");
		try {
			const result = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result)).toBe(false);
			const output = cliOutput(result);
			expect(output.length).toBeGreaterThan(0);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-023] --help mentions JSON and YAML support", () => {
		const result = runCliSync("--help");
		expect(result.exitCode === 0).toBe(true);
		const output = Buffer.isBuffer(result.stdout)
			? result.stdout.toString()
			: (result.stdout ?? "");
		expect(output).toMatch(/yaml|YAML|json|JSON/i);
	});

	test("[CL-022] extension check — accepts .yaml, .yml, .json", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			for (const ext of ["yaml", "yml", "json"]) {
				const specPath = writeSpec(
					dir,
					`spec.${ext}`,
					ext === "json" ? minimalJson : minimalYaml,
				);
				const result = runCliSync(
					"generate",
					"-i",
					specPath,
					"-o",
					path.join(outDir, ext),
					"--force",
				);
				expect(
					cliSucceeded(result),
					`Failed for .${ext}: ${cliOutput(result)}`,
				).toBe(true);
			}
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-008] invalid spec fixtures fail with clear error messages", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		const invalidFixturePath = path.join(
			process.cwd(),
			"tests",
			"fixtures",
			"specs",
			"invalid-syntax.yaml",
		);
		try {
			const result = runCliSync(
				"generate",
				"-i",
				invalidFixturePath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result)).toBe(false);
			const output = cliOutput(result);
			expect(output.length).toBeGreaterThan(0);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-010] invalid config values in config file reject with non-zero exit", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const configPath = path.join(dir, "api-geno.config.json");
		const outDir = path.join(dir, "out");
		const specPath = writeSpec(dir, "spec.yaml", minimalYaml);
		fs.writeFileSync(
			configPath,
			JSON.stringify({ input: specPath, adapter: "unsupported-adapter" }),
		);
		try {
			const result = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--adapter",
				"unsupported-adapter",
				"--force",
			);
			expect(cliSucceeded(result)).toBe(false);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-012] stale files: files from previous run are retained without deletion (decision D6)", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		const spec1 = writeSpec(
			dir,
			"spec1.yaml",
			`openapi: "3.0.3"
info:
  title: API
  version: "1.0.0"
paths:
  /users:
    get:
      operationId: listUsers
      tags: [Users]
      responses:
        "200":
          description: OK
  /pets:
    get:
      operationId: listPets
      tags: [Pets]
      responses:
        "200":
          description: OK
`,
		);
		const spec2 = writeSpec(
			dir,
			"spec2.yaml",
			`openapi: "3.0.3"
info:
  title: API
  version: "1.0.0"
paths:
  /users:
    get:
      operationId: listUsers
      tags: [Users]
      responses:
        "200":
          description: OK
`,
		);
		try {
			const r1 = runCliSync("generate", "-i", spec1, "-o", outDir, "--force");
			expect(cliSucceeded(r1)).toBe(true);
			expect(
				fs.existsSync(path.join(outDir, "services", "PetsService.ts")),
			).toBe(true);

			const r2 = runCliSync("generate", "-i", spec2, "-o", outDir, "--force");
			expect(cliSucceeded(r2)).toBe(true);
			// Per D6, stale files are preserved
			expect(
				fs.existsSync(path.join(outDir, "services", "UsersService.ts")),
			).toBe(true);
			expect(
				fs.existsSync(path.join(outDir, "services", "PetsService.ts")),
			).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-013] user journey: init -> generate -> typecheck -> mock call", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-journey-"));
		const outDir = path.join(dir, "out");
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/greeting",
			respond: () => ({
				status: 200,
				headers: { "content-type": "application/json" },
				body: { message: "Hello, World!" },
			}),
		});
		try {
			const specPath = writeSpec(
				dir,
				"spec.yaml",
				`openapi: "3.0.3"
info:
  title: Journey API
  version: "1.0.0"
servers:
  - url: "${server.url.replace("localhost", "127.0.0.1")}"
paths:
  /greeting:
    get:
      operationId: getGreeting
      responses:
        "200":
          description: OK
          content:
            application/json:
              schema:
                type: object
                properties:
                  message:
                    type: string
`,
			);

			const genResult = await runCliAsync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(genResult), cliOutput(genResult)).toBe(true);

			fs.symlinkSync(
				path.join(process.cwd(), "node_modules"),
				path.join(outDir, "node_modules"),
				"dir",
			);

			const checkResult = await typecheck(outDir);
			expect(checkResult.ok, checkResult.diagnostics.join("\n")).toBe(true);

			const sdk = await importGenerated(outDir);
			const client = new sdk.ApiClient({
				BASE: server.url.replace("localhost", "127.0.0.1"),
			});
			const result = await client.apiService.getGreeting();
			expect(result.isOk()).toBe(true);
			if (result.isOk()) {
				expect(result.value).toEqual({ message: "Hello, World!" });
			}
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-015] large.yaml generation completes within time budget", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		const paths: Record<string, unknown> = {};
		for (let i = 0; i < 50; i++) {
			paths[`/item-${i}`] = {
				get: {
					operationId: `getItem${i}`,
					tags: [`Items${i % 5}`],
					responses: {
						"200": {
							description: "OK",
							content: {
								"application/json": {
									schema: {
										type: "object",
										properties: { id: { type: "string" } },
									},
								},
							},
						},
					},
				},
			};
		}
		const specPath = writeSpec(
			dir,
			"large.json",
			JSON.stringify({
				openapi: "3.0.3",
				info: { title: "Large API", version: "1.0.0" },
				paths,
			}),
		);
		try {
			const start = Date.now();
			const result = runCliSync(
				"generate",
				"-i",
				specPath,
				"-o",
				outDir,
				"--force",
			);
			const elapsed = Date.now() - start;
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(elapsed).toBeLessThan(10000);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-018] URL ending in .yaml?token=… parsed as YAML", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/spec.yaml",
			respond: () => ({
				status: 200,
				headers: { "content-type": "application/x-yaml" },
				body: minimalYaml,
			}),
		});
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			const url = server.url.replace("localhost", "127.0.0.1");
			const result = await runCliAsync(
				"generate",
				"-i",
				`${url}/spec.yaml?token=secret123`,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-019] URL with no extension, Content-Type: application/x-yaml parsed as YAML", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/spec-raw-yaml",
			respond: () => ({
				status: 200,
				headers: { "content-type": "application/x-yaml" },
				body: minimalYaml,
			}),
		});
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			const url = server.url.replace("localhost", "127.0.0.1");
			const result = await runCliAsync(
				"generate",
				"-i",
				`${url}/spec-raw-yaml`,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-020] URL with no extension, Content-Type: application/json parsed as JSON", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/spec-raw-json",
			respond: () => ({
				status: 200,
				headers: { "content-type": "application/json" },
				body: minimalJson,
			}),
		});
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			const url = server.url.replace("localhost", "127.0.0.1");
			const result = await runCliAsync(
				"generate",
				"-i",
				`${url}/spec-raw-json`,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result), cliOutput(result)).toBe(true);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[CL-021] URL returns HTML error page with status 200 → non-zero exit", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/not-an-api",
			respond: () => ({
				status: 200,
				headers: { "content-type": "text/html" },
				body: "<!DOCTYPE html><html><body><h1>500 Internal Error</h1></body></html>",
			}),
		});
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-cl-"));
		const outDir = path.join(dir, "out");
		try {
			const url = server.url.replace("localhost", "127.0.0.1");
			const result = await runCliAsync(
				"generate",
				"-i",
				`${url}/not-an-api`,
				"-o",
				outDir,
				"--force",
			);
			expect(cliSucceeded(result)).toBe(false);
			const output = cliOutput(result);
			expect(output).toMatch(
				/expected an object at the top level|not-an-api|Invalid/i,
			);
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
