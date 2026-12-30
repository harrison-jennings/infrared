/**
 * The builder's form controls. Each field has its label, its help and its issue tied to it for
 * screen readers. A field shows a wrong value's issue at once, and a missing value only once it's
 * been left or its step checked, so nothing is flagged before it's been asked for.
 */
import { useId, useState, type ReactNode } from "react";
import { brandStyle, LOGOS, type LogoKey } from "../../../src/web/topology/logos.ts";
import { LogoSvg } from "../../../src/web/topology/parts.tsx";

export function Mark({ logo, size = "md" }: { logo: LogoKey; size?: "sm" | "md" }) {
  const mark = LOGOS[logo];
  return (
    <span className={`bm bm-${size}`} style={brandStyle(mark)} aria-hidden="true">
      <LogoSvg mark={mark} />
    </span>
  );
}

export function Icon({
  name,
}: {
  name:
    | "check"
    | "alert"
    | "close"
    | "plus"
    | "chevron"
    | "back"
    | "trash"
    | "file"
    | "paste"
    | "spark"
    | "copy"
    | "down";
}) {
  const paths: Record<typeof name, ReactNode> = {
    check: <path d="M4 8.5l2.6 2.6L12 5.6" />,
    alert: (
      <>
        <circle cx="8" cy="8" r="6.2" />
        <path d="M8 4.8v3.8M8 11.1v.1" />
      </>
    ),
    close: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
    plus: <path d="M8 3.5v9M3.5 8h9" />,
    chevron: <path d="M6 3.5L10.5 8 6 12.5" />,
    back: <path d="M10 3.5L5.5 8l4.5 4.5" />,
    trash: <path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M5 4.5l.6 8h4.8l.6-8" />,
    file: <path d="M4 1.8h5l3 3v9.4H4zM9 1.8v3h3" />,
    paste: <path d="M5.5 2.5h5v2h-5zM4 3.5H3v10.7h10V3.5h-1M5.5 8h5M5.5 10.5h3" />,
    spark: (
      <path d="M8 1.8v3M8 11.2v3M1.8 8h3M11.2 8h3M3.6 3.6l2 2M10.4 10.4l2 2M3.6 12.4l2-2M10.4 5.6l2-2" />
    ),
    copy: <path d="M5.5 5.5h7.5v7.5H5.5zM3 10.5V3h7.5" />,
    down: <path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10" />,
  };
  return (
    <svg className="bi" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {paths[name]}
    </svg>
  );
}

export interface FieldState {
  /** The value's issue, if it has one. */
  issue?: string | undefined;
  /** The issue is only that it's missing: shown once the field's been left or its step checked. */
  missing?: boolean;
  /** Its step has been checked, so a missing value shows. */
  revealed?: boolean;
}

interface FieldFrame extends FieldState {
  label: ReactNode;
  help?: ReactNode;
  /** The name topology.yml gives it, shown small for those who know the file. */
  yamlKey?: string;
  optional?: boolean;
}

/** The issue to show now, if any. */
function shown(state: FieldState, left: boolean): string | undefined {
  if (state.issue === undefined) return undefined;
  if (state.missing === true && !left && state.revealed !== true) return undefined;
  return state.issue;
}

function Label({ id, label, yamlKey, optional }: FieldFrame & { id: string }) {
  return (
    <div className="flabel">
      <label htmlFor={id}>
        {label}
        {optional === true && <span className="opt"> optional</span>}
      </label>
      {yamlKey === undefined ? null : (
        <code className="ykey" aria-hidden="true">
          {yamlKey}
        </code>
      )}
    </div>
  );
}

