import js from '@eslint/js'
import stylistic from '@stylistic/eslint-plugin'
import { defineConfig } from 'eslint/config'
import { flatConfigs } from 'eslint-plugin-import-x'
import globals from 'globals'

export default defineConfig(
  js.configs.recommended,
  stylistic.configs.customize({ commaDangle: 'never', braceStyle: '1tbs', arrowParens: false }),
  flatConfigs.recommended,
  {
    languageOptions: { globals: { ...globals.node, Bun: 'readonly' } },
    rules: {
      '@stylistic/space-before-function-paren': ['error', 'always'],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'prefer-template': 'error',
      'require-await': 'error',
      'import-x/no-unresolved': ['error', { ignore: ['^bun(:|$)'] }]
    }
  }
)
