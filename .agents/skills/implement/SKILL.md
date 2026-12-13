---
name: implement
description: "Implement a piece of work from a spec or tickets — fetch the ticket, build test-first, verify against the project's pinned toolchain, and commit reviewed changes — whenever the user asks to implement a ticket, issue, story, or spec or to build a described piece of work."
disable-model-invocation: true
---

# Implement

Implement the work described by the user in the spec or tickets.

## Steps

1. **Fetch the ticket.** If the user passes a ticket reference, fetch it (and its spec, if any) from the issue tracker and state its title before starting. If the reference is ambiguous, ask.
2. **Verify the pinned toolchain early.** Read the Node and package-manager versions the project or its CI declares, and check what the machine actually resolves by default. Then prove the declared versions with a temporary, non-global invocation:
   ```powershell
   pnpm dlx --package=node@24 --package=pnpm@11.25.0 node --version
   pnpm dlx --package=node@24 --package=pnpm@11.25.0 pnpm --version
   ```
   If the default install differs, leave the global installs alone and run every install, build and check through the same `pnpm dlx` invocation, for example `pnpm dlx --package=node@24 --package=pnpm@11.25.0 pnpm test`.
3. **Touch only leaf Timeline tasks.** When a Timeline tree is assigned, read it first. Send `timeline_tasks` updates carrying `status` / `note` for leaf tasks only, keeping group entries in the payload without state writes — groups derive progress and status from their children.
4. **Work test-first where possible.** Call the Skill tool with "tdd" at pre-agreed seams.
5. **Check continuously.** Run typechecking regularly and single test files regularly, all under the pinned toolchain.
6. **Run the full suite once at the end.** Start long commands as background jobs and poll `job_output` until the status is `completed`, then read the exit code; a started job is not a passing job.
7. **Exercise the acceptance path.** Run the project's end-to-end or smoke checks against a production build, not unit tests alone.
8. **Commit** your work to the current branch.
9. **Review.** Call the Skill tool with "code-review" to review the work, then commit any fixes on top.
10. **Re-verify after fixes.** Rebuild and re-run the acceptance and regression checks affected by the review fixes using the final code, and wait for each run to exit before marking any task done.

## Pitfalls

- Writing status or notes to a parent or group task rejects the whole `timeline_tasks` batch ("Group ui derives progress and status from children. Keep the group; retry with state changes only on its leaves."). Keep the group and retry with state changes only on its leaves.
- Reading a version from whichever runtime the shell resolves hides a mismatch with the project's declaration; confirm the resolved versions under the pinned invocation before blaming a failure on the code.
- `pnpm dlx` reports its own bootstrap pnpm in the closing line (e.g. `Done in 17.4s using pnpm v12.28.0`); the declared versions are the ones the pinned command printed (`v24.24.0`, `11.25.0`).
- Late review fixes invalidate earlier green runs; re-run the affected build, smoke and regression checks against the final code instead of citing the pre-fix results.

## Verification

- The pinned invocation prints the declared Node and package-manager versions.
- Typecheck and the full test suite finish with exit code 0 and `fail 0`; record the pass count.
- The production build and acceptance or smoke run pass against the final code after the review fixes.
- `git status --short --branch` shows the implementation commit and the review-fix commit on the current branch.
- Re-read the Timeline tree (`timeline_pull`) and confirm leaf statuses and progress match the completed work.
