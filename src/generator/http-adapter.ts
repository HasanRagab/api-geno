import { CodeBuilder } from "../codegen/builder";

export function generateHttpAdapter(
	adapter: "fetch" = "fetch",
	options: { errorStyle?: "class" | "shape" | "both" } = {},
): string {
	const errorStyle = options.errorStyle || "both";
	const isShapeMode = errorStyle === "shape";
	const appErrorType = isShapeMode ? "AppErrorShape" : "AppError";
	const httpErrorFactory = isShapeMode ? "createHttpError" : "new HttpError";
	const b = new CodeBuilder();

	// ── shared imports ───────────────────────────────────────────
	b.import(["err", "ok", "Result"], "neverthrow");
	b.import([{ name: "OpenAPIConfig", isType: true }], "./openapi.config.js");
	if (isShapeMode) {
		b.import(["createHttpError"], "./errors.js");
		b.importType(["AppErrorShape"], "./errors.js");
	} else {
		b.import(["HttpError"], "./errors.js");
		b.importType(["AppError"], "./errors.js");
	}

	b.blank();

	// ── HttpAdapter interface ────────────────────────────────────
	b.interface("HttpAdapter", {
		request: {
			type: `<T>(url: string, options: RequestOptions, config: OpenAPIConfig) => Promise<Result<T, ${appErrorType}>>`,
		},
	});

	b.blank();

	// ── RequestOptions type ──────────────────────────────────────
	b.line("type RequestOptions = {");
	b.indent();
	b.line("method?: string;");
	b.line("headers?: Record<string, string>;");
	b.line("body?: unknown;");
	b.line("signal?: AbortSignal;");
	b.dedent();
	b.line("};");

	b.blank();

	b.line(
		"type RequestContext = Parameters<NonNullable<NonNullable<OpenAPIConfig['INTERCEPTORS']>['request']>>[0];",
	);

	b.blank();

	// ── resolveValue helper ──────────────────────────────────────
	b.function(
		"resolveValue",
		{
			async: true,
			generics: "<T>",
			params: "value: T | (() => T | Promise<T>) | undefined",
			returns: "Promise<T | undefined>",
		},
		(f) => {
			f.if("value === undefined", (b) => b.return("undefined"));
			f.if("typeof value === 'function'", (b) => {
				b.return("(value as () => T | Promise<T>)()");
			});
			f.return("value as T");
		},
	);

	b.blank();

	// ── safeParseJson helper ─────────────────────────────────────
	if (adapter === "fetch") {
		b.function("safeParseJson", { params: "text: string" }, (f) => {
			f.tryCatch(
				(t) => t.return("JSON.parse(text)"),
				"_error: unknown",
				(c) => c.return("undefined"),
			);
		});

		b.blank();
	}

	b.function(
		"encodeBasicAuth",
		{
			params: "value: string",
			returns: "string",
		},
		(f) => {
			f.const("bytes", "new TextEncoder().encode(value)");
			f.const(
				"binary",
				"Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')",
			);
			f.return("btoa(binary)");
		},
	);

	b.blank();

	// ── prepareRequest helper ────────────────────────────────────
	b.function(
		"prepareRequest",
		{
			async: true,
			params: "url: string, options: RequestOptions, config: OpenAPIConfig",
		},
		(f) => {
			f.const("token", "await resolveValue(config.TOKEN)");
			f.const("username", "await resolveValue(config.USERNAME)");
			f.const("password", "await resolveValue(config.PASSWORD)");
			f.const("headers", "await resolveValue(config.HEADERS)");
			f.blank();
			f.let(
				"finalUrl",
				"config.BASE + (config.ENCODE_PATH ? config.ENCODE_PATH(url) : url)",
			);
			f.const("finalHeaders", "{} as Record<string, string>");
			f.blank();

			f.if("headers && typeof headers === 'object'", (b) => {
				b.forOf("[key, value]", "Object.entries(headers)", (inner) => {
					inner.ifChain([
						{
							condition: "typeof value === 'function'",
							body: (b) =>
								b.assign(
									"finalHeaders[key]",
									"await (value as () => Promise<string>)()",
								),
						},
						{
							condition: "typeof value === 'string'",
							body: (b) => b.assign("finalHeaders[key]", "value"),
						},
						{ body: (b) => b.assign("finalHeaders[key]", "String(value)") },
					]);
				});
			});
			f.if("options.headers", (b) => {
				b.line("Object.assign(finalHeaders, options.headers);");
			});

			f.blank();
			f.const("authScheme", "config.AUTH_SCHEME");
			f.ifChain([
				{
					condition: "authScheme === 'bearer' && token",
					body: (b) =>
						b.assign("finalHeaders.Authorization", '"Bearer " + token'),
				},
				{
					condition: "authScheme === 'basic' && username && password",
					body: (b) => {
						b.const("creds", "`${username}:${password}`");
						b.assign(
							"finalHeaders.Authorization",
							"'Basic ' + encodeBasicAuth(creds)",
						);
					},
				},
				{
					condition: "authScheme === 'apiKey'",
					body: (b) => {
						b.const("apiKeyVal", "await resolveValue(config.API_KEY)");
						b.const("apiKeyName", "config.API_KEY_NAME");
						b.const("apiKeyIn", "config.API_KEY_IN || 'header'");
						b.if("apiKeyVal && apiKeyName", (inner) => {
							inner.ifChain([
								{
									condition: "apiKeyIn === 'header'",
									body: (b) =>
										b.assign("finalHeaders[apiKeyName]", "apiKeyVal as string"),
								},
								{
									body: (b) => {
										b.const("joinChar", "finalUrl.includes('?') ? '&' : '?'");
										b.assign(
											"finalUrl",
											"finalUrl + joinChar + encodeURIComponent(apiKeyName)" +
												" + '=' + encodeURIComponent(String(apiKeyVal))",
										);
									},
								},
							]);
						});
					},
				},
			]);

			f.blank();
			f.return("{ finalUrl, finalHeaders }");
		},
	);

	b.blank();

	// ── transport: retry, timeout, interceptors ──────────────────
	const httpError = (args: string) => `err(${httpErrorFactory}(${args}))`;
	const transport = `const RETRY_STATUSES = [408, 429, 500, 502, 503, 504];
// POST and PATCH are left out: repeating them can duplicate side effects.
const RETRY_METHODS = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'];

// Resolves early when the caller aborts, so a long backoff never outlives it.
function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });
}

// One attempt: interceptors, fetch and body read, all under the same timeout.
async function send(url: string, options: RequestOptions, config: OpenAPIConfig) {
  const { finalUrl, finalHeaders } = await prepareRequest(url, options, config);
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (isFormData) delete finalHeaders['Content-Type'];

  let context: RequestContext = {
    url: finalUrl,
    init: {
      method: options.method || 'GET',
      headers: finalHeaders,
      body: options.body as BodyInit | null | undefined,
      signal: options.signal ?? null,
      credentials: config.WITH_CREDENTIALS ? config.CREDENTIALS : 'omit',
    } as RequestContext['init'],
  };

  const controller = new AbortController();
  const abort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener('abort', abort);
  let timedOut = false;
  const timer = config.TIMEOUT
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, config.TIMEOUT)
    : undefined;

  try {
    context.init.signal = controller.signal;
    if (config.INTERCEPTORS?.request) {
      context = await config.INTERCEPTORS.request(context);
    }
    const doFetch = config.FETCH ?? ((input: string, init: RequestInit) => fetch(input, init));
    let response = await doFetch(context.url, context.init);
    if (config.INTERCEPTORS?.response) {
      response = await config.INTERCEPTORS.response(response, context);
    }
    const responseForBlob = response.clone();
    const text = await response.text();
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isBinary = contentType !== '' && !/application\\/json|\\+json|\\/json|text\\//i.test(contentType);
    const blob = isBinary ? await responseForBlob.blob() : undefined;
    return { response, text, contentType, blob };
  } catch (error: unknown) {
    if (timedOut) throw new Error(\`Request timed out after \${config.TIMEOUT} ms\`);
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}`;
	// The template above escapes backslashes and backticks for this file only.
	for (const line of transport.split("\n")) {
		b.line(line);
	}
	b.blank();

	const request = `export const httpAdapter: HttpAdapter = {
  async request<T>(url: string, options: RequestOptions, config: OpenAPIConfig): Promise<Result<T, ${appErrorType}>> {
    const retry = config.RETRY;
    const method = (options.method || 'GET').toUpperCase();
    const limit = retry && (retry.methods ?? RETRY_METHODS).includes(method) ? retry.limit : 0;

    for (let attempt = 1; ; attempt++) {
      const canRetry = attempt <= limit;
      const backoff = () => wait(retry?.delay ? retry.delay(attempt) : 300 * 2 ** (attempt - 1), options.signal);
      try {
        const { response, text, contentType, blob } = await send(url, options, config);
        if (canRetry && (retry?.statuses ?? RETRY_STATUSES).includes(response.status)) {
          await backoff();
          if (!options.signal?.aborted) continue;
        }
        const isJson = /application\\/json|\\+json|\\/json/i.test(contentType);
        const body = text ? (isJson ? safeParseJson(text) : text) : undefined;
        if (blob !== undefined && response.ok) return ok(blob as T);
        if (text && isJson && body === undefined) {
          return ${httpError("response.status, 'Failed to parse response JSON', null")};
        }
        if (!response.ok) {
          return ${httpError("response.status, response.statusText, blob ?? body")};
        }
        return ok(body as T);
      } catch (error: unknown) {
        if (canRetry && !options.signal?.aborted) {
          await backoff();
          if (!options.signal?.aborted) continue;
        }
        const message = error instanceof Error ? error.message : 'Network Error';
        return ${httpError("0, message, null")};
      }
    }
  },
};`;
	for (const line of request.split("\n")) {
		b.line(line);
	}

	return b.toString();
}
