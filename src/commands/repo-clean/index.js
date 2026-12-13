// @ts-check

import chalk from 'chalk'
import inquirer from 'inquirer'
import { $ } from '../../core/exec.js'
import { error, info, warn } from '../../core/patch-console-log.js'
import { findCurrentWorkTree, listWorkTrees } from '../../core/worktrees.js'
import { assertCleanWorkingTree, currentBranch, isSharedBranch, listRemoteBranches, pushRefs, refExists, resolveDefaultBranch, summarizeGitError, userEmail } from '../../core/git.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'

const { bold, cyan, dim, green, red, yellow } = chalk

const GIT_CONCURRENCY = 8

/** @typedef {Awaited<ReturnType<typeof listWorkTrees>>[number]} WorkTree */
/** @typedef {ReturnType<typeof resolvePushMode>} PushMode */
/** @typedef {{ name: string, commits: number, push: PushMode }} RebaseItem */
/** @typedef {{ rebase: RebaseItem[], delete: string[], worktrees: WorkTree[] }} Plan */

/** Devolvido por countUnmergedCommits quando a branch não tem nenhum commit fora da base: não é mergeada nem rebaseada. */
export const NO_OWN_COMMITS = -1

class RepoCleanCommand {
  /**
   *
   * @param {Object} param
   * @param {import('commander').Command} param.program
   * @returns
   * */
  install ({ program }) {
    program
      .command('repo')
      .description('repo commands')
      .command('clean')
      .description('clean repo branches')
      .option('-b, --base-branch <branch>', 'specify the base branch')
      .option('-y, --yes', 'skip the confirmation prompt')
      .action(this.action.bind(this))
  }