export function TextField({
  value,
  onChange,
  onCommit,
  placeholder,
  prefix,
  suffix,
  mono,
  maxLength,
  counter,
  autoFocus,
  inputMode,
  type = "text",
  align,
  suggestions,
  onEnter,
  ...frame
}: FieldFrame & {
  value: string;
  onChange: (value: string) => void;
  /** When the field is left or something is pasted: tidy the value, such as a pasted address. */
  onCommit?: (value: string) => void;
  placeholder?: string;
  /** Fixed text inside the box, before and after what's typed, such as github.com/ or .workers.dev. */
  prefix?: string;
  suffix?: string;
  mono?: boolean;
  maxLength?: number;
  /** Shows how many characters of exactly this many are in. */
  counter?: number;
  autoFocus?: boolean;
  inputMode?: "text" | "numeric" | "url" | "email";
  type?: "text" | "number" | "date";
  align?: "end";
  /** Values to offer as it's typed; any other value is still accepted. */
  suggestions?: readonly string[];
  /** Enter in the field, for a small form with one field to fill. */
  onEnter?: () => void;
}) {
  const id = useId();
  const [left, setLeft] = useState(false);
  const issue = shown(frame, left);
  const ok = issue === undefined && value !== "" && frame.issue === undefined;
  const describedBy = [
    frame.help === undefined ? null : `${id}-help`,
    issue === undefined ? null : `${id}-issue`,
  ]
    .filter((one) => one !== null)
    .join(" ");
  return (
    <div className="field" data-invalid={issue !== undefined || undefined}>
      <Label id={id} {...frame} />
      <div className={`fbox${mono === true ? " mono" : ""}`}>
        {prefix === undefined ? null : <span className="affix">{prefix}</span>}
        <input
          id={id}
          type={type}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          autoFocus={autoFocus}
          inputMode={inputMode}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          className={align === "end" ? "end" : undefined}
          list={suggestions === undefined ? undefined : `${id}-list`}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || onEnter === undefined) return;
            event.preventDefault();
            onEnter();
          }}
          aria-invalid={issue !== undefined}
          aria-describedby={describedBy === "" ? undefined : describedBy}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onPaste={(event) => {
            if (onCommit === undefined) return;
            const pasted = event.clipboardData.getData("text");
            const input = event.currentTarget;
            const start = input.selectionStart ?? value.length;
            const end = input.selectionEnd ?? value.length;
            event.preventDefault();
            onCommit(value.slice(0, start) + pasted + value.slice(end));
          }}
          onBlur={(event) => {
            setLeft(true);
            onCommit?.(event.target.value);
          }}
        />
        {suggestions === undefined ? null : (
          <datalist id={`${id}-list`}>
            {suggestions.map((one) => (
              <option key={one} value={one} />
            ))}
          </datalist>
        )}
        {suffix === undefined ? null : <span className="affix">{suffix}</span>}
        {counter === undefined ? null : (
          <span className="count" data-full={Array.from(value).length === counter || undefined}>
            {Array.from(value).length} / {counter}
          </span>
        )}
        {ok ? (
          <span className="fok" aria-hidden="true">
            <Icon name="check" />
          </span>
        ) : null}
      </div>
      {issue === undefined ? null : (
        <p className="fissue" id={`${id}-issue`}>
          <Icon name="alert" />
          {issue}
        </p>
      )}
      {frame.help === undefined ? null : (
        <p className="fhelp" id={`${id}-help`}>
          {frame.help}
        </p>
      )}
    </div>
  );
}

/** A number field: empty means "use the default". */
export function NumberField({
  value,
  onChange,
  min,
  max,
  placeholder,
  suffix,
  ...frame
}: FieldFrame & {
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  min?: number;
  max?: number;
  placeholder?: string;
  suffix?: string;
}) {
  const id = useId();
  const [left, setLeft] = useState(false);
  const issue = shown(frame, left);
  return (
    <div className="field" data-invalid={issue !== undefined || undefined}>
      <Label id={id} {...frame} />
      <div className="fbox narrow">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          value={value ?? ""}
          min={min}
          max={max}
          placeholder={placeholder}
          aria-invalid={issue !== undefined}
          aria-describedby={issue === undefined ? undefined : `${id}-issue`}
          onChange={(event) => {
            const raw = event.target.value;
            onChange(raw === "" ? undefined : Number(raw));
          }}
          onBlur={() => {
            setLeft(true);
          }}
        />
        {suffix === undefined ? null : <span className="affix">{suffix}</span>}
      </div>
      {issue === undefined ? null : (
        <p className="fissue" id={`${id}-issue`}>
          <Icon name="alert" />
          {issue}
        </p>
      )}
      {frame.help === undefined ? null : <p className="fhelp">{frame.help}</p>}
    </div>
  );
}

