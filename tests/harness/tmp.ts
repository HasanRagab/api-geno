import { afterAll } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dirs: string[] = [];

export function makeTempDir(prefix = "api-geno-test-"): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

export function cleanupTempDirs(): void {
	for (const dir of dirs) {
		try {
			fs.rmSync(dir, { recursive: true, force: true });
		} catch {}
	}
	dirs.length = 0;
}

afterAll(() => {
	cleanupTempDirs();
});
