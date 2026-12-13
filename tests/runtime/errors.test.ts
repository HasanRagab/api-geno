import { describe, expect, test } from "bun:test";
import { pathToFileURL } from "node:url";
import { HttpError as RuntimeHttpError } from "../../src/http/errors";
import { generateSdk } from "../harness/generate";

const spec = JSON.stringify({
	openapi: "3.0.3",
	info: { title: "Errors API", version: "1.0.0" },
	paths: {
		"/ping": {
			get: {
				operationId: "ping",
				responses: { "200": { description: "OK" } },
			},
		},
	},
});

async function loadErrors(errorStyle?: "class" | "shape" | "both") {
	const sdk = await generateSdk({ spec, errorStyle });
	return import(pathToFileURL(`${sdk.dir}/errors.ts`).href);
}

describe("M2 runtime error contracts", () => {
	test("[ER-101] network HttpError preserves status zero and message", () => {
		const error = new RuntimeHttpError(
			"Network connection failed",
			"ERR_NETWORK",
			{ url: "http://localhost/unreachable", method: "GET" },
		);

		expect(error).toBeInstanceOf(RuntimeHttpError);
		expect(error.status).toBe(0);
		expect(error.message).toBe("Network connection failed");
		expect(error.code).toBe("ERR_NETWORK");
	});

	test("[ER-102] class error style exports working error classes", async () => {
		const errors = await loadErrors("class");
		const httpError = new errors.HttpError(404, "Not Found", {
			detail: "missing",
		});
		const validationError = new errors.ValidationError([
			{ path: ["name"], message: "Required" },
		]);

		expect(httpError).toBeInstanceOf(errors.HttpError);
		expect(validationError).toBeInstanceOf(errors.ValidationError);
		expect(httpError.status).toBe(404);
		expect(validationError.message).toContain("name");
	});

	test("[ER-103] shape error style returns plain discriminated objects", async () => {
		const errors = await loadErrors("shape");
		const httpError = errors.createHttpError(401, "Unauthorized", {
			code: "invalid_token",
		});
		const validationError = errors.createValidationError([
			{ path: ["email"], message: "Invalid email" },
		]);

		expect(httpError).toEqual({
			type: "http",
			name: "HttpError",
			message: "HTTP 401: Unauthorized",
			status: 401,
			statusText: "Unauthorized",
			body: { code: "invalid_token" },
		});
		expect(validationError.type).toBe("validation");
		expect(validationError.name).toBe("ValidationError");
		expect(validationError.issues).toEqual([
			{ path: ["email"], message: "Invalid email" },
		]);
		expect(Object.getPrototypeOf(validationError)).toBe(Object.prototype);
	});

	test("[ER-104] generated formatError renders validation issue paths", async () => {
		const errors = await loadErrors("class");
		const message = errors.formatError({
			issues: [
				{
					path: ["user", "email"],
					message: "Invalid email",
				},
			],
		});

		expect(message).toContain("user.email");
		expect(message).toContain("Invalid email");
	});
});
