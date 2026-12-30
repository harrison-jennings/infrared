import { createContext, type ReactNode, useContext } from "react";
import type { SummaryResponse } from "../shared/api";
import { type ApiState, useApi } from "./api";

/** How often the shared summary refreshes while the tab is visible. */
export const SUMMARY_POLL_MS = 60_000;

type SummaryState = ApiState<SummaryResponse> & { reload: () => void };

const SummaryContext = createContext<SummaryState | undefined>(undefined);

export function SummaryProvider({ children }: { children: ReactNode }) {
  const summary = useApi<SummaryResponse>("/api/summary", { pollMs: SUMMARY_POLL_MS });
  return <SummaryContext value={summary}>{children}</SummaryContext>;
}

export function useSummary(): SummaryState {
  const summary = useContext(SummaryContext);
  if (summary === undefined) throw new Error("useSummary must be used inside SummaryProvider");
  return summary;
}
