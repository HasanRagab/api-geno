import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";

const specsDir = path.join(process.cwd(), "tests", "fixtures", "specs");
const files = fs
	.readdirSync(specsDir)
	.filter((f) => f.endsWith(".yaml") && f !== "bom.yaml")
	.sort();

let synced = 0;
let skipped = 0;

for (const file of files) {
	const filePath = path.join(specsDir, file);
	const content = fs.readFileSync(filePath, "utf-8");
	let parsed: unknown;
	try {
		parsed = parseYaml(content, { merge: true, logLevel: "error" });
	} catch {
		skipped++;
		continue;
	}
	const doc = parsed as Record<string, unknown> | null;
	const isOpenApiDoc =
		doc !== null &&
		typeof doc === "object" &&
		!Array.isArray(doc) &&
		("openapi" in doc || "swagger" in doc);
	if (!isOpenApiDoc) {
		skipped++;
		continue;
	}
	const jsonPath = filePath.replace(/\.yaml$/, ".json");
	fs.writeFileSync(jsonPath, JSON.stringify(parsed, null, 2), "utf-8");
	synced++;
}

console.log(`fixtures:sync — synced ${synced}, skipped ${skipped}`);
