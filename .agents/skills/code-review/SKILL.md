---
name: code-review
description: "Reviews the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (does the code follow this repo's documented coding standards?) and Spec (does the code match what the originating issue/spec asked for?), running both reviews in parallel sub-agents and reporting them side by side. Use when the user wants to review a branch, a PR, work-in-progress changes, or asks to \"review since X\", and also as the review step of an implementation flow that hands over the pre-implementation baseline and the originating ticket explicitly."
whenToUse: "Standalone: the user asks to review a branch, a PR, working-tree changes, or 'review since <ref>'. Embedded: an implementation flow has just committed and passes the pre-implementation baseline commit plus the originating issue/ticket text; then use that baseline and that spec directly instead of asking the user for a fixed point."
---

Two-axis review of the changes since a fixed point:

- **Standards**: does the code conform to this repo's documented coding standards?
- **Spec**: does the code faithfully implement the originating issue / spec?

Both axes run as **parallel sub-agents** so they don't pollute each other's context, then this skill aggregates their findings. Start every sub-agent with a fresh context window.

There are two entry points. They differ only in where the fixed point and the spec come from (step 1):

- **Standalone review**: a person asks for a review. The fixed point is whatever they said; the spec is discovered in the repo (step 2).
- **Embedded review**: an implementation flow (`/implement`, an implementing agent, a delegating agent that just landed the commit) calls this skill and passes two things explicitly — the **pre-implementation baseline** (the commit/HEAD recorded before the first implementation edit) and the **original requirement** (the issue/ticket it already fetched, or a path to it). Those two already define the review scope; do not ask the user to re-supply them.

In standalone mode the issue tracker should have been provided to you; if not, tell the user to run `/setup-matt-pocock-skills`. In embedded mode the caller has already fetched the ticket, so the tracker is only needed to re-fetch a spec named by reference.

## Process

### 1. Pick the review mode, then pin the fixed point

**Embedded (baseline + requirement were passed in).** Take the caller's baseline as given. Before spawning anything, still validate it:

- `git rev-parse <baseline>` resolves to a commit. Use the resolved SHA from here on.
- The change is non-empty: `git diff --merge-base <resolved-sha> --stat` reports hunks, or `git ls-files --others --exclude-standard` lists untracked files.

If either check fails, stop and report the failure to the caller — bad baseline, or the implementation was never committed. Do not substitute `main`, `HEAD~1`, or the implementation commit, and do not ask the user for a fixed point the caller already owns.

If the caller supplied only one of the two inputs, use the one you have and fill the gap the normal way: ask for a missing fixed point, and run step 2 for a missing spec.

**Standalone (nothing supplied).** Whatever the user said is the fixed point (a commit SHA, branch name, tag, `main`, `HEAD~5`, etc.). If they didn't specify one, ask for it, then run the same two checks. A bad ref or an empty diff must fail here, not inside two parallel sub-agents.

In both modes the diff is `git diff --merge-base <resolved-sha>` plus the untracked files (`git ls-files --others --exclude-standard`), and the commit list is `git log <resolved-sha>..HEAD --oneline`. Quote the **resolved SHA**, never a branch name or `HEAD~n`, in the sub-agent prompts, so a moving ref cannot hand the two axes different ranges. If the commit list contains commits that clearly aren't part of this change, say so in the report instead of reviewing them as if they were.

### 2. Identify the spec source

Look for the originating spec, in this order:

1. **Embedded reviews**: the requirement the caller passed — the fetched ticket text, or a path to it. Use it as given, and hand the original wording to the Spec sub-agent instead of a re-summary.
2. Issue references in the commit messages (`#123`, `Closes #45`, GitLab `!67`, etc.), fetched via the workflow in the tracker doc.
3. A path the user passed as an argument.
4. A spec file under `docs/`, `specs/`, or `.scratch/` matching the branch name or feature.
5. If nothing is found, ask the user where the spec is. If they say there isn't one, the **Spec** sub-agent will skip and report "no spec available". In an embedded review, report the missing requirement back to the caller rather than interrupting a user who may not be in the loop.

### 3. Identify the standards sources

This step does not depend on the review mode: search the repo the same way either time.

Search the repo for every file that documents how code should be written. When `CODING_STANDARDS.md` or `CONTRIBUTING.md` exists, it must be on the list.

On top of whatever the repo documents, the Standards axis always carries the **smell baseline** below: a fixed set of Fowler code smells (_Refactoring_, ch.3) that applies even when a repo documents nothing. Two rules bind it:

