/** CLI entrypoint: thin wrapper over `src/cli.ts` runCli(). */

import { runCli } from '../cli.ts';

const result = runCli(process.argv.slice(2));
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exitCode = result.code;
