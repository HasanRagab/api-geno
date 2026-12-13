import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { ReactQueryPlugin } from "../../src/plugins/react-query";
import { generateSdk } from "../harness/generate";
import { typecheck } from "../harness/tsc";

const spec = fs.readFileSync(
	path.join(process.cwd(), "tests/fixtures/specs/types.yaml"),
	"utf-8",
);

describe("generated SDK under NodeNext ESM", () => {
	for (const errorStyle of ["class", "shape", "both"] as const) {
		for (const flat of [false, true]) {
			test(`[CP-007] typechecks (errorStyle=${errorStyle}, flat=${flat})`, async () => {
				const sdk = await generateSdk({ spec, errorStyle, flat });
				const result = await typecheck(sdk.dir, "nodenext");
				expect(result.diagnostics).toEqual([]);
			});
		}
	}

	test("[CP-007] react-query plugin emits explicit extensions", async () => {
		const sdk = await generateSdk({ spec, plugins: [ReactQueryPlugin] });
		const relative = Object.values(sdk.files).flatMap((content) =>
			[...content.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)].map(
				(m) => m[1],
			),
		);
		expect(relative.length).toBeGreaterThan(0);
		expect(relative.filter((s) => !s.endsWith(".js"))).toEqual([]);
	});
});
