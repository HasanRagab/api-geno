import { ApiClient } from "./generated/client";

const api = new ApiClient({
	BASE: "http://localhost:3000",
	WITH_CREDENTIALS: true,
	VERSION: "1.0",
	CREDENTIALS: "include",
});

api.updateConfig({
	TOKEN: "my-updated-secret-token",
});

async function main() {
	const req = await api.assignmentsService.getAssignmentSubmission({
		params: {
			submissionId: "submission-id",
		},
	});
	if (req.isOk()) {
		console.log(req.value);
	} else {
		console.log(req.error.toJSON());
	}
}

void main();
