import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";

const script = fileURLToPath(new URL("../../.github/scripts/deploy/publish-github-release.mjs", import.meta.url));

function checkout() {
  const cwd = mkdtempSync(join(tmpdir(), "founderops-release-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    PATH: `${cwd}:${process.env.PATH}`, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1",
    GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/main", GITHUB_REPOSITORY: "example/app",
  };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = message => git("commit", "-q", "--allow-empty", "-m", message);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  commit("initial");
  const calls = join(cwd, "calls");
  writeFileSync(join(cwd, "gh"), `#!/bin/sh
set -eu
echo "$*" >> calls
case "$1 $2" in
  "api repos/example/app/git/refs")
    for field in "$@"; do
      case "$field" in
        ref=refs/tags/*) tag=\${field#ref=refs/tags/} ;;
        sha=*) sha=\${field#sha=} ;;
      esac
    done
    git tag "$tag" "$sha" ;;
  "api repos/example/app/releases"*) cat releases ;;
  "release create") test -z "$FAIL_RELEASE" && echo "$3" >> releases ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(cwd, "releases"), "");
  function run(overrides = {}) {
    writeFileSync(calls, "");
    const result = spawnSync(process.execPath, [script], { cwd, encoding: "utf8",
      env: { ...env, GITHUB_SHA: git("rev-parse", "HEAD"), FAIL_RELEASE: "", ...overrides },
    });
    return { status: result.status, calls: readFileSync(calls, "utf8"), error: result.stderr };
  }
  return { git, commit, run };
}

it.each([
  ["fix: adjust dates", "v0.10.2"],
  ["feat(planning): add dates", "v0.11.0"],
  ["feat!: replace dates", "v1.0.0"],
  ["fix: replace dates\n\nBREAKING CHANGE: remove format", "v1.0.0"],
])("releases the deployed commit once for %s", (message, tag) => {
  const { git, commit, run } = checkout();
  git("tag", "v0.9.9");
  git("tag", "-a", "v0.10.1", "-m", "previous");
  commit(message);
  commit("chore: update docs");
  const sha = git("rev-parse", "HEAD");
  commit("feat!: later main");
  git("checkout", "-q", "--detach", sha);
  const first = run();
  expect(first.status, first.error).toBe(0);
  expect(git("rev-parse", tag)).toBe(sha);
  expect(first.calls).toContain(`release create ${tag}`);
  expect(first.calls).toContain("--generate-notes");
  expect(first.calls).toContain("--notes-start-tag v0.10.1");
});

it("resumes a failed first release from its existing tag", () => {
  const { git, run } = checkout();
  expect(run({ FAIL_RELEASE: "1" }).status).not.toBe(0);
  expect(git("tag")).toBe("v0.1.0");
  const retry = run();
  expect(retry.status, retry.error).toBe(0);
  expect(retry.calls).toContain("release create v0.1.0");
  expect(git("tag")).toBe("v0.1.0");
  const replay = run();
  expect(replay.status, replay.error).toBe(0);
  expect(replay.calls).not.toContain("release create");
});

it("refuses a different checkout or a version reserved for another commit", () => {
  const { git, commit, run } = checkout();
  git("tag", "v0.3.0");
  commit("fix: first change");
  const sha = git("rev-parse", "HEAD");
  commit("fix: later change");
  git("tag", "v0.3.1");
  expect(run({ GITHUB_SHA: sha })).toMatchObject({ status: 1, calls: "" });
  expect(run({ GITHUB_REF: "refs/heads/preview" })).toMatchObject({ status: 1, calls: "" });
  git("checkout", "-q", "--detach", sha);
  expect(run()).toMatchObject({ status: 1, calls: "" });
  expect(git("rev-parse", "v0.3.1")).not.toBe(sha);
});
