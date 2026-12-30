/**
 * Every visible piece of text whose contrast against what's actually behind it falls short of WCAG
 * AA: 4.5:1, or 3:1 for large text. The background is found by compositing the element's ancestors'
 * background colours; text over images or gradients is measured against the colour beneath them.
 * Runs in the page.
 */
export function lowContrastText(): string[] {
  interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
  }
  const parse = (value: string): Rgba | null => {
    const match = /rgba?\(([^)]+)\)/.exec(value);
    if (match?.[1] === undefined) return null;
    const [r = 0, g = 0, b = 0, a = 1] = match[1]
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number);
    return { r, g, b, a };
  };
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (c: Rgba) => 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b);
  const over = (top: Rgba, under: Rgba): Rgba => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const page = parse(getComputedStyle(document.documentElement).backgroundColor);
  const backdrop = (element: Element): Rgba => {
    const layers: Rgba[] = [];
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const colour = parse(getComputedStyle(node).backgroundColor);
      if (colour !== null && colour.a > 0) {
        layers.push(colour);
        if (colour.a >= 1) break;
      }
    }
    let colour: Rgba = page !== null && page.a > 0 ? page : { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) colour = over(layer, colour);
    return colour;
  };
  const found: string[] = [];
  for (const element of document.querySelectorAll("body *")) {
    const text = [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent?.trim() ?? "")
      .join(" ")
      .trim();
    if (text === "") continue;
    const style = getComputedStyle(element);
    if (style.visibility === "hidden" || style.display === "none") continue;
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    if (element.closest(".visually-hidden, [aria-hidden='true'], :disabled, [hidden]") !== null) {
      continue;
    }
    let opacity = 1;
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      opacity *= Number(getComputedStyle(node).opacity);
    }
    if (opacity < 0.1) continue;
    const ink = parse(style.color);
    if (ink === null) continue;
    const behind = backdrop(element);
    const shown = over({ ...ink, a: ink.a * opacity }, behind);
    const [lighter, darker] = [luminance(shown), luminance(behind)].sort((x, y) => y - x);
    const ratio = ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
    const size = Number.parseFloat(style.fontSize);
    const large = size >= 24 || (Number(style.fontWeight) >= 700 && size >= 18.66);
    if (ratio < (large ? 3 : 4.5)) {
      found.push(
        `${ratio.toFixed(2)}:1 "${text.slice(0, 48)}" (${element.getAttribute("class") ?? ""})`,
      );
    }
  }
  return [...new Set(found)];
}
