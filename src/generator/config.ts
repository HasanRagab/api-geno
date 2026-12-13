import { CodeBuilder } from "../codegen/builder";

export type Resolver<T> = () => T | Promise<T>;

export interface Headers {
	[key: string]: string | Resolver<string>;
}

export type OpenAPIConfig = {
	BASE: string;
	VERSION: string;
	WITH_CREDENTIALS: boolean;
	CREDENTIALS: "include" | "omit" | "same-origin";
	TOKEN?: string | Resolver<string>;
	USERNAME?: string | Resolver<string>;
	PASSWORD?: string | Resolver<string>;
	HEADERS?: Headers | Resolver<Headers>;
	// Auth scheme support: 'bearer' (uses TOKEN), 'basic' (uses USERNAME/PASSWORD), 'apiKey' (uses API_KEY and API_KEY_IN/name)
	AUTH_SCHEME?: "bearer" | "basic" | "apiKey";
	API_KEY?: string | Resolver<string>;
	API_KEY_NAME?: string;
	API_KEY_IN?: "header" | "query";
	ENCODE_PATH?: (path: string) => string;
	FETCH?: (url: string, init: RequestInit) => Promise<Response>;
	TIMEOUT?: number;
	RETRY?: RetryOptions;
	INTERCEPTORS?: Interceptors;
};

export interface RetryOptions {
	limit: number;
	delay?: (attempt: number) => number;
	statuses?: number[];
	methods?: string[];
}

export interface RequestContext {
	url: string;
	init: RequestInit & { headers: Record<string, string> };
}

export interface Interceptors {
	request?: (
		context: RequestContext,
	) => RequestContext | Promise<RequestContext>;
	response?: (
		response: Response,
		context: RequestContext,
	) => Response | Promise<Response>;
}

export function generateConfig(
	base = "http://localhost:4000",
	version = "1.0.0",
): string {
	const b = new CodeBuilder();
	b.line("export const OpenAPI: OpenAPIConfig = {");
	b.indent();
	b.line(`BASE: '${base}',`);
	b.line(`VERSION: '${version}',`);
	b.line("WITH_CREDENTIALS: false,");
	b.line("CREDENTIALS: 'include',");
	b.line("TOKEN: undefined,");
	b.line("USERNAME: undefined,");
	b.line("PASSWORD: undefined,");
	b.line("HEADERS: undefined,");
	b.line("AUTH_SCHEME: undefined,");
	b.line("API_KEY: undefined,");
	b.line("API_KEY_NAME: undefined,");
	b.line("API_KEY_IN: undefined,");
	b.line("ENCODE_PATH: undefined,");
	b.line("FETCH: undefined,");
	b.line("TIMEOUT: undefined,");
	b.line("RETRY: undefined,");
	b.line("INTERCEPTORS: undefined,");
	b.dedent();
	b.line("};");
	return b.toString();
}

export function generateConfigTypes(): string {
	const b = new CodeBuilder();
	b.line("export type Resolver<T> = () => T | Promise<T>;");
	b.blank();
	b.line("export interface Headers {");
	b.indent();
	b.line("[key: string]: string | Resolver<string>;");
	b.dedent();
	b.line("}");
	b.blank();
	b.line("export interface RetryOptions {");
	b.indent();
	b.line("/** Extra attempts after the first one. */");
	b.line("limit: number;");
	b.line("/** Milliseconds to wait before retry number `attempt`. */");
	b.line("delay?: (attempt: number) => number;");
	b.line("statuses?: number[];");
	b.line("methods?: string[];");
	b.dedent();
	b.line("}");
	b.blank();
	b.line("export interface RequestContext {");
	b.indent();
	b.line("url: string;");
	b.line("init: RequestInit & { headers: Record<string, string> };");
	b.dedent();
	b.line("}");
	b.blank();
	b.line("export interface Interceptors {");
	b.indent();
	b.line(
		"request?: (context: RequestContext) => RequestContext | Promise<RequestContext>;",
	);
	b.line(
		"response?: (response: Response, context: RequestContext) => Response | Promise<Response>;",
	);
	b.dedent();
	b.line("}");
	b.blank();
	b.line("export type OpenAPIConfig = {");
	b.indent();
	b.line("BASE: string;");
	b.line("VERSION: string;");
	b.line("WITH_CREDENTIALS: boolean;");
	b.line("CREDENTIALS: 'include' | 'omit' | 'same-origin';");
	b.line("TOKEN?: string | Resolver<string>;");
	b.line("USERNAME?: string | Resolver<string>;");
	b.line("PASSWORD?: string | Resolver<string>;");
	b.line("HEADERS?: Headers | Resolver<Headers>;");
	b.line("AUTH_SCHEME?: 'bearer' | 'basic' | 'apiKey';");
	b.line("API_KEY?: string | Resolver<string>;");
	b.line("API_KEY_NAME?: string;");
	b.line("API_KEY_IN?: 'header' | 'query';");
	b.line("ENCODE_PATH?: (path: string) => string;");
	b.line("FETCH?: (url: string, init: RequestInit) => Promise<Response>;");
	b.line("TIMEOUT?: number;");
	b.line("RETRY?: RetryOptions;");
	b.line("INTERCEPTORS?: Interceptors;");
	b.dedent();
	b.line("};");
	return b.toString();
}
