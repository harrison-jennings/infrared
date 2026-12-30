import { describe, expect, it } from "vitest";
import { changeLink, parseChange } from "./node-link";

describe("commit links", () => {
  it("round-trips a project and commit, and refuses anything else", () => {
    const sha = "4d7e2b9".padEnd(40, "0");
    const link = changeLink("atlas", sha);
    const value = new URLSearchParams(link.search).get("commit");
    expect(parseChange(value)).toEqual({ project: "atlas", sha });
    expect(parseChange(null)).toBeNull();
    expect(parseChange("site:abc")).toBeNull();
    expect(parseChange(`:${sha}`)).toBeNull();
  });
});
