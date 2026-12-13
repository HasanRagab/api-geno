import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { sanitizeIdentifier } from "../generator/utils";
import type {
	Endpoint,
	OpenAPIModel,
	Parameter,
	Response,
	Schema,
} from "../models";
import {
	createQuerySchemaReference,
	extractSchemaRef,
	isObject,
	normalizeParamObject,
	normalizeSchema,
	selectRequestContentType,
	toParameterList,
} from "./utils";

type RawObject = Record<string, unknown>;

function normalizePath(path: string): string {
	return path.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, "{$1}");
}

function getOperationId(d: RawObject, method: string, path: string): string {
	return String(d.operationId || `${method}_${path.replace(/\W/g, "_")}`);
}

function getQueryParamsRef(
	operationId: string,
	queryParams: Parameter[],
): string | undefined {
	return queryParams.length > 0 ? `${operationId}QueryParams` : undefined;
}

function buildEndpoint(
	path: string,
	method: string,
	d: RawObject,
	parameters: Parameter[],
	requestBody: Schema | undefined,
	requestBodyRef: string | undefined,
	contentType: string,
	responseRef: string | undefined,
	queryParamsRef: string | undefined,
): Endpoint {
	return {
		path,
		method: method.toUpperCase() as Endpoint["method"],
		operationId: getOperationId(d, method, path),
		tags: Array.isArray(d.tags)
			? (d.tags.filter((tag) => typeof tag === "string") as string[])
			: [],
		summary: typeof d.summary === "string" ? d.summary : undefined,
		description: typeof d.description === "string" ? d.description : undefined,
		deprecated: d.deprecated === true,
		parameters,
		requestBody,
		requestBodyRef,
		queryParamsRef,
		contentType,
		responses: isObject(d.responses)
			? (d.responses as Record<string, Response>)
			: {},
		responseRef,
		security: Array.isArray(d.security)
			? (d.security as Record<string, string[]>[])
			: undefined,
	};
}

/** The schema of the first 2xx answer that has one; 201 and 200 come first. */
function getSuccessSchema(
	d: RawObject,
): { schema: unknown; isJson: boolean } | undefined {
	const responses = d.responses;
	if (!isObject(responses)) return undefined;

	const others = Object.keys(responses).filter(
		(code) => /^2(\d\d|XX)$/i.test(code) && code !== "200" && code !== "201",
	);
	for (const code of ["201", "200", ...others]) {
		const response = responses[code];
		if (!isObject(response)) continue;
		// Swagger 2 puts the schema on the response itself
		if (!isObject(response.content)) {
			if (response.schema) return { schema: response.schema, isJson: true };
			continue;
		}
		const content = response.content as Record<string, { schema?: unknown }>;
		const jsonType = Object.keys(content).find((type) =>
			/^application\/([\w.-]+\+)?json\b/i.test(type),
		);
		const schema = content[jsonType ?? Object.keys(content)[0] ?? ""]?.schema;
		if (schema) return { schema, isJson: jsonType !== undefined };
	}
	return undefined;
}

/**
 * The type name of the success answer. An inline JSON schema gets a name of its
 * own, added to `inlineSchemas`; without one the method returns `unknown`.
 */
function getSuccessResponseRef(
	d: RawObject,
	operationId: string,
	inlineSchemas: Record<string, Schema>,
	takenNames: Record<string, unknown>,
): string | undefined {
	const success = getSuccessSchema(d);
	if (!success) return undefined;

	const ref = extractSchemaRef(success.schema);
	if (ref) return ref;

	const { schema, isJson } = success;
	// `{}` means "anything", which is what `unknown` already says
	if (!isJson || !isObject(schema) || Object.keys(schema).length === 0) {
		return undefined;
	}
	let name = `${sanitizeIdentifier(operationId)}Response`;
	while (name in takenNames || name in inlineSchemas) name += "Data";
	inlineSchemas[name] = normalizeSchema(schema);
	return name;
}

const VALID_HTTP_METHODS = new Set([
	"get",
	"post",
	"put",
	"delete",
	"patch",
	"options",
	"head",
	"trace",
]);

interface OpenAPIContentSchema {
	schema?: unknown;
}

