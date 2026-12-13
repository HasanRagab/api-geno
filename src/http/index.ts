import { HttpError } from "./errors";
import { fetchAdapter } from "./fetch-adapter";
import type { HttpResponse, RequestConfig } from "./types";

const defaults: RequestConfig = {
	method: "GET",
	timeout: 30_000,
	retries: 0,
	headers: { Accept: "application/json" },
};

const merge = (a: RequestConfig, b: RequestConfig = {}): RequestConfig => ({
	...a,
	...b,
	headers: { ...a.headers, ...b.headers },
});

const defaultRetryOn = (err: HttpError, method: RequestConfig["method"]) =>
	(method === "GET" ||
		method === "HEAD" ||
		method === "PUT" ||
		method === "DELETE") &&
	(err.code === "ERR_NETWORK" ||
		err.code === "ERR_TIMEOUT" ||
		[429, 502, 503, 504].includes(err.status ?? 0));

function buildURL(c: RequestConfig) {
	const url = new URL((c.baseURL ?? "") + (c.url ?? ""));
	for (const [k, v] of Object.entries(c.params ?? {})) {
		if (v === undefined || v === null) continue;
		if (Array.isArray(v)) {
			for (const item of v) {
				if (item !== undefined && item !== null)
					url.searchParams.append(k, String(item));
			}
			continue;
		}
		url.searchParams.append(k, String(v));
	}
	return url.toString();
}

function waitForRetryDelay(
	delay: number,
	config: RequestConfig,
): Promise<void> {
	if (delay <= 0) {
		return Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		const signal = config.signal;
		if (signal?.aborted) {
			reject(new HttpError("Request aborted", "ERR_ABORTED", config));
			return;
		}
		const timeoutId = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, delay);
		const onAbort = () => {
			clearTimeout(timeoutId);
			signal?.removeEventListener("abort", onAbort);
			reject(new HttpError("Request aborted", "ERR_ABORTED", config));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export function create(instance: RequestConfig = {}) {
	const base = merge(defaults, instance);
	const reqI: Array<
		(c: RequestConfig) => RequestConfig | Promise<RequestConfig>
	> = [];
	const resI: Array<(r: HttpResponse) => HttpResponse | Promise<HttpResponse>> =
		[];

	async function request<T = unknown>(
		config: RequestConfig,
	): Promise<HttpResponse<T>> {
		let cfg = merge(base, config);
		for (const fn of reqI) cfg = await fn(cfg);
		const adapter = cfg.adapter ?? fetchAdapter;
		const retryOn =
			cfg.retryOn ?? ((err, _attempt) => defaultRetryOn(err, cfg.method));

		for (let attempt = 0; ; attempt++) {
			try {
				let res = await adapter({
					...cfg,
					url: buildURL(cfg),
					method: cfg.method ?? "GET",
				});
				if (res.status < 200 || res.status >= 300)
					throw new HttpError(
						`Request failed with status ${res.status}`,
						"ERR_BAD_STATUS",
						cfg,
						res,
					);
				for (const fn of resI) res = await fn(res);
				return res as HttpResponse<T>;
			} catch (e) {
				const err = e as HttpError;
				if (
					err.code === "ERR_ABORTED" ||
					attempt >= (cfg.retries ?? 0) ||
					!retryOn(err, attempt)
				)
					throw err;
				const delay =
					cfg.retryDelay?.(attempt) ??
					Math.min(2 ** attempt * 200, 5000) * (0.5 + Math.random() / 2);
				await waitForRetryDelay(delay, cfg);
			}
		}
	}

	const client = Object.assign(request, {
		get: <T>(url: string, c?: RequestConfig) =>
			request<T>({ ...c, url, method: "GET" }),
		delete: <T>(url: string, c?: RequestConfig) =>
			request<T>({ ...c, url, method: "DELETE" }),
		post: <T>(url: string, data?: unknown, c?: RequestConfig) =>
			request<T>({ ...c, url, data, method: "POST" }),
		put: <T>(url: string, data?: unknown, c?: RequestConfig) =>
			request<T>({ ...c, url, data, method: "PUT" }),
		patch: <T>(url: string, data?: unknown, c?: RequestConfig) =>
			request<T>({ ...c, url, data, method: "PATCH" }),
		interceptors: {
			request: { use: (fn: (typeof reqI)[number]) => void reqI.push(fn) },
			response: { use: (fn: (typeof resI)[number]) => void resI.push(fn) },
		},
	});
	return client;
}

export const http = create();
