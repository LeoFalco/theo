import { dirname } from 'node:path'

const NAMES = [...new Bun.Glob('*/index.js').scanSync(import.meta.dir)].map((path) => dirname(path)).sort()

/**
 * Registers the commands on the program. A command lives in the folder of its name, so when the
 * first argument is one of them only that folder is loaded: importing every command costs several
 * hundred milliseconds. Anything else (`--help`, a typo) loads all of them.
 *
 * @param {Object} param
 * @param {import('commander').Command} param.program
 * @param {string} [param.requested] - first cli argument
 */
export async function installCommands ({ program, requested }) {
  const names = requested && NAMES.includes(requested) ? [requested] : NAMES
  const commands = await Promise.all(names.map((name) => import(`./${name}/index.js`)))

  for (const command of commands) command.install({ program })
}