  /** @param {{ baseBranch?: string, yes?: boolean }} options */
  async action (options) {
    await assertCleanWorkingTree()

    const currentBranchName = await currentBranch()
    await $('git fetch --all --prune')

    // A branch default do remote é a de produção: serve de referência, mas nunca é
    // rebaseada nem deletada. Quando existe `develop`, é ela que agrega o time.
    const defaultBranch = await resolveDefaultBranch()
    const baseBranch = options.baseBranch || (await refExists('refs/remotes/origin/develop') ? 'develop' : defaultBranch)

    const isProtected = (/** @type {string} */ branch) => branch === baseBranch || isSharedBranch(branch, defaultBranch)
    const me = await userEmail()

    const workTrees = await listWorkTrees()
    const workTreeBranches = new Set(workTrees.map((w) => w.branch).filter(Boolean))
    const baseWorkTree = workTrees.find((w) => w.branch === baseBranch)
    const currentWorkTree = await findCurrentWorkTree(workTrees)
    const runningFromWorkTree = Boolean(currentWorkTree && !currentWorkTree.isMain)

    await updateDefaultBranch({ defaultBranch, baseBranch, currentBranchName, workTreeBranches })

    const baseUpdate = await updateBaseBranch({ baseBranch, baseWorkTree, currentBranchName })
    if (!baseUpdate.success) {
      error(`Não foi possível atualizar ${baseBranch}: ${baseUpdate.stderr || 'conflito no pull --rebase'}. Resolva antes de rodar repo clean.`)
      process.exitCode = 1
      return
    }

    const candidates = await listLocalBranches()
      .then((branches) => branches.filter((branch) => !isProtected(branch.name)))
      // Branches presas em outra worktree não podem ser checked out aqui. A worktree
      // atual é a exceção: sua branch é rebaseada como qualquer outra.
      .then((branches) => branches.filter((branch) => !workTreeBranches.has(branch.name) || branch.name === currentBranchName))

    const baseFirstParents = await listFirstParents(baseBranch)
    const unmergedCounts = await mapWithConcurrency(candidates, GIT_CONCURRENCY, (branch) => countUnmergedCommits(branch.name, baseBranch, baseFirstParents))

    /** @type {Plan} */
    const plan = { rebase: [], delete: [], worktrees: currentWorkTree ? workTrees.filter((w) => !w.isMain && w !== currentWorkTree) : [] }
    if (!currentWorkTree) warn('Não foi possível identificar a worktree atual — nenhuma worktree será removida')
    for (const [index, branch] of candidates.entries()) {
      if (branch.behind) {
        // O force-push apagaria os commits que só existem no remote.
        warn(`${branch.name}: está atrás de origin/${branch.name} — branch mantida como estava`)
        continue
      }
      const commits = unmergedCounts[index]
      if (commits === null) {
        warn(`${branch.name}: não foi possível comparar com ${baseBranch} — branch mantida como estava`)
        continue
      }
      // Sem commit próprio, só o upstream `gone` separa uma branch mergeada por fast-forward de uma recém-criada.
      if (commits === NO_OWN_COMMITS && !branch.gone) {
        info(`${branch.name}: nenhum commit fora de ${baseBranch} — branch mantida como estava`)
        continue
      }
      if (commits === 0 || commits === NO_OWN_COMMITS) {
        plan.delete.push(branch.name)
        continue
      }
      plan.rebase.push({ name: branch.name, commits, push: resolvePushMode(branch, me) })
    }

    if (plan.rebase.length === 0 && plan.delete.length === 0 && plan.worktrees.length === 0) {
      info(`Nenhuma branch local para rebasear ou deletar em relação a ${baseBranch}`)
    } else {
      printPlan({ plan, baseBranch, defaultBranch })
      if (!options.yes && !await confirmPlan()) {
        info('Cancelado — nada foi alterado.')
        return
      }
    }

    const conflicted = []
    /** @type {RebaseItem[]} */
    const toPush = []
    for (const item of plan.rebase) {
      const checkout = await $(`git checkout ${item.name}`, { reject: false, returnProperty: 'all' })
      if (!checkout.success) {
        warn(`PULADA ${item.name}: não foi possível fazer checkout — branch mantida como estava`)
        conflicted.push(item.name)
        continue
      }

      const rebase = await $(`git rebase ${baseBranch}`, { reject: false, returnProperty: 'all' })
      if (!rebase.success) {
        await $('git rebase --abort', { reject: false, returnProperty: 'all' })
        warn(`PULADA ${item.name}: conflito no rebase sobre ${baseBranch} — rebase abortado, branch mantida como estava`)
        conflicted.push(item.name)
        continue
      }

      if (item.push === 'skip') {
        info(`${item.name}: rebaseada em ${baseBranch}; push pulado porque a branch remota foi deletada`)
        continue
      }
      if (item.push === 'foreign') {
        info(`${item.name}: rebaseada em ${baseBranch}; push pulado porque o último commit é de outra pessoa`)
        continue
      }

      toPush.push(item)
    }

    // Lease: entre o fetch e a confirmação alguém pode ter feito push, e esse trabalho não pode ser sobrescrito.
    if (toPush.length > 0) {
      const rejected = await pushRefs(['--force-with-lease', ...toPush.map((item) => item.name)])
      for (const item of toPush) {
        if (rejected.has(item.name)) {
          warn(`${item.name}: rebaseada em ${baseBranch}, mas o push falhou: ${rejected.get(item.name)}`)
        } else {
          info(`${item.name}: rebaseada em ${baseBranch} e ${item.push === 'create' ? 'branch remota criada' : 'force-push feito'}`)
        }
      }
    }

    if (!runningFromWorkTree) {
      await $(`git checkout ${baseBranch}`)
    }

    for (const workTree of plan.worktrees) {
      info(`Removendo worktree ${workTree.path}${workTree.branch ? ` (${workTree.branch})` : ''}`)
      const removed = await $(['git', 'worktree', 'remove', workTree.path], { reject: false, returnProperty: 'all' })
      if (!removed.success) {
        // Uma worktree suja não pode interromper a limpeza: ela e sua branch ficam como estão.
        warn(`Não foi possível remover a worktree ${workTree.path}: ${summarizeGitError(removed.stderr)}`)
        continue
      }
      if (!workTree.branch) continue
      workTreeBranches.delete(workTree.branch)
      if (isProtected(workTree.branch)) continue
      const commits = await countUnmergedCommits(workTree.branch, baseBranch, baseFirstParents)
      if (commits === 0) {
        plan.delete.push(workTree.branch)
      } else if (commits !== NO_OWN_COMMITS) {
        warn(`${workTree.branch}: estava presa em uma worktree e não foi rebaseada — rode repo clean de novo`)
      }
    }

    if (plan.delete.length === 0) {
      info('Nenhuma branch local para deletar')
    } else {
      for (const branch of plan.delete) {
        info(`Deletando branch local ${branch}`)
        const deleted = await $(`git branch -D ${branch}`, { reject: false, returnProperty: 'all' })
        if (!deleted.success) warn(`Não foi possível deletar ${branch}: ${deleted.stderr}`)
      }
    }

    if (!plan.delete.includes(currentBranchName)) {
      await $(`git checkout ${currentBranchName}`, { reject: false, returnProperty: 'all' })
    }

    if (conflicted.length > 0) {
      warn(`Branches puladas por conflito ou checkout falho (resolva na mão): ${conflicted.join(', ')}`)
    }

    // `git branch -r --merged` não enxerga squash merge: o commit da branch nunca entra na base.
    const remoteCandidates = [...(await listRemoteBranches()).keys()].filter((branch) => !isProtected(branch))
    const remoteFirstParents = await listFirstParents(`origin/${baseBranch}`)
    const remoteUnmergedCounts = await mapWithConcurrency(remoteCandidates, GIT_CONCURRENCY, (branch) => countUnmergedCommits(`origin/${branch}`, `origin/${baseBranch}`, remoteFirstParents))
    const mergedOnRemoteBranches = remoteCandidates.filter((_, index) => remoteUnmergedCounts[index] === 0)

    if (mergedOnRemoteBranches.length === 0) {
      info('Nenhuma branch remota para deletar')
      return
    }

    const { remoteBranchesToDelete } = await inquirer.prompt([{
      type: 'checkbox',
      name: 'remoteBranchesToDelete',
      message: 'Selecione as branches remotas para deletar (as suas vêm primeiro)',
      choices: await buildRemoteBranchChoices(mergedOnRemoteBranches, me)
    }])

    const rejected = remoteBranchesToDelete.length > 0 ? await pushRefs(['--delete', ...remoteBranchesToDelete]) : new Map()
    const notDeleted = []
    for (const branch of remoteBranchesToDelete) {
      if (!rejected.has(branch)) {
        info(`Branch remota ${branch} deletada`)
        continue
      }
      notDeleted.push(branch)
      warn(`Não foi possível deletar ${branch}: ${rejected.get(branch)}`)
    }

    if (notDeleted.length > 0) {
      warn(`Branches remotas não deletadas: ${notDeleted.join(', ')}`)
      info('No Azure DevOps deletar branch exige a permissão \'Force Push\', concedida só a quem criou a branch. Peça a quem abriu o PR para deletar.')
    }
  }
}

