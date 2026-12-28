# cronhouse

Cronhouse is an opinionated CLI task harness for teams that work with AI agents. Assign work to a teammate or an agent, run it once or on a schedule, and decide where a person should review it before it continues.

- Assign tasks to people and AI agents in the same workflow.
- Pause a multi-step run for a teammate to approve, edit, reject, or ask for a redo.
- Schedule recurring tasks, see what happened on each run, and pause the schedule or skip the next run.
- Give each project its own tasks and reference files.
- Use channels to set up custom stages like Draft, Pending Review, and Done.
- Create agents with their own instructions and reusable skills.
- Run agents with Codex or Claude Code.
- Route notifications to the right people and keep an outcome report with each finished run.

For example, if your marketing team uses cronhouse, you could have an agent draft a blog post and pause for an editor's approval before publishing. Afterward, the team can read the outcome report or ask another agent to review it and suggest changes for next time.

## Why I built cronhouse

I had agents and scheduled tasks in my own ChatGPT and Claude setups, and I needed my team to be able to use them too. Scheduled work was hard to keep track of. I had to dig to see what was due, whether it had run, and what it produced.

I also didn't want a run sitting idle waiting for me when a teammate could make the call. I wanted a task system my team could use together, where people and agents could each own work and someone else could pick up a review while I was away.

## How work is organized

A task holds the brief, inputs, assignee, and steps. Every time it runs, cronhouse saves a separate record with its activity, proposals, and results. That gives you a history to check when a recurring task fails or produces something unexpected.

Projects group tasks and shared files. Channels set the task stages and determine who gets notified when a run needs a decision, fails, or finishes. When a run pauses for review, cronhouse saves the proposal and the decision with that run.

Cronhouse keeps its records as files in your cronhouse home. SQLite indexes them by default, and you can use PostgreSQL for the index.

## Run your first task

From this checkout, with Node.js 20.11+ and pnpm 10 installed:

```sh
pnpm install
pnpm build
pnpm cronhouse init
pnpm cronhouse doctor --json
```

The home defaults to `~/.cronhouse` on Unix and `%USERPROFILE%\.cronhouse` on Windows. Use `--home` or set `CRONHOUSE_HOME` to put it elsewhere. The examples below use `pnpm cronhouse` from the checkout. If you have `cronhouse` on your PATH, you can run it directly.

Install and sign in to the runtime you want to use. This example uses Codex. For Claude Code, use its native sign-in and set `--runtime claude` when you create the agent.

```sh
pnpm cronhouse runtime login codex
pnpm cronhouse agent create --name "Stock reviewer" --slug stock-reviewer --runtime codex
pnpm cronhouse channel create --slug operations --label Operations
pnpm cronhouse asset put default stock.csv --file packages/cli/testdata/harbor-press/stock.csv
```

Save this task as `stock-check.json`. It uses the sample inventory bundled with the checkout.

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

When the run pauses, use the run ID from `task run` to find the proposal. Read it before approving. Approval records your decision. `run-worker` continues this foreground run using that decision.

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

## License

[MIT](LICENSE)
