import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { generateSdk } from "../harness/generate";
import { importGenerated } from "../harness/load-sdk";
import { type MockServer, startMockServer } from "../harness/mock-server";
import { typecheck } from "../harness/tsc";

const ok = { "200": { description: "OK" } };
const spec = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Transport API", version: "1.0.0" },
	paths: {
		"/echo": { get: { operationId: "getEcho", responses: ok } },
		"/create": { post: { operationId: "postCreate", responses: ok } },
	},
});

type Result = {
	isOk(): boolean;
	isErr(): boolean;
	_unsafeUnwrap(): unknown;
	_unsafeUnwrapErr(): { status: number; message: string };
};
type Service = {
	getEcho(opts?: { signal?: AbortSignal }): Promise<Result>;
	postCreate(): Promise<Result>;
};
type Init = RequestInit & { headers: Record<string, string> };

let server: MockServer;
let Client: new (config: unknown) => { apiService: Service };
let statuses: number[] = [];
let delayMs = 0;

beforeAll(async () => {
	const sdk = await generateSdk({ spec });
	Client = (await importGenerated(sdk.dir)).ApiClient as typeof Client;
	server = startMockServer();
	const respond = () => ({
		status: statuses.shift() ?? 200,
		delayMs,
		headers: { "content-type": "application/json" },
		body: { ok: true },
	});
	server.route({ method: "GET", path: "/echo", respond });
	server.route({ method: "POST", path: "/create", respond });
});

beforeEach(() => {
	server.reset();
	statuses = [];
	delayMs = 0;
});

afterAll(async () => {
	await server.stop();
});

function client(extra: Record<string, unknown> = {}): Service {
	return new Client({
		BASE: server.url.replace(/\/$/, ""),
		VERSION: "1",
		WITH_CREDENTIALS: false,
		CREDENTIALS: "omit",
		...extra,
	}).apiService;
}

const noDelay = () => 0;

describe("generated SDK transport options", () => {
	test("[AX-005] FETCH is used for every request", async () => {
		const seen: string[] = [];
		const api = client({
			FETCH: (url: string, init: RequestInit) => {
				seen.push(url);
				return fetch(url, init);
			},
		});
		await api.getEcho();
		await api.postCreate();
		expect(seen.map((u) => new URL(u).pathname)).toEqual(["/echo", "/create"]);
	});

	test("[TR-001] TIMEOUT aborts a slow request with a readable error", async () => {
		delayMs = 200;
		const result = await client({ TIMEOUT: 20 }).getEcho();
		expect(result._unsafeUnwrapErr()).toMatchObject({
			status: 0,
			message: expect.stringContaining("Request timed out after 20 ms"),
		});
	});

	test("[TR-002] caller signal still aborts when TIMEOUT is set", async () => {
		delayMs = 200;
		const controller = new AbortController();
		setTimeout(() => controller.abort(), 10);
		const result = await client({
			TIMEOUT: 5000,
			RETRY: { limit: 3, delay: noDelay },
		}).getEcho({ signal: controller.signal });
		expect(result.isErr()).toBe(true);
		expect(result._unsafeUnwrapErr().message).not.toContain("timed out");
		expect(server.requests).toHaveLength(1);
	});

	test("[TR-003] RETRY repeats a retryable status on GET", async () => {
		statuses = [503, 502];
		const result = await client({
			RETRY: { limit: 2, delay: noDelay },
		}).getEcho();
		expect(result._unsafeUnwrap()).toEqual({ ok: true });
		expect(server.requests).toHaveLength(3);
	});

	test("[TR-004] RETRY stops at the limit and returns the last error", async () => {
		statuses = [503, 503, 503];
		const result = await client({
			RETRY: { limit: 1, delay: noDelay },
		}).getEcho();
		expect(result._unsafeUnwrapErr().status).toBe(503);
		expect(server.requests).toHaveLength(2);
	});

	test("[TR-005] POST and non-retryable statuses are not retried", async () => {
		const api = client({ RETRY: { limit: 3, delay: noDelay } });
		statuses = [503];
		expect((await api.postCreate()).isErr()).toBe(true);
		expect(server.requests).toHaveLength(1);
		server.reset();
		statuses = [404];
		expect((await api.getEcho()).isErr()).toBe(true);
		expect(server.requests).toHaveLength(1);
	});

	test("[TR-006] network errors are retried", async () => {
		let calls = 0;
		const result = await client({
			RETRY: { limit: 2, delay: noDelay },
			FETCH: (url: string, init: RequestInit) => {
				calls++;
				if (calls === 1) return Promise.reject(new TypeError("offline"));
				return fetch(url, init);
			},
		}).getEcho();
		expect(result.isOk()).toBe(true);
		expect(calls).toBe(2);
	});

	test("[TR-007] aborting during the retry wait stops retrying", async () => {
		statuses = [503, 503];
		const controller = new AbortController();
		setTimeout(() => controller.abort(), 20);
		const result = await client({
			RETRY: { limit: 3, delay: () => 60_000 },
		}).getEcho({ signal: controller.signal });
		expect(result.isErr()).toBe(true);
		expect(server.requests).toHaveLength(1);
	});

	test("[TR-008] request interceptor can change headers", async () => {
		await client({
			INTERCEPTORS: {
				request: (ctx: { url: string; init: Init }) => {
					ctx.init.headers["x-trace"] = "abc";
					return ctx;
				},
			},
		}).getEcho();
		expect(server.requests[0]?.headers["x-trace"]).toBe("abc");
	});

	test("[TR-009] response interceptor can refresh a token and replay", async () => {
		statuses = [401];
		const result = await client({
			INTERCEPTORS: {
				response: (res: Response, req: { url: string; init: Init }) => {
					if (res.status !== 401) return res;
					req.init.headers.Authorization = "Bearer fresh";
					return fetch(req.url, req.init);
				},
			},
		}).getEcho();
		expect(result.isOk()).toBe(true);
		expect(server.requests[1]?.headers.authorization).toBe("Bearer fresh");
	});

	test("[TR-011] a non-JSON error response is an error, not data", async () => {
		const api = client({
			FETCH: async () =>
				new Response("<html>boom</html>", {
					status: 500,
					headers: { "content-type": "application/octet-stream" },
				}),
		});
		const result = await api.getEcho();
		expect(result._unsafeUnwrapErr().status).toBe(500);
	});

	test("[TR-012] same, without any transport option", async () => {
		const original = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response("boom", {
				status: 502,
				headers: { "content-type": "application/pdf" },
			})) as unknown as typeof fetch;
		try {
			const result = await client().getEcho();
			expect(result._unsafeUnwrapErr().status).toBe(502);
		} finally {
			globalThis.fetch = original;
		}
	});

	for (const errorStyle of ["class", "shape"] as const) {
		test(`[TR-010] transport options typecheck strictly (${errorStyle})`, async () => {
			const sdk = await generateSdk({ spec, errorStyle });
			await Bun.write(
				`${sdk.dir}/usage.ts`,
				`import { OpenAPI } from "./openapi.config.js";
OpenAPI.FETCH = fetch;
OpenAPI.TIMEOUT = 1000;
OpenAPI.RETRY = { limit: 2, statuses: [503], methods: ["GET"], delay: (attempt) => attempt * 100 };
OpenAPI.INTERCEPTORS = {
	request: ({ url, init }) => ({ url, init }),
	response: async (response) => response,
};
`,
			);
			const result = await typecheck(sdk.dir, "strict");
			expect(
				result.diagnostics.filter((d) => /usage|http-adapter|openapi/.test(d)),
			).toEqual([]);
		});
	}
});
