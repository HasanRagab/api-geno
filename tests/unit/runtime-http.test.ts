import { describe, expect, test } from "bun:test";
import { HttpError } from "../../src/http/errors";
import { create } from "../../src/http/index";
import { startMockServer } from "../harness/mock-server";

describe("M2 runtime request helpers", () => {
	test("[RT-007] repeats array query params as repeated keys", async () => {
		const server = startMockServer();
		server.route({
			method: "GET",
			path: "/search",
			respond: ({ url }) => {
				const search = new URL(url).searchParams;
				expect(search.getAll("tag")).toEqual(["a", "b"]);
				return { status: 200, body: { ok: true } };
			},
		});

		const client = create({ baseURL: server.url });
		await client.get<{ ok: boolean }>("/search", {
			params: { tag: ["a", "b"] },
		});

		expect(server.requests.at(-1)?.url).toContain("/search?tag=a&tag=b");
		await server.stop();
	});

	test("[ER-001] HttpError preserves statusText and body", () => {
		const err = new HttpError(
			"Bad request",
			"ERR_BAD_STATUS",
			{},
			{
				status: 400,
				statusText: "Bad Request",
				headers: new Headers(),
				config: {},
				data: { code: "bad_request" },
			},
		);

		expect(err).toBeInstanceOf(HttpError);
		expect(err.status).toBe(400);
		expect(err.statusText).toBe("Bad Request");
		expect(err.body).toEqual({ code: "bad_request" });
	});
});
