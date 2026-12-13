export function withEnv<T>(
	vars: Record<string, string | undefined>,
	fn: () => T | Promise<T>,
): T | Promise<T> {
	const original: Record<string, string | undefined> = {};
	for (const key of Object.keys(vars)) {
		original[key] = process.env[key];
	}
	try {
		for (const [key, value] of Object.entries(vars)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
		const result = fn();
		return result as T | Promise<T>;
	} finally {
		for (const [key, value] of Object.entries(original)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
	}
}

export function withoutGlobal<T>(
	names: (keyof GlobalThis & string)[],
	fn: () => T | Promise<T>,
): T | Promise<T> {
	const original: Partial<Record<string, unknown>> = {};
	for (const name of names) {
		original[name] = (globalThis as unknown as Record<string, unknown>)[name];
	}
	try {
		for (const name of names) {
			delete (globalThis as unknown as Record<string, unknown>)[name];
		}
		const result = fn();
		return result as T | Promise<T>;
	} finally {
		for (const [name, value] of Object.entries(original)) {
			(globalThis as unknown as Record<string, unknown>)[name] = value;
		}
	}
}