function parseV3(spec: unknown): OpenAPIModel {
	if (!isObject(spec)) return { endpoints: [], schemas: {} };

	let base = "http://localhost:4000";
	if (Array.isArray(spec.servers) && spec.servers.length > 0) {
		const server = spec.servers[0];
		if (isObject(server) && typeof server.url === "string") {
			base = server.url;
		}
	}

	const endpoints: Endpoint[] = [];
	const paths = isObject(spec.paths) ? spec.paths : {};
	const inlineBodySchemas: Record<string, Schema> = {};

	for (const [rawPath, methodsRaw] of Object.entries(paths)) {
		const path = normalizePath(rawPath);
		const methods = isObject(methodsRaw) ? methodsRaw : {};

		for (const [method, detailsRaw] of Object.entries(methods)) {
			if (!VALID_HTTP_METHODS.has(method.toLowerCase())) continue;

			const d = isObject(detailsRaw) ? detailsRaw : {};
			const parameters: Parameter[] = toParameterList(d.parameters).map(
				normalizeParamObject,
			);

			const requestBodyContent =
				isObject(d.requestBody) && isObject(d.requestBody.content)
					? (d.requestBody.content as Record<string, OpenAPIContentSchema>)
					: {};
			const contentType = selectRequestContentType(requestBodyContent);
			const requestBody = contentType
				? normalizeSchema(requestBodyContent[contentType]?.schema)
				: undefined;
			let requestBodyRef = contentType
				? extractSchemaRef(requestBodyContent[contentType]?.schema)
				: undefined;

			// Inline body schemas (no $ref) — synthesize a type name so the generator
			// can reference it in the service method signature and validation layer.
			if (requestBody && !requestBodyRef) {
				const operationId = getOperationId(d, method, path);
				const bodyTypeName = `${operationId}Body`;
				inlineBodySchemas[bodyTypeName] = requestBody;
				requestBodyRef = bodyTypeName;
			}

			const responseRef = getSuccessResponseRef(
				d,
				getOperationId(d, method, path),
				inlineBodySchemas,
				isObject(spec.components) && isObject(spec.components.schemas)
					? spec.components.schemas
					: {},
			);
			const queryParams = parameters.filter((p) => p.in === "query");
			const operationId = getOperationId(d, method, path);
			const queryParamsRef = getQueryParamsRef(operationId, queryParams);

			endpoints.push(
				buildEndpoint(
					path,
					method,
					d,
					parameters,
					requestBody,
					requestBodyRef,
					contentType || "application/json",
					responseRef,
					queryParamsRef,
				),
			);
		}
	}

	const schemaSource =
		isObject(spec.components) && isObject(spec.components.schemas)
			? spec.components.schemas
			: {};
	const normalizedSchemas: Record<string, Schema> = {};
	for (const [name, schema] of Object.entries(schemaSource)) {
		normalizedSchemas[name] = normalizeSchema(schema);
	}
	// Merge inline body schemas so they appear in types/ and validation/.
	Object.assign(normalizedSchemas, inlineBodySchemas);

	createQuerySchemaReference(endpoints, normalizedSchemas);

	return {
		endpoints,
		schemas: normalizedSchemas,
		base,
		components: {
			schemas: normalizedSchemas,
			securitySchemes:
				isObject(spec.components) && isObject(spec.components.securitySchemes)
					? (spec.components.securitySchemes as Record<
							string,
							import("../models").SecurityScheme
						>)
					: undefined,
		},
		security: Array.isArray(spec.security)
			? (spec.security as import("../models").SecurityRequirement[])
			: undefined,
	};
}

