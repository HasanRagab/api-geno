import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

export type TsVariant =
	| "strict"
	| "verbatim"
	| "exactOptional"
	| "noUncheckedIndex"
	| "nodenext"
	| "all";

export interface TypecheckResult {
	ok: boolean;
	diagnostics: string[];
}

export async function typecheck(
	dir: string,
	variant: TsVariant = "strict",
): Promise<TypecheckResult> {
	const repoRoot = process.cwd();
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Node10,
		strict: true,
		esModuleInterop: true,
		skipLibCheck: true,
		resolveJsonModule: true,
		noEmit: true,
		ignoreDeprecations: "6.0",
		paths: {
			neverthrow: [path.join(repoRoot, "node_modules", "neverthrow")],
			zod: [path.join(repoRoot, "node_modules", "zod")],
		},
		types: ["node"],
	};

	if (variant === "nodenext") {
		options.module = ts.ModuleKind.NodeNext;
		options.moduleResolution = ts.ModuleResolutionKind.NodeNext;
		// Without this NodeNext treats the output as CommonJS and hides
		// missing file extensions.
		fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
	}
	if (variant === "verbatim") {
		options.verbatimModuleSyntax = true;
	}
	if (variant === "exactOptional") {
		options.exactOptionalPropertyTypes = true;
	}
	if (variant === "noUncheckedIndex") {
		options.noUncheckedIndexedAccess = true;
	}
	if (variant === "all") {
		options.verbatimModuleSyntax = true;
		options.exactOptionalPropertyTypes = true;
		options.noUncheckedIndexedAccess = true;
	}

	const files = fs
		.readdirSync(dir)
		.filter((f) => f.endsWith(".ts"))
		.map((f) => path.join(dir, f));
	if (files.length === 0) {
		return { ok: true, diagnostics: [] };
	}

	const program = ts.createProgram(files, options);
	const diagnostics = ts.getPreEmitDiagnostics(program);
	const messages: string[] = [];
	for (const d of diagnostics) {
		if (d.file) {
			const { line, character } = d.file.getLineAndCharacterOfPosition(
				d.start ?? 0,
			);
			messages.push(
				`${d.file.fileName}(${line + 1},${character + 1}): ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`,
			);
		} else {
			messages.push(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
		}
	}
	return { ok: messages.length === 0, diagnostics: messages };
}
