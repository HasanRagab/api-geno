import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { generateFromOpenAPI } from "../../src/index";

const SPECS_DIR = path.join(process.cwd(), "tests", "fixtures", "specs");

function listValidFixtureNames(): string[] {
	return fs
		.readdirSync(SPECS_DIR)
		.filter((file) => file.endsWith(".yaml") || file.endsWith(".yml"))
		.map((file) => file.replace(/\.(yaml|yml)$/i, ""))
		.filter(
			(name) =>
				![
					"invalid",
					"duplicate-keys",
					"tabs",
					"multi-doc",
					"empty",
					"toplevel-array",
					"toplevel-scalar",
					"missing-version",
					"alias-bomb",
					"proto-pollution",
				].some((prefix) => name.startsWith(prefix)),
		)
		.sort();
}

function stableFiles(files: Record<string, string>): Record<string, string> {
	return Object.fromEntries(
		Object.entries(files).sort(([a], [b]) => a.localeCompare(b)),
	);
}

describe("M6 golden snapshots", () => {
	test.each(
		listValidFixtureNames(),
	)("[GD-001] default generation for %s matches snapshot", (name) => {
		const yaml = generateFromOpenAPI(path.join(SPECS_DIR, `${name}.yaml`));
		const json = generateFromOpenAPI(path.join(SPECS_DIR, `${name}.json`));

		expect(stableFiles(yaml.files)).toEqual(stableFiles(json.files));
		expect(stableFiles(yaml.files)).toMatchSnapshot(name);
	});

	const mediaOptions = [
		{ splitServices: true, flat: false, errorStyle: "both" as const },
		{ splitServices: false, flat: true, errorStyle: "class" as const },
		{ splitServices: true, flat: true, errorStyle: "shape" as const },
		{ splitServices: false, flat: false, errorStyle: "both" as const },
	];

	test.each(
		mediaOptions,
	)("[GD-002] media option matrix %s matches snapshot", (options) => {
		const generated = generateFromOpenAPI(
			path.join(SPECS_DIR, "media.yaml"),
			[],
			options,
		);
		expect(stableFiles(generated.files)).toMatchSnapshot(
			`media-${options.splitServices}-${options.flat}-${options.errorStyle}`,
		);
	});

	test("[GD-007] YAML and JSON twins generate byte-identical files", () => {
		for (const name of listValidFixtureNames()) {
			const yaml = generateFromOpenAPI(path.join(SPECS_DIR, `${name}.yaml`));
			const json = generateFromOpenAPI(path.join(SPECS_DIR, `${name}.json`));
			expect(stableFiles(yaml.files), name).toEqual(stableFiles(json.files));
		}
	});

	test("[GD-003] generation is deterministic", () => {
		const file = path.join(SPECS_DIR, "minimal.yaml");
		const first = generateFromOpenAPI(file);
		const second = generateFromOpenAPI(file);

		expect(stableFiles(first.files)).toEqual(stableFiles(second.files));
	});

	test("[GD-004] generated services stay compact and free of spread-heavy headers", () => {
		const { files } = generateFromOpenAPI(path.join(SPECS_DIR, "params.yaml"));
		const serviceFiles = Object.entries(files).filter(
			([rel]) => rel.startsWith("services/") && rel.endsWith(".ts"),
		);

		expect(serviceFiles.length).toBeGreaterThan(0);
		for (const [, content] of serviceFiles) {
			const methods = [...content.matchAll(/async\s+[A-Za-z0-9_]+\s*\(/g)];
			for (const match of methods) {
				const start = match.index ?? 0;
				const methodText = content.slice(start, content.indexOf("\n}", start));
				expect(methodText.length).toBeLessThan(600);
			}
			expect(content).not.toContain("...headers");
			expect(content).not.toContain("...cookies");
		}
	});

	test("[GD-005] generated services do not re-import runtime error helpers", () => {
		const { files } = generateFromOpenAPI(path.join(SPECS_DIR, "minimal.yaml"));
		const serviceFiles = Object.entries(files).filter(
			([rel]) => rel.startsWith("services/") && rel.endsWith(".ts"),
		);

		expect(serviceFiles.length).toBeGreaterThan(0);
		for (const [, content] of serviceFiles) {
			expect(content).not.toMatch(
				/from\s+["']\.\.\/errors["'][^\n]*\b(?:HttpError|ValidationError|formatError)\b/,
			);
			expect(content).not.toContain("err(");
			expect(content).not.toContain("ok(");
			expect(content).not.toContain("HttpError");
			expect(content).not.toContain("ValidationError");
			expect(content).not.toContain("formatError");
		}
	});
});
