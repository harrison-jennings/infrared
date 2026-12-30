import { optionalSetting } from "../github/app";

/** The connector's token, or an empty string until it's set. */
export function cloudflareToken(env: Env): string {
  return optionalSetting(env, "CLOUDFLARE_API_TOKEN");
}
