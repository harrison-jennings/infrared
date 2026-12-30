import { Link } from "react-router";
import { useSummary } from "../summary";
import { RelativeTime } from "./Time";

/**
 * Persistent notices about infrared's own state: preview data, monitoring disabled, a scheduler
 * that has never run or has stopped, and cycles where every check failed the same way.
 */
export function Banners() {
  const summary = useSummary();
  const data = summary.data;
  if (data === undefined) return null;

  return (
    <div className="banners">
      {data.drill.active ? (
        <p className="banner banner-warning" role="status">
          <strong>Failure drill running.</strong>{" "}
          {data.drill.failing
            ? "Its target is failing, so an incident opens after two failed checks and alerts go to every recipient."
            : "Its target passes again. The drill ends itself once its incident recovers."}{" "}
          {data.drill.openIncidentId === null ? null : (
            <>
              <Link to={`/incidents/${data.drill.openIncidentId}`}>Open its incident</Link> ·{" "}
            </>
          )}
          <Link to="/system/alerts">Test zone</Link>
        </p>
      ) : null}
      {data.environment === "preview" ? (
        <p className="banner banner-info" role="status">
          <strong>Preview.</strong> This is a pull-request Preview with sample data. It never runs
          checks or sends email.
        </p>
      ) : null}
      {data.scheduler === "disabled" && data.environment !== "preview" ? (
        <p className="banner banner-warning" role="status">
          <strong>Monitoring is paused.</strong> No checks run and no alerts are sent until
          MONITORING_ENABLED is set to true.
        </p>
      ) : null}
      {data.scheduler === "never_run" ? (
        <p className="banner banner-warning" role="status">
          <strong>Waiting for the first cycle.</strong> No cycle has completed yet.
        </p>
      ) : null}
      {data.scheduler === "stale" && data.lastCycle !== null ? (
        <p className="banner banner-critical" role="alert">
          <strong>Monitoring has stalled.</strong> The last cycle completed{" "}
          <RelativeTime iso={data.lastCycle.completedAt} />. States below may be out of date.
        </p>
      ) : null}
      {data.lastCycle?.observerSuspect === true ? (
        <p className="banner banner-warning" role="status">
          <strong>Every monitor failed the same way in the last cycle.</strong> The problem may be
          infrared or the network it checks from, not your sites.
        </p>
      ) : null}
    </div>
  );
}
