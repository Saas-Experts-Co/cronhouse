<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/clock-house-wordmark-dark.svg">
    <img src="assets/clock-house-wordmark-light.svg" alt="cronhouse" width="220">
  </picture>
</p>

<h2 align="center">AI-first task and workflow management for teams</h2>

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

The example uses Codex to review a sample inventory and pauses before reporting the approved items.

### Install cronhouse

Before installing from GitHub, make sure Node.js 22.13 or newer, npm, and Git are installed and that `node`, `npm`, and `git` are on your PATH.

```sh
npm install -g 'github:Saas-Experts-Co/cronhouse#v0.1.2'
crh init
crh doctor --json
```

After installation, `crh` and `cronhouse` are available on your PATH. The package includes the daemon and its HTTPS proxy.

The home defaults to `~/.cronhouse` on Unix and `%USERPROFILE%\.cronhouse` on Windows. Use `--home` or set `CRONHOUSE_HOME` to put it elsewhere.

### Create an agent and load the sample inventory

Install the runtime you want to use. The first command signs in to Codex. For Claude Code, use its native sign-in and set `--runtime claude` when you create the agent.

Save this inventory as `stock.csv`.

```csv
sku,title,on_hand,reorder
SKU-104,Harbor tote,3,10
SKU-110,Desk blotter,8,8
SKU-221,Press kit folder,0,5
SKU-301,Subscriber pin,40,12
SKU-410,Archive box,18,6
```

```sh
crh runtime login codex
crh agent create --name "Stock reviewer" --slug stock-reviewer --runtime codex
crh channel create --slug operations --label Operations
crh asset put default stock.csv --file stock.csv
```

Shared agents created by `crh` appear in the home's `workspace/.codex/agents/` or `workspace/.claude/agents/` directory, depending on the runtime. Open that workspace in the native CLI to discover its shared agents and skills. With an existing native definition in that directory, use `crh agent create` with `--codex-definition filename.toml` or `--claude-definition filename.md` to register it. A task run prepares its own work directory with the assigned definition, available skills, and task inputs.

### Create and run the task

Save this task as `stock-check.json`. It uses the sample inventory you just loaded.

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
crh task create --file stock-check.json --channel operations --assign-agent stock-reviewer
crh task list --channel operations
crh task run <task-id>
```

### Review the proposal and read the report

When the run pauses, use the run ID from `task run` to find the proposal. Read it before approving. Approval records your decision, and `run-worker` continues the foreground run using that decision.

```sh
crh proposal list --run <run-id> --status open
crh proposal get <proposal-id> --json
crh proposal approve <proposal-id>
crh run-worker --run-id <run-id>
crh report list --run <run-id>
crh report get <report-id> --json
```

Proposal review pauses the cronhouse workflow. The agent subprocess still runs with its configured permissions, so use task inputs and skills you trust.

## Schedule the same work

Start the daemon in a separate terminal to try background scheduling. For ongoing use, `crh daemon install` warns about unattended agent access before registering the daemon with the OS. Read it and type `I ACCEPT` to proceed. Press Enter to cancel. For scripts, use `--accept-risk` after reviewing the warning. `crh` or `cronhouse` must already be on the scheduler's PATH.

```sh
crh daemon start --foreground
```

Create a task that runs every Monday at 9 a.m. Eastern time. Use the same review steps when a scheduled run pauses.

```sh
crh task create --file stock-check.json --channel operations --assign-agent stock-reviewer --cron "0 9 * * 1" --tz America/New_York
crh daemon status --json
```

## Use a daemon from another terminal or machine

A running daemon also accepts HTTPS requests at `https://127.0.0.1:8743`. Add `--url` to send a command to it. Without `--url`, commands keep working directly on your local files.

Create a user with a password, sign in, and run a command through the daemon.

```sh
crh user create --email you@example.com --slug you --role owner --password
crh auth login --email you@example.com --password
crh task list --url https://127.0.0.1:8743
```

`--password` with no value asks for it. You can set `CRONHOUSE_URL` instead of repeating `--url`. Host commands such as `init`, `runtime login`, and `daemon start` work only on the machine that runs the daemon.

To connect from another machine:

1. On the host, run `crh config set proxy.host <host-address>` and restart the daemon.
2. Copy `certs/proxy.crt` from the host's home into `certs/` in the other machine's home. Leave `proxy.key` on the host.
3. On the other machine, run `crh auth login --url https://<host-address>:8743 --email <email> --password`.

Owners can do everything. Operators and viewers see only the projects they are granted, and viewers can only read unless they are a project admin.

```sh
crh project grant <project> --user <user>
crh project grant <project> --user <user> --admin
```

Agents run with the daemon account's full access to the host. Anyone who can start a run or a chat can have an agent read files on that machine, so give the operator and project admin roles only to people you trust with that account.

For Google sign-in, store `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` with `crh secret set`. In the Google console, add `<daemon-url>/api/auth/callback/google` as a redirect address. Restart the daemon, then run `crh auth login --google`. The Google email must match an existing user.

## Commands you'll use often

Replace placeholders such as `<task-id>` with the IDs shown by the matching list command.

| To do this | Run |
| --- | --- |
| Find recurring tasks | `crh task list --recurring` |
| Read the full task brief | `crh task get <task-id> --json` |
| Pause or resume a schedule | `crh task update <task-id> --pause-repeat` or `--resume-repeat` |
| Find a task's runs | `crh run list --task <task-id>` |
| Inspect run activity | `crh run events <run-id> --json` |
| Cancel a run | `crh run cancel <run-id>` |
| Inspect a channel's stages and notification rules | `crh channel get operations --json` |
| Find decisions waiting for review | `crh proposal list --status open` |
| See what needs attention | `crh notification list --unread` |
| Send a proposal back for changes | `crh proposal redo <proposal-id> --instructions "Include the stock count for each SKU"` |
| Reject a proposal and stop the run | `crh proposal reject <proposal-id> --reason "Inventory needs a recount"` |

Run `crh --help` for the full command list or add `--help` to a command such as `task create`. Use `--json` for full records and script output. `cronhouse` accepts the same commands.

## Development

The CLI uses [`@cronhouse/core`](packages/core) for storage and execution. [`@cronhouse/proxy`](packages/proxy) adds the daemon's HTTPS access. `pnpm build` writes those packages into `dist/`.

From this checkout, use pnpm 10 and Node.js 22.13 or newer. `pnpm build` writes the CLI to `dist/cronhouse/bin.js`. `pnpm crh` runs that file. `pnpm link:local` puts `crh` on PATH so it always uses this checkout's latest build. `pnpm cronhouse` is the same.

```sh
pnpm install
pnpm build
pnpm link:local
pnpm crh --help
pnpm typecheck
pnpm test
```

`pnpm test` uses stand-in agents and needs no accounts. `pnpm coverage` runs the command tests again and checks line coverage. `pnpm test:harbor` runs only the [end-to-end scenarios](packages/cli/src/scenarios.test.ts).

See [Contributing](CONTRIBUTING.md) for development guidelines and [Security](SECURITY.md) for vulnerability reporting.

## Why I built cronhouse

I had agents and scheduled tasks in my own ChatGPT and Claude setups, and I needed my team to be able to use them too. I had to dig to see what was due, whether it had run, and what it produced.

I also didn't want a run sitting idle waiting for me when a teammate could make the call. I wanted a task system my team could use together, where people and agents could each own work and someone else could pick up a review while I was away.

## License

[MIT](LICENSE)
