import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateFromOpenAPIContent } from "../../src";
import { generateSdk } from "../harness/generate";

const minimalSpec = `
openapi: "3.0.3"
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

describe("M3 fetch-only runtime", () => {
	test("[AX-001] generated output contains no axios references", () => {
		const { files } = generateFromOpenAPIContent(minimalSpec);
		const output = Object.values(files).join("\n");

		expect(output).not.toContain("axios");
		expect(output).not.toContain("AXIOS_INSTANCE");
	});

	test("[AX-002] package.json does not depend on axios", () => {
		const pkg = JSON.parse(
			fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
		);
		const allDeps = {
			...pkg.dependencies,
			...pkg.devDependencies,
			...pkg.peerDependencies,
		};
		expect(allDeps.axios).toBeUndefined();
	});

	test("[AX-003] generated output does not require axios to compile", () => {
		const { files } = generateFromOpenAPIContent(minimalSpec);

		expect(files["http-adapter.ts"]).toContain("fetch(finalUrl");
		expect(files["http-adapter.ts"]).not.toContain("from 'axios'");
	});

	test("[AU-001] generated bearer auth includes the resolved token", () => {
		const { files } = generateFromOpenAPIContent(minimalSpec);
		const adapter = files["http-adapter.ts"];

		expect(adapter).toContain('"Bearer " + token');
		expect(adapter).not.toContain("******");
	});

	test("[AU-002] generated basic auth does not depend on Buffer", () => {
		const { files } = generateFromOpenAPIContent(minimalSpec);
		const adapter = files["http-adapter.ts"];

		expect(adapter).toContain("encodeBasicAuth");
		expect(adapter).toContain("TextEncoder");
		expect(adapter).not.toContain("Buffer");
	});

	test("[AX-004] CLI rejects axios adapter with clear error message", () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "api-geno-ax-"));
		fs.writeFileSync(path.join(tmpDir, "openapi.yaml"), minimalSpec);
		const result = spawnSync(
			"bun",
			[
				"run",
				path.join(process.cwd(), "dist", "cli.js"),
				"generate",
				"-i",
				"openapi.yaml",
				"-o",
				"out",
				"--adapter",
				"axios",
				"--force",
			],
			{ cwd: tmpDir, encoding: "utf8", timeout: 30000 },
		);
		expect(result.status).not.toBe(0);
		const output = (result.stdout ?? "") + (result.stderr ?? "");
		expect(output).toMatch(/axios/);
		expect(output).toMatch(/fetch/);
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test("[AX-006] old generated code using createMethod works with runtime BaseService", async () => {
		const sdk = await generateSdk({ spec: minimalSpec });
		const helperModule = await import(path.join(sdk.dir, "request-helper.ts"));
		const BaseService = helperModule.BaseService;
		expect(BaseService).toBeDefined();

		class LegacyService extends BaseService {
			public testLegacyCreateMethod(opts?: Record<string, unknown>) {
				return this.createMethod(
					{
						path: "/items/{id}",
						method: "GET",
						pathParamNames: ["id"],
					},
					opts,
				);
			}
		}

		const instance = new LegacyService();
		const result = await instance.testLegacyCreateMethod({
			params: { id: "123", filter: "active" },
			body: { data: "test" },
		});

		expect(result.pathParams).toEqual({ id: "123" });
		expect(result.queryParams).toEqual({ filter: "active" });
		expect(result.body).toEqual({ data: "test" });
	});
});
