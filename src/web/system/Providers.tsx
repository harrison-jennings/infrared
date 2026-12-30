import type {
  CloudflareStatusView,
  ConnectorStatusView,
  ConnectorView,
  ProviderDependencyView,
  ProviderEventView,
  ProviderFeedView,
  SystemResponse,
} from "../../shared/api";
import type { ReactNode } from "react";
import { COMPONENT_STATE_WORDS, type ShownComponentState } from "../../shared/providers";
import { BrandMark } from "../components/BrandMark";
import { type IconTone, StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { PROVIDER_TONES } from "../topology/provider-words";
import { feedProblemText } from "./feeds";
import { OffsiteLink } from "../components/OffsiteLink";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

function ProviderState({ state }: { state: ShownComponentState }) {
  const tone = PROVIDER_TONES[state];
  return (
    <span className="state-word" data-tone={tone}>
      <StateIcon tone={tone} />
      {COMPONENT_STATE_WORDS[state]}
    </span>
  );
}

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <OffsiteLink href={href}>
      {children}
      <span className="visually-hidden"> (opens in a new tab)</span>
    </OffsiteLink>
  );
}

/** One provider event, from the provider's own words: what, since or until when, and a link. */
function EventLine({ event, worst }: { event: ProviderEventView; worst: ShownComponentState }) {
  const when =
    event.kind === "maintenance" && event.scheduledUntil !== null
      ? `until ${CLOCK.format(new Date(event.scheduledUntil))}`
      : `since ${CLOCK.format(new Date(event.startedAt))}`;
  const tone = event.kind === "maintenance" ? "maintenance" : PROVIDER_TONES[worst];
  return (
    <li className="provider-event" data-tone={tone}>
      <StateIcon tone={tone} />
      <span>
        {event.components.length > 0 ? `${LIST.format(event.components)}: ` : null}
        {event.title} · {when}
        {event.url === null ? null : (
          <>
            {" · "}
            <ExternalLink href={event.url}>details</ExternalLink>
          </>
        )}
      </span>
    </li>
  );
}

function DependencyRow({ dependency }: { dependency: ProviderDependencyView }) {
  return (
    <li className="provider-row">
      <BrandMark logo={dependency.mark} />
      <div className="provider-text">
        <span className="provider-name">{dependency.name}</span>
        <span className="provider-detail">
          {LIST.format(dependency.components.map((component) => component.name))}:{" "}
          {dependency.usedFor}
        </span>
        {dependency.events.length > 0 ? (
          <ul className="provider-events">
            {dependency.events.map((event) => (
              <EventLine
                key={`${event.kind}-${event.startedAt}-${event.title}`}
                event={event}
                worst={dependency.state}
              />
            ))}
          </ul>
        ) : null}
      </div>
      <ProviderState state={dependency.state} />
    </li>
  );
}

/** The System page's Providers card: what infrared itself runs on. */
export function Providers({ providers }: { providers: SystemResponse["providers"] }) {
  return (
    <section className="card" aria-labelledby="providers-heading">
      <div className="card-head">
        <h2 id="providers-heading">Providers</h2>
        <span className="card-note">What infrared itself runs on</span>
      </div>
      <ul className="provider-list">
        {providers.dependencies.map((dependency) => (
          <DependencyRow key={dependency.provider} dependency={dependency} />
        ))}
      </ul>
    </section>
  );
}

export function FeedRow({ feed, now }: { feed: ProviderFeedView; now: number }) {
  const problem = feedProblemText(feed, now);
  return (
    <li className="feed-row">
      <span className="feed-text">
        <span className="provider-name">{feed.name}</span>
        <span className="feed-host">{feed.host}</span>
      </span>
      {feed.fresh && feed.lastReadAt !== null ? (
        <span className="state-word" data-tone="operational">
          <StateIcon tone="operational" />
          <RelativeTime iso={feed.lastReadAt} />
        </span>
      ) : (
        <ProviderState state="unknown" />
      )}
      {problem === null ? null : <span className="feed-problem">{problem}</span>}
    </li>
  );
}

/** One line of a connector's status: a name, a state with its icon, and a problem beneath. */
function StatusRow({
  name,
  tone,
  children,
  problem = null,
}: {
  name: string;
  tone: IconTone;
  children: ReactNode;
  problem?: string | null;
}) {
  return (
    <li className="feed-row">
      <span className="feed-text">
        <span className="provider-name">{name}</span>
      </span>
      <span className="state-word" data-tone={tone}>
        <StateIcon tone={tone} />
        {children}
      </span>
      {problem === null ? null : <span className="feed-problem">{problem}</span>}
    </li>
  );
}

/**
 * What a connector reads, as a compact grid under a heading ("Repositories · 5 read"): a tick
 * and a name for each one read. One whose last read failed gets its own row beneath, with why.
 */
