/**
 * The panel each step's form sits in: its heading, the form, and a footer with Back and the one
 * primary action, Next. Next always works: when the step still has something to fix, it says so,
 * shows each issue at its field, and offers to carry on anyway.
 */
import { useState, type ReactNode } from "react";
import type { Path } from "./draft.ts";
import { issueAt, type Issue, type Step } from "./issues.ts";
import { STEPS, stepIssues, useBuilder } from "./store.tsx";
import { Icon, type FieldState } from "./ui.tsx";

/** A field's issue, by its place in the file, and whether a missing value shows yet. */
export function useField(path: Path): FieldState {
  const builder = useBuilder();
  const issue = issueAt(builder.issues, path);
  return {
    issue: issue?.message,
    missing: issue?.missing ?? false,
    revealed: issue === undefined ? false : builder.revealed.has(issue.step),
  };
}

/** The issues a field can't show: about a whole thing, or a field the form doesn't have. */
export function looseIssues(issues: readonly Issue[], shownPaths: readonly Path[]): Issue[] {
  const shown = new Set(shownPaths.map((path) => JSON.stringify(path)));
  return issues.filter((one) => one.path === null || !shown.has(JSON.stringify(one.path)));
}

export function PanelFrame({
  eyebrow,
  title,
  lead,
  children,
  footer,
  onHide,
  onClose,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Folds the panel away, leaving the map the whole width. */
  onHide?: (() => void) | undefined;
  /** Closes what the panel shows, such as a node. */
  onClose?: () => void;
}) {
  return (
    <section className="panel" aria-labelledby="panel-title">
      <header className="phead">
        <div className="ptitle">
          {eyebrow === undefined ? null : <p className="peyebrow">{eyebrow}</p>}
          <h2 id="panel-title">{title}</h2>
          {lead === undefined ? null : <p className="plead">{lead}</p>}
        </div>
        {onClose === undefined ? null : (
          <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        )}
        {onHide === undefined || onClose !== undefined ? null : (
          <button type="button" className="iconbtn" aria-label="Hide the panel" onClick={onHide}>
            <Icon name="chevron" />
          </button>
        )}
      </header>
      <div className="pbody">{children}</div>
      {footer === undefined ? null : <footer className="pfoot">{footer}</footer>}
    </section>
  );
}

export function stepNumber(step: Step): string {
  const index = STEPS.findIndex((one) => one.id === step);
  return `Step ${String(index + 1)} of ${String(STEPS.length)}`;
}

/** Back and Next for a step, with the check Next makes. */
export function StepFooter({ step, primary }: { step: Step; primary?: ReactNode }) {
  const builder = useBuilder();
  const [warned, setWarned] = useState(false);
  const index = STEPS.findIndex((one) => one.id === step);
  const previous = STEPS[index - 1];
  const next = STEPS[index + 1];
  const issues = stepIssues(builder, step);
  const goNext = () => {
    if (next === undefined) return;
    if (issues.length > 0 && !warned) {
      builder.reveal(step);
      setWarned(true);
      return;
    }
    setWarned(false);
    builder.go(next.id);
  };
  return (
    <>
      {warned && issues.length > 0 ? (
        <div className="nextwarn" role="status">
          <Icon name="alert" />
          <span>
            {issues.length === 1
              ? "1 issue on this step."
              : `${String(issues.length)} issues on this step.`}
          </span>
          {next === undefined ? null : (
            <button
              type="button"
              className="tbtn"
              onClick={() => {
                setWarned(false);
                builder.go(next.id);
              }}
            >
              Continue anyway
            </button>
          )}
        </div>
      ) : null}
      <div className="pfoot-row">
        {previous === undefined ? (
          <span />
        ) : (
          <button
            type="button"
            className="tbtn back"
            onClick={() => {
              builder.go(previous.id);
            }}
          >
            <Icon name="back" />
            {previous.label}
          </button>
        )}
        {primary ??
          (next === undefined ? null : (
            <button type="button" className="button button-primary button-sm" onClick={goNext}>
              Next: {next.label}
              <Icon name="chevron" />
            </button>
          ))}
      </div>
    </>
  );
}

/** Issues listed in a callout, each one a link to its line in the YAML tab. */
export function IssueList({ issues }: { issues: readonly Issue[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="issuelist">
      {issues.map((one, index) => (
        <li key={index}>
          <Icon name="alert" />
          <span>{one.message}</span>
        </li>
      ))}
    </ul>
  );
}
