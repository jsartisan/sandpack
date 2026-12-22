import { resolve } from "node:path";

const childProcess = require("node:child_process");

const isNode = (file) =>
  file === process.execPath || /^(.*\/)?node$/.test(file);

const execFileSync = (file, args = [], options = {}) => {
  if (!Array.isArray(args)) return execFileSync(file, [], args);
  const [script, ...scriptArgs] = args;
  if (!isNode(file) || !script || script.startsWith("-")) {
    throw new Error(
      `Can't run '${[file, ...args].join(" ")}' synchronously in the browser. Only 'node <script>' works. Use exec or spawn instead.`,
    );
  }
  const cwd = options.cwd ? String(options.cwd) : process.cwd();
  return globalThis.__sandpackRunScript(resolve(cwd, script), scriptArgs, {
    ...options,
    cwd,
    env: options.env ?? process.env,
  });
};

const execSync = (command, options) => {
  const [file, ...args] = command.trim().split(/\s+/);
  return execFileSync(file, args, options);
};

module.exports = { ...childProcess, execFileSync, execSync };
