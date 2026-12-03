import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Credits Claude on the git commits a Bot makes, the way Claude Code does:
 *   Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
 *
 * Only the Bot's own shell commands get this (never the user's terminal). They run with an extra
 * git setting, passed through the environment, that points git at Cadre's hook folder. Each hook
 * there first runs the repo's own hook of the same name (husky, pre-commit and the like keep
 * working), and prepare-commit-msg then adds the trailer. Amending or committing again doesn't
 * add it twice.
 */

const HOOKS = [
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "post-rewrite",
  "reference-transaction",
  "pre-auto-gc",
  "post-index-change",
  "sendemail-validate",
];

const HOOK_SCRIPT = `#!/bin/sh
# Cadre: run this repo's own hook first, then (prepare-commit-msg) credit the AI model that helped.
name=$(basename "$0")
orig=""
for scope in --local --global --system; do
  p=$(git config $scope --get core.hooksPath 2>/dev/null)
  if [ -n "$p" ]; then orig=$p; break; fi
done
if [ -n "$orig" ]; then
  case "$orig" in
    /*) ;;
    "~"*) orig="$HOME\${orig#\\~}" ;;
    *) orig="$(git rev-parse --show-toplevel 2>/dev/null)/$orig" ;;
  esac
else
  orig="$(git rev-parse --git-common-dir 2>/dev/null)/hooks"
fi
hook="$orig/$name"
if [ "$name" != "prepare-commit-msg" ]; then
  if [ -x "$hook" ]; then exec "$hook" "$@"; fi
  exit 0
fi
if [ -x "$hook" ]; then "$hook" "$@" || exit $?; fi
if [ -n "$CADRE_COAUTHOR" ] && [ -f "$1" ]; then
  # Merge messages come without a final newline, which would glue the trailer onto the title.
  if [ -s "$1" ] && [ -n "$(tail -c 1 "$1")" ]; then printf '\n' >> "$1"; fi
  git interpret-trailers --in-place --if-exists addIfDifferent --trailer "Co-Authored-By: $CADRE_COAUTHOR" "$1" || true
fi
exit 0
`;

/** Writes (or refreshes) Cadre's hook folder. Safe to call on every start. */
export function ensureGitHooks(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const name of HOOKS) {
    const file = join(dir, name);
    let current = "";
    try {
      current = readFileSync(file, "utf8");
    } catch {
      /* not there yet */
    }
    if (current !== HOOK_SCRIPT) writeFileSync(file, HOOK_SCRIPT);
    chmodSync(file, 0o755);
  }
}

/**
 * "Claude Opus 5.5 <noreply@anthropic.com>" for a Claude model ref ("claude-code:opus",
 * "anthropic:claude-opus-5-5", "openrouter:anthropic/claude-sonnet-4.5"); null for other models.
 */
export function claudeCoauthor(modelRef: string | null | undefined): string | null {
  if (!modelRef) return null;
  const model = modelRef
    .slice(modelRef.indexOf(":") + 1)
    .toLowerCase()
    .replace(/\[.*?\]/g, "");
  const family = model.match(/\b(opus|sonnet|haiku|fable)\b|(?<=[-/])(opus|sonnet|haiku|fable)(?=[-.\d]|$)/)?.[0];
  if (!family && !/claude/.test(model)) return null;
  // The version: the first "5", "5-5" or "4.5" that isn't a date stamp.
  const ver = model.match(/(?<![\d])(\d{1,2})(?:[-.](\d{1,2}))?(?![\d])/);
  const version = ver ? (ver[2] ? `${ver[1]}.${ver[2]}` : ver[1]) : "";
  const name = ["Claude", family ? family[0]!.toUpperCase() + family.slice(1) : "", version].filter(Boolean).join(" ");
  return `${name} <noreply@anthropic.com>`;
}

/** Environment for a Bot's shell command: Cadre's hooks plus who to credit. Empty for non-Claude models. */
export function gitCreditEnv(hooksDir: string, coauthor: string | null, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (!coauthor) return {};
  // Add to any git settings already passed this way rather than replacing them.
  const n = Number(base.GIT_CONFIG_COUNT ?? 0) || 0;
  return {
    GIT_CONFIG_COUNT: String(n + 1),
    [`GIT_CONFIG_KEY_${n}`]: "core.hooksPath",
    [`GIT_CONFIG_VALUE_${n}`]: hooksDir,
    CADRE_COAUTHOR: coauthor,
  };
}