function parseV2(spec: unknown): OpenAPIModel {
	if (!isObject(spec)) return { endpoints: [], schemas: {} };

	let base = "http://localhost:4000";
	if (typeof spec.host === "string") {
		const scheme =
			Array.isArray(spec.schemes) && typeof spec.schemes[0] === "string"
				? spec.schemes[0]
				: "http";
		const basePath = typeof spec.basePath === "string" ? spec.basePath : "";
		base = `${scheme}://${spec.host}${basePath}`;
	}

	const endpoints: Endpoint[] = [];
	const paths = isObject(spec.paths) ? spec.paths : {};
	const inlineBodySchemas: Record<string, Schema> = {};

	for (const [rawPath, methodsRaw] of Object.entries(paths)) {
		const path = normalizePath(rawPath);
		const methods = isObject(methodsRaw) ? methodsRaw : {};
		const pathParams = toParameterList(methods.parameters);

		for (const [method, detailsRaw] of Object.entries(methods)) {
			if (!VALID_HTTP_METHODS.has(method.toLowerCase())) continue;

			const d = isObject(detailsRaw) ? detailsRaw : {};
			const mergedParams = [...pathParams, ...toParameterList(d.parameters)];

			const bodyParam = mergedParams.find((p) => p.in === "body");
			const parameters: Parameter[] = mergedParams
				.filter((p) => p.in !== "body")
				.map(normalizeParamObject);

			const requestBody = bodyParam
				? normalizeSchema(bodyParam.schema)
				: undefined;
			let requestBodyRef = bodyParam
				? extractSchemaRef(bodyParam.schema)
				: undefined;

			// Inline body schemas (no $ref) — synthesize a type name.
			if (requestBody && !requestBodyRef) {
				const operationId = getOperationId(d, method, path);
				const bodyTypeName = `${operationId}Body`;
				inlineBodySchemas[bodyTypeName] = requestBody;
				requestBodyRef = bodyTypeName;
			}

			const consumes = Array.isArray(d.consumes)
				? d.consumes
				: Array.isArray(spec.consumes)
					? (spec.consumes as string[])
					: ["application/json"];
			const contentType =
				typeof consumes[0] === "string" ? consumes[0] : "application/json";

			const responseRef = getSuccessResponseRef(
				d,
				getOperationId(d, method, path),
				inlineBodySchemas,
				isObject(spec.definitions) ? spec.definitions : {},
			);
			const queryParams = parameters.filter((p) => p.in === "query");
			const operationId = getOperationId(d, method, path);
			const queryParamsRef = getQueryParamsRef(operationId, queryParams);

			endpoints.push(
				buildEndpoint(
					path,
					method,
					d,
					parameters,
					requestBody,
					requestBodyRef,
					contentType,
					responseRef,
					queryParamsRef,
				),
			);
		}
	}

	const definitions = isObject(spec.definitions) ? spec.definitions : {};
	const normalizedSchemas: Record<string, Schema> = {};
	for (const [name, schema] of Object.entries(definitions)) {
		normalizedSchemas[name] = normalizeSchema(schema);
	}
	Object.assign(normalizedSchemas, inlineBodySchemas);

	createQuerySchemaReference(endpoints, normalizedSchemas);

	return {
		endpoints,
		schemas: normalizedSchemas,
		base,
		components: {
			schemas: normalizedSchemas,
			securitySchemes: isObject(spec.securityDefinitions)
				? (spec.securityDefinitions as Record<
						string,
						import("../models").SecurityScheme
					>)
				: undefined,
		},
		security: Array.isArray(spec.security)
			? (spec.security as import("../models").SecurityRequirement[])
			: undefined,
	};
}

export type SpecFormat = "json" | "yaml";

/**
 * Decide the format from the file name or URL when available,
 * otherwise from the first character of the content.
 */
export function detectSpecFormat(content: string, source?: string): SpecFormat {
	const ext = source
		? path.extname(source.split(/[?#]/)[0] ?? "").toLowerCase()
		: "";
	if (ext === ".yaml" || ext === ".yml") return "yaml";
	if (ext === ".json") return "json";
	const first = content.trimStart()[0];
	return first === "{" || first === "[" ? "json" : "yaml";
}

function parseSpecText(
	content: string,
	format: SpecFormat,
	source?: string,
): unknown {
	try {
		return format === "json"
			? JSON.parse(content)
			: parseYaml(content, { merge: true, logLevel: "error" });
	} catch (error: unknown) {
		const where = source ? ` (${source})` : "";
		const detail = error instanceof Error ? error.message : String(error);
		throw new Error(
			`Failed to parse ${format.toUpperCase()}${where}: ${detail}`,
		);
	}
}

export function parseOpenAPIContent(
	content: string,
	source?: string,
): OpenAPIModel {
	const text = content.replace(/^\uFEFF/, ""); // strip BOM
	const spec = parseSpecText(text, detectSpecFormat(text, source), source);

	if (!isObject(spec) || Array.isArray(spec)) {
		throw new Error(
			`Invalid OpenAPI document${source ? ` (${source})` : ""}: expected an object at the top level`,
		);
	}

	const version =
		typeof spec.openapi === "string"
			? spec.openapi
			: typeof spec.swagger === "string"
				? spec.swagger
				: "";

	if (version.startsWith("3.")) return parseV3(spec);
	if (version.startsWith("2.")) return parseV2(spec);

	throw new Error(
		`Unsupported OpenAPI/Swagger version: ${version || "(missing)"}. Supported: 2.0, 3.x`,
	);
}

export function parseOpenAPI(filePath: string): OpenAPIModel {
	return parseOpenAPIContent(fs.readFileSync(filePath, "utf-8"), filePath);
}
