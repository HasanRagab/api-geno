export interface RecordedRequest {
	method: string;
	url: string;
	path: string;
	headers: Record<string, string>;
	body: Uint8Array;
	json?: unknown;
}

export interface MockResponse {
	status?: number;
	headers?: Record<string, string>;
	body?: unknown | Uint8Array | string;
	delayMs?: number;
	fail?: "reset" | "hang" | "close-after-headers";
}

export interface MockRoute {
	method: string;
	path: string | RegExp;
	respond: (req: RecordedRequest) => MockResponse | Promise<MockResponse>;
}

export interface MockServer {
	url: string;
	requests: RecordedRequest[];
	route(r: MockRoute): void;
	reset(): void;
	stop(): Promise<void>;
}

export function startMockServer(): MockServer {
	const requests: RecordedRequest[] = [];
	const routes: MockRoute[] = [];

	const server = Bun.serve({
		port: 0,
		async fetch(req: Request): Promise<Response> {
			const url = new URL(req.url);
			const bodyBuf = await req.arrayBuffer();
			const body = new Uint8Array(bodyBuf);
			let json: unknown;
			if (body.length > 0) {
				try {
					json = JSON.parse(new TextDecoder().decode(body));
				} catch {}
			}
			const recorded: RecordedRequest = {
				method: req.method,
				url: req.url,
				path: url.pathname,
				headers: Object.fromEntries(req.headers.entries()),
				body,
				...(json !== undefined ? { json } : {}),
			};
			requests.push(recorded);

			const route = routes.find((r) => {
				if (r.method !== req.method) return false;
				if (r.path instanceof RegExp) return r.path.test(url.pathname);
				return r.path === url.pathname;
			});
			if (!route) {
				return new Response("not found", { status: 404 });
			}

			let response: MockResponse;
			try {
				response = await route.respond(recorded);
			} catch {
				return new Response("internal error", { status: 500 });
			}
			if (response.delayMs) {
				await new Promise((resolve) => setTimeout(resolve, response.delayMs));
			}
			if (response.fail === "hang") {
				return new Promise(() => {}) as unknown as Response;
			}
			if (response.fail === "reset") {
				throw new Error("connection reset");
			}
			const status = response.status ?? 200;
			const headers = response.headers ?? {};
			const responseBody = response.body;
			let bodyInit: BodyInit | undefined;
			if (responseBody instanceof Uint8Array) {
				bodyInit = responseBody;
			} else if (typeof responseBody === "string") {
				bodyInit = responseBody;
			} else if (responseBody !== undefined) {
				bodyInit = JSON.stringify(responseBody);
			}
			return new Response(bodyInit, { status, headers });
		},
	});

	const resolvedUrl =
		typeof server.url === "string" && server.url
			? server.url
			: `http://${
					(server as { hostname?: string }).hostname ?? "localhost"
				}:${(server as { port?: number }).port ?? 0}`;

	return {
		url: resolvedUrl,
		requests,
		route(r: MockRoute) {
			routes.push(r);
		},
		reset() {
			requests.length = 0;
		},
		async stop() {
			void server.stop?.();
		},
	};
}
