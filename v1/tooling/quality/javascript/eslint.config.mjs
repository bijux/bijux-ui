import globals from 'globals';

// Material exposes document$ to its client-side navigation hooks.
export default [{
  files: ['**/*.js'],
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType: 'script',
    globals: { ...globals.browser, ...globals.es2021, document$: 'readonly' },
  },
  rules: { 'no-undef': 'error' },
}];
