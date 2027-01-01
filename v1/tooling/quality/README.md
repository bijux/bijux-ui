# MkDocs module boundaries

Run `python3 -B v1/tooling/quality/module_boundaries.py` from the repository root. The command classifies first-party Python files under `v1`, excluding tests, generated artifacts and installed dependencies. New or removed runtime modules require an ownership-policy change.

The check rejects direct imports of the test tree or v2, changes to recorded dynamic-loader expressions without review, static dependency cycles in ordinary Python packages, and selected imports from configuration, rendering or verification into release or provider roles. Existing dynamic loaders have an owner, rationale, removal condition and review date. Update the policy when a reviewed change replaces or removes one.

The static graph resolves ordinary and relative Python imports only where the filesystem path is a valid Python package name. It does not prove the targets of reflective code, inspect subprocess behavior or establish the integrity of installed packages. Those interfaces require their own tests and source-admission checks.
