/**
 * A reporter's key, read by its secret's name (`REPORT_KEY_<ID>`, or `_PREVIOUS` while rotating):
 * only secrets named that way, and "" when it isn't set.
 */
export function reportKey(env: Env, name: string): string {
  if (!/^REPORT_KEY_[A-Z0-9_]+$/.test(name)) return "";
  const value: unknown = (env as unknown as Record<string, unknown>)[name];
  return typeof value === "string" ? value : "";
}
