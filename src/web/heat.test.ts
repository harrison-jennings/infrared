import { describe, expect, it } from "vitest";
import { heatColour, LIGHT_RAMP } from "./heat";

describe("heatColour", () => {
  it("runs from the cold end of the ramp to the hot end", () => {
    expect(heatColour(0)).toBe("rgb(22,32,43)");
    expect(heatColour(1)).toBe("rgb(255,244,214)");
  });

  it("matches the ramp's stops exactly", () => {
    expect(heatColour(0.6)).toBe("rgb(224,55,154)");
  });

  it("clamps values outside 0 to 1", () => {
    expect(heatColour(-1)).toBe(heatColour(0));
    expect(heatColour(2)).toBe(heatColour(1));
  });

  it("draws the light theme's mark frost-pale when cold and amber when hot", () => {
    expect(heatColour(0, LIGHT_RAMP)).toBe("rgb(211,219,228)");
    expect(heatColour(0.6, LIGHT_RAMP)).toBe("rgb(224,55,154)");
    expect(heatColour(1, LIGHT_RAMP)).toBe("rgb(232,116,0)");
  });
});