/**
 * Mostra o autor de cada branch remota e coloca as suas primeiro: no Azure DevOps só dá
 * para deletar branch que você criou, então escolher às cegas resulta em erro de permissão.
 * @param {string[]} branches
 * @param {string} me
 */
async function buildRemoteBranchChoices (branches, me) {
  const authors = await listRemoteBranches('authoremail:trim')

  const entries = branches.map((branch) => {
    const author = authors.get(branch) || ''
    return { branch, author, mine: Boolean(me) && author === me }
  })

  entries.sort((a, b) => Number(b.mine) - Number(a.mine) || a.branch.localeCompare(b.branch))

  return entries.map((entry) => ({
    value: entry.branch,
    name: entry.mine ? entry.branch : `${entry.branch} ${dim(`(${entry.author})`)}`
  }))
}

/**
 * Deixa a base em dia antes de calcular o plano: é ela que decide o que já foi mergeado e é
 * sobre ela que todo mundo é rebaseado. Usa `--rebase` para nunca deixar um merge commit na base.
 * Se der conflito, aborta o rebase para não deixar a base em estado intermediário.
 * @param {{ baseBranch: string, baseWorkTree: WorkTree | undefined, currentBranchName: string }} params
 * @returns {Promise<{ success: boolean, stderr?: string }>}
 */
async function updateBaseBranch ({ baseBranch, baseWorkTree, currentBranchName }) {
  // Caminho rápido: fast-forward a partir do fetch já feito — sem rede e sem checkout.
  // Só falha quando a base tem commits locais, e aí cai no rebase abaixo.
  if (!baseWorkTree && currentBranchName !== baseBranch) {
    const ff = await $(['git', 'fetch', '.', `origin/${baseBranch}:${baseBranch}`], { reject: false, returnProperty: 'all' })
    if (ff.success) return ff
  }

  const cwd = baseWorkTree ? baseWorkTree.path : undefined

  if (!baseWorkTree) {
    const checkout = await $(`git checkout ${baseBranch}`, { reject: false, returnProperty: 'all' })
    if (!checkout.success) return { success: false, stderr: checkout.stderr }
  }

  // O `git fetch` do início já trouxe origin/<base>; `--fork-point` mantém o comportamento do `pull --rebase`.
  const pull = await $(`git rebase --fork-point origin/${baseBranch}`, { cwd, reject: false, returnProperty: 'all' })
  if (!pull.success) {
    await $('git rebase --abort', { cwd, reject: false, returnProperty: 'all' })
  }

  if (!baseWorkTree) {
    await $(`git checkout ${currentBranchName}`, { reject: false, returnProperty: 'all' })
  }

  return pull
}

