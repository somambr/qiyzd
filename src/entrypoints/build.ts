/** Build entrypoint: runs the config-driven pipeline and writes `dist/`. */

import { runCommand } from '../cli/commands.ts';

const result = runCommand(['build', ...process.argv.slice(2)]);
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exitCode = result.code;
