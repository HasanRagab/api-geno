import { CodeBuilder, type ImportName } from "../codegen/builder";
import type { Endpoint } from "../models";
import type { EndpointStats } from "../reporter";
import { safeMethodName, schemaToTSType } from "./utils";

export function getServiceName(tags?: string[]) {
	// Anything that cannot be part of an identifier separates words
	const name = (tags?.[0] ?? "")
		.split(/[^\p{L}\p{N}$]+/u)
		.filter(Boolean)
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
		.join("");
	if (!name) return "ApiService";
	return `${/^\p{N}/u.test(name) ? "_" : ""}${name}Service`;
}

function needsRequiredOpts(ep: Endpoint): boolean {
	return (ep.parameters ?? []).some((p) => p.in === "path" && p.required);
}

function buildMethod(
	builder: CodeBuilder,
	ep: Endpoint,
	errorTypeName: string,
	usedNames: Set<string>,
	strictMode: boolean = true,
	warnings: string[] = [],
	noZod: boolean = false,
): string {
	const methodName = safeMethodName(ep, usedNames);
	const method = ep.method.toUpperCase();
	const lowerMethod = method.toLowerCase();
	const responseType =
		strictMode && !ep.responseRef
			? (() => {
					warnings.push("no responseRef");
					return "unknown";
				})()
			: ep.responseRef || "unknown";
	const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
	const hasBody = isMutation && !!ep.requestBodyRef;

	if (isMutation && !ep.requestBodyRef) {
		warnings.push("no body schema");
	}
	const contentType = ep.contentType || "application/json";

	const pathParameters = ep.parameters?.filter((p) => p.in === "path") ?? [];
	const queryParameters = ep.parameters?.filter((p) => p.in === "query") ?? [];
	const hasPathParams = pathParameters.length > 0;
	const hasQueryParams = queryParameters.length > 0 || !!ep.queryParamsRef;
	const pathTemplate = ep.path;

	const paramsType = (() => {
		if (hasPathParams && hasQueryParams) {
			const pathType = `{ ${pathParameters
				.map(
					(p) =>
						`${p.name}${p.required ? "" : "?"}: ${schemaToTSType(p.schema)}`,
				)
				.join("; ")} }`;
			const queryType = ep.queryParamsRef || "Record<string, unknown>";
			return `${pathType} & ${queryType}`;
		}
		if (hasPathParams) {
			return `{ ${pathParameters
				.map(
					(p) =>
						`${p.name}${p.required ? "" : "?"}: ${schemaToTSType(p.schema)}`,
				)
				.join("; ")} }`;
		}
		if (hasQueryParams) {
			return ep.queryParamsRef || "Record<string, unknown>";
		}
		return undefined;
	})();

	const bodyType = hasBody ? ep.requestBodyRef || "unknown" : undefined;
	const requiredOpts = needsRequiredOpts(ep);
	const optsTypeName = requiredOpts ? "RequiredCallOpts" : "CallOpts";
	const optsDecl = `opts${requiredOpts ? "" : "?"}: ${optsTypeName}<${paramsType ?? "never"}, ${bodyType ?? "never"}>`;
	const returnType = `Promise<Result<${responseType}, ${errorTypeName}>>`;
	const docLines: string[] = [];

	if (ep.summary) docLines.push(ep.summary);
	if (ep.description) {
		if (docLines.length > 0) docLines.push("");
		docLines.push(...ep.description.split("\n"));
	}
	if (ep.deprecated) {
		if (docLines.length > 0) docLines.push("");
		docLines.push("@deprecated");
	}
	if (docLines.length > 0) builder.docComment(docLines);

	builder.method(
		methodName,
		{ async: true, params: optsDecl, returns: returnType },
		(m) => {
			const names = pathParameters.map((p) => `'${p.name}'`).join(", ");
			m.line(`return this.call<${responseType}>({`);
			m.indent();
			m.line(`path: \`${pathTemplate}\`,`);
			m.line(`method: '${lowerMethod}',`);
			if (names) m.line(`pathParamNames: [${names}],`);
			if (bodyType && !noZod) m.line(`bodySchema: ${ep.requestBodyRef}Schema,`);
			if (ep.queryParamsRef && !noZod)
				m.line(`paramsSchema: ${ep.queryParamsRef}Schema,`);
			if (contentType !== "application/json")
				m.line(`contentType: '${contentType}',`);
			m.dedent();
			m.line("}, opts);");
		},
	);
	return methodName;
}