/**
 * Uma branch cujo upstream sumiu (`gone`) foi deletada no remote de propósito — recriá-la
 * ressuscitaria uma branch já mergeada, então o push é pulado.
 * Se o último commit é de outra pessoa, o force-push é dela (como no `theo rebase -p`): só rebaseia local.
 * @param {{ name: string, gone: boolean, remoteExists: boolean, author: string }} branch
 * @param {string} me - user.email
 * @returns {'skip' | 'foreign' | 'create' | 'update'}
 */
function resolvePushMode (branch, me) {
  if (branch.gone) return 'skip'
  // Sem user.email não dá para saber de quem é a branch: na dúvida, não faz push (como o `theo rebase -p`).
  if (!me || branch.author !== me) return 'foreign'
  return branch.remoteExists ? 'update' : 'create'
}

/** @param {{ plan: Plan, baseBranch: string, defaultBranch: string }} params */
function printPlan ({ plan, baseBranch, defaultBranch }) {
  const groups = [
    { title: 'Rebase + force-push', items: plan.rebase.filter((i) => i.push === 'update'), color: cyan },
    { title: 'Rebase + push (cria a branch remota)', items: plan.rebase.filter((i) => i.push === 'create'), color: green },
    { title: 'Rebase local, sem push (branch remota foi deletada)', items: plan.rebase.filter((i) => i.push === 'skip'), color: yellow },
    { title: 'Rebase local, sem push (último commit de outra pessoa)', items: plan.rebase.filter((i) => i.push === 'foreign'), color: yellow }
  ]

  console.log('')
  console.log(bold(`Plano de limpeza — base: ${baseBranch}`), dim(`(branch de produção protegida: ${defaultBranch})`))

  for (const group of groups) {
    if (group.items.length === 0) continue
    console.log('')
    console.log('  ' + group.color(group.title))
    for (const item of group.items) {
      console.log(`    ${item.name} ${dim(`(${item.commits} commit${item.commits === 1 ? '' : 's'} fora de ${baseBranch})`)}`)
    }
  }

  if (plan.delete.length > 0) {
    console.log('')
    console.log('  ' + red(`Deletar local (nenhum commit fora de ${baseBranch})`))
    for (const branch of plan.delete) console.log(`    ${branch}`)
  }

  if (plan.worktrees.length > 0) {
    console.log('')
    console.log('  ' + red('Remover worktree'))
    for (const workTree of plan.worktrees) console.log(`    ${workTree.path}${workTree.branch ? ` ${dim(`(${workTree.branch})`)}` : ''}`)
  }

  console.log('')
}

async function confirmPlan () {
  const { confirmed } = await inquirer.prompt([{
    type: 'confirm',
    name: 'confirmed',
    message: 'Aplicar esse plano?',
    default: false
  }])
  return confirmed
}

/**
 * Mantém a branch de produção em dia sem nunca reescrevê-la: só fast-forward.
 * @param {{ defaultBranch: string, baseBranch: string, currentBranchName: string, workTreeBranches: Set<string | undefined> }} params
 */
async function updateDefaultBranch ({ defaultBranch, baseBranch, currentBranchName, workTreeBranches }) {
  if (defaultBranch === baseBranch) return
  if (!await refExists(`refs/heads/${defaultBranch}`)) return

  const result = currentBranchName === defaultBranch
    ? await $(`git merge --ff-only origin/${defaultBranch}`, { reject: false, returnProperty: 'all' })
    : workTreeBranches.has(defaultBranch)
      ? { success: true }
      : await $(['git', 'fetch', '.', `origin/${defaultBranch}:${defaultBranch}`], { reject: false, returnProperty: 'all' })

  if (!result.success) {
    warn(`Não foi possível atualizar ${defaultBranch} por fast-forward — deixando como está`)
  }
}

/**
 * @returns {Promise<Array<{ name: string, upstream: string | null, gone: boolean, behind: boolean, remoteExists: boolean, author: string }>>}
 */
