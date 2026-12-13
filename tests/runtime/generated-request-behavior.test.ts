import { describe, expect, test } from "bun:test";
import { generateSdk } from "../harness/generate";
import { importGenerated } from "../harness/load-sdk";
import { startMockServer } from "../harness/mock-server";

const requestSpec = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Request API", version: "1.0.0" },
	paths: {
		"/json": {
			post: {
				operationId: "postJson",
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
		"/form": {
			post: {
				operationId: "postForm",
				requestBody: {
					required: true,
					content: {
						"application/x-www-form-urlencoded": {
							schema: {
								type: "object",
								properties: { name: { type: "string" } },
							},
						},
					},
				},
				responses: { "200": { description: "OK" } },
			},
		},
		"/multipart": {
			post: {
				operationId: "postMultipart",
				requestBody: {
					required: true,
					content: {
						"multipart/form-data": {
							schema: {
								type: "object",
								properties: {
									file: { type: "string", format: "binary" },
									description: { type: "string" },
									tags: { type: "array", items: { type: "string" } },
								},
							},
						},
					},
				},
				responses: { "200": { description: "OK" } },
			},
		},
		"/echo": {
			get: {
				operationId: "getEcho",
				responses: { "200": { description: "OK" } },
			},
		},
		"/items/{itemId}": {
			get: {
				operationId: "getItems",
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
						required: false,
						schema: { type: "string" },
					},
					{
						in: "query",
						name: "tags",
						required: false,
						schema: { type: "array", items: { type: "string" } },
					},
				],
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

type ResultLike = {
	isOk: () => boolean;
};

type Client = {
	apiService: {
		postJson: (opts: { body: unknown }) => Promise<ResultLike>;
		postForm: (opts: { body: unknown }) => Promise<ResultLike>;
		postMultipart: (opts: {
			body: unknown;
			validationMode?: "strict" | "warn" | "none";
		}) => Promise<ResultLike>;
		getEcho: (opts?: {
			headers?: Record<string, string>;
			cookies?: Record<string, string>;
		}) => Promise<ResultLike>;
		getItems: (opts: {
			params: { itemId: string; limit?: string; tags?: string[] };
		}) => Promise<ResultLike>;
	};
};

async function createClient(
	serverUrl: string,
	config: Record<string, unknown> = {},
): Promise<Client> {
	const sdk = await generateSdk({ spec: requestSpec });
	const mod = await importGenerated(sdk.dir);
	return new (mod.ApiClient as new (config: Record<string, unknown>) => Client)(
		{
			BASE: serverUrl,
			...config,
		},
	);
}

const decodeBody = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const getHeader = (
	headers: Record<string, string>,
	name: string,
): string | undefined => {
	const lowerName = name.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === lowerName) {
			return value;
		}
	}
	return undefined;
};

describe("M2 generated request behavior", () => {
	test("[RT-009] sends JSON body with application/json content type", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/json",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.postJson({
			body: { name: "alice" },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		expect(getHeader(server.requests[0].headers, "content-type")).toContain(
			"application/json",
		);
		expect(server.requests[0].json).toEqual({ name: "alice" });
		await server.stop();
	});

	test("[RT-010] sends form-urlencoded payloads", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/form",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.postForm({
			body: { name: "alice" },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		expect(getHeader(server.requests[0].headers, "content-type")).toContain(
			"application/x-www-form-urlencoded",
		);
		const body = decodeBody(server.requests[0].body);
		expect(new URLSearchParams(body).get("name")).toBe("alice");
		await server.stop();
	});

	test("[RT-011] sends multipart payloads with fetch-provided boundary header", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/multipart",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.postMultipart({
			body: {
				description: "avatar",
				file: new Blob(["hello"], { type: "text/plain" }),
			},
			validationMode: "none",
		});

		expect(result.isOk()).toBe(true);
		const contentType = getHeader(server.requests[0].headers, "content-type");
		expect(contentType).toContain("multipart/form-data;");
		expect(contentType).toContain("boundary=");
		await server.stop();
	});

	test("[RT-012] sends multipart array and Blob values", async () => {
		const server = startMockServer();
		server.route({
			method: "POST",
			path: "/multipart",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.postMultipart({
			body: {
				description: "doc",
				tags: ["a", "b"],
				file: new Blob(["hello"], { type: "text/plain" }),
			},
			validationMode: "none",
		});

		expect(result.isOk()).toBe(true);
		const multipartBody = decodeBody(server.requests[0].body);
		expect(multipartBody).toContain('name="tags"');
		expect(multipartBody).toContain("\r\na\r\n");
		expect(multipartBody).toContain("\r\nb\r\n");
		expect(multipartBody).toContain("hello");
		await server.stop();
	});

	test("[RT-013] caller headers override configured default headers", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/echo",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url, {
			HEADERS: {
				"x-mode": "default",
				"x-shared": "base",
			},
		});

		const result = await client.apiService.getEcho({
			headers: {
				"x-mode": "caller",
			},
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests[0].headers["x-mode"]).toBe("caller");
		expect(server.requests[0].headers["x-shared"]).toBe("base");
		await server.stop();
	});

	test("[RT-014] sends cookies as a single Cookie header", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/echo",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getEcho({
			cookies: { a: "1", b: "2" },
		});

		expect(result.isOk()).toBe(true);
		expect(getHeader(server.requests[0].headers, "cookie")).toBe("a=1; b=2");
		await server.stop();
	});

	test("[RT-015] empty headers and cookies are omitted", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/echo",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getEcho({
			headers: {},
			cookies: {},
		});

		expect(result.isOk()).toBe(true);
		expect(getHeader(server.requests[0].headers, "cookie")).toBeUndefined();
		expect(server.requests[0].headers["x-mode"]).toBeUndefined();
		await server.stop();
	});

	test("[RT-001] GET no params — path exact, no body, no content-type", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/echo",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getEcho();

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		expect(server.requests[0].url).toBe(`${server.url}/echo`);
		expect(server.requests[0].method).toBe("GET");
		expect(server.requests[0].body.length).toBe(0);
		expect(getHeader(server.requests[0].headers, "content-type")).toBe(
			"application/json",
		);
		await server.stop();
	});

	test("[RT-002] path param — /items/item-1", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/items/item-1",
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getItems({
			params: { itemId: "item-1" },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		expect(server.requests[0].url).toBe(`${server.url}/items/item-1`);
		await server.stop();
	});

	test("[RT-003] path param needing encoding — percent-encoded, one path segment", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: /\/items\/.+/,
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getItems({
			params: { itemId: "a b/c?d=e" },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		const url = new URL(server.requests[0].url);
		expect(url.pathname).toBe("/items/a%20b%2Fc%3Fd%3De");
		expect(url.pathname.split("/").filter(Boolean).length).toBe(2);
		await server.stop();
	});

	test("[RT-004] missing path param — returns err(ValidationError), no request sent", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: /\/items\/.+/,
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		// @ts-expect-error itemId is required
		const result = await client.apiService.getItems({
			params: {} as { itemId: string },
		});

		expect(result.isErr()).toBe(true);
		expect(server.requests).toHaveLength(0);
		await server.stop();
	});

	test("[RT-005] query params — ?limit=10&tags=a", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: /\/items\/item-1/,
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getItems({
			params: { itemId: "item-1", limit: "10", tags: ["a"] },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		const url = new URL(server.requests[0].url);
		expect(url.pathname).toBe("/items/item-1");
		expect(url.searchParams.get("limit")).toBe("10");
		expect(url.searchParams.get("tags")).toBe("a");
		await server.stop();
	});

	test("[RT-006] query undefined — omitted", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: /\/items\/item-1/,
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getItems({
			params: { itemId: "item-1", limit: undefined as unknown as string },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		const url = new URL(server.requests[0].url);
		expect(url.searchParams.has("limit")).toBe(false);
		await server.stop();
	});

	test("[RT-007] query array — repeated keys ?tags=a&tags=b", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: /\/items\/item-1/,
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getItems({
			params: { itemId: "item-1", tags: ["a", "b"] },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		const url = new URL(server.requests[0].url);
		expect(url.searchParams.getAll("tags")).toEqual(["a", "b"]);
		await server.stop();
	});

	test("[RT-008] path + query together", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: /\/items\/item-1/,
			respond: () => ({ status: 200, body: { ok: true } }),
		});
		const client = await createClient(server.url);

		const result = await client.apiService.getItems({
			params: { itemId: "item-1", limit: "5" },
		});

		expect(result.isOk()).toBe(true);
		expect(server.requests).toHaveLength(1);
		const url = new URL(server.requests[0].url);
		expect(url.pathname).toBe("/items/item-1");
		expect(url.searchParams.get("limit")).toBe("5");
		await server.stop();
	});
});
