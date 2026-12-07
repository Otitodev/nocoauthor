// nocoauthor-pr-guard v1
// Claude Code PreToolUse hook (matcher: Bash).
//
// git's commit-msg hook never sees pull request text, because `gh pr create`
// sends it straight to GitHub. This guard sits one layer up, on the command the
// agent is about to run. It blocks `gh pr create|edit|comment|review` (and
// `gh api` calls to pull-request endpoints) when the text carries an AI
// attribution line, and tells the agent to resend without it.
//
// It blocks rather than rewriting the command, so a line can never slip through
// because a rewrite missed a case.
//
// Escape hatches (same as the commit hook):
//   git config --global nocoauthor.enabled false
//   nocoauthor.pattern is NOT used here; the PR patterns below are fixed.
//
// Always exits 0 (allow) on anything it does not understand: a broken guard
// must never stop the agent from working. Exit 2 means "blocked".

import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

let input = "";
for await (const chunk of process.stdin) input += chunk;

let cmd = "";
try {
  cmd = JSON.parse(input)?.tool_input?.command ?? "";
} catch {
  process.exit(0);
}
if (typeof cmd !== "string" || !cmd) process.exit(0);

const git = spawnSync("git", ["config", "--get", "nocoauthor.enabled"], { encoding: "utf8" });
if (!git.error && git.stdout.trim() === "false") process.exit(0);

const isPrWrite =
  /\bgh\s+pr\s+(create|edit|comment|review)\b/.test(cmd) ||
  /\bgh\s+api\b[^\n]*\/pulls\b/.test(cmd);
if (!isPrWrite) process.exit(0);

// Text to scan: the command itself (covers --body, -b and heredocs) plus any
// --body-file / -F file it points at.
let text = cmd;
for (const m of cmd.matchAll(/(?:--body-file|-F)\s+(?:"([^"]+)"|'([^']+)'|(\S+))/g)) {
  const f = m[1] ?? m[2] ?? m[3];
  if (f && f !== "-" && existsSync(f)) {
    try {
      text += "\n" + readFileSync(f, "utf8");
    } catch {
      /* unreadable file: scan what we have */
    }
  }
}

const patterns = [
  /generated with\s*\[?\s*claude(\s*code)?/i,
  /claude\.com\/claude-code/i,
  /co-authored-by:\s*claude/i,
  /noreply@anthropic\.com/i,
  /\u{1F916}\s*generated/iu,
];

if (patterns.some((p) => p.test(text))) {
  process.stderr.write(
    "Blocked: this PR text contains an AI attribution line (for example 'Generated with Claude Code' " +
      "or a Co-Authored-By: Claude trailer). The user does not want attribution in PR titles, " +
      "descriptions or comments. Resend the same command with that line removed, and nothing in its place.\n"
  );
  process.exit(2);
}
process.exit(0);
