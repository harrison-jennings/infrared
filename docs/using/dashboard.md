# Getting around

The dashboard is infrared's private website, at the address you gave it when
[installing](../install.md). Cloudflare Access asks you to sign in before it shows anything.

## The pages

The navigation at the top has four pages:

- **[Control Room](control-room.md):** how everything is now, with open incidents and the map of
  your projects.
- **[Monitors](monitors.md):** every monitor, heartbeat and domain, with their history.
- **[Incidents](incidents.md):** open and recovered incidents, and maintenance windows. A count
  beside it shows how many are open.
- **[System](system.md):** infrared's own health: its cycles, connectors, alert email and usage.

Each project on the map has its own [project page](projects.md), and each monitor and incident has
its own page.

## The header

- **Next check** counts down to the next round of checks, which runs every minute. It's hidden
  while monitoring isn't running normally; a banner says why.
- **The theme button** switches between dark and light. The dashboard starts dark, and remembers
  your choice in this browser.

## Banners

A banner under the header says when infrared itself needs attention:

| Banner                                              | What it means                                                                                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Failure drill running                               | A [drill](../guides/running.md#failure-drill) is on. Its incident opens and alerts go out as if it were real.                                   |
| Preview                                             | A pull request's Preview, with sample data. It never runs checks or sends email.                                                                |
| Monitoring is paused                                | The [kill switch](../guides/running.md#monitoring-kill-switch) is off: no checks run and no alerts are sent.                                    |
| Waiting for the first cycle                         | No round of checks has finished yet, as on a new install.                                                                                       |
| Monitoring has stalled                              | The last round of checks finished too long ago, so what the pages show may be out of date. See [troubleshooting](../guides/troubleshooting.md). |
| Every monitor failed the same way in the last cycle | The fault is more likely infrared or the network it checks from than your sites.                                                                |

## Panels

A node on the map, a commit or a heartbeat opens a panel over the page. Each panel has its own
address, so you can bookmark it or send it to someone, and **Back** closes it, as do **Escape**
and the close button.

## Times

The dashboard shows times in your browser's time zone. Alert emails use the time zone in
[the topology](../guides/topology.md#alert-email-times).

## Keeping up to date

Pages update by themselves: the Control Room after each round of checks, and whenever a connector
stores something new, such as a build GitHub reported. There's nothing to refresh.

## Keyboard and small screens

- **/** jumps to the map's search.
- Charts take the arrow keys to step through their days or checks once they're focused.
- On narrow screens the map becomes a list of each project's path, and wide tables become lists.
