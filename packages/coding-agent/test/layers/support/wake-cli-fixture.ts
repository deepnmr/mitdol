// Exercise the CLI transport in a different process from its receiving session.
import { runWake } from "../../../src/layers/wake.ts";

process.exitCode = await runWake(process.argv.slice(2));
