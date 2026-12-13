import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { generateSdk } from "../harness/generate";
import { type TsVariant, typecheck } from "../harness/tsc";

const SPECS_DIR = path.join(process.cwd(), "tests", "fixtures", "specs");

// All valid fixtures except `schemas`, which contains a self-referencing
// `RecursiveNode` whose `z.lazy()` schema is inferred as `any` under
// `noImplicitAny` (strict). That is a known generator gap tracked separately.
const NON_RECURSIVE_FIXTURES = [
	"minimal",
	"params",
	"bodies",
	"responses",
	"auth-bearer",
	"auth-basic",
	"auth-apikey-header",
	"auth-apikey-query",
	"tags",
	"naming-edge",
	"deprecated",
	"media",
];

// Variants under which generated code currently typechecks cleanly (zero diagnostics).
const CLEAN_VARIANTS: TsVariant[] = ["strict", "verbatim"];

// Three fixtures across the full option matrix (spec Section 5).
const MATRIX_FIXTURES = ["minimal", "params", "media"];
const OPTION_COMBINATIONS = [
	{
		splitServices: true,
		flat: false,
		errorStyle: "both" as const,
		strictMode: true,
	},
	{
		splitServices: false,
		flat: true,
		errorStyle: "class" as const,
		strictMode: false,
	},
	{
		splitServices: true,
		flat: true,
		errorStyle: "shape" as const,
		strictMode: true,
	},
	{
		splitServices: false,
		flat: false,
		errorStyle: "both" as const,
		strictMode: false,
	},
];

function specPath(name: string): string {
	return path.join(SPECS_DIR, `${name}.yaml`);
}

function readFixture(name: string): string {
	return fs.readFileSync(specPath(name), "utf-8");
}

function biomeUnusedImports(dir: string): { ok: boolean; messages: string[] } {
	const tsFiles = fs
		.readdirSync(dir)
		.filter((f) => f.endsWith(".ts"))
		.map((f) => path.join(dir, f));
	if (tsFiles.length === 0) {
		return { ok: true, messages: [] };
	}
	const result = spawnSync(
		"npx",
		["biome", "lint", "--only", "correctness/noUnusedImports", ...tsFiles],
		{ encoding: "utf8" },
	);
	const messages = (result.stderr ?? "").split("\n").filter(Boolean);
	return { ok: result.status === 0, messages };
}

