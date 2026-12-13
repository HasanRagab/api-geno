import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";
import { spawnSync } from "bun";
import { generateFromOpenAPIContent } from "../../src/index";
import { makeTempDir } from "../harness/tmp";

const spec = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Browser API", version: "1.0.0" },
	paths: {
		"/ping": {
			get: {
				operationId: "ping",
				responses: { "200": { description: "OK" } },
			},
		},
		"/auth": {
			get: {
				operationId: "auth",
				responses: { "200": { description: "OK" } },
			},
		},
		"/upload": {
			post: {
				operationId: "upload",
				requestBody: {
					required: true,
					content: {
						"multipart/form-data": {
							schema: {
								type: "object",
								properties: { file: { type: "string", format: "binary" } },
							},
						},
					},
				},
				responses: { "200": { description: "OK" } },
			},
		},
		"/blob": {
			get: {
				operationId: "blob",
				responses: { "200": { description: "PDF" } },
			},
		},
		"/slow": {
			get: {
				operationId: "slow",
				responses: { "200": { description: "OK" } },
			},
		},
		"/cookie": {
			get: {
				operationId: "cookie",
				responses: { "200": { description: "OK" } },
			},
		},
		"/cors": {
			get: {
				operationId: "cors",
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

type RequestRecord = {
	path: string;
	headers: Record<string, string>;
	body: Uint8Array;
};

type TestServers = {
	appUrl: string;
	apiUrl: string;
	appServer: Bun.Server;
	apiServer: Bun.Server;
	records: RequestRecord[];
	bundle: string;
};

type BrowserWindow = Window & {
	sdkRun: (action: string, value?: unknown) => Promise<unknown>;
};

function jsonResponse(
	body: unknown,
	headers: Record<string, string>,
	status = 200,
): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json", ...headers },
	});
}