- **The repo overrides.** A documented repo standard always wins; where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic ("possible Feature Envy"), never a hard violation. Like any standard here, skip anything tooling already enforces.

Each smell reads *what it is* → *how to fix*; match it against the diff:

- **Mysterious Name**: a function, variable, or type whose name doesn't reveal what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code**: the same logic shape appears in more than one hunk or file in the change. → extract the shared shape, call it from both.
- **Feature Envy**: a method that reaches into another object's data more than its own. → move the method onto the data it envies.
- **Data Clumps**: the same few fields or params keep travelling together (a type wanting to be born). → bundle them into one type, pass that.
- **Primitive Obsession**: a primitive or string standing in for a domain concept that deserves its own type. → give the concept its own small type.
- **Repeated Switches**: the same `switch`/`if`-cascade on the same type recurs across the change. → replace with polymorphism, or one map both sites share.
- **Shotgun Surgery**: one logical change forces scattered edits across many files in the diff. → gather what changes together into one module.
- **Divergent Change**: one file or module is edited for several unrelated reasons. → split so each module changes for one reason.
- **Speculative Generality**: abstraction, parameters, or hooks added for needs the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains**: long `a.b().c().d()` navigation the caller shouldn't depend on. → hide the walk behind one method on the first object.
- **Middle Man**: a class or function that mostly just delegates onward. → cut it, call the real target direct.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → drop the inheritance, use composition.

### 4. Spawn both sub-agents in parallel

Issue both sub-agent calls together, in the foreground, and aggregate the reports they return. Both prompts must carry the **same resolved baseline SHA** and the **same two diff commands**, verbatim, so each axis reviews exactly the same change set.

**Standards sub-agent prompt** should include:

- Both diff commands and the commit list.
- The list of standards-source files you found in step 3, **plus the smell baseline from step 3** pasted in full (the sub-agent has no other access to it).
- The brief: "Report, per file/hunk where relevant, (a) every place the diff violates a documented standard: cite the standard (file + the rule); and (b) any baseline smell you spot: name it and quote the hunk. Distinguish hard violations from judgement calls: documented-standard breaches can be hard, but baseline smells are always judgement calls, and a documented repo standard overrides the baseline. Skip anything tooling enforces. Under 400 words."

**Spec sub-agent prompt** should include:

- Both diff commands and the commit list.
- The spec: the path, the fetched contents, or the original requirement the caller passed in an embedded review.
- The brief: "Report: (a) requirements the spec asked for that are missing or partial; (b) behaviour in the diff that wasn't asked for (scope creep); (c) requirements that look implemented but where the implementation looks wrong. Quote the spec line for each finding. Under 400 words."

If the spec is missing, skip the Spec sub-agent and note this in the final report.

### 5. Aggregate

Present the two reports under `## Standards` and `## Spec` headings, verbatim or lightly cleaned. Do **not** merge or rerank findings, because the two axes are deliberately separate (see _Why two axes_).

End with a one-line summary: total findings per axis, and the worst issue _within each axis_ (if any). Don't pick a single winner across axes: that's the reranking the separation exists to prevent.

In an embedded review, hand the aggregated report back to the calling flow so it can act on the findings.

## Pitfalls

- **Re-asking the user for a fixed point inside an implementation flow.** When the caller recorded the pre-implementation HEAD and already fetched the ticket, those two define the scope. Stopping to ask "review since what?" stalls the flow and invites a different, usually narrower, range.
- **Silently picking a base when the caller's baseline is unusable.** A baseline that won't resolve, or a diff that comes back empty, is a caller problem to report — not a licence to fall back to `main` or to the implementation commit itself.
- **Letting each sub-agent resolve the ref.** One prompt with `HEAD~3` and another with a branch name splits the ranges the moment a commit lands mid-review. Resolve once, paste the SHA into both.
- **Passing a summary of the ticket instead of the ticket.** Spec findings then grade your summary. Quote the original requirement text so the sub-agent can check, and cite, the lines that were actually asked for.

## Verification

- The SHA printed by `git rev-parse <baseline>` is the same string quoted in both sub-agent prompts, and the diff/untracked checks were non-empty before anything was spawned.
- Both prompts carry the identical `git diff --merge-base <sha>` and `git ls-files --others --exclude-standard` commands and the identical `git log <sha>..HEAD --oneline` output.
- The final report has separate `## Standards` and `## Spec` sections (or an explicit "no spec available" note), plus the one-line per-axis summary, with no cross-axis ranking.
- In an embedded review, the report went back to the calling flow.

## Why two axes

A change can pass one axis and fail the other:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**

Reporting them separately stops one axis from masking the other.
