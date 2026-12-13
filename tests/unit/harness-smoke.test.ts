import { describe, expect, test } from "bun:test";
import { generateSdk } from "../harness/generate";
import { importGenerated } from "../harness/load-sdk";
import { startMockServer } from "../harness/mock-server";
import { typecheck } from "../harness/tsc";

describe("M0 harness smoke", () => {
	test("generateSdk produces a client from an inline spec", async () => {
		const spec = JSON.stringify({
			openapi: "3.0.3",
			info: { title: "Test", version: "1.0.0" },
			paths: {
				"/ping": {
					get: {
						operationId: "ping",
						responses: {
							"200": {
								description: "OK",
								content: {
									"application/json": {
										schema: { type: "object" },
									},
								},
							},
						},
					},
				},
			},
		});

		const sdk = await generateSdk({ spec });
		expect(sdk.files["client.ts"]).toContain("export class ApiClient");
		expect(sdk.files["request-helper.ts"]).toContain("class BaseService");
		expect(sdk.files["errors.ts"]).toContain("export class HttpError");
		expect(typeof sdk.read("client.ts")).toBe("string");
	});

	test("startMockServer listens on a free port and records requests", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/ping",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		expect(server.url).toMatch(/^http:\/\/localhost:\d+$/);
		const res = await fetch(`${server.url}/ping`);
		expect(res.status).toBe(200);
		expect(server.requests.length).toBe(1);
		expect(server.requests[0].method).toBe("GET");
		await server.stop();
	});

	test("typecheck passes on generated strict code", async () => {
		const sdk = await generateSdk({
			spec: JSON.stringify({
				openapi: "3.0.3",
				info: { title: "T", version: "1.0.0" },
				paths: {
					"/ping": {
						get: {
							operationId: "ping",
							responses: { "200": { description: "OK" } },
						},
					},
				},
			}),
		});
		const result = await typecheck(sdk.dir);
		expect(result.ok).toBe(true);
		expect(result.diagnostics).toEqual([]);
	});

	test("importGenerated loads the generated client", async () => {
		const sdk = await generateSdk({
			spec: JSON.stringify({
				openapi: "3.0.3",
				info: { title: "T", version: "1.0.0" },
				paths: {
					"/ping": {
						get: {
							operationId: "ping",
							responses: { "200": { description: "OK" } },
						},
					},
				},
			}),
		});
		const mod = await importGenerated(sdk.dir);
		expect(mod.ApiClient).toBeDefined();
	});
});
