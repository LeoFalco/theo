import chalk from 'chalk'

const { bgBlueBright, bgYellowBright, bgRedBright } = chalk

export const info = (...args) => {
  console.info(bgBlueBright(' INFO '), ...args)
}

export const warn = (...args) => {
  console.warn(bgYellowBright(' WARN '), ...args)
}

export const error = (message) => {
  // the next lines start under the first one
  console.error(bgRedBright(' ERRO '), message.replaceAll('\n', `\n${' '.repeat(' ERRO  '.length)}`))
}
