import { HttpError } from "./errors";
import type { Adapter } from "./types";

export const fetchAdapter: Adapter = async (config) => {
	const signals: AbortSignal[] = [];
	if (config.timeout) signals.push(AbortSignal.timeout(config.timeout));
	if (config.signal) signals.push(config.signal);

	let res: Response;
	try {
		res = await fetch(config.url, {
			method: config.method,
			headers: config.headers,
			body: config.data === undefined ? undefined : serialize(config),
			signal: signals.length ? AbortSignal.any(signals) : undefined,
		});
	} catch (e: unknown) {
		const err = isErrorLike(e) ? e : undefined;
		const code =
			err?.name === "TimeoutError"
				? "ERR_TIMEOUT"
				: err?.name === "AbortError"
					? "ERR_ABORTED"
					: "ERR_NETWORK";
		throw new HttpError(err?.message ?? "Network error", code, config);
	}

	const type = res.headers.get("content-type") ?? "";
	const data = type.includes("json")
		? await res.json().catch(() => null)
		: await res.text();

	return {
		data,
		status: res.status,
		statusText: res.statusText,
		headers: res.headers,
		config,
	};
};

function isErrorLike(e: unknown): e is { name?: string; message?: string } {
	return typeof e === "object" && e !== null;
}

function serialize(config: {
	data?: unknown;
	headers?: Record<string, string>;
}) {
	const d = config.data;
	if (
		typeof d === "string" ||
		d instanceof FormData ||
		d instanceof Blob ||
		d instanceof URLSearchParams
	)
		return d as BodyInit;
	config.headers = { "Content-Type": "application/json", ...config.headers };
	return JSON.stringify(d);
}
