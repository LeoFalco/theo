import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import { flatConfigs } from 'eslint-plugin-import-x'
import globals from 'globals'

export default defineConfig(js.configs.recommended, flatConfigs.recommended, {
  languageOptions: { globals: { ...globals.node, Bun: 'readonly' } },
  rules: {
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    'prefer-template': 'error',
    'require-await': 'error',
    'import-x/no-unresolved': ['error', { ignore: ['^bun(:|$)'] }]
  }
})
