/**
 * topology.yml, editable: type or paste the file and it's checked as you go, with each issue
 * marked on its line. Edits here are the file itself; the form and the map follow whenever it
 * parses. A textarea over a highlighted copy of the same text, so it stays a plain text field for
 * the keyboard, screen readers and phones.
 */
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import type { Issue } from "./issues.ts";
import { useBuilder } from "./store.tsx";
import { Icon } from "./ui.tsx";

/** One line, coloured as the home page's sample is: keys, values, comments. */
function highlight(line: string): ReactNode {
  const comment = /(^|\s)#.*$/.exec(line);
  const body = comment === null ? line : line.slice(0, comment.index + (comment[1]?.length ?? 0));
  const note = comment === null ? "" : line.slice(body.length);
  const match = /^(\s*(?:- )?)([A-Za-z][\w.]*)(:)(.*)$/.exec(body);
  const main =
    match === null ? (
      body
    ) : (
      <>
        {match[1]}
        <span className="k">{match[2]}</span>
        {match[3]}
        <span className="v">{match[4]}</span>
      </>
    );
  return (
    <>
      {main}
      {note === "" ? null : <span className="c">{note}</span>}
    </>
  );
}

export function YamlView() {
  const builder = useBuilder();
  const text = builder.text ?? "";
  const area = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => text.split("\n"), [text]);
  const byLine = useMemo(() => {
    const map = new Map<number, Issue[]>();
    for (const issue of builder.issues) {
      if (issue.line === null) continue;
      map.set(issue.line, [...(map.get(issue.line) ?? []), issue]);
    }
    return map;
  }, [builder.issues]);
  const widest = lines.reduce((most, line) => Math.max(most, line.length), 0);
  const empty = text.trim() === "";
  const shown = empty ? [] : builder.issues;

  // A line asked for from the form or the issue list: scrolled to and selected.
  useEffect(() => {
    const focus = builder.focus;
    const element = area.current;
    if (focus === null || element === null) return;
    const start = lines.slice(0, focus.line - 1).reduce((sum, line) => sum + line.length + 1, 0);
    const end = start + (lines[focus.line - 1]?.length ?? 0);
    element.focus({ preventScroll: true });
    element.setSelectionRange(start, end);
    const top = (focus.line - 1) * 20;
    scroller.current?.scrollTo({ top: Math.max(0, top - 120), behavior: "auto" });
    // Only a new request moves the cursor; typing doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builder.focus]);

  return (
    <div className="yamlview">
      <div className="ybar">
        <span className="mono">topology.yml</span>
        <span className="ybar-note">
          {builder.parsed?.error != null
            ? `Doesn't parse: line ${String(builder.parsed.error.line)}`
            : `${String(lines.length)} lines · edits here change the form and the map`}
        </span>
      </div>
      <div className="yscroll" ref={scroller}>
        <div className="ygrid" style={{ minWidth: `calc(${String(widest + 6)}ch + 64px)` }}>
          <ol className="ygutter" aria-hidden="true">
            {lines.map((_, index) => (
              <li key={index} data-issue={byLine.has(index + 1) || undefined}>
                {index + 1}
              </li>
            ))}
          </ol>
          <div className="ycode">
            <pre className="yhl" aria-hidden="true">
              {lines.map((line, index) => {
                const issues = empty ? undefined : byLine.get(index + 1);
                return (
                  <span
                    key={index}
                    className="yline"
                    data-issue={issues === undefined ? undefined : true}
                  >
                    <span className={issues === undefined ? undefined : "sq"}>
                      {highlight(line)}
                    </span>
                    {issues === undefined ? null : (
                      <span className="ymsg">{issues[0]?.message}</span>
                    )}
                    {"\n"}
                  </span>
                );
              })}
            </pre>
            <textarea
              ref={area}
              className="yinput"
              value={text}
              rows={Math.max(lines.length, 12)}
              wrap="off"
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              aria-label="topology.yml"
              placeholder="Paste or write topology.yml here."
              onChange={(event) => {
                builder.setText(event.target.value);
              }}
              onKeyDown={(event) => {
                // Tab indents by two spaces, as YAML does, rather than leaving the field.
                if (event.key !== "Tab" || event.shiftKey) return;
                event.preventDefault();
                const element = event.currentTarget;
                const { selectionStart: start, selectionEnd: end } = element;
                const next = `${text.slice(0, start)}  ${text.slice(end)}`;
                builder.setText(next);
                requestAnimationFrame(() => {
                  element.setSelectionRange(start + 2, start + 2);
                });
              }}
            />
          </div>
        </div>
      </div>
      {shown.length === 0 ? null : (
        <div className="yissues" role="region" aria-label="Issues">
          <p className="yissues-title">
            <Icon name="alert" />
            {shown.length === 1 ? "1 issue" : `${String(shown.length)} issues`}
          </p>
          <ul>
            {shown.map((issue, index) => (
              <li key={index}>
                <button
                  type="button"
                  onClick={() => {
                    if (issue.line !== null) builder.showLine(issue.line);
                  }}
                >
                  <span className="yl">
                    {issue.line === null ? "—" : `Line ${String(issue.line)}`}
                  </span>
                  <span className="yw">{issue.where}</span>
                  <span className="ym">{issue.message}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
