import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { generateSdk } from "../harness/generate";
import { typecheck } from "../harness/tsc";

const SPECS_DIR = path.join(process.cwd(), "tests", "fixtures", "specs");
const spec = fs.readFileSync(path.join(SPECS_DIR, "params.yaml"), "utf-8");

const CONFIG_LITERAL = `{ BASE: 'http://localhost:4000', VERSION: '1.0.0', WITH_CREDENTIALS: false, CREDENTIALS: 'include' }`;

function writeConsumer(sdkDir: string, name: string, code: string): string {
	const file = path.join(sdkDir, name);
	fs.writeFileSync(file, code, "utf-8");
	return file;
}

function assertNoUnusedTsExpectError(diagnostics: string[]): void {
	const unused = diagnostics.filter((d) =>
		d.includes("Unused '@ts-expect-error' directive"),
	);
	expect(unused).toEqual([]);
}

function assertNegativeCase(
	result: Awaited<ReturnType<typeof typecheck>>,
): void {
	// @ts-expect-error suppresses the error, so zero diagnostics remain.
	// The key assertion is that @ts-expect-error was actually used (no "unused" diagnostic).
	expect(result.ok).toBe(true);
	expect(result.diagnostics).toEqual([]);
	assertNoUnusedTsExpectError(result.diagnostics);
}

function assertPositiveCase(
	result: Awaited<ReturnType<typeof typecheck>>,
): void {
	expect(result.ok).toBe(true);
	expect(result.diagnostics).toEqual([]);
}

describe("[TY] Type-level tests (params.yaml)", () => {
	test("[TY-001] getItemById() with no opts → error (required path param)", async () => {
		const sdk = await generateSdk({ spec });
		writeConsumer(
			sdk.dir,
			"consumer-ty001.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
// @ts-expect-error itemId is a required path param, opts is required
client.apiService.getItemById();
`,
		);
		const result = await typecheck(sdk.dir);
		assertNegativeCase(result);
	});

	test("[TY-002] getItemById({ params: { itemId: 1 } }) → error (number vs string)", async () => {
		const sdk = await generateSdk({ spec });
		writeConsumer(
			sdk.dir,
			"consumer-ty002.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
// @ts-expect-error itemId must be string, not number
client.apiService.getItemById({ params: { itemId: 1 } });
`,
		);
		const result = await typecheck(sdk.dir);
		assertNegativeCase(result);
	});

	test("[TY-003] getItemById({ params: { itemId: 'a' } }) → OK", async () => {
		const sdk = await generateSdk({ spec });
		writeConsumer(
			sdk.dir,
			"consumer-ty003.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
const result = client.apiService.getItemById({ params: { itemId: 'a' } });
void result;
`,
		);
		const result = await typecheck(sdk.dir);
		assertPositiveCase(result);
	});

	test("[TY-004] searchItems() with no opts → OK (opts optional, q is query)", async () => {
		const sdk = await generateSdk({ spec });
		writeConsumer(
			sdk.dir,
			"consumer-ty004.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
const result = client.apiService.searchItems();
void result;
`,
		);
		const result = await typecheck(sdk.dir);
		assertPositiveCase(result);
	});

	test("[TY-009] searchItems path+query: valid params OK, unknown key rejected", async () => {
		const sdk = await generateSdk({ spec });
		writeConsumer(
			sdk.dir,
			"consumer-ty009.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
const okResult = client.apiService.searchItems({
	params: { q: 'x', tags: ['a'], sort: 'asc' },
});
void okResult;
// @ts-expect-error 'bad' is not a known query param (strict schema)
client.apiService.searchItems({ params: { q: 'x', bad: 1 } });
`,
		);
		const result = await typecheck(sdk.dir);
		assertNegativeCase(result);
	});

	test("[TY-010] public types barrel: CallOpts and RequiredCallOpts exported", async () => {
		const sdk = await generateSdk({ spec });
		writeConsumer(
			sdk.dir,
			"consumer-ty010.ts",
			`
import { ApiClient } from './client';
import type { CallOpts, RequiredCallOpts } from './request-helper';
const client = new ApiClient(${CONFIG_LITERAL});
type Opts = CallOpts<{ q: string }, never>;
type ReqOpts = RequiredCallOpts<{ itemId: string }, never>;
const o: Opts = { params: { q: 'x' } };
const r: ReqOpts = { params: { itemId: 'a' } };
void o;
void r;
`,
		);
		const result = await typecheck(sdk.dir);
		assertPositiveCase(result);
	});
});

describe("[TY] Type-level tests (types.yaml — body and response schemas)", () => {
	const typesSpec = fs.readFileSync(
		path.join(SPECS_DIR, "types.yaml"),
		"utf-8",
	);

	test("[TY-005] create({ body: { wrongField: 1 } }) → error (wrong body shape)", async () => {
		const sdk = await generateSdk({ spec: typesSpec });
		writeConsumer(
			sdk.dir,
			"consumer-ty005.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
// @ts-expect-error body must match CreateRoomRequest (name: string required)
client.apiService.createRoom({ body: { wrongField: 1 } });
`,
		);
		const result = await typecheck(sdk.dir);
		assertNegativeCase(result);
	});

	test("[TY-006] create({ body: valid, extra: 1 }) → error (excess property)", async () => {
		const sdk = await generateSdk({ spec: typesSpec });
		writeConsumer(
			sdk.dir,
			"consumer-ty006.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
// @ts-expect-error 'extra' is not a known property of CreateRoomRequest
client.apiService.createRoom({ body: { name: "test", extra: 1 } });
`,
		);
		const result = await typecheck(sdk.dir);
		assertNegativeCase(result);
	});

	test("[TY-007] getRoom result: value typed as Room, error typed as AppError", async () => {
		const sdk = await generateSdk({ spec: typesSpec });
		writeConsumer(
			sdk.dir,
			"consumer-ty007.ts",
			`
import { ApiClient } from './client';
import type { AppError } from './errors';
import type { Room } from './types';
const client = new ApiClient(${CONFIG_LITERAL});
const result = await client.apiService.getRoom({ params: { roomId: 'a' } });
if (result.isOk()) {
	const roomId: string = result.value.id;
	const roomName: string = result.value.name;
	void roomId;
	void roomName;
} else {
	const err: AppError = result.error;
	void err;
}
`,
		);
		const result = await typecheck(sdk.dir);
		assertPositiveCase(result);
	});

	test("[TY-008] unwrap result without checking → type error", async () => {
		const sdk = await generateSdk({ spec: typesSpec });
		writeConsumer(
			sdk.dir,
			"consumer-ty008.ts",
			`
import { ApiClient } from './client';
const client = new ApiClient(${CONFIG_LITERAL});
const result = await client.apiService.getRoom({ params: { roomId: 'a' } });
// @ts-expect-error cannot access .value without checking isOk() first
const id: string = result.value.id;
void id;
`,
		);
		const result = await typecheck(sdk.dir);
		assertNegativeCase(result);
	});
});
