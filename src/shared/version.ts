/**
 * infrared's release version, from package.json, set at build time (Vite's and esbuild's
 * `define`). 0.0.0 marks a development build, which has no release to compare.
 */
declare const __INFRARED_VERSION__: string | undefined;

export const INFRARED_VERSION: string =
  typeof __INFRARED_VERSION__ === "string" ? __INFRARED_VERSION__ : "0.0.0";

export const DEVELOPMENT_VERSION = "0.0.0";

/** The npm package installs depend on, whose latest release the System page compares against. */
export const PACKAGE_NAME = "getinfrared";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/** Whether `version` is a release or pre-release version such as 0.2.0 or 0.3.0-rc.1. */
export function isVersion(version: string): boolean {
  return SEMVER.test(version);
}

/**
 * Whether `candidate` is a later version than `current`, by semver precedence: a pre-release comes
 * before its release, and pre-release identifiers compare numerically where both are numbers.
 */
export function isNewer(candidate: string, current: string): boolean {
  const a = SEMVER.exec(candidate);
  const b = SEMVER.exec(current);
  if (a === null || b === null) return false;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(a[i]) - Number(b[i]);
    if (diff !== 0) return diff > 0;
  }
  const pa = a[4];
  const pb = b[4];
  if (pa === undefined || pb === undefined) return pa === undefined && pb !== undefined;
  const ia = pa.split(".");
  const ib = pb.split(".");
  for (let i = 0; i < Math.max(ia.length, ib.length); i++) {
    const x = ia[i];
    const y = ib[i];
    if (x === undefined) return false;
    if (y === undefined) return true;
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : null;
    const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) return nx > ny;
    if (nx !== null) return false;
    if (ny !== null) return true;
    return x > y;
  }
  return false;
}
