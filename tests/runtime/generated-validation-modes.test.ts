import { describe, expect, test } from "bun:test";
import { generateSdk } from "../harness/generate";
import { importGenerated } from "../harness/load-sdk";
import { startMockServer } from "../harness/mock-server";

const bodySpec = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Body API", version: "1.0.0" },
	paths: {
		"/json": {
			post: {
				operationId: "createItem",
				requestBody: {
					required: true,
					content: {
						"application/json": {
							schema: {
								type: "object",
								required: ["name"],
								properties: { name: { type: "string" } },
							},
						},
					},
				},
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

type Client = {
	apiService: {
		createItem: (opts: {
			body: unknown;
			validationMode?: "strict" | "warn" | "none";
		}) => Promise<{ isErr: () => boolean; isOk: () => boolean }>;
	};
};

async function createClient(serverUrl: string): Promise<Client> {
	const sdk = await generateSdk({ spec: bodySpec });
	const mod = await importGenerated(sdk.dir);
	return new (mod.ApiClient as new (config: Record<string, unknown>) => Client)(
		{
			BASE: serverUrl,
		},
	);
}

describe("M2 generated validation modes", () => {
	test("[VA-001] strict body validation prevents a request", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/json",
			respond: () => ({ status: 200 }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.createItem({
			body: { name: 123 },
		});

		expect(result.isErr()).toBe(true);
		expect(server.requests).toHaveLength(0);
		await server.stop();
	});

	test("[VA-003] warn mode sends an invalid body and logs a warning", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/json",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);
		const warnings: unknown[][] = [];
		const originalWarn = console.warn;
		console.warn = (...args: unknown[]) => warnings.push(args);

		try {
			const result = await client.apiService.createItem({
				body: { name: 123 },
				validationMode: "warn",
			});

			expect(result.isOk()).toBe(true);
			expect(server.requests).toHaveLength(1);
			expect(warnings.length).toBe(1);
		} finally {
			console.warn = originalWarn;
			await server.stop();
		}
	});

	test("[VA-004] none mode skips body validation", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/json",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.createItem({
			body: { name: 123 },
			validationMode: "none",
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		expect(server.requests[0].json).toEqual({ name: 123 });
		await server.stop();
	});

	test("[VA-006] valid input sends the request unchanged", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/json",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.createItem({
			body: { name: "alice" },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		expect(server.requests[0].json).toEqual({ name: "alice" });
		await server.stop();
	});
});
