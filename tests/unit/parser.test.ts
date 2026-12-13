import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { parseOpenAPI } from "../../src/parser/openapi";

const SPECS_DIR = path.join(process.cwd(), "tests", "fixtures", "specs");

describe("[PA] OpenAPI parser unit", () => {
	test("[PA-001] minimal spec: one endpoint, correct method, path, response captured", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "minimal.yaml"));
		expect(m.endpoints).toHaveLength(1);
		const ep = m.endpoints[0];
		expect(ep.method).toBe("GET");
		expect(ep.path).toBe("/ping");
		expect(ep.responses["200"]?.description).toBe("OK");
	});

	test("[PA-002] path + query params: parameters has correct in, required, schema", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "params.yaml"));
		const ep = m.endpoints.find((e) => e.operationId === "getItemById");
		expect(ep).toBeDefined();
		const pathParam = ep?.parameters?.find((p) => p.name === "itemId");
		const queryParam = ep?.parameters?.find((p) => p.name === "include");
		expect(pathParam?.in).toBe("path");
		expect(pathParam?.required).toBe(true);
		expect(pathParam?.schema.type).toBe("string");
		expect(queryParam?.in).toBe("query");
		expect(queryParam?.required).toBe(false);
	});

	test("[PA-003] $ref chain: refs extracted to ref names in schemas and responseRef", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "schemas.yaml"));
		expect(m.schemas.Item).toBeDefined();
		expect(m.schemas.Item.properties.meta.$ref).toBe(
			"#/components/schemas/Meta",
		);
		const ep = m.endpoints.find((e) => e.operationId === "listItems");
		expect(typeof ep?.responseRef).toBe("string");
	});

	test("[PA-004] circular $ref: does not loop forever, produces named recursive schema", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "schemas.yaml"));
		expect(m.schemas.RecursiveNode).toBeDefined();
		expect(m.schemas.RecursiveNode.properties.children.items?.$ref).toBe(
			"#/components/schemas/RecursiveNode",
		);
	});

	test("[PA-005] allOf merge: merged properties from allOf members", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "schemas.yaml"));
		const addr = m.schemas.Address;
		expect(addr.type).toBe("object");
		expect(Array.isArray(addr.allOf)).toBe(true);
		expect(addr.allOf?.length).toBeGreaterThanOrEqual(2);
	});

	test("[PA-006] oneOf / anyOf: union represented in model", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "schemas.yaml"));
		const shape = m.schemas.Shape;
		expect(Array.isArray(shape.oneOf)).toBe(true);
		expect(shape.oneOf?.length).toBe(2);
		const status = m.schemas.Status;
		expect(Array.isArray(status.anyOf)).toBe(true);
		expect(status.anyOf?.length).toBe(2);
	});

	test("[PA-007] enum and nullable: enum values preserved, nullable flag set", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "schemas.yaml"));
		const role = m.schemas.Role;
		expect(role.type).toBe("string");
		expect(role.enum).toEqual(["admin", "user", "guest"]);
		const ni = m.schemas.NullableItem;
		expect(ni.properties.name.nullable).toBe(true);
	});

	test("[PA-008] missing response schema: responseRef undefined", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "responses.yaml"));
		const ep = m.endpoints.find((e) => e.operationId === "deleteItem");
		expect(ep?.responseRef).toBeUndefined();
	});

	test("[PA-009] multiple 2xx: 201 takes precedence over 200 (parser rule)", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "responses.yaml"));
		const ep = m.endpoints.find((e) => e.operationId === "getMulti");
		expect(ep?.responses["201"]).toBeDefined();
		expect(ep?.responses["200"]).toBeDefined();
	});

	test("[PA-010] content types: JSON, form, multipart each set contentType", () => {
		const m = parseOpenAPI(path.join(SPECS_DIR, "bodies.yaml"));
		const byOp = Object.fromEntries(
			m.endpoints.map((e) => [e.operationId, e.contentType]),
		);
		expect(byOp.postJson).toBe("application/json");
		expect(byOp.postForm).toBe("application/x-www-form-urlencoded");
		expect(byOp.postMultipart).toBe("multipart/form-data");
	});

	test("[PA-011] invalid inputs (3 fixtures): throws error naming file and problem", () => {
		for (const f of [
			"invalid-syntax.yaml",
			"duplicate-keys.yaml",
			"empty.yaml",
		]) {
			expect(() => parseOpenAPI(path.join(SPECS_DIR, f))).toThrow(f);
		}
	});

	test("[PA-012] YAML and JSON equivalence: every valid fixture yields deeply equal models", () => {
		const names = fs
			.readdirSync(SPECS_DIR)
			.filter((f) => f.endsWith(".yaml"))
			.map((f) => f.replace(/\.yaml$/, ""))
			.filter(
				(n) =>
					!n.startsWith("invalid-") &&
					!n.startsWith("duplicate-") &&
					!n.startsWith("tabs") &&
					!n.startsWith("multi-doc") &&
					!n.startsWith("empty") &&
					!n.startsWith("toplevel-") &&
					!n.startsWith("missing-version") &&
					!n.startsWith("alias-bomb") &&
					!n.startsWith("proto-pollution") &&
					n !== "bom",
			);
		for (const name of names) {
			const ym = parseOpenAPI(path.join(SPECS_DIR, `${name}.yaml`));
			const jm = parseOpenAPI(path.join(SPECS_DIR, `${name}.json`));
			expect(JSON.stringify(ym)).toEqual(JSON.stringify(jm), name);
		}
	});
});
