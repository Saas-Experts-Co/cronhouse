<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/clock-house-wordmark-dark.svg">
    <img src="assets/clock-house-wordmark-light.svg" alt="cronhouse" width="220">
  </picture>
</p>

<p align="center">Schedule AI agent work and pause for human review.</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#schedule-the-same-work">Scheduling</a> ·
  <a href="#commands-youll-use-often">Command reference</a> ·
  <a href="#development">Development</a>
</p>

Cronhouse is a CLI task harness for teams using Codex or Claude Code. Assign a task to a teammate or an agent, run it once or on a schedule, and choose which steps need a person's decision. Each run keeps its activity, proposals, and results together so the team can see what happened.

## What you can do

- Give agents their own instructions and reusable skills.
- Let a teammate approve, edit and approve, reject, or request a redo when a run pauses.
- Check recurring runs, pause a schedule, or skip its next run.
- Group tasks and reference files by project. Use channels to define stages such as Draft, Pending Review, and Done.
- Route notifications to teammates when a run needs a decision, fails, or finishes.

## How it works

A task holds the brief, inputs, assignee, and steps. Running a task creates a separate record, so you can compare outcomes across runs or see where a run stopped.

For example, a marketing team can ask an agent to draft a blog post and pause the run for an editor's approval before publishing. The editor's decision stays with the proposal, and the team can use the outcome report to improve the next run.

```mermaid
flowchart LR
    accTitle: Proposal review in cronhouse
    accDescr: A run pauses when an agent submits a proposal. Approval continues the run, a redo repeats the proposal step, and rejection stops the run.
    step["Agent submits a proposal"] --> review{"Run pauses for review"}
    review -->|Approve or edit and approve| proceed["Continue the run"]
    review -->|Request a redo| revise["Repeat the proposal step"]
    revise --> review
    review -->|Reject| stop["Stop the run"]
```

Cronhouse keeps its records as files in your cronhouse home. SQLite indexes them by default, and you can use PostgreSQL for the index.

## Quickstart

Use Node.js 20.11 or newer and pnpm 10. The example uses Codex to review a sample inventory and pauses before reporting the approved items.

### Set up cronhouse

Install the dependencies and initialize a cronhouse home from this checkout.

```sh
pnpm install
pnpm build
pnpm cronhouse init
pnpm cronhouse doctor --json
```

The home defaults to `~/.cronhouse` on Unix and `%USERPROFILE%\.cronhouse` on Windows. Use `--home` or set `CRONHOUSE_HOME` to put it elsewhere. The examples below use `pnpm cronhouse` from the checkout. If you have `cronhouse` on your PATH, you can run it directly.

### Create an agent and load the sample inventory

Install the runtime you want to use. The first command signs in to Codex. For Claude Code, use its native sign-in and set `--runtime claude` when you create the agent.

```sh
pnpm cronhouse runtime login codex
pnpm cronhouse agent create --name "Stock reviewer" --slug stock-reviewer --runtime codex
pnpm cronhouse channel create --slug operations --label Operations
pnpm cronhouse asset put default stock.csv --file packages/cli/testdata/harbor-press/stock.csv
```

### Create and run the task

Save this task as `stock-check.json` at the root of the checkout. It uses the sample inventory you just loaded.

```json
{
  "title": "Review stock below reorder point",
  "description": "Read stock.csv. Flag SKUs where on_hand is less than reorder. Ask me to approve the list, then summarize the approved items. This is a review only. Do not place orders.",
  "contextFiles": ["stock.csv"],
  "subtasks": [
    { "title": "Propose which SKUs to reorder", "outcomeKind": "proposal" },
    { "title": "Report the approved SKUs", "outcomeKind": "report" }
  ]
}
```

Create the task, find its ID, and start a foreground run.

```sh
pnpm cronhouse task create --file stock-check.json --channel operations --assign-agent stock-reviewer
pnpm cronhouse task list --channel operations
pnpm cronhouse task run <task-id>
```

### Review the proposal and read the report

When the run pauses, use the run ID from `task run` to find the proposal. Read it before approving. Approval records your decision, and `run-worker` continues the foreground run using that decision.

```sh
pnpm cronhouse proposal list --run <run-id> --status open
pnpm cronhouse proposal get <proposal-id> --json
pnpm cronhouse proposal approve <proposal-id>
pnpm cronhouse run-worker --run-id <run-id>
pnpm cronhouse report list --run <run-id>
pnpm cronhouse report get <report-id> --json
```

Proposal review pauses the cronhouse workflow. The agent subprocess still runs with its configured permissions, so use task inputs and skills you trust.

## Schedule the same work

Start the daemon in a separate terminal to try background scheduling from the checkout. For ongoing use, `daemon install` registers it with the OS. Make `cronhouse` available on the scheduler's PATH before installing.

```sh
pnpm cronhouse daemon start --foreground
```

Create a task that runs every Monday at 9 a.m. Eastern time. Use the same review steps when a scheduled run pauses.

```sh
pnpm cronhouse task create --file stock-check.json --channel operations --assign-agent stock-reviewer --cron "0 9 * * 1" --tz America/New_York
pnpm cronhouse daemon status --json
```

## Commands you'll use often

Replace placeholders such as `<task-id>` with the IDs shown by the matching list command.

| To do this | Run |
| --- | --- |
| Find recurring tasks | `pnpm cronhouse task list --recurring` |
| Read the full task brief | `pnpm cronhouse task get <task-id> --json` |
| Pause or resume a schedule | `pnpm cronhouse task update <task-id> --pause-repeat` or `--resume-repeat` |
| Find a task's runs | `pnpm cronhouse run list --task <task-id>` |
| Inspect run activity | `pnpm cronhouse run events <run-id> --json` |
| Cancel a run | `pnpm cronhouse run cancel <run-id>` |
| Inspect a channel's stages and notification rules | `pnpm cronhouse channel get operations --json` |
| Find decisions waiting for review | `pnpm cronhouse proposal list --status open` |
| See what needs attention | `pnpm cronhouse notification list --unread` |
| Send a proposal back for changes | `pnpm cronhouse proposal redo <proposal-id> --instructions "Include the stock count for each SKU"` |
| Reject a proposal and stop the run | `pnpm cronhouse proposal reject <proposal-id> --reason "Inventory needs a recount"` |

Run `pnpm cronhouse --help` for the full command list or add `--help` to a command such as `task create`. Use `--json` for full records and script output.

## Development

The CLI uses [`@cronhouse/core`](packages/core) for storage and execution. The [`cronhouse` package](packages/cronhouse) exposes both the executable and the core API.

```sh
pnpm typecheck
pnpm test
```

The full test suite includes [live Codex scenarios](packages/cli/src/scenarios.test.ts) and requires an authenticated Codex CLI.

See [Contributing](CONTRIBUTING.md) for development guidelines and [Security](SECURITY.md) for vulnerability reporting.

## Why I built cronhouse

I had agents and scheduled tasks in my own ChatGPT and Claude setups, and I needed my team to be able to use them too. I had to dig to see what was due, whether it had run, and what it produced.

I also didn't want a run sitting idle waiting for me when a teammate could make the call. I wanted a task system my team could use together, where people and agents could each own work and someone else could pick up a review while I was away.

## License

[MIT](LICENSE)
