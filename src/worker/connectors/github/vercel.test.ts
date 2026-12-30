import { describe, expect, it } from "vitest";
import {
  DEPLOY_ID,
  PREVIEW_SHA,
  SHOP_SHA,
  statusEvent,
  vercelDeployment,
  vercelDeploymentStatus,
  vercelStatus,
  vercelTopology,
} from "../../test/vercel";
import { githubTargets, type RepositoryTarget } from "./targets";
import {
  mapStatusCommit,
  mapVercelPreview,
  mapVercelStatus,
  statusBranch,
  vercelDelivery,
} from "./vercel";

const NOW = "2026-12-29T06:30:00.000Z";

function target(sources: { project?: string }[] = [{}]): RepositoryTarget {
  const found = githubTargets(vercelTopology(sources)).get("example-org/shop");
  if (found === undefined) throw new Error("no target");
  return found;
}

describe("mapVercelStatus", () => {
  it("reads a deploy of the default branch as the delivery's deploy, running then passed", () => {
    const running = mapVercelStatus(
      vercelStatus({ state: "pending" }),
      target(),
      SHOP_SHA,
      "main",
      "main",
      NOW,
    );
    expect(running).toEqual({
      connector: "github",
      sourceUpdatedAt: "2026-12-29T06:28:19.000Z",
      run: {
        id: `vercel:${DEPLOY_ID}`,
        node: "shop-build",
        kind: "deploy",
        name: "Vercel",
        number: null,
        state: "running",
        branch: "main",
        startedAt: "2026-12-29T06:28:19.000Z",
        endedAt: null,
        sha: SHOP_SHA,
        steps: [],
        failedStep: null,
        errors: [],
        url: `https://vercel.com/example-team/shop/${DEPLOY_ID}`,
        version: null,
      },
    });
    const passed = mapVercelStatus(vercelStatus(), target(), SHOP_SHA, "main", "main", NOW);
    expect(passed?.run).toMatchObject({
      id: `vercel:${DEPLOY_ID}`,
      state: "passed",
      startedAt: null,
      endedAt: "2026-12-29T06:28:23.000Z",
    });
  });

  it("reads another branch's deploy as a build, and a failed or cancelled one", () => {
    const build = mapVercelStatus(
      vercelStatus({ state: "failure" }),
      target(),
      PREVIEW_SHA,
      "content/preview-change",
      "main",
      NOW,
    );
    expect(build?.run).toMatchObject({ kind: "build", state: "failed", errors: [] });
    expect(
      mapVercelStatus(vercelStatus({ state: "error" }), target(), SHOP_SHA, "main", "main", NOW)
        ?.run.state,
    ).toBe("cancelled");
    expect(
      mapVercelStatus(
        vercelStatus({ description: "The Deployment has been skipped" }),
        target(),
        SHOP_SHA,
        "main",
        "main",
        NOW,
      )?.run.state,
    ).toBe("skipped");
  });

  it("takes a webhook's own commit over the caller's", () => {
    const write = mapVercelStatus(statusEvent(), target(), null, "main", "main", NOW);
    expect(write?.run.sha).toBe(SHOP_SHA);
  });

  it("ignores statuses that aren't Vercel's, and Vercel projects no delivery reads", () => {
    const shop = target();
    expect(
      mapVercelStatus(
        vercelStatus({ context: "ci/circleci" }),
        shop,
        SHOP_SHA,
        "main",
        "main",
        NOW,
      ),
    ).toBeNull();
    expect(
      mapVercelStatus(
        { ...vercelStatus(), target_url: "https://example.com/team/shop/abc12345" },
        shop,
        SHOP_SHA,
        "main",
        "main",
        NOW,
      ),
    ).toBeNull();
    const named = target([{ project: "shop" }]);
    expect(
      mapVercelStatus(vercelStatus({ project: "docs" }), named, SHOP_SHA, "main", "main", NOW),
    ).toBeNull();
  });

  it("reads only what Vercel's App posted, from the API's creator or the webhook's sender", () => {
    const shop = target();
    const posted = (raw: Record<string, unknown>) =>
      mapVercelStatus(raw, shop, SHOP_SHA, "main", "main", NOW);
    expect(posted(vercelStatus({ poster: "someone" }))).toBeNull();
    expect(posted(statusEvent({ poster: "someone" }))).toBeNull();
    expect(posted({ ...vercelStatus(), creator: undefined })).toBeNull();
    expect(posted(statusEvent())?.run.state).toBe("passed");
  });

  it("finds each of several projects' deliveries by the project its link names", () => {
    const both = target([{ project: "shop" }, { project: "shop-admin" }]);
    expect(
      mapVercelStatus(vercelStatus({ project: "shop-admin" }), both, SHOP_SHA, "main", "main", NOW)
        ?.run.node,
    ).toBe("shop-build-1");
    expect(vercelDelivery(both, "shop")?.delivery).toBe("shop-build");
  });
});

