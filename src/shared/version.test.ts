import { describe, expect, it } from "vitest";
import { INFRARED_VERSION, isNewer, isVersion } from "./version";

describe("isNewer", () => {
  it("compares release versions numerically", () => {
    expect(isNewer("0.2.0", "0.1.9")).toBe(true);
    expect(isNewer("0.10.0", "0.9.0")).toBe(true);
    expect(isNewer("1.0.0", "0.99.99")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("0.1.0", "0.2.0")).toBe(false);
  });

  it("puts a pre-release before its release", () => {
    expect(isNewer("0.3.0", "0.3.0-rc.1")).toBe(true);
    expect(isNewer("0.3.0-rc.1", "0.3.0")).toBe(false);
    expect(isNewer("0.3.0-rc.1", "0.2.0")).toBe(true);
    expect(isNewer("0.2.0", "0.3.0-rc.1")).toBe(false);
  });

  it("compares pre-release identifiers as semver does", () => {
    expect(isNewer("0.3.0-rc.10", "0.3.0-rc.9")).toBe(true);
    expect(isNewer("0.3.0-rc.1.1", "0.3.0-rc.1")).toBe(true);
    expect(isNewer("0.3.0-rc", "0.3.0-1")).toBe(true);
    expect(isNewer("0.3.0-beta", "0.3.0-alpha")).toBe(true);
  });

  it("never offers something that isn't a version", () => {
    expect(isNewer("latest", "0.1.0")).toBe(false);
    expect(isVersion("0.2")).toBe(false);
    expect(isVersion("0.2.0-rc.1")).toBe(true);
  });
});

describe("INFRARED_VERSION", () => {
  it("is a version even when nothing set it", () => {
    expect(isVersion(INFRARED_VERSION)).toBe(true);
  });
});
