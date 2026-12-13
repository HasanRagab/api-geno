import type { HttpResponse, RequestConfig } from "./types";

export type ErrorCode =
	| "ERR_BAD_STATUS"
	| "ERR_NETWORK"
	| "ERR_TIMEOUT"
	| "ERR_ABORTED";

export class HttpError extends Error {
	public status: number;
	public statusText?: string;
	public body?: unknown;

	constructor(
		message: string,
		public code: ErrorCode,
		public config: RequestConfig,
		public response?: HttpResponse,
	) {
		super(message);
		this.name = "HttpError";
		this.status = response?.status ?? 0;
		this.statusText = response?.statusText ?? undefined;
		this.body = response?.data ?? undefined;
		Object.setPrototypeOf(this, new.target.prototype);
	}
}