async function setupServers(): Promise<TestServers> {
	const dir = makeTempDir("api-geno-browser-");
	const generated = generateFromOpenAPIContent(spec).files;
	for (const [file, content] of Object.entries(generated)) {
		const full = path.join(dir, file);
		fs.mkdirSync(path.dirname(full), { recursive: true });
		fs.writeFileSync(full, content, "utf8");
	}
	fs.symlinkSync(
		path.join(process.cwd(), "node_modules"),
		path.join(dir, "node_modules"),
		"dir",
	);

	const html = `<!doctype html><html><body><main id="result"></main><script type="module" src="/app.js"></script></body></html>`;
	const appServer = Bun.serve({
		port: 0,
		fetch(req) {
			const pathname = new URL(req.url).pathname;
			if (pathname === "/")
				return new Response(html, { headers: { "content-type": "text/html" } });
			if (pathname === "/app.js") {
				return new Response(fs.readFileSync(path.join(dir, "app.js")), {
					headers: { "content-type": "text/javascript" },
				});
			}
			return new Response("not found", { status: 404 });
		},
	});
	const appUrl = new URL(String(appServer.url)).origin;
	const records: RequestRecord[] = [];
	const corsHeaders = {
		"access-control-allow-origin": appUrl,
		"access-control-allow-credentials": "true",
		"access-control-allow-headers":
			"content-type, authorization, cookie, x-test",
		"access-control-allow-methods": "GET, POST, OPTIONS",
	};
	const apiServer = Bun.serve({
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			const body =
				url.pathname === "/upload"
					? new Uint8Array()
					: new Uint8Array(await req.arrayBuffer());
			const headers = Object.fromEntries(req.headers.entries());
			records.push({ path: url.pathname, headers, body });
			if (req.method === "OPTIONS") {
				return new Response(null, { status: 204, headers: corsHeaders });
			}
			if (url.pathname === "/cors") {
				return jsonResponse(
					{ ok: true },
					{ "content-type": "application/json" },
				);
			}
			if (url.pathname === "/auth") {
				return jsonResponse(
					{ ok: headers.authorization === "Basic dXNlcjpww6Rzcw==" },
					corsHeaders,
				);
			}
			if (url.pathname === "/upload") {
				const form = await req.formData();
				const file = form.get("file");
				return jsonResponse(
					{
						isFile: file instanceof File,
						name: file instanceof File ? file.name : "",
						size: file instanceof File ? file.size : 0,
						type: file instanceof File ? file.type : "",
					},
					corsHeaders,
				);
			}
			if (url.pathname === "/blob") {
				return new Response(new Uint8Array([1, 2, 3, 4]), {
					headers: { ...corsHeaders, "content-type": "application/pdf" },
				});
			}
			if (url.pathname === "/slow") {
				await new Promise((resolve) => setTimeout(resolve, 500));
				return jsonResponse({ ok: true }, corsHeaders);
			}
			if (url.pathname === "/cookie") {
				return jsonResponse(
					{ cookie: headers.cookie ?? "" },
					{
						...corsHeaders,
						"set-cookie": "browser-session=present; Path=/",
					},
				);
			}
			return jsonResponse({ ok: true }, corsHeaders);
		},
	});
	const apiUrl = new URL(String(apiServer.url)).origin;
	const entry = `
import { ApiClient } from './client';
const apiBase = ${JSON.stringify(apiUrl)};
const client = new ApiClient({
  BASE: apiBase,
  VERSION: '1.0.0',
  WITH_CREDENTIALS: false,
  CREDENTIALS: 'include',
});
globalThis.sdkRun = async (action, value) => {
  if (action === 'ping') return (await client.apiService.ping())._unsafeUnwrap();
  if (action === 'auth') {
    const authClient = new ApiClient({
      BASE: apiBase,
      VERSION: '1.0.0',
      WITH_CREDENTIALS: false,
      CREDENTIALS: 'include',
      AUTH_SCHEME: 'basic',
      USERNAME: 'user',
      PASSWORD: 'päss',
    });
    return (await authClient.apiService.auth())._unsafeUnwrap();
  }
  if (action === 'upload') {
    return (await client.apiService.upload({
      body: { file: new File(['hello'], 'hello.txt', { type: 'text/plain' }) },
      validationMode: 'none',
    }))._unsafeUnwrap();
  }
  if (action === 'blob') {
    const result = await client.apiService.blob();
    const blob = result._unsafeUnwrap();
    return { size: blob.size, type: blob.type };
  }
  if (action === 'abort') {
    const controller = new AbortController();
    const promise = client.apiService.slow({ signal: controller.signal });
    controller.abort();
    const result = await promise;
    return { ok: result.isOk(), code: result.isErr() ? result.error.code : undefined };
  }
  if (action === 'cookie') {
    const cookieClient = new ApiClient({
      BASE: apiBase,
      VERSION: '1.0.0',
      WITH_CREDENTIALS: value === true,
      CREDENTIALS: 'include',
    });
    return (await cookieClient.apiService.cookie())._unsafeUnwrap();
  }
  if (action === 'manual-cookie') {
    return (await client.apiService.cookie({ headers: { Cookie: 'manual=1' } }))._unsafeUnwrap();
  }
  if (action === 'cors') {
    return (await client.apiService.cors()).isOk();
  }
  throw new Error('unknown action');
};
`;
	fs.writeFileSync(path.join(dir, "entry.ts"), entry, "utf8");
	const bundlePath = path.join(dir, "app.js");
	const build = spawnSync([
		"bun",
		"build",
		path.join(dir, "entry.ts"),
		"--outfile",
		bundlePath,
		"--target=browser",
		"--format=esm",
	]);
	if (build.exitCode !== 0) {
		throw new Error(new TextDecoder().decode(build.stderr));
	}
	return { appUrl, apiUrl, appServer, apiServer, records, bundle: bundlePath };
}

async function waitForSdk(page: Page): Promise<void> {
	await page.waitForFunction(() => typeof globalThis.sdkRun === "function");
}

