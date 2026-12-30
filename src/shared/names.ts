/** The four scheduled Workflows, named after the Worker so installs in one account don't clash. */
export function workflowNames(name: string) {
  return {
    monitorCycle: `${name}-monitor-cycle`,
    providerStatus: `${name}-provider-status`,
    githubReconcile: `${name}-github-reconcile`,
    cloudflareRead: `${name}-cloudflare-read`,
  };
}

/** The status page's Worker, named after the dashboard's. */
export function statusWorkerName(name: string): string {
  return `${name}-status`;
}
