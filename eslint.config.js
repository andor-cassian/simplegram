import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      'node_modules/',
      '**/.wrangler/',
      'coverage/',
      'playwright-report/',
      'test-results/',
      'src/contracts/generated/',
    ],
  },
  js.configs.recommended,
  {
    files: ['src/workers/**/*.js', 'src/platform/**/*.js', 'src/shared/**/*.js'],
    ignores: ['src/workers/*/public/**'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    files: ['src/tests/**/*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.name='require']", message: 'Только import (CODE-03).' },
        { selector: 'ExportDefaultDeclaration', message: 'Только именованные экспорты (CODE-13).' },
      ],
      'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 50, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 10],
      'max-depth': ['error', 3],
      'max-params': ['error', 4],
    },
  },
  {
    // Playwright вызывает вход перед тестами через экспорт по умолчанию.
    files: [
      'src/workers/*/index.js',
      '*.config.js',
      'eslint.config.js',
      'src/tests/support/browser-session.js',
    ],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['src/workers/*/public/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['scripts/**/*.js', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.test.js', 'src/tests/**/*.js'],
    rules: { 'max-lines-per-function': 'off' },
  },
];
