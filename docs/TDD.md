# Test-driven development for OTEC Al Día

Every feature and bug fix includes automated coverage in the same pull request. Start with one observable behavior from the relevant specification or bug report.

1. **Red** — Write a focused test. Run it against the old behavior and verify that the intended assertion fails. Resolve setup or compilation errors separately.
2. **Green** — Make the smallest change that passes. Add separate examples for relevant boundary cases, missing permissions and cross-organization access.
3. **Refactor** — Simplify while keeping the tests green. Run the affected suites on the commit you plan to push. Use a clean worktree if local changes could mask a failure.
4. **Review** — Record the test name, original failure and passing commands in the PR. Check that reverting the behavior would break the test. For refactors, cite existing coverage or add characterization tests first. For documentation or formatting alone, describe the verification performed.

## Choose the smallest meaningful test

| Area | Evidence |
| --- | --- |
| Rust domain and application | Exercise business rules with fixed dates and synthetic records. For a course closure, verify the state transition and the corresponding audit event. |
| HTTP and storage | Check authorized access and denial for a second OTEC. Verify that rejected writes leave state unchanged. |
| PostgreSQL | Apply migrations to disposable PostgreSQL 16. Test as the restricted `otec_app` role with unset context, an active organization and a consultant linked to only one OTEC. Extend the RLS job for new policies. |
| React | Drive the screen through user actions. Assert visible feedback and the submitted request. Stub external boundaries. |
| CDK | Assert synthesized resources and access restrictions with the placeholder Lambda asset. |

Keep production data, credentials and live payment calls out of tests. Update specifications, client and server tests together for API changes.

## Local checks

Run each command from the indicated directory. The JavaScript suites use Node 20 in CI.

| Directory | Command |
| --- | --- |
| backend | `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` |
| frontend | `npm ci && npm run typecheck && npm run lint && npm test && npm run build` |
| infra | `npm ci && npm run typecheck && LAMBDA_ASSET_PATH=placeholder-lambda npm test && CDK_DEFAULT_REGION=us-west-2 LAMBDA_ASSET_PATH=placeholder-lambda npx cdk synth -c stage=prod` |
| Repository root | `node --test .github/scripts/ci-gate.test.mjs` |

For a focused example, run `cargo test pending_payment_blocks_additional_otec_until_activated` from `backend/`. The migration and tenant isolation checks run in [CI](../.github/workflows/ci.yml).

## Merge policy

Every PR runs all five checks. The required `CI gate` verifies their results, including that no check was skipped. Reviewers assess whether tests cover the behavior. CI cannot establish the order in which code and tests were written. Review escaped defects and flaky tests monthly to identify gaps.
