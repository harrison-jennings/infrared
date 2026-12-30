/** Step 1: the projects, each a frame on the map, named and tied to its GitHub repository. */
import { PanelFrame, StepFooter, stepNumber, useField, IssueList, looseIssues } from "./Frame.tsx";
import { projectsOf, text, type JsonObject } from "./draft.ts";
import { issuesFor } from "./issues.ts";
import { addProject, nameProject, removeProject, renameProject, setRepository } from "./ops.ts";
import { useBuilder } from "./store.tsx";
import { Disclosure, Icon, TextField } from "./ui.tsx";

/** A repository as owner/name, from whatever was pasted: an address, a clone URL, a path. */
export function tidyRepository(raw: string): string {
  return raw
    .trim()
    .replace(/^git@github\.com:/i, "")
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
}

function ProjectCard({
  project,
  index,
  open,
  onToggle,
  count,
}: {
  project: JsonObject;
  index: number;
  open: boolean;
  onToggle: () => void;
  count: number;
}) {
  const builder = useBuilder();
  const base = ["projects", index] as const;
  const name = useField([...base, "label"]);
  const repository = useField([...base, "repository"]);
  const id = useField([...base, "id"]);
  const icon = useField([...base, "icon"]);
  const own = issuesFor(builder.issues, { kind: "project", project: index });
  const loose = looseIssues(own, [
    [...base, "label"],
    [...base, "repository"],
    [...base, "id"],
    [...base, "icon"],
  ]).filter((one) => !one.missing || builder.revealed.has("projects"));
  const label = text(project.label);
  const repo = text(project.repository);
  const flagged = own.some((one) => !one.missing || builder.revealed.has("projects"));
  return (
    <article className="pcard" data-open={open || undefined}>
      <button type="button" className="pcard-head" aria-expanded={open} onClick={onToggle}>
        <span className="pinitial" aria-hidden="true">
          {(label !== "" ? label : (repo.split("/")[1] ?? "")).charAt(0).toUpperCase() || "?"}
        </span>
        <span className="pcard-text">
          <span className="pcard-name">{label || "New project"}</span>
          <span className="pcard-repo">
            {repo === "" ? "No repository yet" : `github.com/${repo}`}
          </span>
        </span>
        {flagged ? <span className="badge todo">{own.length}</span> : null}
        <Icon name="chevron" />
      </button>
      {open ? (
        <div className="pcard-body">
          <TextField
            label="Name"
            yamlKey="label"
            value={label}
            placeholder="Example site"
            maxLength={80}
            onChange={(value) => {
              builder.apply(nameProject(builder.data, index, value));
            }}
            help="The project's name on the map."
            {...name}
          />
          <TextField
            label="GitHub repository"
            yamlKey="repository"
            prefix="github.com/"
            value={repo}
            placeholder="owner/name"
            mono
            maxLength={140}
            onChange={(value) => {
              builder.apply(setRepository(builder.data, index, value));
            }}
            onCommit={(value) => {
              const tidy = tidyRepository(value);
              if (tidy !== repo) builder.apply(setRepository(builder.data, index, tidy));
            }}
            help="Owner and name, as in its address. Pasting the address works too."
            {...repository}
          />
          <IssueList issues={loose} />
          <Disclosure title="More options">
            <TextField
              label="ID in the file"
              yamlKey="id"
              value={text(project.id)}
              mono
              maxLength={48}
              onChange={(value) => {
                builder.apply(renameProject(builder.data, index, value));
              }}
              help="Set from the name. Monitors and heartbeats refer to it."
              {...id}
            />
            <TextField
              label="Icon"
              yamlKey="icon"
              optional
              value={text(project.icon)}
              placeholder="/icons/example-site.svg"
              mono
              onChange={(value) => {
                builder.set([...base, "icon"], value === "" ? undefined : value);
              }}
              help="A file in your install's icons folder, shown on the project's endpoints."
              {...icon}
            />
          </Disclosure>
          {count > 1 ? (
            <div className="cardfoot">
              <button
                type="button"
                className="tbtn danger"
                onClick={() => {
                  builder.apply(removeProject(builder.data, index));
                  builder.select(null);
                }}
              >
                <Icon name="trash" />
                Remove project
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function ProjectsStep({ onHide }: { onHide?: (() => void) | undefined }) {
  const builder = useBuilder();
  const projects = projectsOf(builder.data);
  const selected = builder.selection?.kind === "project" ? builder.selection.project : null;
  const open = selected ?? (projects.length === 1 ? 0 : null);
  return (
    <PanelFrame
      eyebrow={stepNumber("projects")}
      title="Projects"
      lead="Each project is a frame on the map, from its repository to the addresses people use."
      onHide={onHide}
      footer={<StepFooter step="projects" />}
    >
      <div className="pcards">
        {projects.map((project, index) => (
          <ProjectCard
            key={index}
            project={project}
            index={index}
            count={projects.length}
            open={open === index}
            onToggle={() => {
              builder.select(open === index ? null : { kind: "project", project: index });
            }}
          />
        ))}
      </div>
      <button
        type="button"
        className="addrow"
        onClick={() => {
          builder.apply(addProject(builder.data));
          builder.select({ kind: "project", project: projects.length });
        }}
      >
        <Icon name="plus" />
        Add another project
      </button>
      <IssueList
        issues={issuesFor(builder.issues, { kind: "projects" }).filter(
          (one) => builder.revealed.has("projects") || !one.missing,
        )}
      />
    </PanelFrame>
  );
}