export function ItemGrid({
  label,
  items,
  read,
}: {
  label: string;
  items: readonly { name: string; problem: string | null }[];
  /** Whether the connector has read at all yet. */
  read: boolean;
}) {
  if (items.length === 0) return null;
  const healthy = items.filter((item) => item.problem === null);
  const failing = items.filter((item) => item.problem !== null);
  return (
    <div className="connector-items">
      <span className="connector-items-head">
        {label} · {read ? `${String(healthy.length)} read` : "not read yet"}
      </span>
      {healthy.length === 0 ? null : (
        <ul className="connector-grid" aria-label={label}>
          {healthy.map((item) => (
            <li key={item.name} data-tone={read ? "operational" : "none"}>
              <StateIcon tone={read ? "operational" : "none"} />
              <span className="connector-item-name">{item.name}</span>
              <span className="visually-hidden">{read ? ", read" : ", not read yet"}</span>
            </li>
          ))}
        </ul>
      )}
      {failing.length === 0 ? null : (
        <ul className="feed-list">
          {failing.map((item) => (
            <StatusRow key={item.name} name={item.name} tone="attention" problem={item.problem}>
              Not read
            </StatusRow>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A credentialed connector's status: its App, each repository it reads and its webhook. A
 * problem that stops the connector (a credential guard finding) stands on the App's line.
 */
export function ConnectorStatus({ status }: { status: ConnectorStatusView }) {
  const lastRead = status.lastReadAt;
  const reading = status.app === "on" && status.problem === null;
  return (
    <>
      <ul className="feed-list">
        {status.app === "off" ? (
          <StatusRow name="GitHub App" tone="none">
            Not set up
          </StatusRow>
        ) : status.problem !== null ? (
          <StatusRow name="GitHub App" tone="outage" problem={status.problem}>
            Stopped
          </StatusRow>
        ) : (
          <StatusRow name="GitHub App" tone={lastRead === null ? "none" : "operational"}>
            {lastRead === null ? "Not read yet" : <RelativeTime iso={lastRead} />}
          </StatusRow>
        )}
      </ul>
      {reading ? (
        <ItemGrid
          label="Repositories"
          items={status.repositories.map((repository) => ({
            name: repository.repository,
            problem: repository.problem,
          }))}
          read={lastRead !== null}
        />
      ) : null}
      <ul className="feed-list">
        <StatusRow
          name="Webhook"
          tone={status.webhook === "on" && status.lastWebhookAt !== null ? "operational" : "none"}
        >
          {status.webhook === "off" ? (
            "Not set up"
          ) : status.lastWebhookAt === null ? (
            "None yet"
          ) : (
            <RelativeTime iso={status.lastWebhookAt} />
          )}
        </StatusRow>
      </ul>
    </>
  );
}

/**
 * The Cloudflare connector's status: its token, each Worker it reads, and the credential guard's
 * last check that the token can't read Worker code. A problem that stops the connector stands on
 * the token's line.
 */
export function CloudflareStatus({ status }: { status: CloudflareStatusView }) {
  const lastRead = status.lastReadAt;
  const reading = status.token === "on" && status.problem === null;
  return (
    <>
      <ul className="feed-list">
        {status.token === "off" ? (
          <StatusRow name="Account token" tone="none">
            Not set up
          </StatusRow>
        ) : status.problem !== null ? (
          <StatusRow name="Account token" tone="outage" problem={status.problem}>
            Stopped
          </StatusRow>
        ) : (
          <StatusRow name="Account token" tone={lastRead === null ? "none" : "operational"}>
            {lastRead === null ? "Not read yet" : <RelativeTime iso={lastRead} />}
          </StatusRow>
        )}
      </ul>
      {reading ? (
        <>
          <ItemGrid
            label="Workers"
            items={status.workers.map((worker) => ({
              name: worker.worker,
              problem: worker.problem,
            }))}
            read={lastRead !== null}
          />
          <ul className="feed-list">
            <StatusRow
              name="Credential guard"
              tone={status.guardCheckedAt === null ? "none" : "operational"}
            >
              {status.guardCheckedAt === null ? (
                "Not checked yet"
              ) : (
                <>
                  Can’t read Worker code · checked <RelativeTime iso={status.guardCheckedAt} />
                </>
              )}
            </StatusRow>
          </ul>
        </>
      ) : null}
    </>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function ConnectorFacts({ connector }: { connector: ConnectorView }) {
  return (
    <dl className="connector-facts">
      {connector.credential === null ? null : (
        <>
          <dt>Permissions</dt>
          <dd>
            {LIST.format(
              connector.permissions.map(
                (permission) => `${permission.name} · ${permission.access}`,
              ),
            )}
          </dd>
        </>
      )}
      <dt>Connects to</dt>
      <dd className="connector-hosts">
        {connector.hosts.map((host, index) => (
          <span key={host}>
            <span className="connector-host">{host}</span>
            {index < connector.hosts.length - 1 ? ", " : null}
          </span>
        ))}
      </dd>
      <dt>Keeps</dt>
      <dd>
        {sentence(LIST.format(connector.stores))} · {String(connector.retentionDays)} days
      </dd>
    </dl>
  );
}
