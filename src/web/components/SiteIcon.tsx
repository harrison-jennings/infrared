import { useState } from "react";
import { publicPath } from "../public-path";

/** A project's site icon, or a globe when it has none or the file fails to load. */
export function SiteIcon({ icon }: { icon: string | null }) {
  const [failed, setFailed] = useState(false);
  const image = icon !== null && !failed;
  return (
    <span className={image ? "site-icon" : "site-icon site-globe"}>
      {image ? (
        <img
          src={publicPath(icon)}
          alt=""
          decoding="async"
          onError={() => {
            setFailed(true);
          }}
        />
      ) : (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18" />
        </svg>
      )}
    </span>
  );
}