export function SelectField<T extends string>({
  value,
  onChange,
  options,
  placeholder,
  ...frame
}: FieldFrame & {
  value: T | "";
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  placeholder?: string;
}) {
  const id = useId();
  const issue = shown(frame, false);
  return (
    <div className="field" data-invalid={issue !== undefined || undefined}>
      <Label id={id} {...frame} />
      <div className="fbox select">
        <select
          id={id}
          value={value}
          aria-invalid={issue !== undefined}
          onChange={(event) => {
            onChange(event.target.value as T);
          }}
        >
          {value === "" || placeholder !== undefined ? (
            <option value="" disabled>
              {placeholder ?? "Choose…"}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      {issue === undefined ? null : (
        <p className="fissue">
          <Icon name="alert" />
          {issue}
        </p>
      )}
      {frame.help === undefined ? null : <p className="fhelp">{frame.help}</p>}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  help,
  yamlKey,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  help?: ReactNode;
  yamlKey?: string;
}) {
  const id = useId();
  return (
    <div className="toggle">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        className="switch"
        onClick={() => {
          onChange(!checked);
        }}
      >
        <span />
      </button>
      <label htmlFor={id}>
        <span className="tl">{label}</span>
        {help === undefined ? null : <span className="fhelp">{help}</span>}
      </label>
      {yamlKey === undefined ? null : (
        <code className="ykey" aria-hidden="true">
          {yamlKey}
        </code>
      )}
    </div>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  logo?: LogoKey;
  detail?: string;
}

/**
 * Large choices with logos, as radio buttons: how a delivery deploys, where a runtime runs. The
 * cards stay few; any others sit behind "More", a list that can be searched, so the cards keep their
 * size however many platforms there come to be.
 */
export function Choices<T extends string>({
  value,
  onChange,
  options,
  more = [],
  legend,
  issue,
  revealed,
  columns = 3,
}: {
  value: T | "";
  onChange: (value: T) => void;
  options: readonly Choice<T>[];
  more?: readonly Choice<T>[];
  legend: string;
  issue?: string | undefined;
  revealed?: boolean;
  columns?: 2 | 3;
}) {
  const name = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const chosen = more.find((option) => option.value === value);
  const shown = more.filter((option) =>
    `${option.label} ${option.detail ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <fieldset className="choices" data-columns={columns}>
      <legend className="flabel">{legend}</legend>
      <div className="cgrid">
        {options.map((option) => (
          <label
            key={option.value}
            className="choice"
            data-on={value === option.value || undefined}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => {
                onChange(option.value);
              }}
            />
            {option.logo === undefined ? null : <Mark logo={option.logo} />}
            <span className="ctext">
              <span className="cname">{option.label}</span>
              {option.detail === undefined ? null : (
                <span className="cdetail">{option.detail}</span>
              )}
            </span>
          </label>
        ))}
        {more.length === 0 ? null : (
          <button
            type="button"
            className="choice cmore"
            data-on={chosen !== undefined || undefined}
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => {
              setOpen((now) => !now);
              setQuery("");
            }}
          >
            {chosen?.logo === undefined ? (
              <span className="bm bm-md cmore-dots" aria-hidden="true">
                <Icon name="plus" />
              </span>
            ) : (
              <Mark logo={chosen.logo} />
            )}
            <span className="ctext">
              <span className="cname">{chosen?.label ?? "More"}</span>
              <span className="cdetail">
                {chosen === undefined ? `${String(more.length)} others` : "Change"}
              </span>
            </span>
          </button>
        )}
      </div>
      {open ? (
        <div className="cmenu" id={listId}>
          {more.length > 6 ? (
            <input
              className="cmenu-search"
              type="search"
              value={query}
              placeholder="Search"
              aria-label={`Search: ${legend}`}
              autoFocus
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          ) : null}
          <ul className="cmenu-list">
            {shown.map((option) => (
              <li key={option.value}>
                <button
                  type="button"
                  aria-pressed={value === option.value}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                >
                  {option.logo === undefined ? null : <Mark logo={option.logo} size="sm" />}
                  <span className="cname">{option.label}</span>
                  {option.detail === undefined ? null : (
                    <span className="cdetail">{option.detail}</span>
                  )}
                  {value === option.value ? <Icon name="check" /> : null}
                </button>
              </li>
            ))}
            {shown.length === 0 ? <li className="cmenu-none">No match.</li> : null}
          </ul>
        </div>
      ) : null}
      {issue !== undefined && revealed === true ? (
        <p className="fissue">
          <Icon name="alert" />
          {issue}
        </p>
      ) : null}
    </fieldset>
  );
}

/** A row of small choices: "Read by: GitHub App · A reporter · Nothing". */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  legend,
  help,
  yamlKey,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  legend: string;
  help?: ReactNode;
  yamlKey?: string;
}) {
  const name = useId();
  return (
    <fieldset className="segmented">
      <legend className="flabel">
        <span>{legend}</span>
        {yamlKey === undefined ? null : (
          <code className="ykey" aria-hidden="true">
            {yamlKey}
          </code>
        )}
      </legend>
      <div className="seg">
        {options.map((option) => (
          <label key={option.value} data-on={value === option.value || undefined}>
            <input
              type="radio"
              name={name}
              checked={value === option.value}
              onChange={() => {
                onChange(option.value);
              }}
            />
            {option.label}
          </label>
        ))}
      </div>
      {help === undefined ? null : <p className="fhelp">{help}</p>}
    </fieldset>
  );
}

/** A list of short values, such as workflow files or data centres: typed in, shown as tokens. */
export function TokenField({
  values,
  onChange,
  placeholder,
  check,
  suggestions = [],
  ...frame
}: FieldFrame & {
  values: readonly string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  /** A token's problem, if it has one, before it's added. */
  check?: (value: string) => string | null;
  suggestions?: readonly string[];
}) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const add = (raw: string) => {
    const value = raw.trim();
    if (value === "") return;
    const issue = check?.(value) ?? null;
    if (issue !== null) {
      setProblem(issue);
      return;
    }
    if (!values.includes(value)) onChange([...values, value]);
    setDraft("");
    setProblem(null);
  };
  const issue = problem ?? shown(frame, false);
  const listId = `${id}-list`;
  return (
    <div className="field" data-invalid={issue !== undefined || undefined}>
      <Label id={id} {...frame} />
      <div className="fbox tokens">
        {values.map((value) => (
          <span key={value} className="token">
            {value}
            <button
              type="button"
              aria-label={`Remove ${value}`}
              onClick={() => {
                onChange(values.filter((one) => one !== value));
              }}
            >
              <Icon name="close" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          placeholder={values.length === 0 ? placeholder : undefined}
          list={suggestions.length === 0 ? undefined : listId}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            setDraft(event.target.value);
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add(draft);
            } else if (event.key === "Backspace" && draft === "" && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => {
            add(draft);
          }}
        />
        {suggestions.length === 0 ? null : (
          <datalist id={listId}>
            {suggestions
              .filter((one) => !values.includes(one))
              .map((one) => (
                <option key={one} value={one} />
              ))}
          </datalist>
        )}
      </div>
      {issue === undefined ? null : (
        <p className="fissue">
          <Icon name="alert" />
          {issue}
        </p>
      )}
      {frame.help === undefined ? null : <p className="fhelp">{frame.help}</p>}
    </div>
  );
}

/** A section that opens: "More options" and the like. */
export function Disclosure({
  title,
  summary,
  children,
  open,
}: {
  title: string;
  summary?: string;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="disclosure" open={open}>
      <summary>
        <Icon name="chevron" />
        <span>{title}</span>
        {summary === undefined ? null : <span className="dsum">{summary}</span>}
      </summary>
      <div className="dbody">{children}</div>
    </details>
  );
}

/** A callout: issues a field can't show, or a note on what something needs. */
export function Note({
  tone = "info",
  children,
  action,
}: {
  tone?: "info" | "todo" | "bad";
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="note" data-tone={tone} role={tone === "info" ? undefined : "status"}>
      <Icon name={tone === "info" ? "spark" : "alert"} />
      <div className="ntext">{children}</div>
      {action === undefined ? null : <div className="nact">{action}</div>}
    </div>
  );
}
