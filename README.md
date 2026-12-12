# Bijux UI

Bijux UI is being developed as a shared documentation renderer and user interface for Bijux projects.

The existing documentation system remains authoritative while this product is developed and verified. No release or compatibility claim is made yet.

## Markdown rendering

With Node.js 24 and npm, run `npm ci`, `npm run build` and `npm test`. Render a Markdown file with `node packages/cli/dist/index.js render examples/showcase/index.md`. The renderer writes an HTML fragment to standard output; errors go to standard error and return a nonzero exit status.

This is an early, deliberately limited interface. It escapes authored HTML and does not implement a complete site, theme, navigation, configuration or legacy documentation parity.

## Single-page site

For a project containing `docs/index.md`, `node packages/cli/dist/index.js build --project <project> --output artifacts/site` creates a new site in that project's `artifacts` directory. Its parent directory must already exist. The build refuses to replace an existing destination; choose a fresh destination for each build. Use `check --project <project> --site artifacts/site` to detect missing, changed or stale output against the current source and supported configuration.

An optional `package.json` setting, `bijux.docs.title`, sets the page title and header. It must be a nonempty string of at most 200 characters. Other documentation settings are rejected until implemented; TOML manifests and additional configuration fields are not yet supported.

The generated page includes a small native CSS theme and a skip link. The check verifies the receipt, generated page, stylesheet and same-page anchors. Other local page links are rejected until multi-page support exists; external links and image destinations are not checked. This is not an accessibility, browser or concurrent-writer check, and does not provide an independent trust boundary for a malicious writer.

Browser tests run separately with `npm run test:browser` after installing the Playwright Chromium, Firefox and WebKit runtimes. They exercise keyboard navigation and a narrow layout; they do not establish full accessibility or visual parity.

## Source policy

`npm run check:source` examines tracked files for disallowed executable source extensions and shebangs outside TypeScript. It does not yet inspect executable commands embedded in declarative files, so it is only a partial language-policy check.
