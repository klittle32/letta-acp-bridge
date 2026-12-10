import { cpSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

function messageWrapperSource(messageModuleUrl) {
  return `#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const skillPath = realpathSync(dirname(dirname(fileURLToPath(import.meta.url))));
process.env.LETTA_ACP_BRIDGE_SKILL_PATH = skillPath;
const args = process.argv.slice(2);

async function main() {
  // Windows package managers expose batch shims. Load the module directly so
  // message arguments can stay out of the shell.
  if (process.platform !== "win32") {
    const child = spawnSync("letta-acp-bridge", ["message", ...args], { stdio: "inherit" });
    if (!child.error) {
      if (child.signal) process.kill(process.pid, child.signal);
      else process.exitCode = child.status ?? 2;
      return;
    }
    if (child.error.code !== "ENOENT") throw child.error;
  }

  // Harnesses can invoke the wrapper with Node even when the CLI is off PATH.
  const { sendMessage } = await import(${JSON.stringify(messageModuleUrl)});
  const result = await sendMessage(args);
  if (result?.exitAfterMessage) process.exit(0);
}

try {
  await main();
} catch (error) {
  console.error(\`letta-acp-bridge: \${error.message}\`);
  process.exitCode = 2;
}
`;
}

export function bundledSkillPath() {
  const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const path = join(packageRoot, "skills", "communicating-with-letta");
  return existsSync(path) ? realpathSync(path) : path;
}

export function installSkill(argv, io = process) {
  let target;
  let force = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--target" && argv[i + 1]) target = argv[++i];
    else if (argv[i] === "--force") force = true;
    else throw new Error(`Unknown or incomplete option: ${argv[i]}`);
  }
  if (!target) throw new Error("--target is required");
  const destination = isAbsolute(target) ? target : resolve(process.cwd(), target);
  if (destination === parse(destination).root) {
    throw new Error("Refusing to install a skill at the filesystem root");
  }
  if (existsSync(destination)) {
    if (!force) throw new Error(`Skill target already exists: ${destination}`);
    rmSync(destination, { recursive: true, force: true });
  }
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(bundledSkillPath(), destination, { recursive: true, errorOnExist: true });
  const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const messageModuleUrl = pathToFileURL(join(packageRoot, "src", "message.mjs")).href;
  writeFileSync(
    join(destination, "scripts", "letta-message"),
    messageWrapperSource(messageModuleUrl),
    { mode: 0o755 },
  );
  io.stdout.write(`Installed communicating-with-letta skill to ${destination}\n`);
}
