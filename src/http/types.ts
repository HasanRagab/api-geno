export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";

export type QueryParamValue =
	| string
	| number
	| boolean
	| null
	| undefined
	| Array<string | number | boolean | null | undefined>;

export interface RequestConfig {
	url?: string;
	baseURL?: string;
	method?: Method;
	headers?: Record<string, string>;
	params?: Record<string, QueryParamValue>;
	data?: unknown;
	timeout?: number;
	retries?: number;
	retryDelay?: (attempt: number) => number;
	retryOn?: (err: HttpError, attempt: number) => boolean;
	signal?: AbortSignal;
	adapter?: Adapter;
}

export interface HttpResponse<T = unknown> {
	data: T;
	status: number;
	statusText: string;
	headers: Headers;
	config: RequestConfig;
}

export type Adapter = (
	config: Required<Pick<RequestConfig, "url" | "method">> & RequestConfig,
) => Promise<HttpResponse>;

import type { HttpError } from "./errors";
