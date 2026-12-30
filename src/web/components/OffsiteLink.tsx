import { type AnchorHTMLAttributes, Children, isValidElement, type ReactNode } from "react";
import { appConfig } from "../app-config";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "target" | "href"> & { href: string };

/** Whether a link's child only says it's a link: its arrow, or "(opens in a new tab)". */
function linkOnly(child: ReactNode): boolean {
  if (!isValidElement<{ className?: unknown }>(child)) return false;
  return child.type === "svg" || child.props.className === "visually-hidden";
}

/**
 * A link to another site, opened in a new tab. Where the build keeps visitors inside the app (the
 * demo, whose addresses are made up), it's the same text, not a link.
 */
export function OffsiteLink({ href, rel = "noreferrer", children, className, ...rest }: Props) {
  if (!appConfig().linksOut) {
    return (
      <span className={className} data-offsite="off">
        {Children.toArray(children).filter((child) => !linkOnly(child))}
      </span>
    );
  }
  return (
    <a href={href} target="_blank" rel={rel} className={className} {...rest}>
      {children}
    </a>
  );
}