describe("M5 browser runtime", () => {
	let browser: Browser;
	let servers: TestServers;

	beforeAll(async () => {
		servers = await setupServers();
		browser = await chromium.launch({
			headless: true,
			// CI uses the Chromium that Playwright installed for this version.
			// Locally, prefer a system Chromium to avoid an extra download.
			executablePath:
				!process.env.CI && fs.existsSync("/usr/bin/chromium")
					? "/usr/bin/chromium"
					: undefined,
			args: ["--no-sandbox"],
		});
	}, 60_000);

	afterAll(async () => {
		await browser.close();
		servers.appServer.stop();
		servers.apiServer.stop();
	});

	test("[BR-001] basic GET renders data through the generated SDK", async () => {
		const page = await browser.newPage();
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		await expect(
			page.evaluate(() => (globalThis as BrowserWindow).sdkRun("ping")),
		).resolves.toEqual({
			ok: true,
		});
		await page.close();
	});

	test("[BR-002] generated browser bundle does not require Node globals", async () => {
		const page = await browser.newPage();
		const errors: Error[] = [];
		page.on("pageerror", (error) => errors.push(error));
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		await page.evaluate(() => (globalThis as BrowserWindow).sdkRun("ping"));
		expect(errors.map((error) => error.message).join("\n")).not.toContain(
			"Buffer",
		);
		await page.close();
	});

	test("[BR-003] basic authentication uses browser UTF-8 btoa encoding", async () => {
		const page = await browser.newPage();
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		await expect(
			page.evaluate(() => (globalThis as BrowserWindow).sdkRun("auth")),
		).resolves.toEqual({
			ok: true,
		});
		await page.close();
	});

	test("[BR-004] multipart upload sends a real browser File", async () => {
		const page = await browser.newPage();
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		const upload = await page.evaluate(() =>
			(globalThis as BrowserWindow).sdkRun("upload"),
		);
		expect(upload).toMatchObject({
			isFile: true,
			name: "hello.txt",
			size: 5,
		});
		expect((upload as { type: string }).type).toMatch(/^text\/plain/);
		await page.close();
	});

	test("[BR-005] binary response is returned as a Blob", async () => {
		const page = await browser.newPage();
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		await expect(
			page.evaluate(() => (globalThis as BrowserWindow).sdkRun("blob")),
		).resolves.toEqual({
			size: 4,
			type: "application/pdf",
		});
		await page.close();
	});

	test("[BR-006] CORS failure becomes a handled error result", async () => {
		const page = await browser.newPage();
		const pageErrors: Error[] = [];
		page.on("pageerror", (error) => pageErrors.push(error));
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		await expect(
			page.evaluate(() => (globalThis as BrowserWindow).sdkRun("cors")),
		).resolves.toBe(false);
		expect(pageErrors).toHaveLength(0);
		await page.close();
	});

	test("[BR-007] credentials include sends cookies while omit does not", async () => {
		const context = await browser.newContext();
		await context.addCookies([
			{
				name: "browser-session",
				value: "present",
				url: servers.apiUrl,
			},
		]);
		const page = await context.newPage();
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		const omitted = await page.evaluate(() =>
			(globalThis as BrowserWindow).sdkRun("cookie", false),
		);
		const included = await page.evaluate(() =>
			(globalThis as BrowserWindow).sdkRun("cookie", true),
		);
		expect(omitted).toEqual({ cookie: "" });
		expect(included).toEqual({ cookie: "browser-session=present" });
		await page.close();
		await context.close();
	});

	test("[BR-008] manual Cookie header is unsupported by browsers", async () => {
		const page = await browser.newPage();
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		const result = await page.evaluate(() =>
			(globalThis as BrowserWindow).sdkRun("manual-cookie"),
		);
		expect(result).toEqual({ cookie: "" });
		await page.close();
	});

	test("[BR-009] AbortController cancels a generated request", async () => {
		const page = await browser.newPage();
		await page.goto(servers.appUrl);
		await waitForSdk(page);
		await expect(
			page.evaluate(() => (globalThis as BrowserWindow).sdkRun("abort")),
		).resolves.toEqual({
			ok: false,
			code: undefined,
		});
		await page.close();
	});

	test("[BR-010] browser bundle has no node imports", () => {
		const bundle = fs.readFileSync(servers.bundle, "utf8");
		expect(bundle).not.toContain("node:");
		expect(bundle).not.toContain("UnusedService");
	});
});
