import { execFileSync } from "node:child_process";

const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, GITHUB_REF: ref } = process.env;
const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trimEnd();
const git = (...args) => run("git", ...args);
const gh = (...args) => run("gh", ...args);

if (process.env.GITHUB_ACTIONS !== "true" || ref !== "refs/heads/main" || !repo || git("rev-parse", "HEAD") !== sha) {
  throw new Error("Release checkout must match the deployed main commit.");
}

function versions(...args) {
  return git("tag", "--list", "--sort=-version:refname", ...args)
    .split("\n").filter(tag => /^v\d+\.\d+\.\d+$/.test(tag));
}

function nextTag(previous) {
  if (!previous) return "v0.1.0";
  const [major, minor, patch] = previous.slice(1).split(".").map(Number);
  const messages = git("log", "-z", "--format=%B", `refs/tags/${previous}..${sha}`).split("\0");
  if (messages.some(message => /BREAKING CHANGE:|^[a-z]+(?:\([^)]+\))?!:/i.test(message))) {
    return `v${major + 1}.0.0`;
  }
  if (messages.some(message => /^feat(?:\([^)]+\))?:/i.test(message))) {
    return `v${major}.${minor + 1}.0`;
  }
  return `v${major}.${minor}.${patch + 1}`;
}

const [existing, other] = versions("--points-at", sha);
if (other) throw new Error(`Multiple release tags on ${sha}.`);
const previous = versions("--merged", sha).find(tag => tag !== existing);
const tag = existing ?? nextTag(previous);

if (existing) {
  const released = gh("api", `repos/${repo}/releases?per_page=100`, "--paginate", "--jq",
    ".[] | select(.draft == false) | .tag_name");
  if (released.split("\n").includes(tag)) {
    console.log(`${tag} already exists for ${sha}.`);
    process.exit(0);
  }
} else {
  if (git("tag", "--list", tag)) throw new Error(`${tag} already points to another commit.`);
  // GitHub ignores the target on existing tags. Reserve the name without ever moving a ref.
  gh("api", `repos/${repo}/git/refs`, "--silent", "-f", `ref=refs/tags/${tag}`, "-f", `sha=${sha}`);
}

console.log(gh("release", "create", tag, "--repo", repo, "--target", sha, "--verify-tag", "--generate-notes",
  ...(previous ? ["--notes-start-tag", previous] : [])));
