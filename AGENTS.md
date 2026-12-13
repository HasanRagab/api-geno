# API-Geno Test Implementation Agent

## Mission

Implement the test suite defined in `TEST_SPEC.md` for this repository. Treat the specification as the acceptance criteria.

## Before making changes

1. Read `TEST_SPEC.md` and inspect `package.json`, source files, generated templates, existing tests, and CI workflows.
2. Verify every assumption in Section 0 against the real code.
3. Record corrections and unresolved decisions in `TEST_PROGRESS.md`.
4. Inspect the current Git status. Never overwrite unrelated user changes.
5. Establish the baseline by running the existing tests and type checks.

## Implementation rules

- Work in milestone order from Section 16 of `TEST_SPEC.md`.
- Implement one small, coherent task at a time.
- Add the specified test IDs to test titles wherever applicable.
- Prefer testing the public generator and generated SDK behavior over testing private implementation details.
- Reuse the real generator entry point. Do not create a parallel implementation just for tests.
- Use temporary directories and local mock servers. Never call real production APIs in tests.
- Keep tests deterministic. Do not use real sleeps when fake timers can be used.
- Do not introduce `any` into strict TypeScript code unless explicitly justified and allowlisted.
- Do not modify production behavior merely to make a test pass. Understand the failure first.
- Never delete, weaken, skip, or rewrite a failing test to obtain a green suite without documenting the reason and obtaining approval.
- Do not update snapshots automatically to hide unexpected changes.
- Do not install unnecessary dependencies or make unrelated refactors.
- Do not make commits unless explicitly requested.

## YAML and JSON requirements

- Verify the YAML parser implementation and dependency before writing parser tests.
- YAML and JSON equivalents must produce equivalent models and generated output.
- Preserve YAML 1.2 scalar semantics.
- Validate malformed input, duplicate keys, aliases, and prototype-pollution safety.
- Never silently accept an unsupported format or unsupported OpenAPI version.
- Record every unresolved decision from Appendix A before making a choice that affects public behavior.

## Verification

After every task:

1. Run the smallest relevant test command.
2. Run TypeScript checks for affected code.
3. Run related regression tests.
4. Inspect the diff for unintended changes.
5. Record the exact commands, outcomes, failures, and remaining work in `TEST_PROGRESS.md`.

Run the complete applicable suite at milestone boundaries.

Never claim a test passed unless the command actually completed successfully. Distinguish PASS, FAIL, BLOCKED, and SKIPPED.

## Progress tracking

Maintain a checklist based on Section 16 of `TEST_SPEC.md`.

For each test ID or task, record:
- Status: PASS, FAIL, BLOCKED, SKIPPED, or NOT STARTED.
- Test file or implementation location.
- Verification command and actual result.
- Reason and approval for any skipped test.

Do not mark an entire milestone complete while mandatory tests are missing or failing.

## Safety

- Never execute destructive shell commands without explicit approval.
- Never overwrite user data or reset Git history.
- Do not expose environment variables, tokens, credentials, or secrets in logs.
- Do not execute untrusted generated code outside the isolated test environment.
- Ask before adding dependencies that materially change the project or its supported runtimes.

## Completion report

At the end of each session, report:
1. Files changed.
2. Test IDs implemented.
3. Commands actually executed and their results.
4. Known failures and blocked work.
5. The next smallest actionable task.

Continue from `TEST_PROGRESS.md` on the next session rather than restarting completed work.
