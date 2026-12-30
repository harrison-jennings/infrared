import type { ReactNode } from "react";
import type { ApiState } from "../api";

const ERROR_MESSAGES = {
  unauthorized: "Your session has expired. Reload the page to sign in again.",
  not_found: "Not found.",
  failed: "infrared could not load this data. It will retry automatically.",
} as const;

/**
 * Renders `children` with the loaded data. Shows a loading line until the first response, and an
 * error notice when a request fails, keeping the last good data visible below it.
 */
export function Loadable<T>({
  state,
  children,
}: {
  state: ApiState<T>;
  children: (data: T) => ReactNode;
}) {
  if (state.status === "loading") {
    return (
      <p className="muted" role="status">
        Loading…
      </p>
    );
  }
  return (
    <>
      {state.status === "error" ? (
        <p className="notice notice-error" role="alert">
          {ERROR_MESSAGES[state.error]}
        </p>
      ) : null}
      {state.data === undefined ? null : children(state.data)}
    </>
  );
}
