# Vercel

infrared reads Vercel deploys through its [GitHub App](github.md), from what Vercel reports to
GitHub. It needs no Vercel token. A Vercel delivery read this way shows:

- **Deploying** while Vercel builds, with the commit it's building.
- **The latest production deploy**: its commit, when it finished, and a link to it in Vercel.
- **Failed builds**, on any branch.
- **Previews**: each pull request's preview address, on the pull request and on the map.

## Set it up

1. **Set up the [GitHub connector](github.md)** and install the App on the repository Vercel builds
   from. The App needs **Commit statuses: Read** and the **Status** event.
2. **Connect the repository to Vercel** through Vercel's GitHub integration, as usual.
3. **Keep Vercel's `deployment_status` events on.** In Vercel, open the project's **Settings →
   Git** and check that **`deployment_status` Events** is on. With it off, infrared still shows
   deploys and failures, but not preview addresses.
4. **Read it in the topology** with a GitHub source on the Vercel delivery:

   ```yaml
   - id: shop-build
     kind: delivery
     label: Deploy main
     pipeline: vercel
     source: { connector: github }
   - id: shop-app
     kind: runtime
     label: shop
     platform: vercel
   ```

   The delivery's `deploys` edge to the runtime is where its previews show.

## Several Vercel projects in one repository

When more than one Vercel project builds from the same repository, each delivery names its
project, as in the project's address on vercel.com (`vercel.com/<team>/<project>`):

```yaml
source: { connector: github, project: shop-admin }
```

## What it reads

Only what Vercel's GitHub App (`vercel[bot]`) posts is read: a status or deployment named like
Vercel's from anyone else is skipped.

- **Commit statuses** named `Vercel`: pending while a deploy builds, then success or failure. Each
  links the deploy in Vercel's dashboard, which names the project. A deploy of the default branch is
  the delivery's deploy; a deploy of any other branch is a build.
- **GitHub deployments** Vercel records once a deploy ends, in the **Preview** environment: the
  preview's address.

The runtime's own version isn't read: Vercel doesn't report it to GitHub. A runtime can still
[be reported](../guides/reporting.md) by a deploy hook.

## When something's missing

- **No deploys at all:** check the App is installed on the repository and has **Commit statuses:
  Read**; the GitHub tile on the System page's Sources tab says if it lacks it.
- **Deploys but no preview addresses:** turn on Vercel's **`deployment_status` Events** (step 3).
  The next preview deploy shows its address.
- **A deploy on the wrong delivery:** with several Vercel projects in the repository, name each
  delivery's `project`.
