/**
 * Checks a release before anything is published: the tag names package.json's version, the
 * version is valid semver, CHANGELOG.md has a section for it, and npm is new enough for trusted
 * publishing. Prints the dist-tag (next for a pre-release, latest otherwise) and writes the
 * release notes to a file, both as GitHub Actions outputs when run there.
 *
 * Usage: node scripts/release/check.ts [tag]   (for example v0.2.0)
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/;

/** The npm dist-tag a version is published under: next for a pre-release, latest otherwise. */
export function distTag(version: string): "latest" | "next" {
  return version.includes("-") ? "next" : "latest";
}

/** Lines that start a Markdown block of their own, so they never join the line before. */
const BLOCK_START = /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/;

/**
 * The Markdown with each paragraph and list item on one line. GitHub shows a line break in release
 * notes as a break, so the changelog's wrapping would break sentences on the release page.
 */
export function unwrap(markdown: string): string {
  const out: string[] = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    const text = line.trim();
    const fence = text.startsWith("```") || text.startsWith("~~~");
    const previous = out.at(-1);
    const joins =
      !fenced &&
      !fence &&
      text !== "" &&
      !BLOCK_START.test(text) &&
      previous !== undefined &&
      previous.trim() !== "" &&
      !/^(#{1,6}\s|```|~~~)/.test(previous.trim());
    if (joins) out[out.length - 1] = `${previous} ${text}`;
    else out.push(line);
    if (fence) fenced = !fenced;
  }
  return out.join("\n");
}

/** The notes under CHANGELOG.md's `## <version>` heading, unwrapped, or null if it has none. */
export function releaseNotes(changelog: string, version: string): string | null {
  const lines = changelog.split("\n");
  const heading = `## ${version}`;
  // The whole version, followed by nothing or by whitespace, so 0.1 doesn't match 0.1.0.
  const start = lines.findIndex(
    (line) => line.startsWith(heading) && /^(\s|$)/.test(line.slice(heading.length)),
  );
  if (start === -1) return null;
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const notes = unwrap(lines.slice(start + 1, end === -1 ? undefined : end).join("\n")).trim();
  return notes === "" ? null : notes;
}

/** Whether npm version `actual` is at least `minimum` (plain x.y.z). */
export function atLeast(actual: string, minimum: string): boolean {
  const a = actual.split(".").map(Number);
  const m = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (m[i] ?? 0)) return (a[i] ?? 0) > (m[i] ?? 0);
  }
  return true;
}

/** Problems with releasing `version` from `tag`, empty when it can go ahead. */
export function releaseProblems(
  version: string,
  tag: string | undefined,
  changelog: string,
): string[] {
  const problems: string[] = [];
  if (!SEMVER.test(version)) problems.push(`package.json's version, ${version}, isn't semver.`);
  if (version === "0.0.0") problems.push("Set package.json's version before releasing.");
  if (tag !== undefined && tag !== `v${version}`) {
    problems.push(`The tag ${tag} doesn't match package.json's version: expected v${version}.`);
  }
  if (releaseNotes(changelog, version) === null) {
    problems.push(`CHANGELOG.md has no notes under "## ${version}".`);
  }
  return problems;
}

/** Trusted publishing needs this npm or later. */
const MINIMUM_NPM = "11.5.1";

if (import.meta.main) {
  const tag = process.argv[2];
  const version = (JSON.parse(readFileSync("package.json", "utf8")) as { version?: string })
    .version;
  const changelog = readFileSync("CHANGELOG.md", "utf8");
  const problems = releaseProblems(version ?? "", tag, changelog);
  const npm = execFileSync("npm", ["--version"], { encoding: "utf8" }).trim();
  if (!atLeast(npm, MINIMUM_NPM)) {
    problems.push(`npm ${npm} is too old for trusted publishing: ${MINIMUM_NPM} or later.`);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  const resolved = version ?? "";
  writeFileSync("release-notes.md", `${releaseNotes(changelog, resolved) ?? ""}\n`);
  console.log(`Ready to release ${resolved} as ${distTag(resolved)}.`);
  if (process.env.GITHUB_OUTPUT !== undefined) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${resolved}\ndist-tag=${distTag(resolved)}\nnotes=release-notes.md\n`,
    );
  }
}
