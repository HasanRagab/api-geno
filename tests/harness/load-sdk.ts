import path from "node:path";
import { pathToFileURL } from "node:url";

export interface GeneratedSdkModule {
	ApiClient: unknown;
	services: unknown;
	[key: string]: unknown;
}

export async function importGenerated(
	dir: string,
): Promise<GeneratedSdkModule> {
	const mod = await import(pathToFileURL(path.join(dir, "client.ts")).href);
	return mod as unknown as GeneratedSdkModule;
}
