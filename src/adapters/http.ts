import { http } from "../http";
import { HttpError } from "../http/errors";
import type { Method } from "../http/types";

export interface HttpRequestOptions {
	method?: string;
	headers?: Record<string, string>;
	body?: unknown;
}

export interface HttpAdapter {
	request: <T>(url: string, options: HttpRequestOptions) => Promise<T>;
}

export const nativeAdapter: HttpAdapter = {
	async request<T>(url: string, options: HttpRequestOptions): Promise<T> {
		const res = await http<T>({
			url,
			method: (options.method?.toUpperCase() as Method | undefined) ?? "GET",
			headers: options.headers,
			data: options.body,
		});
		return res.data;
	},
};

export const httpAdapter: HttpAdapter = nativeAdapter;
export { HttpError };
