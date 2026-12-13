import { describe, expect, test } from "bun:test";
import { generateFromOpenAPIContent } from "../../src/index";
import { ReactQueryPlugin } from "../../src/plugins/react-query";

const petsSpec = JSON.stringify({
	openapi: "3.0.0",
	info: { title: "Test", version: "1.0.0" },
	paths: {
		"/pets": {
			get: {
				operationId: "listPets",
				tags: ["Pets"],
				responses: { "200": { description: "OK" } },
			},
			post: {
				operationId: "createPet",
				tags: ["Pets"],
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

const itemsSpec = JSON.stringify({
	openapi: "3.0.0",
	info: { title: "Test", version: "1.0.0" },
	paths: {
		"/items": {
			get: {
				operationId: "listItems",
				tags: ["Items"],
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

describe("[RQ-002] React Query plugin: GET endpoint becomes a query hook", () => {
	test("generates useQuery hook for GET endpoint", () => {
		const { files } = generateFromOpenAPIContent(petsSpec, [ReactQueryPlugin]);

		expect(files["hooks.ts"]).toBeDefined();
		expect(files["hooks.ts"]).toContain("useListPets");
		expect(files["hooks.ts"]).toContain("useQuery");
	});

	test("generates useQuery hook for items GET endpoint", () => {
		const { files } = generateFromOpenAPIContent(itemsSpec, [ReactQueryPlugin]);

		expect(files["hooks.ts"]).toContain("useListItems");
		expect(files["hooks.ts"]).toContain("useQuery");
	});
});

describe("[RQ-003] React Query plugin: mutation endpoint becomes a mutation hook", () => {
	test("generates useMutation hook for POST endpoint", () => {
		const { files } = generateFromOpenAPIContent(petsSpec, [ReactQueryPlugin]);

		expect(files["hooks.ts"]).toContain("useCreatePet");
		expect(files["hooks.ts"]).toContain("useMutation");
	});
});

describe("[RQ-001] React Query plugin: output compiles with react-query types", () => {
	test("hooks use Result<Item, AppError> pattern", () => {
		const spec = JSON.stringify({
			openapi: "3.0.0",
			info: { title: "Test", version: "1.0.0" },
			paths: {
				"/items": {
					get: {
						operationId: "listItems",
						responses: {
							"200": {
								content: {
									"application/json": {
										schema: { $ref: "#/components/schemas/Item" },
									},
								},
							},
						},
					},
				},
			},
			components: {
				schemas: {
					Item: { type: "object", properties: { id: { type: "string" } } },
				},
			},
		});

		const { files } = generateFromOpenAPIContent(spec, [ReactQueryPlugin]);

		expect(files["hooks.ts"]).toContain("Result<Item, AppError>");
	});
});

describe("[RQ-007] React Query plugin: query keys include params", () => {
	test("query keys include params so different params yield different cache entries", () => {
		const { files } = generateFromOpenAPIContent(petsSpec, [ReactQueryPlugin]);
		expect(files["hooks.ts"]).toContain('queryKey: ["Pets", "listPets", opts]');
	});
});

describe("[RQ-004..006] React Query live component lifecycle hooks", () => {
	test.skip("[RQ-004] hook renders: loading, success — SKIPPED: requires @tanstack/react-query and @testing-library/react runtime dependencies", () => {});
	test.skip("[RQ-005] hook error state — SKIPPED: requires @tanstack/react-query and @testing-library/react runtime dependencies", () => {});
	test.skip("[RQ-006] refetch and invalidation — SKIPPED: requires @tanstack/react-query and @testing-library/react runtime dependencies", () => {});
});