describe("statusBranch", () => {
  it("prefers the default branch among the branches a commit heads", () => {
    expect(statusBranch([{ name: "feature" }, { name: "main" }], "main")).toBe("main");
    expect(statusBranch([{ name: "feature" }], "main")).toBe("feature");
    expect(statusBranch([], "main")).toBeNull();
    expect(statusBranch("nonsense", "main")).toBeNull();
  });
});

describe("mapStatusCommit", () => {
  it("records the commit with its first line, or no message under minimal privacy", () => {
    const event = statusEvent();
    expect(mapStatusCommit(event.commit, "example-org/shop", "main", "full")).toEqual({
      repository: "example-org/shop",
      sha: SHOP_SHA,
      message: "Tidy the cart page",
      author: "Sam Example",
      committedAt: "2026-12-29T06:28:15.000Z",
      branch: "main",
    });
    expect(mapStatusCommit(event.commit, "example-org/shop", "main", "minimal")?.message).toBe("");
    expect(mapStatusCommit(event.commit, "example-org/shop", null, "full")).toBeNull();
  });
});

describe("mapVercelPreview", () => {
  it("records a successful preview's address on the runtime its delivery deploys", () => {
    expect(
      mapVercelPreview(
        vercelDeployment(),
        vercelDeploymentStatus(),
        target(),
        "content/preview-change",
      ),
    ).toEqual({
      repository: "example-org/shop",
      branch: "content/preview-change",
      node: "shop-app",
      url: "https://shop-34y76wac0-example-team.vercel.app/",
      sha: PREVIEW_SHA,
      origin: "deployment",
      at: "2026-12-29T06:28:28.000Z",
    });
  });

  it("skips production, failed and unknown-branch deployments, and other addresses", () => {
    const shop = target();
    const branch = "content/preview-change";
    expect(
      mapVercelPreview(
        vercelDeployment({ environment: "Production" }),
        vercelDeploymentStatus(),
        shop,
        branch,
      ),
    ).toBeNull();
    expect(
      mapVercelPreview(
        vercelDeployment(),
        vercelDeploymentStatus({ state: "failure" }),
        shop,
        branch,
      ),
    ).toBeNull();
    expect(mapVercelPreview(vercelDeployment(), vercelDeploymentStatus(), shop, null)).toBeNull();
    expect(
      mapVercelPreview(
        vercelDeployment(),
        vercelDeploymentStatus({ url: "https://preview.example.com/" }),
        shop,
        branch,
      ),
    ).toBeNull();
    expect(
      mapVercelPreview(
        vercelDeployment({ creator: "someone" }),
        vercelDeploymentStatus(),
        shop,
        branch,
      ),
    ).toBeNull();
  });

  it("finds the delivery by the project the environment names, with several", () => {
    const both = target([{ project: "shop" }, { project: "shop-admin" }]);
    expect(
      mapVercelPreview(
        vercelDeployment({ environment: "Preview – shop-admin" }),
        vercelDeploymentStatus(),
        both,
        "feature",
      )?.node,
    ).toBe("shop-app-1");
    expect(
      mapVercelPreview(vercelDeployment(), vercelDeploymentStatus(), both, "feature"),
    ).toBeNull();
  });
});
