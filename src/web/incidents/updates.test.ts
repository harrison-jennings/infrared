import { describe, expect, it } from "vitest";
import type { IncidentUpdateView, UpdateStatus } from "../../shared/api";
import { defaultStatus, linkify, updateCountText, withUpdates } from "./updates";

function update(status: UpdateStatus | null, id = "u"): IncidentUpdateView {
  return {
    id,
    kind: status === null ? "note" : "update",
    status,
    message: "m",
    createdAt: "2026-11-24T10:00:00.000Z",
    editedAt: null,
  };
}

describe("linkify", () => {
  it("leaves plain text alone", () => {
    expect(linkify("Nothing to link.")).toEqual([{ kind: "text", text: "Nothing to link." }]);
  });

  it("links web addresses, leaving a full stop or bracket around them outside", () => {
    expect(linkify("See https://example.com/a?b=1.")).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { kind: "text", text: "." },
    ]);
    expect(linkify("(http://example.com)")).toEqual([
      { kind: "text", text: "(" },
      { kind: "link", text: "http://example.com", href: "http://example.com" },
      { kind: "text", text: ")" },
    ]);
  });

  it("links email addresses with mailto", () => {
    expect(linkify("Email help@example.com, please")).toEqual([
      { kind: "text", text: "Email " },
      { kind: "link", text: "help@example.com", href: "mailto:help@example.com" },
      { kind: "text", text: ", please" },
    ]);
  });

  it("never makes other kinds of link", () => {
    const parts = linkify("javascript:alert(1) data:text/html,x <a href=x>y</a> ftp://x.y");
    expect(parts.filter((part) => part.kind === "link")).toEqual([]);
  });
});

describe("defaultStatus", () => {
  it("starts on Investigating, then follows the last update, skipping notes", () => {
    expect(defaultStatus([], false)).toBe("investigating");
    expect(defaultStatus([update("identified"), update(null)], false)).toBe("identified");
  });

  it("starts on Resolved once recovered", () => {
    expect(defaultStatus([update("monitoring")], true)).toBe("resolved");
  });
});

describe("updateCountText", () => {
  it("counts updates and notes apart", () => {
    expect(updateCountText([], true)).toBe("No updates yet");
    expect(updateCountText([], false)).toBe("No updates");
    expect(updateCountText([update("identified")], true)).toBe("1 update");
    expect(updateCountText([update("identified"), update(null), update(null)], true)).toBe(
      "1 update · 2 notes",
    );
    expect(updateCountText([update(null)], false)).toBe("No updates · 1 note");
  });
});

describe("withUpdates", () => {
  const at = (time: string) => Date.parse(`2026-11-24T${time}:00.000Z`);
  const written = (id: string, time: string): IncidentUpdateView => ({
    ...update("identified", id),
    createdAt: `2026-11-24T${time}:00.000Z`,
  });

  it("places updates by time, after a moment at the same time, with a live moment last", () => {
    const moments = [
      { name: "opened", at: at("10:00") },
      { name: "alert", at: at("10:00") },
      { name: "recovered", at: at("10:30") },
      { name: "still", at: Number.POSITIVE_INFINITY },
    ];
    const entries = withUpdates(moments, [
      written("a", "10:00"),
      written("b", "10:10"),
      written("c", "10:45"),
    ]);
    expect(
      entries.map((entry) => (entry.kind === "moment" ? entry.moment.name : entry.update.id)),
    ).toEqual(["opened", "alert", "a", "b", "recovered", "c", "still"]);
  });

  it("puts updates after the last moment when nothing is live", () => {
    const entries = withUpdates([{ at: at("10:00") }], [written("a", "11:00")]);
    expect(entries.map((entry) => entry.kind)).toEqual(["moment", "update"]);
  });
});