export async function listLocalBranches () {
  const output = await $('git for-each-ref --format=%(refname:short)%09%(upstream:short)%09%(upstream:track)%09%(authoremail:trim) refs/heads', { disableLog: true, loading: false })
  if (output === '') return []

  const remoteBranches = await listRemoteBranches()

  const branches = output.split('\n').filter(Boolean).map((line) => {
    const [name, upstream, track, author] = line.split('\t')
    return {
      name,
      upstream: upstream || null,
      gone: (track || '').includes('gone'),
      remoteExists: remoteBranches.has(name),
      author: author || ''
    }
  })

  // Compara com origin/<nome>, para onde o push vai, e não com o upstream: ele pode ser outro ou nem existir.
  const behind = await mapWithConcurrency(branches, GIT_CONCURRENCY, async (branch) => {
    if (!branch.remoteExists) return false
    const missing = await $(['git', 'rev-list', '--count', `refs/heads/${branch.name}..refs/remotes/origin/${branch.name}`], { disableLog: true, loading: false, reject: false, returnProperty: 'all' })
    // Se o git falhar, a branch conta como atrás: é o lado que não apaga nada.
    return !missing.success || Number(missing.stdout) > 0
  })

  return branches.map((branch, index) => ({ ...branch, behind: behind[index] }))
}

/**
 * Conta os commits de `branch` cujo patch ainda não está em `baseBranch`.
 * Usa `git cherry`, que compara por patch-id — então commits que entraram via squash merge
 * são corretamente reconhecidos como já mergeados. Um squash de vários commits vira um patch
 * só, que não bate com nenhum commit isolado: por isso a branch inteira também é comparada
 * como um commit único, criado com `git commit-tree` (objeto solto, nenhuma ref muda).
 * @param {string} branch
 * @param {string} baseBranch
 * @returns {Promise<number | null>} null quando o git falha: quem chama nunca deve tratar isso como mergeada.
 * Ponta já alcançável pela base: se está na cadeia de first-parent, a branch nasceu ali e não tem
 * commit próprio (NO_OWN_COMMITS); fora dela, entrou por um merge commit (0, mergeada).
 * Limite: uma branch mergeada por fast-forward também fica na cadeia de first-parent e cai em NO_OWN_COMMITS.
 * @param {Set<string>} [baseFirstParents] cadeia de first-parent da base, para não recalcular por branch
 */
export async function countUnmergedCommits (branch, baseBranch, baseFirstParents) {
  const quiet = { disableLog: true, loading: false, reject: false, returnProperty: /** @type {const} */ ('all') }
  const ahead = await $(['git', 'rev-list', '--count', `${baseBranch}..${branch}`], quiet)
  if (!ahead.success) return null
  if (Number(ahead.stdout) === 0) {
    const tip = await $(['git', 'rev-parse', `${branch}^{commit}`], quiet)
    if (!tip.success) return null
    const firstParents = baseFirstParents || await listFirstParents(baseBranch)
    return firstParents.has(tip.stdout.trim()) ? NO_OWN_COMMITS : 0
  }
  const cherry = await $(['git', 'cherry', baseBranch, branch], quiet)
  if (!cherry.success) return null
  const unmerged = cherry.stdout.split('\n').filter((line) => line.startsWith('+')).length
  if (unmerged <= 1) return unmerged

  const mergeBase = await $(['git', 'merge-base', baseBranch, branch], quiet)
  if (!mergeBase.success) return unmerged
  // Identidade fixa: o commit é descartável e o git recusa criar um sem user.name/user.email.
  const squashed = await $(['git', '-c', 'user.name=theo', '-c', 'user.email=theo@localhost', 'commit-tree', `${branch}^{tree}`, '-p', mergeBase.stdout.trim(), '-m', 'squash'], quiet)
  if (!squashed.success) return unmerged
  const squashedCherry = await $(['git', 'cherry', baseBranch, squashed.stdout.trim()], quiet)
  return squashedCherry.success && squashedCherry.stdout.trim().startsWith('-') ? 0 : unmerged
}

/**
 * Commits da cadeia de first-parent de `ref`: a própria linha da base, sem o que entrou por merge.
 * @param {string} ref
 * @returns {Promise<Set<string>>}
 */
export async function listFirstParents (ref) {
  const output = await $(['git', 'rev-list', '--first-parent', ref], { disableLog: true, loading: false, reject: false })
  return new Set(output.split('\n'))
}

export default new RepoCleanCommand()