describe("[CP] Compile matrix", () => {
	describe("[CP-001] typecheck() returns zero diagnostics", () => {
		test.each(
			NON_RECURSIVE_FIXTURES,
		)("non-recursive fixtures, default options, clean variants — %s", (name) => {
			const spec = readFixture(name);
			return Promise.all(
				CLEAN_VARIANTS.map((variant) =>
					generateSdk({ spec, splitServices: true }).then((sdk) =>
						typecheck(sdk.dir, variant),
					),
				),
			).then((results) => {
				for (const [i, result] of results.entries()) {
					expect(result.ok, `${name} ${CLEAN_VARIANTS[i]}`).toBe(true);
					expect(result.diagnostics).toEqual([]);
				}
			});
		});

		const matrixRows = MATRIX_FIXTURES.flatMap((name) =>
			OPTION_COMBINATIONS.map((opts) => ({ name, opts })),
		);
		test.each(matrixRows)("%s ${JSON.stringify(opts)} strict+verbatim", ({
			name,
			opts,
		}) => {
			const spec = readFixture(name);
			return Promise.all(
				CLEAN_VARIANTS.map((variant) =>
					generateSdk({ spec, ...opts }).then((sdk) =>
						typecheck(sdk.dir, variant),
					),
				),
			).then((results) => {
				for (const [i, result] of results.entries()) {
					expect(
						result.ok,
						`${name} ${JSON.stringify(opts)} ${CLEAN_VARIANTS[i]}`,
					).toBe(true);
					expect(result.diagnostics).toEqual([]);
				}
			});
		});
	});

	describe("[CP-002] no unused imports in any generated file", () => {
		test.each(NON_RECURSIVE_FIXTURES)("%s — no unused imports", (name) => {
			const sdk = generateSdk({ spec: readFixture(name) });
			return sdk.then((sdk) => {
				const result = biomeUnusedImports(sdk.dir);
				expect(result.ok, result.messages.join("\n")).toBe(true);
			});
		});
	});

	describe("[CP-006] generated code has no any unless allowlisted", () => {
		// `errors.ts` intentionally uses `any` in `formatError`/`formatIssue`
		// (it must handle arbitrary unknown errors). All other generated files
		// must not contain bare `any`.
		const allowlistedFiles = new Set(["errors.ts"]);
		const anyPatterns = [/:\s*any\b/, /<\s*any\s*>/];

		test.each(NON_RECURSIVE_FIXTURES)("%s — no bare any leaks", (name) => {
			const spec = readFixture(name);
			return generateSdk({ spec }).then((sdk) => {
				for (const [rel, content] of Object.entries(sdk.files)) {
					if (allowlistedFiles.has(rel)) continue;
					for (const pat of anyPatterns) {
						expect(
							content,
							`${rel} contains disallowed 'any' (${pat})`,
						).not.toMatch(pat);
					}
				}
			});
		});
	});

	// Identifiers that are globals / builtins and need no import.
	const GLOBAL_IDENTS = new Set([
		"Array",
		"Object",
		"Promise",
		"Error",
		"String",
		"Number",
		"Boolean",
		"Map",
		"Set",
		"RegExp",
		"JSON",
		"Math",
		"Date",
		"FormData",
		"Blob",
		"FileList",
		"URLSearchParams",
		"console",
		"AbortSignal",
		"AbortController",
		"fetch",
		"setTimeout",
		"clearTimeout",
	]);

	function getServiceFiles(sdk: Awaited<ReturnType<typeof generateSdk>>) {
		return Object.entries(sdk.files).filter(
			([rel]) => rel.startsWith("services/") && rel.endsWith(".ts"),
		);
	}

	function getBaseServiceMembers(): Set<string> {
		return new Set(["request", "mergeRequestOpts", "call", "createMethod"]);
	}

	function getImportedNames(sourceFile: ts.SourceFile): Set<string> {
		const names = new Set<string>();
		for (const node of sourceFile.statements) {
			if (
				ts.isImportDeclaration(node) &&
				node.importClause?.namedBindings &&
				ts.isNamedImports(node.importClause.namedBindings)
			) {
				for (const el of node.importClause.namedBindings.elements) {
					names.add(el.name.text);
				}
			}
		}
		return names;
	}

	function isIgnoredIdentifier(node: ts.Identifier): boolean {
		const parent = node.parent;
		if (!parent) return false;

		if (
			ts.isPropertyAssignment(parent) &&
			parent.name === node &&
			!ts.isComputedPropertyName(parent.name)
		) {
			return true;
		}
		if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
			return true;
		}
		if (
			ts.isPropertySignature(parent) &&
			parent.name === node &&
			!ts.isComputedPropertyName(parent.name)
		) {
			return true;
		}
		if (
			ts.isPropertyAccessExpression(parent) &&
			parent.name === node &&
			parent.expression.kind === ts.SyntaxKind.ThisKeyword
		) {
			return true;
		}
		if (ts.isQualifiedName(parent) && parent.right === node) {
			return true;
		}
		if (ts.isBindingElement(parent) && parent.name === node) {
			return true;
		}
		return false;
	}

	function collectUsedIdentifiers(sourceFile: ts.SourceFile): Set<string> {
		const used = new Set<string>();
		const localDecls = new Set<string>();

		// Local declarations (so we don't flag them as missing imports).
		const visitDecls = (node: ts.Node) => {
			if (ts.isVariableDeclaration(node)) {
				localDecls.add(node.name.text);
			}
			if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
				localDecls.add(node.name.text);
			}
			if (ts.isClassDeclaration(node)) {
				localDecls.add(node.name.text);
			}
			if (ts.isInterfaceDeclaration(node)) {
				localDecls.add(node.name.text);
			}
			if (ts.isTypeAliasDeclaration(node)) {
				localDecls.add(node.name.text);
			}
			if (ts.isEnumDeclaration(node)) {
				localDecls.add(node.name.text);
			}
			if (ts.isImportSpecifier(node)) {
				localDecls.add(node.name.text);
				if (node.propertyName) localDecls.add(node.propertyName.text);
			}
			if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
				localDecls.add(node.name.text);
			}
			node.forEachChild(visitDecls);
		};
		sourceFile.forEachChild(visitDecls);

		const collect = (node: ts.Node) => {
			if (
				ts.isIdentifier(node) &&
				!localDecls.has(node.text) &&
				!isIgnoredIdentifier(node)
			) {
				used.add(node.text);
			}
			node.forEachChild(collect);
		};
		sourceFile.forEachChild(collect);

		return used;
	}

	describe("[CP-003] every identifier used by a service is imported", () => {
		test.each(
			NON_RECURSIVE_FIXTURES,
		)("%s — service files only reference imported identifiers", {
			timeout: 30000,
		}, (name) => {
			const spec = readFixture(name);
			return generateSdk({ spec }).then((sdk) => {
				for (const [rel, content] of getServiceFiles(sdk)) {
					const sourceFile = ts.createSourceFile(
						rel,
						content,
						ts.ScriptTarget.ESNext,
						true,
					);
					const imported = getImportedNames(sourceFile);
					const used = collectUsedIdentifiers(sourceFile);
					const missing = [...used].filter(
						(id) => !imported.has(id) && !GLOBAL_IDENTS.has(id),
					);
					expect(
						missing,
						`${rel}: used but not imported: ${missing.join(", ")}`,
					).toEqual([]);
				}
			});
		});
	});

	describe("[CP-004] every method called on this inside a service exists on BaseService", () => {
		test.each(
			NON_RECURSIVE_FIXTURES,
		)("%s — service methods only call BaseService APIs", async (name) => {
			const sdk = await generateSdk({ spec: readFixture(name) });
			const baseMethods = getBaseServiceMembers();
			for (const [rel, content] of getServiceFiles(sdk)) {
				const sourceFile = ts.createSourceFile(
					rel,
					content,
					ts.ScriptTarget.ESNext,
					true,
				);
				const methodCalls = new Set<string>();
				const visit = (node: ts.Node) => {
					if (
						ts.isCallExpression(node) &&
						ts.isPropertyAccessExpression(node.expression) &&
						node.expression.expression.kind === ts.SyntaxKind.ThisKeyword
					) {
						methodCalls.add(node.expression.name.text);
					}
					node.forEachChild(visit);
				};
				visit(sourceFile);
				for (const methodName of methodCalls) {
					expect(
						baseMethods.has(methodName),
						`${rel} calls unknown this.${methodName}`,
					).toBe(true);
				}
			}
		});
	});

	describe("[CP-005] errorStyle shape references only exported error names", () => {
		test("shape style — services import AppErrorShape, errors.ts exports no classes", async () => {
			const sdk = await generateSdk({
				spec: readFixture("media"),
				errorStyle: "shape",
			});
			const errorsContent = sdk.files["errors.ts"];
			const errorsSource = ts.createSourceFile(
				"errors.ts",
				errorsContent,
				ts.ScriptTarget.ESNext,
				true,
			);
			const exported = new Set<string>();
			for (const node of errorsSource.statements) {
				if (ts.isExportDeclaration(node)) {
					if (node.namedBindings && ts.isNamedExports(node.namedBindings)) {
						for (const el of node.namedBindings.elements) {
							exported.add(el.name.text);
						}
					}
				}
				if (
					ts.isClassDeclaration(node) &&
					node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
				) {
					exported.add(node.name.text);
				}
				if (
					ts.isInterfaceDeclaration(node) &&
					node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
				) {
					exported.add(node.name.text);
				}
			}
			expect(exported.has("AppError")).toBe(false);
			expect(exported.has("HttpError")).toBe(false);
			expect(exported.has("ValidationError")).toBe(false);
			expect(exported.has("AppErrorShape")).toBe(true);

			for (const [_rel, content] of getServiceFiles(sdk)) {
				expect(content).not.toMatch(/\bAppError\b/);
				expect(content).toMatch(/\bAppErrorShape\b/);
			}
		});
	});
});
