# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.1.x | Yes |
| < 1.1 | No |

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through GitHub's
[Security Advisories](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
for this repository (Security → Report a vulnerability). Include:

- the affected version and platform,
- a description of the issue and its impact,
- reproduction steps or a proof of concept,
- any suggested fix.

You can expect an acknowledgement within a few days. Once a fix is available,
a release will be published and the advisory disclosed with credit unless you
prefer to remain anonymous.

## Scope

The app runs locally and makes no network requests. The most relevant areas
are:

- path handling for config files, skill folders and backups (directory
  traversal, symlinks, overwriting files outside the chosen installation),
- command execution when launching OpenCode or a terminal,
- parsing of untrusted `opencode.json`, shim and `SKILL.md` content,
- backup and restore behaviour.

## Design guarantees

- Every config mutation is backed up first.
- Backup ids are validated before reading or restoring.
- Skill names are sanitised before they become filesystem paths.
- JSON is parsed with `serde_json`; malformed files are reported, never silently
  overwritten.
- The Tauri CSP restricts scripts to the bundled files.
