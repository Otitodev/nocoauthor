#!/bin/sh
# Tests for the Claude Code PR guard and its installer. Uses a throwaway
# CLAUDE_CONFIG_DIR; never touches the developer's real ~/.claude.

set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GUARD="$ROOT/hooks/claude-pr-guard.mjs"
CLI="$ROOT/bin/cli.js"
PASS=0
FAIL=0

ok()   { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad()  { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; [ $# -gt 1 ] && printf '       %s\n' "$2"; }
is()   { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected [$3] got [$2]"; fi; }

# guard <command-json-string>; echoes the exit code
guard() { printf '{"tool_input":{"command":%s}}' "$1" | node "$GUARD" >/dev/null 2>&1; echo $?; }

echo "claude PR guard tests"

# ------------------------------------------------------------------ the guard
is "blocks gh pr create with a Generated-with line" \
  "$(guard '"gh pr create --title x --body \"hi\\n\\nGenerated with [Claude Code](https://claude.com/claude-code)\""')" 2
is "blocks a Co-Authored-By: Claude trailer in a PR comment" \
  "$(guard '"gh pr comment 3 --body \"ok\\n\\nCo-Authored-By: Claude <noreply@anthropic.com>\""')" 2
is "blocks gh pr edit" \
  "$(guard '"gh pr edit 3 --body \"Generated with Claude Code\""')" 2
is "blocks gh api pulls" \
  "$(guard '"gh api repos/o/r/pulls -f body=\"Generated with [Claude Code](x)\""')" 2
is "allows a clean PR" "$(guard '"gh pr create --title x --body \"Adds a thing\""')" 0
is "allows gh pr view" "$(guard '"gh pr view 3 --json state"')" 0
is "ignores non-PR commands (that is commit-msg territory)" \
  "$(guard '"git commit -m \"x\\n\\nCo-Authored-By: Claude <noreply@anthropic.com>\""')" 0
is "allows on bad JSON" "$(printf 'not json' | node "$GUARD" >/dev/null 2>&1; echo $?)" 0
is "allows on empty input" "$(printf '' | node "$GUARD" >/dev/null 2>&1; echo $?)" 0

T="$(mktemp -d 2>/dev/null || mktemp -d -t nca)"
# On Git Bash, /tmp/... is not a path native node understands; pwd -W gives the Windows form.
T="$(cd "$T" && { pwd -W 2>/dev/null || pwd; })"
printf 'x\n\nGenerated with [Claude Code](https://claude.com/claude-code)\n' > "$T/body.md"
is "blocks when --body-file contains the line" "$(guard "\"gh pr edit 3 --body-file $T/body.md\"")" 2
printf 'a clean body\n' > "$T/clean.md"
is "allows a clean --body-file" "$(guard "\"gh pr edit 3 --body-file $T/clean.md\"")" 0

# --------------------------------------------------------------- the installer
export CLAUDE_CONFIG_DIR="$T/claude"
mkdir -p "$CLAUDE_CONFIG_DIR"
cat > "$CLAUDE_CONFIG_DIR/settings.json" <<'JSON'
{
  "model": "sonnet",
  "hooks": { "PreToolUse": [ { "matcher": "Edit", "hooks": [ { "type": "command", "command": "echo mine" } ] } ] }
}
JSON

js() { node -e "const s=JSON.parse(require('fs').readFileSync('$CLAUDE_CONFIG_DIR/settings.json','utf8')); $1"; }

node "$CLI" install-claude >/dev/null 2>&1
is "install keeps unrelated settings" "$(js 'console.log(s.model)')" sonnet
is "install keeps the user's own hook" "$(js 'console.log(s.hooks.PreToolUse.filter(e=>e.matcher==="Edit").length)')" 1
is "install adds exactly one guard entry" "$(js 'console.log(s.hooks.PreToolUse.filter(e=>JSON.stringify(e).includes("nocoauthor-pr-guard.mjs")).length)')" 1
[ -f "$CLAUDE_CONFIG_DIR/hooks/nocoauthor-pr-guard.mjs" ] && ok "install copies the script" || bad "install copies the script"
[ -f "$CLAUDE_CONFIG_DIR/settings.json.nocoauthor.bak" ] && ok "install backs up settings.json" || bad "install backs up settings.json"

node "$CLI" install-claude >/dev/null 2>&1
is "reinstall is idempotent" "$(js 'console.log(s.hooks.PreToolUse.filter(e=>JSON.stringify(e).includes("nocoauthor-pr-guard.mjs")).length)')" 1

node "$CLI" uninstall-claude >/dev/null 2>&1
is "uninstall removes only the guard" "$(js 'console.log(JSON.stringify(s.hooks.PreToolUse.map(e=>e.matcher)))')" '["Edit"]'
[ ! -f "$CLAUDE_CONFIG_DIR/hooks/nocoauthor-pr-guard.mjs" ] && ok "uninstall deletes the script" || bad "uninstall deletes the script"

# refuses to touch a settings file it cannot parse
printf '{ not json' > "$CLAUDE_CONFIG_DIR/settings.json"
node "$CLI" install-claude >/dev/null 2>&1; rc=$?
is "refuses invalid settings.json" "$rc" 1
is "leaves invalid settings.json unchanged" "$(cat "$CLAUDE_CONFIG_DIR/settings.json")" '{ not json'
[ ! -f "$CLAUDE_CONFIG_DIR/hooks/nocoauthor-pr-guard.mjs" ] && ok "refusal writes no script" || bad "refusal writes no script"

# fresh machine: no settings file at all
rm -rf "$CLAUDE_CONFIG_DIR"
node "$CLI" install-claude >/dev/null 2>&1
is "installs when no settings file exists" "$(js 'console.log(s.hooks.PreToolUse.length)')" 1
node "$CLI" uninstall-claude >/dev/null 2>&1
is "uninstall leaves no empty hooks key" "$(js 'console.log("hooks" in s)')" false

rm -rf "$T"
printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
