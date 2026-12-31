# Changelog

## Unreleased

- Let an owner set how long finished task runs stay on disk, and whether expired runs are deleted, zipped into `workspace/run-archive/`, or moved into `workspace/run-backup/`.

## 0.1.3

- Register MCP servers in the cronhouse workspace and grant access by workspace, project, or agent for task runs and agent chats.
- Document upgrading the Git install package and installing and configuring TinyVault for cronhouse secrets.

## 0.1.2

- Register native Codex and Claude agents in the workspace, and prepare each run with its agents, skills, and task inputs.
- Require explicit acceptance of the unattended-access warning before installing the daemon.
- Fix Git package launcher permissions and compatibility with current Codex and Claude runtimes.

## 0.1.1

- Use Node's built-in SQLite for the default index, so install no longer needs Python or a C compiler.
- Require Node.js 22.13 or newer.

## 0.1.0

- File-first home with JSON objects and a SQLite or Postgres search index.
- CLI for users, channels, tags, projects, assets, agents, skills, tasks, runs, proposals, reports, notifications, chat, schedule, and the daemon.
- Codex and Claude subprocess adapters. TinyVault for secrets.
