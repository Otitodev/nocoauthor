'use strict';

// Installs / removes the Claude Code PR guard (hooks/claude-pr-guard.mjs).
//
// Same discipline as install.sh: resolve -> refuse -> mutate. Nothing is
// written before the refusal checks pass, so a failed install leaves the
// machine untouched. We only ever add or remove our own entry; every other key
// and hook in settings.json is preserved.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'hooks', 'claude-pr-guard.mjs');
const FILE = 'nocoauthor-pr-guard.mjs'; // also the ownership marker in settings.json

function resolveTargets(project) {
  const dir = project
    ? path.join(process.cwd(), '.claude')
    : process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const script = path.join(dir, 'hooks', FILE);
  // Forward slashes work for node on every platform and avoid quoting bugs on Windows.
  const shown = script.replace(/\\/g, '/');
  const command = project
    ? `node "$CLAUDE_PROJECT_DIR/.claude/hooks/${FILE}"`
    : `node "${shown}"`;
  return { dir, script, settings: path.join(dir, 'settings.json'), command };
}

function readSettings(file) {
  if (!fs.existsSync(file)) return { exists: false, data: {} };
  const raw = fs.readFileSync(file, 'utf8');
  try {
    const data = raw.trim() ? JSON.parse(raw) : {};
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
    return { exists: true, data, raw };
  } catch (e) {
    return { exists: true, invalid: true, raw };
  }
}

const isOurs = (h) => h && typeof h.command === 'string' && h.command.includes(FILE);
const entryHasOurs = (entry) => entry && Array.isArray(entry.hooks) && entry.hooks.some(isOurs);

function install({ project }) {
  const t = resolveTargets(project);
  if (!fs.existsSync(SRC)) return fail(`missing ${SRC}`);

  // ---- resolve + refuse (no writes yet)
  const s = readSettings(t.settings);
  if (s.invalid) return fail(`${t.settings} is not valid JSON; refusing to touch it. Fix it and run again.`);
  const data = s.data;
  if (data.hooks !== undefined && (typeof data.hooks !== 'object' || data.hooks === null || Array.isArray(data.hooks))) {
    return fail(`"hooks" in ${t.settings} is not an object; refusing to touch it.`);
  }
  if (data.hooks && data.hooks.PreToolUse !== undefined && !Array.isArray(data.hooks.PreToolUse)) {
    return fail(`"hooks.PreToolUse" in ${t.settings} is not an array; refusing to touch it.`);
  }
  const already = !!(data.hooks && data.hooks.PreToolUse && data.hooks.PreToolUse.some(entryHasOurs));

  // ---- mutate
  fs.mkdirSync(path.dirname(t.script), { recursive: true });
  fs.copyFileSync(SRC, t.script); // refreshes the script on upgrade, even if already registered
  if (!already) {
    if (s.exists && !fs.existsSync(t.settings + '.nocoauthor.bak')) {
      fs.writeFileSync(t.settings + '.nocoauthor.bak', s.raw);
    }
    data.hooks = data.hooks || {};
    data.hooks.PreToolUse = data.hooks.PreToolUse || [];
    data.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [{ type: 'command', command: t.command }] });
    fs.writeFileSync(t.settings, JSON.stringify(data, null, 2) + '\n');
  }
  process.stdout.write(
    (already ? 'Already registered; refreshed the script.\n' : 'Installed the Claude Code PR guard.\n') +
      `  script:   ${t.script}\n  settings: ${t.settings}\n\n` +
      'It blocks `gh pr create|edit|comment|review` when the text has an AI attribution line.\n' +
      'Restart Claude Code (or open /hooks) so it picks up the change.\n'
  );
  return 0;
}

function uninstall({ project }) {
  const t = resolveTargets(project);
  const s = readSettings(t.settings);
  if (s.invalid) return fail(`${t.settings} is not valid JSON; refusing to touch it.`);
  let removed = false;
  const data = s.data;
  const list = data.hooks && Array.isArray(data.hooks.PreToolUse) ? data.hooks.PreToolUse : null;
  if (list) {
    const kept = [];
    for (const entry of list) {
      if (!entryHasOurs(entry)) { kept.push(entry); continue; }
      removed = true;
      const rest = entry.hooks.filter((h) => !isOurs(h));
      if (rest.length) kept.push(Object.assign({}, entry, { hooks: rest }));
    }
    if (removed) {
      if (kept.length) data.hooks.PreToolUse = kept; else delete data.hooks.PreToolUse;
      if (Object.keys(data.hooks).length === 0) delete data.hooks;
      fs.writeFileSync(t.settings, JSON.stringify(data, null, 2) + '\n');
    }
  }
  if (fs.existsSync(t.script)) { fs.unlinkSync(t.script); removed = true; }
  process.stdout.write(removed ? 'Removed the Claude Code PR guard.\n' : 'Nothing to remove.\n');
  return 0;
}

function fail(msg) {
  process.stderr.write(`nocoauthor: ${msg}\n`);
  return 1;
}

module.exports = { install, uninstall };