export function generateClient(
	endpoints: Endpoint[],
	options: {
		errorStyle?: "class" | "shape" | "both";
		splitServices?: boolean;
		flat?: boolean;
		strictMode?: boolean;
		noZod?: boolean;
	} = {},
): { files: Record<string, string>; endpointStats: EndpointStats[] } {
	const errorStyle = options.errorStyle || "both";
	const errorTypeName = errorStyle === "shape" ? "AppErrorShape" : "AppError";
	const splitServices = options.splitServices !== false;
	const strictMode = options.strictMode !== false;
	const allEndpointStats: EndpointStats[] = [];

	const rootBuilder = new CodeBuilder();
	rootBuilder.importType([{ name: "OpenAPIConfig" }], "./openapi.config.js");

	const services = new Map<string, Endpoint[]>();
	if (splitServices) {
		endpoints.forEach((ep) => {
			const name = getServiceName(ep.tags);
			if (!services.has(name)) services.set(name, []);
			services.get(name)?.push(ep);
		});
	} else {
		services.set("ApiService", endpoints);
	}

	// Generate ApiClient container
	const serviceNames = Array.from(services.keys()).sort();

	// Import all services
	serviceNames.forEach((serviceName) => {
		rootBuilder.import(
			[serviceName],
			options.flat ? `./${serviceName}.js` : `./services/${serviceName}.js`,
		);
	});

	rootBuilder.blank().classBlock("ApiClient", (cls) => {
		// Declare service properties without initialization
		serviceNames.forEach((serviceName) => {
			const propName =
				serviceName.charAt(0).toLowerCase() + serviceName.slice(1);
			cls.line(`public readonly ${propName}: ${serviceName};`);
		});
		cls.blank();
		// Initialize all services in constructor
		cls.method(
			"constructor",
			{ params: "protected readonly config: OpenAPIConfig" },
			(m) => {
				serviceNames.forEach((serviceName) => {
					const propName =
						serviceName.charAt(0).toLowerCase() + serviceName.slice(1);
					m.assign(`this.${propName}`, `new ${serviceName}(config)`);
				});
			},
		);
		cls.blank();
		// Update config at runtime
		cls.method(
			"updateConfig",
			{ params: "partial: Partial<OpenAPIConfig>" },
			(m) => {
				m.line("Object.assign(this.config, partial);");
			},
		);
	});

	// Export services
	rootBuilder.blank().export(serviceNames);

	const files: Record<string, string> = {};
	files["client.ts"] = rootBuilder.toString();

	// Generate service files
	services.forEach((eps, serviceName) => {
		const hasRequired = eps.some(needsRequiredOpts);
		const hasOptional = eps.some((ep) => !needsRequiredOpts(ep));
		const serviceBuilder = new CodeBuilder();
		// Import order: external, internal core, errors, types
		serviceBuilder.import(
			[{ name: errorTypeName, isType: true }],
			options.flat ? "./errors.js" : "../errors.js",
		);
		serviceBuilder.import(
			[
				"BaseService",
				...(hasOptional ? [{ name: "CallOpts", isType: true }] : []),
				...(hasRequired ? [{ name: "RequiredCallOpts", isType: true }] : []),
			],
			options.flat ? "./request-helper.js" : "../request-helper.js",
		);
		serviceBuilder.import([{ name: "Result", isType: true }], "neverthrow");

		const serviceTypeImports = new Set<string>();
		const serviceValidatorImports = new Set<string>();

		eps.forEach((ep) => {
			if (ep.responseRef) serviceTypeImports.add(ep.responseRef);
			if (ep.requestBodyRef) {
				serviceTypeImports.add(ep.requestBodyRef);
				if (!options.noZod) {
					serviceValidatorImports.add(`${ep.requestBodyRef}Schema`);
				}
			}
			if (ep.queryParamsRef) {
				serviceTypeImports.add(ep.queryParamsRef);
				if (!options.noZod) {
					serviceValidatorImports.add(`${ep.queryParamsRef}Schema`);
				}
			}
		});

		const allImports: ImportName[] = [
			...Array.from(serviceTypeImports)
				.sort()
				.map((name) => ({ name, isType: true })),
			...Array.from(serviceValidatorImports).sort(),
		];

		if (allImports.length > 0) {
			serviceBuilder.import(
				allImports,
				options.flat ? "./types.js" : "../types.js",
			);
		}

		serviceBuilder.classBlock(
			serviceName,
			(cls) => {
				cls.blank();
				const methodNames = new Set<string>();
				for (const ep of eps) {
					const epWarnings: string[] = [];
					const methodName = buildMethod(
						cls,
						ep,
						errorTypeName,
						methodNames,
						strictMode,
						epWarnings,
						options.noZod,
					);
					allEndpointStats.push({
						method: ep.method,
						path: ep.path,
						methodName,
						service: serviceName,
						responseType: ep.responseRef || "unknown",
						warnings: epWarnings,
						deprecated: ep.deprecated,
					});
				}
			},
			{ extends: "BaseService" },
		);

		files[options.flat ? `${serviceName}.ts` : `services/${serviceName}.ts`] =
			serviceBuilder.toString();
	});

	return { files, endpointStats: allEndpointStats };
}
