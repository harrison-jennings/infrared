import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { InstallError } from "./errors.ts";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  /** Show Wrangler's output (and let it prompt) instead of capturing it. */
  show?: boolean;
  /** Text to write to Wrangler's standard input, such as secrets, so they never touch a file. */
  input?: string;
}

/** Runs Wrangler with these arguments: quietly (output captured) or with its output shown. */
export type Wrangler = (args: string[], options?: RunOptions) => Promise<RunResult>;

/**
 * Finds Wrangler: the install's own if it has one, otherwise the version infrared depends on,
 * looking in each node_modules from the install (or the package) up to the filesystem root.
 * Throws with what to do when neither has it.
 */
export function findWrangler(root: string): string {
  for (const start of [root, dirname(fileURLToPath(import.meta.url))]) {
    let dir = resolve(start);
    for (;;) {
      const bin = join(dir, "node_modules/wrangler/bin/wrangler.js");
      if (existsSync(bin)) return bin;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  throw new InstallError("Wrangler isn't installed. Run npm install in the install's folder.");
}

export function wranglerIn(root: string): Wrangler {
  let bin: string | undefined;
  return (args, options = {}) =>
    new Promise((resolve, reject) => {
      bin ??= findWrangler(root);
      const child = spawn(process.execPath, [bin, ...args], {
        cwd: root,
        env: {
          ...process.env,
          WRANGLER_SEND_METRICS: process.env.WRANGLER_SEND_METRICS ?? "false",
        },
        stdio:
          options.show === true
            ? "inherit"
            : [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      });
      if (options.input !== undefined) child.stdin?.end(options.input);
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => {
        resolve({ code: code ?? 1, stdout, stderr });
      });
    });
}
