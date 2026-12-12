# Bijux UI

Bijux UI is being developed as a shared documentation renderer and user interface for Bijux projects.

The existing documentation system remains authoritative while this product is developed and verified. No release or compatibility claim is made yet.

## Markdown rendering

With Node.js 24 and npm, run `npm ci`, `npm run build` and `npm test`. Render a Markdown file with `node packages/cli/dist/index.js render examples/showcase/index.md`. The renderer writes an HTML fragment to standard output; errors go to standard error and return a nonzero exit status.

This is an early, deliberately limited interface. It escapes authored HTML and does not implement a complete site, theme, navigation, configuration or legacy documentation parity.
