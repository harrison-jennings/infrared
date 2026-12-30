import type { CertificateView } from "../../shared/api";
import { certificateExpiryText } from "../topology/delivery-words";
import { ReadLine } from "./DomainFacts";

const DAY_MS = 86_400_000;

/** Certificates are dated in UTC, so they're shown in UTC. */
const DATE = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Names shown before "and N more". */
const NAMES_SHOWN = 4;

/** How long a certificate that isn't overdue has left: "in 85 d". */
function leftText(certificate: NonNullable<CertificateView["certificate"]>, now: number): string {
  const days = Math.floor((Date.parse(certificate.notAfter) - now) / DAY_MS);
  return days <= 0 ? "today" : `in ${String(days)} d`;
}

/**
 * A host's certificate, as rows of a description list: when it expires, when it was issued, by
 * whom, the names it covers, and when it was read.
 */
export function CertificateFactRows({ view, now }: { view: CertificateView; now: number }) {
  const certificate = view.certificate;
  const names = certificate?.names ?? [];
  const more = names.length - NAMES_SHOWN;
  return (
    <>
      <dt>Expires</dt>
      {certificate === null ? (
        <dd>{view.found === false ? "None in the logs" : "Not read yet"}</dd>
      ) : (
        <dd
          data-tone={
            view.warning === null
              ? undefined
              : Date.parse(certificate.notAfter) <= now
                ? "outage"
                : "attention"
          }
        >
          {DATE.format(new Date(certificate.notAfter))} ·{" "}
          {view.warning === null
            ? leftText(certificate, now)
            : `${certificateExpiryText(view.warning, now).toLowerCase()} · not renewed`}
        </dd>
      )}
      {certificate === null ? null : (
        <>
          <dt>Issued</dt>
          <dd>{DATE.format(new Date(certificate.notBefore))}</dd>
          <dt>Issuer</dt>
          <dd title={certificate.issuerDn ?? undefined}>{certificate.issuer}</dd>
          <dt>Covers</dt>
          <dd>
            {names.slice(0, NAMES_SHOWN).map((name, index) => (
              <span key={name}>
                <span className="connector-host">{name}</span>
                {index < Math.min(names.length, NAMES_SHOWN) - 1 ? ", " : null}
              </span>
            ))}
            {more > 0 ? ` and ${String(more)} more` : null}
          </dd>
        </>
      )}
      <dt>Read</dt>
      <dd className="dom-reads">
        <ReadLine label="Certificate" source={view.read} now={now} />
      </dd>
    </>
  );
}
