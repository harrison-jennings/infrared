/**
 * Step 5: what's left to fix, each issue a link to where it's fixed, the access the file needs,
 * and the download. The Access tab shows the same access in full.
 */
import { useState } from "react";
import type { LogoKey } from "../../../src/web/topology/logos.ts";
import { accessFor, type AccessGroup } from "./access.ts";
import { PanelFrame, StepFooter, stepNumber } from "./Frame.tsx";
import type { Issue } from "./issues.ts";
import { STEPS, useBuilder, type Builder } from "./store.tsx";
import { Icon, Mark, Note } from "./ui.tsx";

export function download(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/yaml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "topology.yml";
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Takes the person to where an issue is fixed: its step, and its node, project or heartbeat. */
export function fix(builder: Builder, issue: Issue) {
  const owner = issue.owner;
  if (owner.kind === "node")
    builder.select({ kind: "node", project: owner.project, node: owner.node });
  else if (owner.kind === "project") builder.select({ kind: "project", project: owner.project });
  else if (owner.kind === "heartbeat")
    builder.select({ kind: "heartbeat", heartbeat: owner.heartbeat });
  if (owner.kind === "file") {
    if (issue.line !== null) builder.showLine(issue.line);
    return;
  }
  builder.go(issue.step);
  builder.setView("map");
}

const MARKS: Record<AccessGroup["mark"], LogoKey> = {
  github: "github",
  cloudflare: "cloudflare",
  server: "server",
};

export function AccessList({ groups }: { groups: readonly AccessGroup[] | null }) {
  if (groups === null) return <p className="empty small">Shown once the topology is valid.</p>;
  if (groups.length === 0)
    return <p className="empty small">None: nothing in it is read with a credential.</p>;
  return (
    <div className="access">
      {groups.map((group) => (
        <div className="agroup" key={group.id}>
          <h4>
            <Mark logo={MARKS[group.mark]} size="sm" />
            {group.title}
          </h4>
          <ul>
            {group.rows.map((row) => (
              <li key={row.name}>
                <span className="an">{row.name}</span>
                <span className="ad">{row.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** The Access tab: every permission the file needs, all read-only. */
export function AccessView() {
  const builder = useBuilder();
  const groups = builder.compiled === null ? null : accessFor(builder.compiled);
  return (
    <div className="accessview">
      <h2>Access this topology needs</h2>
      <p className="fhelp">All read-only. infrared never asks for write access.</p>
      <AccessList groups={groups} />
      <a className="tbtn" href="/docs/reference/permissions/">
        Every permission, in the docs
        <Icon name="chevron" />
      </a>
    </div>
  );
}

export function ReviewStep({ onHide }: { onHide?: (() => void) | undefined }) {
  const builder = useBuilder();
  const [copied, setCopied] = useState(false);
  const issues = builder.issues;
  const groups = builder.compiled === null ? null : accessFor(builder.compiled);
  const text = builder.text ?? "";
  return (
    <PanelFrame
      eyebrow={stepNumber("review")}
      title="Review"
      onHide={onHide}
      footer={
        <StepFooter
          step="review"
          primary={
            <button
              type="button"
              className="button button-primary button-sm"
              onClick={() => {
                download(text);
              }}
            >
              <Icon name="down" />
              {issues.length === 0 ? "Download topology.yml" : "Download anyway"}
            </button>
          }
        />
      }
    >
      {issues.length === 0 ? (
        <Note>
          <strong>Topology valid.</strong> It passes the same checks infrared makes before a deploy.
        </Note>
      ) : (
        <>
          <Note tone="todo">
            <strong>
              {issues.length === 1 ? "1 issue to fix" : `${String(issues.length)} issues to fix`}
            </strong>{" "}
            before infrared will deploy it.
          </Note>
          <ul className="fixlist">
            {issues.map((issue, index) => (
              <li key={index}>
                <div>
                  <span className="fw">{issue.where}</span>
                  <span className="fm">{issue.message}</span>
                </div>
                <div className="fa">
                  {issue.owner.kind === "file" ? null : (
                    <button
                      type="button"
                      className="button button-secondary button-sm"
                      onClick={() => {
                        fix(builder, issue);
                      }}
                    >
                      Fix in {STEPS.find((one) => one.id === issue.step)?.label}
                    </button>
                  )}
                  {issue.line === null ? null : (
                    <button
                      type="button"
                      className="tbtn"
                      onClick={() => {
                        builder.showLine(issue.line ?? 1);
                      }}
                    >
                      Line {issue.line}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <section className="sgroup">
        <h3>Access it needs</h3>
        <AccessList groups={groups} />
      </section>
      <section className="sgroup">
        <h3>Next</h3>
        <p className="fhelp">
          Put it in your install's repository as topology.yml, then run npx infrared build.
        </p>
        <div className="rowacts">
          <button
            type="button"
            className="button button-secondary button-sm"
            onClick={() => {
              void navigator.clipboard.writeText(text).then(() => {
                setCopied(true);
                window.setTimeout(() => {
                  setCopied(false);
                }, 2000);
              });
            }}
          >
            <Icon name={copied ? "check" : "copy"} />
            {copied ? "Copied" : "Copy YAML"}
          </button>
          <a className="tbtn" href="/docs/install/">
            Install guide
            <Icon name="chevron" />
          </a>
        </div>
      </section>
    </PanelFrame>
  );
}
