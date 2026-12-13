import { describe, expect, test } from "bun:test";
import { create } from "../../src/http";
import { HttpError } from "../../src/http/errors";
import type { HttpResponse } from "../../src/http/types";
import { startMockServer } from "../harness/mock-server";

function response(status: number): HttpResponse {
	return {
		data: { status },
		status,
		statusText: status === 200 ? "OK" : "Unavailable",
		headers: new Headers({ "content-type": "application/json" }),
		config: {},
	};
}

describe("M4 runtime resilience", () => {
	test("[RE-001] timeout aborts an in-flight request", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/slow",
			respond: () => ({ status: 200, delayMs: 100, body: { ok: true } }),
		});
		const client = create({ baseURL: server.url, timeout: 10 });

		await expect(client.get("/slow")).rejects.toMatchObject({
			code: "ERR_TIMEOUT",
		});
		expect(server.requests).toHaveLength(1);
		await server.stop();
	});

	test("[RE-002] response before timeout succeeds", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/fast",
			respond: () => ({
				status: 200,
				delayMs: 1,
				headers: { "content-type": "application/json" },
				body: { ok: true },
			}),
		});
		const client = create({ baseURL: server.url, timeout: 50 });

		const result = await client.get<{ ok: boolean }>("/fast");

		expect(result.status).toBe(200);
		expect(result.data).toEqual({ ok: true });
		await server.stop();
	});

	test("[RE-003] retries GET on 503 up to RETRIES times", async () => {
		let attempts = 0;
		const client = create({
			baseURL: "http://localhost",
			retries: 2,
			retryDelay: () => 0,
			adapter: async () => {
				attempts++;
				return response(attempts < 3 ? 503 : 200);
			},
		});

		const result = await client.get("/health");

		expect(result.status).toBe(200);
		expect(attempts).toBe(3);
	});

	test("[RE-004] retries network failures", async () => {
		let attempts = 0;
		const client = create({
			baseURL: "http://localhost",
			retries: 1,
			retryDelay: () => 0,
			adapter: async (config) => {
				attempts++;
				if (attempts === 1) throw new HttpError("reset", "ERR_NETWORK", config);
				return response(200);
			},
		});

		const result = await client.get("/health");

		expect(result.status).toBe(200);
		expect(attempts).toBe(2);
	});

	test("[RE-005] does not retry POST on 503", async () => {
		let attempts = 0;
		const client = create({
			baseURL: "http://localhost",
			retries: 3,
			retryDelay: () => 0,
			adapter: async () => {
				attempts++;
				return response(503);
			},
		});

		await expect(client.post("/health", {})).rejects.toMatchObject({
			status: 503,
		});
		expect(attempts).toBe(1);
	});

	test("[RE-006] retries idempotent PUT and DELETE requests", async () => {
		let putAttempts = 0;
		const putClient = create({
			baseURL: "http://localhost",
			retries: 1,
			retryDelay: () => 0,
			adapter: async () => {
				putAttempts++;
				return response(putAttempts === 1 ? 503 : 200);
			},
		});
		let deleteAttempts = 0;
		const deleteClient = create({
			baseURL: "http://localhost",
			retries: 1,
			retryDelay: () => 0,
			adapter: async () => {
				deleteAttempts++;
				return response(deleteAttempts === 1 ? 503 : 200);
			},
		});

		expect((await putClient.put("/health", {})).status).toBe(200);
		expect((await deleteClient.delete("/health")).status).toBe(200);
		expect(putAttempts).toBe(2);
		expect(deleteAttempts).toBe(2);
	});

	test("[RE-007] does not retry ordinary 4xx responses", async () => {
		let attempts = 0;
		const client = create({
			baseURL: "http://localhost",
			retries: 3,
			retryDelay: () => 0,
			adapter: async () => {
				attempts++;
				return response(400);
			},
		});

		await expect(client.get("/health")).rejects.toMatchObject({ status: 400 });
		expect(attempts).toBe(1);
	});

	test("[RE-008] retries 429 responses", async () => {
		let attempts = 0;
		const client = create({
			baseURL: "http://localhost",
			retries: 1,
			retryDelay: () => 0,
			adapter: async () => {
				attempts++;
				return response(attempts === 1 ? 429 : 200);
			},
		});

		expect((await client.get("/health")).status).toBe(200);
		expect(attempts).toBe(2);
	});

	test("[RE-009] uses bounded exponential backoff with jitter", async () => {
		let attempts = 0;
		const recordedDelays: number[] = [];
		const originalSetTimeout = globalThis.setTimeout;
		const originalRandom = Math.random;

		Math.random = () => 0;
		globalThis.setTimeout = ((handler: TimerHandler, timeout?: number) => {
			recordedDelays.push(Number(timeout ?? 0));
			if (typeof handler === "function") {
				handler();
			}
			return 0 as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout;

		try {
			const client = create({
				baseURL: "http://localhost",
				retries: 2,
				adapter: async () => {
					attempts++;
					return response(attempts < 3 ? 503 : 200);
				},
			});

			const res = await client.get("/health");
			expect(res.status).toBe(200);
			expect(recordedDelays).toHaveLength(2);
			expect(recordedDelays[0]).toBeGreaterThanOrEqual(100);
			expect(recordedDelays[0]).toBeLessThanOrEqual(200);
			expect(recordedDelays[1]).toBeGreaterThanOrEqual(200);
			expect(recordedDelays[1]).toBeLessThanOrEqual(400);
		} finally {
			globalThis.setTimeout = originalSetTimeout;
			Math.random = originalRandom;
		}
	});

	test("[RE-010] returns the final error after retries are exhausted", async () => {
		let attempts = 0;
		const client = create({
			baseURL: "http://localhost",
			retries: 2,
			retryDelay: () => 0,
			adapter: async () => {
				attempts++;
				return response(503);
			},
		});

		await expect(client.get("/health")).rejects.toMatchObject({
			status: 503,
		});
		expect(attempts).toBe(3);
	});

	test("[RE-011] caller abort errors are never retried", async () => {
		let attempts = 0;
		const controller = new AbortController();
		const client = create({
			baseURL: "http://localhost",
			retries: 3,
			retryDelay: () => 0,
			adapter: async (config) => {
				attempts++;
				throw new HttpError("aborted", "ERR_ABORTED", config);
			},
		});

		controller.abort();
		await expect(
			client.get("/health", { signal: controller.signal }),
		).rejects.toMatchObject({ code: "ERR_ABORTED" });
		expect(attempts).toBe(1);
	});

	test("[RE-012] aborting during backoff stops further retries", async () => {
		let attempts = 0;
		const controller = new AbortController();
		const client = create({
			baseURL: "http://localhost",
			retries: 3,
			retryDelay: () => 5_000,
			adapter: async () => {
				attempts++;
				if (attempts === 1) {
					queueMicrotask(() => controller.abort());
				}
				return response(503);
			},
		});

		await expect(
			client.get("/health", { signal: controller.signal }),
		).rejects.toMatchObject({ code: "ERR_ABORTED" });
		expect(attempts).toBe(1);
	});

	test("[RE-013] timeout and caller signal race resolves to the first event", async () => {
		const abortFirstServer = startMockServer();
		abortFirstServer.route({
			method: "GET",
			path: "/race",
			respond: () => ({ status: 200, delayMs: 100, body: { ok: true } }),
		});
		const abortFirstController = new AbortController();
		setTimeout(() => abortFirstController.abort(), 5);
		const abortFirstClient = create({
			baseURL: abortFirstServer.url,
			timeout: 40,
		});
		await expect(
			abortFirstClient.get("/race", { signal: abortFirstController.signal }),
		).rejects.toMatchObject({ code: "ERR_ABORTED" });
		await abortFirstServer.stop();

		const timeoutFirstServer = startMockServer();
		timeoutFirstServer.route({
			method: "GET",
			path: "/race",
			respond: () => ({ status: 200, delayMs: 100, body: { ok: true } }),
		});
		const timeoutFirstController = new AbortController();
		setTimeout(() => timeoutFirstController.abort(), 40);
		const timeoutFirstClient = create({
			baseURL: timeoutFirstServer.url,
			timeout: 5,
		});
		await expect(
			timeoutFirstClient.get("/race", {
				signal: timeoutFirstController.signal,
			}),
		).rejects.toMatchObject({ code: "ERR_TIMEOUT" });
		await timeoutFirstServer.stop();
	});
});
