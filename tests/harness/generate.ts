import fs from "node:fs";
import path from "node:path";
import {
	type GenerateOptions,
	generateFromOpenAPIContent,
} from "../../src/index";
import { makeTempDir } from "./tmp";
export interface GenerateSdkOptions {
	spec: string;
	splitServices?: boolean;
	flat?: boolean;
	errorStyle?: "class" | "shape" | "both";
	strictMode?: boolean;
	noZod?: boolean;
	plugins?: unknown[];
	expectFailure?: boolean;
}

export interface GeneratedSdk {
	dir: string;
	files: Record<string, string>;
	stats: unknown;
	read(relPath: string): string;
}

export async function generateSdk(
	opts: GenerateSdkOptions,
): Promise<GeneratedSdk> {
	const dir = makeTempDir();
	const { spec, expectFailure = false, strictMode, ...rest } = opts;
	let files: Record<string, string> = {};
	let stats: unknown;
	let error: unknown;
	try {
		const libOpts: GenerateOptions = {
			errorStyle: rest.errorStyle,
			flat: rest.flat,
			splitServices: rest.splitServices,
			noZod: rest.noZod,
		};
		const result = generateFromOpenAPIContent(
			spec,
			rest.plugins ?? [],
			libOpts,
		);
		files = result.files;
		stats = result.stats;
		for (const [relPath, content] of Object.entries(files)) {
			const full = path.join(dir, relPath);
			fs.mkdirSync(path.dirname(full), { recursive: true });
			fs.writeFileSync(full, content, "utf-8");
		}

		// So bare imports (neverthrow, zod) resolve at runtime in the temp dir.
		try {
			fs.symlinkSync(
				path.join(process.cwd(), "node_modules"),
				path.join(dir, "node_modules"),
				"dir",
			);
		} catch {}
	} catch (err) {
		error = err;
	}
	if (expectFailure) {
		if (error === undefined) {
			throw new Error("Expected generation to fail but it succeeded");
		}
		return {
			dir,
			files: {},
			stats: error,
			read: () => "",
		};
	}
	if (error !== undefined) {
		throw error;
	}
	return {
		dir,
		files,
		stats,
		read: (relPath) => {
			const full = path.join(dir, relPath);
			return fs.readFileSync(full, "utf-8");
		},
	};
}
