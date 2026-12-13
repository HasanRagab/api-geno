import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { generateCommonHelper } from "../../src/generator/common";
import { getZodType } from "../../src/generator/validation";
import { generateFromOpenAPI } from "../../src/index";
import type { Schema } from "../../src/models";
import { parseOpenAPI } from "../../src/parser/openapi";

function writeTemp(name: string, spec: object): string {
	const p = path.join(process.cwd(), "test", name);
	fs.writeFileSync(p, JSON.stringify(spec), "utf8");
	return p;
}

function cleanup(p: string) {
	if (fs.existsSync(p)) fs.unlinkSync(p);
}

describe("[CB-009] Generator: falsy payload handling — validateData guard", () => {
	test("validateData guard uses explicit null/undefined check, not truthy", () => {
		const code = generateCommonHelper();
		expect(code).toContain("data === undefined || data === null");
		expect(code).not.toMatch(/if\s*\(\s*!data\b/);
	});

	test("serializeBody guard uses explicit null/undefined check", () => {
		const code = generateCommonHelper();
		expect(code).toContain("body === undefined || body === null");
		expect(code).not.toMatch(/if\s*\(\s*!body\b/);
	});
});

describe("[CB-011] Generator: regex/string escaping in zod codegen", () => {
	test("pattern with forward slashes is escaped", () => {
		const schema: Schema = {
			type: "string",
			pattern: "^https?://.*$",
		};
		const result = getZodType(schema);
		expect(result).toContain(".regex(");
		expect(result).not.toContain("//");
		expect(result).toContain("\\/");
	});

	test("pattern with backslashes is escaped", () => {
		const schema: Schema = {
			type: "string",
			pattern: "^\\d{3}-\\d{4}$",
		};
		const result = getZodType(schema);
		expect(result).toContain(".regex(");
		expect(result).toContain("\\\\d");
	});

	test("enum values with special characters are escaped", () => {
		const schema: Schema = {
			type: "string",
			enum: ['value"with"quotes', "back\\slash"],
		};
		const result = getZodType(schema);
		expect(result).toContain('\\"');
		expect(result).toContain("\\\\");
	});

	test("description with newlines and quotes is escaped", () => {
		const schema: Schema = {
			type: "string",
			description: 'A "quoted" value\nwith newlines',
		};
		const result = getZodType(schema);
		expect(result).toContain('.describe("');
		expect(result).toContain('\\"');
		expect(result).toContain("\\n");
	});

	test("default string value with quotes is escaped", () => {
		const schema: Schema = {
			type: "string",
			default: 'hello "world"',
		};
		const result = getZodType(schema);
		expect(result).toContain('.default("');
		expect(result).toContain('\\"');
	});
});

describe("[PA-013] Parser: HTTP method filtering", () => {
	test("ignores non-HTTP path-level keys like parameters/summary", () => {
		const spec = {
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			paths: {
				"/items": {
					parameters: [
						{ name: "tenantId", in: "header", schema: { type: "string" } },
					],
					summary: "Item endpoints",
					"x-custom-extension": { something: true },
					get: {
						operationId: "listItems",
						responses: { "200": { description: "OK" } },
					},
					post: {
						operationId: "createItem",
						responses: { "201": { description: "Created" } },
					},
				},
			},
			components: { schemas: {} },
		};

		const p = writeTemp("hardening_methods.json", spec);
		try {
			const model = parseOpenAPI(p);
			const methods = model.endpoints.map((e) => e.method);
			expect(methods).toEqual(["GET", "POST"]);
			expect(model.endpoints).toHaveLength(2);
		} finally {
			cleanup(p);
		}
	});

	test("handles all valid HTTP methods", () => {
		const paths: Record<string, Record<string, object>> = {};
		paths["/test"] = {};
		for (const m of [
			"get",
			"post",
			"put",
			"delete",
			"patch",
			"options",
			"head",
		]) {
			paths["/test"][m] = {
				operationId: `${m}Test`,
				responses: { "200": { description: "OK" } },
			};
		}

		const spec = {
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			paths,
			components: { schemas: {} },
		};

		const p = writeTemp("hardening_all_methods.json", spec);
		try {
			const model = parseOpenAPI(p);
			expect(model.endpoints).toHaveLength(7);
		} finally {
			cleanup(p);
		}
	});

	test("V2 parser also filters non-method keys", () => {
		const spec = {
			swagger: "2.0",
			info: { title: "Test", version: "1.0.0" },
			host: "localhost",
			paths: {
				"/items": {
					parameters: [{ name: "tenantId", in: "header", type: "string" }],
					get: {
						operationId: "listItems",
						responses: { "200": { description: "OK" } },
					},
				},
			},
		};

		const p = writeTemp("hardening_v2_methods.json", spec);
		try {
			const model = parseOpenAPI(p);
			expect(model.endpoints).toHaveLength(1);
			expect(model.endpoints[0].method).toBe("GET");
		} finally {
			cleanup(p);
		}
	});
});

describe("Generator: end-to-end generation from valid spec", () => {
	test("generated code from valid config works end-to-end", () => {
		const spec = {
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			paths: {},
			components: {
				schemas: {
					Dummy: { type: "object", properties: { id: { type: "string" } } },
				},
			},
		};

		const p = writeTemp("hardening_e2e.json", spec);
		try {
			const { files } = generateFromOpenAPI(p);
			expect(Object.keys(files).length).toBeGreaterThan(0);
			expect(files["types.ts"]).toBeDefined();
		} finally {
			cleanup(p);
		}
	});
});

describe("[UT-004] Generator utils: schemaToTSType / getZodType table", () => {
	test("number enums are handled correctly", () => {
		const schema: Schema = {
			type: "integer",
			enum: [1, 2, 3],
		};
		const result = getZodType(schema);
		expect(result).toContain(
			"z.union([z.literal(1), z.literal(2), z.literal(3)])",
		);
	});

	test("special string formats are handled", () => {
		const emailSchema: Schema = { type: "string", format: "email" };
		const uuidSchema: Schema = { type: "string", format: "uuid" };
		const datetimeSchema: Schema = { type: "string", format: "date-time" };

		expect(getZodType(emailSchema)).toContain(".email()");
		expect(getZodType(uuidSchema)).toContain(".uuid()");
		expect(getZodType(datetimeSchema)).toContain(".datetime()");
	});
});

describe("[PA-016] Generator: discriminated unions and JSDoc", () => {
	test("JSDoc and discriminators are generated", () => {
		const spec = {
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			paths: {
				"/pet": {
					post: {
						summary: "Add a pet",
						description: "Adds a new pet to the store\nSupports multiple types",
						operationId: "addPet",
						tags: ["Pet"],
						requestBody: {
							content: {
								"application/json": {
									schema: { $ref: "#/components/schemas/Pet" },
								},
							},
						},
						responses: { "200": { description: "OK" } },
					},
				},
			},
			components: {
				schemas: {
					Pet: {
						type: "object",
						description: "A pet object",
						oneOf: [
							{ $ref: "#/components/schemas/Cat" },
							{ $ref: "#/components/schemas/Dog" },
						],
						discriminator: {
							propertyName: "petType",
						},
					},
					Cat: {
						type: "object",
						properties: {
							petType: { type: "string", enum: ["cat"] },
							meow: { type: "boolean" },
						},
						required: ["petType"],
					},
					Dog: {
						type: "object",
						properties: {
							petType: { type: "string", enum: ["dog"] },
							bark: { type: "boolean" },
						},
						required: ["petType"],
					},
				},
			},
		};

		const tempPath = path.join(process.cwd(), "test", "phase1.json");
		fs.writeFileSync(tempPath, JSON.stringify(spec), "utf8");

		try {
			const { files } = generateFromOpenAPI(tempPath, []);
			const petService = files["services/PetService.ts"];
			const types = files["types.ts"];

			expect(petService).toContain("* Add a pet");
			expect(petService).toContain("* Adds a new pet to the store");
			expect(types).toContain("* A pet object");
			expect(types).toContain('z.discriminatedUnion("petType"');
		} finally {
			fs.unlinkSync(tempPath);
		}
	});
});

describe("Generator: base URL extraction from servers", () => {
	test("Base URL is extracted from V3 servers", () => {
		const spec = {
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			servers: [{ url: "https://api.example.com/v1" }],
			paths: {},
			components: {},
		};

		const tempPath = path.join(process.cwd(), "test", "phase2_v3_base.json");
		fs.writeFileSync(tempPath, JSON.stringify(spec), "utf8");

		try {
			const { files } = generateFromOpenAPI(tempPath, []);
			expect(files["openapi.config.ts"]).toContain(
				"BASE: 'https://api.example.com/v1'",
			);
		} finally {
			fs.unlinkSync(tempPath);
		}
	});

	test("Base URL is extracted from V2 host/schemes/basePath", () => {
		const spec = {
			swagger: "2.0",
			info: { title: "Test", version: "1.0.0" },
			host: "api.example.org",
			basePath: "/v2",
			schemes: ["https"],
			paths: {},
			definitions: {},
		};

		const tempPath = path.join(process.cwd(), "test", "phase2_v2_base.json");
		fs.writeFileSync(tempPath, JSON.stringify(spec), "utf8");

		try {
			const { files } = generateFromOpenAPI(tempPath, []);
			expect(files["openapi.config.ts"]).toContain(
				"BASE: 'https://api.example.org/v2'",
			);
		} finally {
			fs.unlinkSync(tempPath);
		}
	});
});

describe("[GD-006] Generator: @deprecated tag in doc comments", () => {
	test("@deprecated tag is generated for deprecated endpoints and schemas", () => {
		const spec = {
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			paths: {
				"/old": {
					get: {
						operationId: "getOld",
						deprecated: true,
						responses: { "200": { description: "OK" } },
					},
				},
			},
			components: {
				schemas: {
					OldType: {
						type: "object",
						deprecated: true,
						properties: { name: { type: "string" } },
					},
				},
			},
		};

		const tempPath = path.join(process.cwd(), "test", "phase4_depr.json");
		fs.writeFileSync(tempPath, JSON.stringify(spec), "utf8");

		try {
			const { files } = generateFromOpenAPI(tempPath, []);
			expect(files["services/ApiService.ts"]).toContain("@deprecated");
			expect(files["types.ts"]).toContain("@deprecated");
		} finally {
			fs.unlinkSync(tempPath);
		}
	});
});

describe("Generator: content-type multipart/form-data", () => {
	test("service methods pass correct contentType and helper handles FormData", () => {
		const spec = {
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			paths: {
				"/upload": {
					post: {
						operationId: "uploadFile",
						requestBody: {
							content: {
								"multipart/form-data": {
									schema: {
										type: "object",
										properties: { file: { type: "string", format: "binary" } },
									},
								},
							},
						},
						responses: { "200": { description: "OK" } },
					},
				},
			},
		};

		const tempPath = path.join(process.cwd(), "test", "phase6_multipart.json");
		fs.writeFileSync(tempPath, JSON.stringify(spec), "utf8");

		try {
			const { files } = generateFromOpenAPI(tempPath, []);
			expect(files["services/ApiService.ts"]).toContain(
				"contentType: 'multipart/form-data'",
			);
			expect(files["request-helper.ts"]).toContain("multipart/form-data");
			expect(files["request-helper.ts"]).toContain("new FormData()");
			expect(files["request-helper.ts"]).toContain(
				"lowerContentType.includes('application/x-www-form-urlencoded')",
			);
		} finally {
			fs.unlinkSync(tempPath);
		}
	});
});
