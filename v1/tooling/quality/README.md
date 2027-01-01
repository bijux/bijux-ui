# MkDocs module boundaries

Run `python3 -B v1/tooling/quality/module_boundaries.py` from the repository root. The command classifies first-party Python files under `v1`, excluding tests, generated artifacts and installed dependencies. New or removed runtime modules require an ownership-policy change.

The same command reconciles every shell template, script, stylesheet and asset with `shell-resources.json`, including its owner and destination. New, removed or linked resources and conflicting destinations require review.

The check rejects direct imports of the test tree or v2, changes to recorded dynamic-loader expressions without review, static dependency cycles in ordinary Python packages, and selected imports from configuration, rendering or verification into release or provider roles. Existing dynamic loaders have an owner, rationale, removal condition and review date. Update the policy when a reviewed change replaces or removes one.

The static graph resolves ordinary and relative Python imports, including the installed `bijux_mkdocs` package name for resources stored under `shared/bijux-docs`. It does not resolve arbitrary search-path modifications, prove the targets of reflective code, inspect subprocess behavior or establish the integrity of installed packages. Those interfaces require their own tests and source-admission checks.

## Local quality checks

With Python, Node, `uv`, npm and the GitHub CLI available, run:

```sh
python3 -B v1/tooling/quality/setup.py
python3 -B v1/tooling/quality/check.py
```

Setup installs pinned Python and JavaScript tools and the checksum-verified actionlint release under `artifacts/v1/quality`. The check scans authored Python and source tests with Ruff, type-checks the shell and receipt contracts and the quality checker, checks authored reader and Material adapter JavaScript for undefined names, and validates workflow syntax with actionlint. Vendor and compiled JavaScript are not linted. ShellCheck and Pyflakes integration in actionlint is disabled; these checks do not claim to replace shell analysis.

Ruff scans the full selected trees on every run, so it does not depend on a Git base revision. Each retained finding has an exact file, source line, owner, reason, removal condition and review date. A new, changed, resolved or expired finding requires an explicit policy update. The command also runs small negative controls for each tool and requires the expected diagnostic.
