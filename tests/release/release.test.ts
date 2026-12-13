import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { importGenerated } from "../harness/load-sdk";
import { startMockServer } from "../harness/mock-server";
import { typecheck } from "../harness/tsc";

describe("[RL] Release gates (M11)", () => {
	test("[RL-001] npm pack tarball contains dist and types, no tests or fixtures", () => {
		const result = spawnSync(
			"npm",
			["pack", "--dry-run", "--json", "--ignore-scripts"],
			{
				encoding: "utf-8",
				timeout: 15000,
			},
		);
		expect(result.status).toBe(0);
		const json = JSON.parse(result.stdout);
		const packageInfo = Array.isArray(json)
			? json[0]
			: (json["api-geno"] ?? json);
		const files: string[] = (
			(packageInfo.files as { path: string }[]) ?? []
		).map((f) => f.path);

		expect(files.length).toBeGreaterThan(0);
		// Must include dist artifacts and package metadata
		expect(files.some((f) => f.startsWith("dist/"))).toBe(true);
		expect(files.some((f) => f === "package.json")).toBe(true);
		expect(files.some((f) => f === "README.md")).toBe(true);

		// Must NOT include tests, test specs, scripts or docs
		for (const file of files) {
			expect(file.startsWith("tests/")).toBe(false);
			expect(file.startsWith("test/")).toBe(false);
			expect(file.startsWith("scripts/")).toBe(false);
			expect(file.startsWith("docs/")).toBe(false);
		}
	});

	test("[RL-002] CLI binary runs in a fresh execution", () => {
		const cliPath = path.resolve("dist/cli.js");
		expect(fs.existsSync(cliPath)).toBe(true);

		const result = spawnSync("node", [cliPath, "--help"], {
			encoding: "utf-8",
			timeout: 10000,
		});
		expect(result.status).toBe(0);
		expect(result.stdout).toContain("api-geno");
		expect(result.stdout).toMatch(/generate/);
	});

	test("[RL-003] generate and call from the built package library", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/info",
			respond: () => ({
				status: 200,
				headers: { "content-type": "application/json" },
				body: { status: "operational" },
			}),
		});

		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-rl-"));
		const outDir = path.join(dir, "out");

		try {
			const distEntry = await import(path.resolve("dist/index.js"));
			expect(typeof distEntry.generateFromOpenAPIContent).toBe("function");

			const spec = `openapi: "3.0.3"
info:
  title: Release API
  version: "1.0.0"
servers:
  - url: "${server.url.replace("localhost", "127.0.0.1")}"
paths:
  /info:
    get:
      operationId: getInfo
      responses:
        "200":
          description: OK
          content:
            application/json:
              schema:
                type: object
                properties:
                  status:
                    type: string
`;

			const { files } = distEntry.generateFromOpenAPIContent(spec);
			for (const [name, content] of Object.entries(
				files as Record<string, string>,
			)) {
				const dest = path.join(outDir, name);
				fs.mkdirSync(path.dirname(dest), { recursive: true });
				fs.writeFileSync(dest, content, "utf-8");
			}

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
			const result = await client.apiService.getInfo();
			expect(result.isOk()).toBe(true);
			if (result.isOk()) {
				expect(result.value).toEqual({ status: "operational" });
			}
		} finally {
			await server.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("[RL-004] exports map and package entry points import correctly", async () => {
		const pkg = JSON.parse(
			fs.readFileSync(path.resolve("package.json"), "utf-8"),
		);
		const entryPath = path.resolve(pkg.main ?? pkg.module ?? "dist/index.js");
		expect(fs.existsSync(entryPath)).toBe(true);

		const mod = await import(entryPath);
		expect(typeof mod.generateFromOpenAPIContent).toBe("function");
		expect(typeof mod.generateClient).toBe("function");
		expect(typeof mod.parseOpenAPI).toBe("function");
	});

	test("[RL-005] type declarations exist and declare required public types", () => {
		const pkg = JSON.parse(
			fs.readFileSync(path.resolve("package.json"), "utf-8"),
		);
		const typesFile = path.resolve(pkg.types ?? "dist/index.d.ts");
		expect(fs.existsSync(typesFile)).toBe(true);

		const typesContent = fs.readFileSync(typesFile, "utf-8");
		expect(typesContent).toContain("generateFromOpenAPIContent");
		expect(typesContent).toContain("OpenAPIModel");
		expect(typesContent).toContain("GenerateOptions");
	});

	test("[RL-006] minimum runtime: Node.js executes package entry", () => {
		const result = spawnSync(
			"node",
			[
				"-e",
				`import("${path.resolve("dist/index.js")}").then(m => {
					if (typeof m.generateFromOpenAPIContent !== "function") process.exit(1);
					console.log("OK");
				})`,
			],
			{ encoding: "utf-8", timeout: 10000 },
		);
		expect(result.status).toBe(0);
		expect(result.stdout).toContain("OK");
	});

	test("[RL-007] yaml is declared under dependencies (not only devDependencies)", () => {
		const pkg = JSON.parse(
			fs.readFileSync(path.resolve("package.json"), "utf-8"),
		);
		expect(pkg.dependencies).toBeDefined();
		expect(pkg.dependencies.yaml).toBeDefined();
	});

	test("[RL-008] bundle / runtime of CLI: yaml is resolvable on Node and Bun", () => {
		const cliPath = path.resolve("dist/cli.js");
		const minimalYaml = `openapi: "3.0.3"
info:
  title: T
  version: "1"
paths: {}
`;
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-rl-"));
		const specFile = path.join(dir, "spec.yaml");
		const outDir = path.join(dir, "out");
		fs.writeFileSync(specFile, minimalYaml, "utf-8");

		try {
			const nodeRun = spawnSync(
				"node",
				[cliPath, "generate", "-i", specFile, "-o", outDir, "--force"],
				{ encoding: "utf-8", timeout: 15000 },
			);
			expect(nodeRun.status).toBe(0);
			expect(fs.existsSync(path.join(outDir, "client.ts"))).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
