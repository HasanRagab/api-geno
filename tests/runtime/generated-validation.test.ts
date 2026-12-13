import { describe, expect, test } from "bun:test";
import { generateSdk } from "../harness/generate";
import { importGenerated } from "../harness/load-sdk";
import { startMockServer } from "../harness/mock-server";

const paramsSpec = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Params API", version: "1.0.0" },
	paths: {
		"/items/{itemId}": {
			get: {
				operationId: "getItem",
				parameters: [
					{
						in: "path",
						name: "itemId",
						required: true,
						schema: { type: "string" },
					},
					{
						in: "query",
						name: "limit",
						required: true,
						schema: { type: "string" },
					},
				],
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

describe("M2 generated runtime validation", () => {
	test("[VA-001] invalid query returns an error without sending a request", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/items/item-1",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const sdk = await generateSdk({ spec: paramsSpec });
		const mod = await importGenerated(sdk.dir);
		const client = new (
			mod.ApiClient as new (
				config: Record<string, unknown>,
			) => {
				apiService: {
					getItem: (opts: {
						params: { itemId: string; limit: unknown };
					}) => Promise<{ isErr: () => boolean }>;
				};
			}
		)({ BASE: server.url });

		const result = await client.apiService.getItem({
			params: { itemId: "item-1", limit: 1 },
		});

		expect(result.isErr()).toBe(true);
		expect(server.requests).toHaveLength(0);
		await server.stop();
	});

	test("[VA-005] validates query without rejecting a valid path parameter", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/items/item-1",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const sdk = await generateSdk({ spec: paramsSpec });
		const mod = await importGenerated(sdk.dir);
		const client = new (
			mod.ApiClient as new (
				config: Record<string, unknown>,
			) => {
				apiService: {
					getItem: (opts: {
						params: { itemId: string; limit: string };
					}) => Promise<{ isOk: () => boolean }>;
				};
			}
		)({ BASE: server.url });

		const result = await client.apiService.getItem({
			params: { itemId: "item-1", limit: "10" },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		await server.stop();
	});
});
