import type { StatsBucket } from "../../shared/api";
import { StateIcon } from "../components/StateIcon";
import { failureText, sliceSummary, sliceWhen } from "./format";
import { Ms } from "./Ms";
import { durationText } from "../incidents/format";

/** The tooltip for one slice of a check strip or chart. */
export function SliceTip({
  bucket,
  showMedian = true,
}: {
  bucket: StatsBucket;
  showMedian?: boolean;
}) {
  // The checks' own result, whether or not the slice was in maintenance.
  const iconTone =
    bucket.checks === 0
      ? "none"
      : bucket.failures === 0
        ? "operational"
        : bucket.failures * 2 >= bucket.checks
          ? "outage"
          : "suspect";
  return (
    <>
      {bucket.maintenanceMinutes > 0 ? (
        <span className="tooltip-line" data-tone="maintenance">
          <StateIcon tone="maintenance" />
          In maintenance
          <span className="tooltip-value">{durationText(bucket.maintenanceMinutes)}</span>
        </span>
      ) : null}
      <span className="tooltip-line" data-tone={iconTone}>
        <StateIcon tone={iconTone} />
        {sliceSummary(bucket)}
        {bucket.failures > 0 ? (
          <span className="tooltip-value">{failureText(bucket.lastFailure)}</span>
        ) : showMedian && bucket.medianMs !== null ? (
          <span className="tooltip-value">
            <Ms value={bucket.medianMs} approximate={bucket.minutes > 1} />
            {bucket.minutes === 1 ? "" : " median"}
          </span>
        ) : null}
      </span>
      <span className="tooltip-meta">{sliceWhen(bucket)}</span>
    </>
  );
}
