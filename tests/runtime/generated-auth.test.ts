import { describe, expect, test } from "bun:test";
import { generateSdk } from "../harness/generate";
import { importGenerated } from "../harness/load-sdk";
import { startMockServer } from "../harness/mock-server";

const authSpec = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Auth API", version: "1.0.0" },
	paths: {
		"/me": {
			get: {
				operationId: "getMe",
				responses: {
					"200": {
						description: "OK",
						content: {
							"application/json": {
								schema: {
									type: "object",
									properties: { ok: { type: "boolean" } },
								},
							},
						},
					},
				},
			},
		},
	},
});

interface ApiClientModule {
	ApiClient: new (
		config: Record<string, unknown>,
	) => {
		apiService: {
			getMe: () => Promise<{
				isOk: () => boolean;
				value?: unknown;
			}>;
		};
	};
}

async function createClient(
	serverUrl: string,
	config: Record<string, unknown>,
) {
	const sdk = await generateSdk({ spec: authSpec });
	const mod = (await importGenerated(sdk.dir)) as unknown as ApiClientModule;
	return new mod.ApiClient({ BASE: serverUrl, ...config });
}

describe("M2 generated runtime auth", () => {
	test("[AU-001] sends bearer token", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({
				status: 200,
				headers: { "content-type": "application/json" },
				body: { ok: true },
			}),
		});

		const client = await createClient(server.url, {
			AUTH_SCHEME: "bearer",
			TOKEN: "token-123",
		});
		const result = await client.apiService.getMe();

		expect(result.isOk()).toBe(true);
		expect(server.requests[0].headers.authorization).toBe("Bearer token-123");
		await server.stop();
	});

	test("[AU-002] sends UTF-8 basic credentials without Buffer", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({ status: 200, body: { ok: true } }),
		});

		const client = await createClient(server.url, {
			AUTH_SCHEME: "basic",
			USERNAME: "usér",
			PASSWORD: "päss",
		});
		await client.apiService.getMe();

		const expected = btoa(
			Array.from(new TextEncoder().encode("usér:päss"), (byte) =>
				String.fromCharCode(byte),
			).join(""),
		);
		expect(server.requests[0].headers.authorization).toBe(`Basic ${expected}`);
		await server.stop();
	});

	test("[AU-004] sends API key in a custom header", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({ status: 200, body: { ok: true } }),
		});

		const client = await createClient(server.url, {
			AUTH_SCHEME: "apiKey",
			API_KEY: "secret",
			API_KEY_NAME: "X-Api-Key",
			API_KEY_IN: "header",
		});
		await client.apiService.getMe();

		expect(server.requests[0].headers["x-api-key"]).toBe("secret");
		await server.stop();
	});

	test("[AU-005] appends and encodes API key query parameters", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({ status: 200, body: { ok: true } }),
		});

		const client = await createClient(server.url, {
			AUTH_SCHEME: "apiKey",
			API_KEY: "a value",
			API_KEY_NAME: "api-key",
			API_KEY_IN: "query",
		});
		await client.apiService.getMe();

		expect(new URL(server.requests[0].url).searchParams.get("api-key")).toBe(
			"a value",
		);
		await server.stop();
	});

	test("[AU-006] async token getter is resolved per request", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url, {
			AUTH_SCHEME: "bearer",
			TOKEN: async () => {
				await new Promise((r) => setTimeout(r, 0));
				return "async-token";
			},
		});
		await client.apiService.getMe();

		expect(server.requests[0].headers.authorization).toBe("Bearer async-token");
		await server.stop();
	});

	test("[AU-007] token changes between calls are picked up", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		let token = "token-a";
		const client = await createClient(server.url, {
			AUTH_SCHEME: "bearer",
			TOKEN: () => token,
		});
		await client.apiService.getMe();
		expect(server.requests[0].headers.authorization).toBe("Bearer token-a");

		token = "token-b";
		await client.apiService.getMe();
		expect(server.requests[1].headers.authorization).toBe("Bearer token-b");
		await server.stop();
	});

	test("[AU-008] HEADERS as function values are resolved", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url, {
			HEADERS: async () => ({ "x-dynamic": "yes" }),
		});
		await client.apiService.getMe();

		expect(server.requests[0].headers["x-dynamic"]).toBe("yes");
		await server.stop();
	});

	test("[AU-009] updateConfig at runtime takes effect on next call", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/me",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url, {
			AUTH_SCHEME: "bearer",
			TOKEN: "initial",
		});
		await client.apiService.getMe();
		expect(server.requests[0].headers.authorization).toBe("Bearer initial");

		client.updateConfig({ TOKEN: "switched" });
		await client.apiService.getMe();
		expect(server.requests[1].headers.authorization).toBe("Bearer switched");
		await server.stop();
	});
});
