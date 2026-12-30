// The package's `infrared` command (cli/index.js once bundled).
import { main } from "./main.ts";

process.exitCode = await main(process.argv.slice(2));
