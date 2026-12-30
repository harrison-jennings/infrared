/**
 * Just enough of the Workers runtime's HTMLRewriter for infrared's HTML assertions
 * (readFirstMatch in src/worker/monitor/assertion.ts), built on the browser's own parser, so the
 * demo's checks run the real assertion code: the first element matching the selector gets
 * `element()` (with `getAttribute` and `onEndTag`), then its text in one `text()` chunk, then its
 * end tag.
 */
interface ElementHandlers {
  element?: (element: {
    getAttribute: (name: string) => string | null;
    onEndTag: (handler: () => void) => void;
  }) => void;
  text?: (chunk: { text: string }) => void;
}

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

class DemoHTMLRewriter {
  private readonly handlers: [string, ElementHandlers][] = [];

  on(selector: string, handlers: ElementHandlers): this {
    this.handlers.push([selector, handlers]);
    return this;
  }

  transform(response: Response): Response {
    const handlers = this.handlers;
    const body = response.text().then((html) => {
      const document = new DOMParser().parseFromString(html, "text/html");
      for (const [selector, each] of handlers) {
        for (const found of document.querySelectorAll(selector)) {
          const endTags: (() => void)[] = [];
          each.element?.({
            getAttribute: (name) => found.getAttribute(name),
            onEndTag: (handler) => {
              if (VOID.has(found.localName)) throw new TypeError("No end tag.");
              endTags.push(handler);
            },
          });
          each.text?.({ text: found.textContent });
          for (const handler of endTags) handler();
        }
      }
      return html;
    });
    return new Response(
      new ReadableStream({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode(await body));
          controller.close();
        },
      }),
      { status: response.status, headers: response.headers },
    );
  }
}

/** Installs the stand-in where the Worker's code looks for HTMLRewriter. */
export function installHtmlRewriter(): void {
  (globalThis as { HTMLRewriter?: unknown }).HTMLRewriter ??= DemoHTMLRewriter;
}
