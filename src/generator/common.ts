import { CodeBuilder } from "../codegen/builder";

export function generateCommonHelper(
	options: { errorStyle?: "class" | "shape" | "both"; noZod?: boolean } = {},
): string {
	const errorStyle = options.errorStyle || "both";
	const isShapeMode = errorStyle === "shape";
	const errorTypeName = isShapeMode ? "AppErrorShape" : "AppError";
	const validator = options.noZod ? "Validator" : "z.ZodType<unknown>";

	const b = new CodeBuilder();
	b.import(["Result"], "neverthrow");
	b.import(["err", "ok"], "neverthrow");
	if (!options.noZod) b.importType([{ name: "z" }], "zod");
	b.import(["httpAdapter"], "./http-adapter.js");
	b.importType(["OpenAPIConfig"], "./openapi.config.js");
	if (isShapeMode) {
		b.import(["formatError", "createValidationError"], "./errors.js");
		b.importType(["AppErrorShape", "ValidationErrorShape"], "./errors.js");
	} else {
		b.import(["ValidationError", "formatError"], "./errors.js");
		b.importType(["AppError"], "./errors.js");
	}
	b.blank();
	if (options.noZod) {
		b.line("type Validator = { parse(data: unknown): unknown };");
		b.blank();
	}

	// --- buildUrl helper (throws on a missing path param) ---
	b.function(
		"buildUrl",
		{
			params: "path: string, pathParams?: Record<string, unknown>",
			returns: "string",
		},
		(f) => {
			f.docComment([
				"Replace path parameters in URL.",
				"@param path - URL path with {id} placeholders",
				"@param pathParams - Object with path parameter values",
				"@returns URL with replaced path parameters",
				"@throws if a placeholder has no value",
			]);
			f.blank();
			f.line("return path.replace(/\\{([^}]+)\\}/g, (_, key: string) => {");
			f.indent();
			f.const("value", "pathParams?.[key]");
			f.if("value === undefined || value === null", (i) =>
				i.line("throw new Error('Missing path parameter: ' + key);"),
			);
			f.return("encodeURIComponent(String(value))");
			f.dedent();
			f.line("});");
		},
	);
	b.blank();

	// --- validateData helper ---
	b.function(
		"validateData",
		{
			params: `schema: ${validator} | undefined, data: unknown, mode: 'strict' | 'warn' | 'none' = 'strict'`,
			returns: `Result<void, ${errorTypeName}>`,
		},
		(f) => {
			f.if(
				"!schema || data === undefined || data === null || mode === 'none'",
				(b) => b.return("ok(undefined)"),
			);
			f.tryCatch(
				(t) => {
					t.line("schema.parse(data);");
					t.return("ok(undefined)");
				},
				"error",
				(c) => {
					c.if("mode === 'warn'", (inner) => {
						inner.line(
							"console.warn('Validation warning:', formatError(error));",
						);
						inner.return("ok(undefined)");
					});
					if (isShapeMode) {
						c.return("err(createValidationError(formatError(error)))");
					} else {
						c.return("err(new ValidationError(formatError(error)))");
					}
				},
			);
		},
	);
	b.blank();

	// --- serializeBody helper ---
	b.function(
		"serializeBody",
		{
			params: "body: unknown, contentType: string",
			returns: "string | FormData | undefined | string | number | boolean",
		},
		(f) => {
			f.if("body === undefined || body === null", (b) => b.return("undefined"));
			f.const("lowerContentType", "contentType.toLowerCase()");
			f.if("lowerContentType.includes('application/json')", (b) =>
				b.return("JSON.stringify(body)"),
			);
			f.if(
				"lowerContentType.includes('application/x-www-form-urlencoded')",
				(b) => {
					b.if("typeof body === 'object' && body !== null", (inner) => {
						inner.return(
							"new URLSearchParams(body as Record<string, string>).toString()",
						);
					});
					b.return("''");
				},
			);
			f.if("lowerContentType.includes('multipart/form-data')", (b) => {
				b.if("body instanceof FormData", (inner) => inner.return("body"));
				b.const("formData", "new FormData()");
				b.line(
					"Object.entries(body as Record<string, unknown>).forEach(([key, value]) => {",
				);
				b.indent();
				b.ifChain([
					{
						condition:
							"typeof FileList !== 'undefined' && value instanceof FileList",
						body: (b) =>
							b.line(
								"for (const file of Array.from(value)) formData.append(key, file);",
							),
					},
					{
						condition: "Array.isArray(value)",
						body: (b) =>
							b.line(
								"value.forEach((v) => { formData.append(key, v instanceof Blob ? v : String(v)); })",
							),
					},
					{
						condition: "value instanceof Blob",
						body: (b) => b.line("formData.append(key, value)"),
					},
					{
						condition: "value !== undefined",
						body: (b) => b.line("formData.append(key, String(value))"),
					},
				]);
				b.dedent();
				b.line("});");
				b.return("formData");
			});
			f.return(
				"body as string | FormData | undefined | string | number | boolean",
			);
		},
	);
	b.blank();

	// --- getHeaders helper ---
	b.function(
		"getHeaders",
		{
			params:
				"headers: Record<string, string>, cookies: Record<string, string>, contentType: string",
			returns: "Record<string, string>",
		},
		(f) => {
			f.const("mergedHeaders", "{ ...headers }");
			f.if(
				"contentType && !contentType.toLowerCase().includes('multipart/form-data')",
				(b) => {
					b.assign("mergedHeaders['Content-Type']", "contentType");
				},
			);
			f.if("cookies && Object.keys(cookies).length > 0", (b) => {
				b.assign(
					"mergedHeaders.Cookie",
					"Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ')",
				);
			});
			f.return("mergedHeaders");
		},
	);
	b.blank();

	b.line("export type RequestOpts = {");
	b.indent();
	b.line("path: string;");
	b.line("method: string;");
	b.line("pathParams?: Record<string, unknown>;");
	b.line("queryParams?: Record<string, unknown>;");
	b.line(`paramsSchema?: ${validator};`);
	b.line(`bodySchema?: ${validator};`);
	b.line("body?: unknown;");
	b.line("headers?: Record<string, string>;");
	b.line("cookies?: Record<string, string>;");
	b.line("signal?: AbortSignal;");
	b.line("contentType?: string;");
	b.line("validationMode?: 'strict' | 'warn' | 'none';");
	b.dedent();
	b.line("};");
	b.blank();

	// --- CallOpts / RequiredCallOpts / CallDescriptor ---
	b.line("export interface CallOpts<P = never, B = never> {");
	b.indent();
	b.line("params?: P;");
	b.line("body?: B;");
	b.line("headers?: Record<string, string>;");
	b.line("cookies?: Record<string, string>;");
	b.line("signal?: AbortSignal;");
	b.line("validationMode?: 'strict' | 'warn' | 'none';");
	b.dedent();
	b.line("}");
	b.blank();

	b.docComment([
		"Used when path params are required, so opts itself is required too.",
	]);
	b.line(
		"export type RequiredCallOpts<P, B = never> = CallOpts<P, B> & { params: P };",
	);
	b.blank();

	b.line("export type CallDescriptor = Pick<");
	b.indent();
	b.line("RequestOpts,");
	b.line(
		"'path' | 'method' | 'bodySchema' | 'paramsSchema' | 'contentType' | 'signal' | 'validationMode'",
	);
	b.dedent();
	b.line("> & { pathParamNames?: string[] };");
	b.blank();

	// --- splitParams helper ---
	b.function(
		"splitParams",
		{
			params: "params: unknown, pathParamNames: string[] = []",
		},
		(f) => {
			f.if("!params || typeof params !== 'object'", (i) => i.return("{}"));
			f.const("names", "new Set(pathParamNames)");
			f.const("pathParams", "{} as Record<string, unknown>");
			f.const("queryParams", "{} as Record<string, unknown>");
			f.forOf("[k, v]", "Object.entries(params)", (i) => {
				i.line("(names.has(k) ? pathParams : queryParams)[k] = v;");
			});
			f.line("return {");
			f.indent();
			f.line(
				"pathParams: Object.keys(pathParams).length > 0 ? pathParams : undefined,",
			);
			f.line(
				"queryParams: Object.keys(queryParams).length > 0 ? queryParams : undefined,",
			);
			f.dedent();
			f.line("};");
		},
	);
	b.blank();

	// --- request() ---
	b.line(`export async function request<T>(`);
	b.indent();
	b.line("options: RequestOpts,");
	b.line("config: OpenAPIConfig");
	b.dedent();
	b.line(`): Promise<Result<T, ${errorTypeName}>> {`);

	b.indent();
	b.line("const {");
	b.indent();
	b.line("path,");
	b.line("method,");
	b.line("pathParams = {},");
	b.line("queryParams = {},");
	b.line("paramsSchema,");
	b.line("bodySchema,");
	b.line("body,");
	b.line("headers = {},");
	b.line("cookies = {},");
	b.line("signal,");
	b.line("contentType = 'application/json',");
	b.line("validationMode = 'strict'");
	b.dedent();
	b.line("} = options;");
	b.blank();

	// paramsSchema is generated from the query params type, so validate those
	b.const(
		"paramsValidation",
		"validateData(paramsSchema, queryParams, validationMode)",
	);
	b.if("paramsValidation.isErr()", (b) =>
		b.return("err(paramsValidation.error)"),
	);
	b.blank();

	b.const("bodyValidation", "validateData(bodySchema, body, validationMode)");
	b.if("bodyValidation.isErr()", (b) => b.return("err(bodyValidation.error)"));
	b.blank();

	b.line("// Build URL with path params only");
	b.line("let url: string;");
	b.line("try {");
	b.indent();
	b.assign("url", "buildUrl(path, pathParams)");
	b.dedent();
	b.line("} catch (_error: unknown) {");
	b.indent();
	b.const(
		"message",
		"_error instanceof Error ? _error.message : String(_error)",
	);
	if (isShapeMode) {
		b.return("err(createValidationError(message))");
	} else {
		b.return("err(new ValidationError(message))");
	}
	b.dedent();
	b.line("}");
	b.blank();

	// Array query params are appended one by one instead of joined as "a,b"
	b.line("// Append query params to URL");
	b.const("searchParams", "new URLSearchParams()");
	b.forOf("[key, value]", "Object.entries(queryParams)", (loop) => {
		loop.if("value === undefined || value === null", (i) =>
			i.line("continue;"),
		);
		loop.forOf("item", "Array.isArray(value) ? value : [value]", (i) =>
			i.line("searchParams.append(key, String(item));"),
		);
	});
	b.const("queryStr", "searchParams.toString()");
	b.if("queryStr", (b) => b.assign("url", "`${url}?${queryStr}`"));
	b.blank();

	b.const("serializedBody", "serializeBody(body, contentType)");
	b.const(
		"finalHeaders",
		"getHeaders(headers || {}, cookies || {}, contentType)",
	);
	b.blank();

	b.line("return await httpAdapter.request<T>(url, {");
	b.indent();
	b.line("method,");
	b.line("headers: finalHeaders,");
	b.line("body: serializedBody,");
	b.line("signal,");
	b.dedent();
	b.line("}, config);");
	b.dedent();
	b.line("}");
	b.blank();

	// --- BaseService class ---
	b.line("export class BaseService {");
	b.indent();
	b.line("constructor(protected readonly config: OpenAPIConfig) {}");
	b.blank();
	b.line("protected async request<T>(options: RequestOpts) {");
	b.indent();
	b.return("request<T>(options, this.config)");
	b.dedent();
	b.line("}");
	b.blank();
	b.line("protected mergeRequestOpts(");
	b.indent();
	b.line(
		"base: Pick<RequestOpts, 'path' | 'method'> & Partial<Omit<RequestOpts, 'path' | 'method'>>,",
	);
	b.line(
		"opts?: { headers?: Record<string, string>; cookies?: Record<string, string>; signal?: AbortSignal; validationMode?: 'strict' | 'warn' | 'none' },",
	);
	b.dedent();
	b.line("): RequestOpts {");
	b.indent();
	b.const("{ headers, cookies, signal, validationMode }", "opts || {}");
	b.return(
		"{ ...(base), ...(headers && Object.keys(headers).length > 0 ? { headers } : {}), ...(cookies && Object.keys(cookies).length > 0 ? { cookies } : {}), ...(signal ? { signal } : {}), ...(validationMode ? { validationMode } : {}) }",
	);
	b.dedent();
	b.line("}");
	b.blank();

	// --- call(): the single entry point used by every generated service method ---
	b.line(`protected call<T>(`);
	b.indent();
	b.line("{ pathParamNames, ...descriptor }: CallDescriptor,");
	b.line("opts?: CallOpts<unknown, unknown>,");
	b.dedent();
	b.line(`): Promise<Result<T, ${errorTypeName}>> {`);
	b.indent();
	b.const(
		"{ pathParams, queryParams }",
		"splitParams(opts?.params, pathParamNames)",
	);
	b.line("return this.request<T>(");
	b.indent();
	b.line(
		"this.mergeRequestOpts({ ...descriptor, pathParams, queryParams, body: opts?.body }, opts),",
	);
	b.dedent();
	b.line(");");
	b.dedent();
	b.line("}");
	b.blank();

	// Kept so previously generated services keep working. Remove once everyone regenerates.
	b.line("protected async createMethod<_T>(");
	b.indent();
	b.line("config: {");
	b.indent();
	b.line("path: string;");
	b.line("method: string;");
	b.line("pathParamNames?: string[];");
	b.line("bodySchema?: string;");
	b.line("paramsSchema?: string;");
	b.line("contentType?: string;");
	b.dedent();
	b.line("},");
	b.line("opts?: Record<string, unknown>,");
	b.dedent();
	b.line(
		"): Promise<{ params?: unknown; body?: unknown; pathParams?: Record<string, unknown>; queryParams?: Record<string, unknown> }> {",
	);
	b.indent();
	b.const("{ params, body }", "opts || {}");
	b.blank();
	b.line("let pathParams: Record<string, unknown> = {};");
	b.line("let queryParams: Record<string, unknown> = {};");
	b.blank();
	b.if(
		"config.pathParamNames && config.pathParamNames.length > 0 && params",
		(b) => {
			b.const("paramNames", "new Set(config.pathParamNames)");
			b.assign(
				"pathParams",
				"Object.fromEntries(Object.entries(params).filter(([k]) => paramNames.has(k)))",
			);
			b.assign(
				"queryParams",
				"Object.fromEntries(Object.entries(params).filter(([k]) => !paramNames.has(k)))",
			);
		},
	);
	b.if(
		"(!config.pathParamNames || config.pathParamNames.length === 0) && params",
		(b) => {
			b.assign("queryParams", "params as Record<string, unknown>");
		},
	);
	b.blank();
	b.return(
		"{ params, body, pathParams: Object.keys(pathParams).length > 0 ? pathParams : undefined, queryParams: Object.keys(queryParams).length > 0 ? queryParams : undefined }",
	);
	b.dedent();
	b.line("}");
	b.dedent();
	b.line("}");

	return b.toString();
}
