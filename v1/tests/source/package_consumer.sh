#!/usr/bin/env bash
# Exercise the installed wheel from a consumer directory outside the source tree.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
mkdir -p "$root/artifacts/v1/package-consumer"
work=$(mktemp -d "$root/artifacts/v1/package-consumer/run.XXXXXXXX")
mkdir "$work/wheel" "$work/scratch"
export UV_CACHE_DIR="$work/uv-cache"
python=${BIJUX_PACKAGE_PYTHON:-python3}
"$python" -B -m v1.tooling.distribution.package --output "$work/wheel"
"$python" -m venv --without-pip "$work/python"
uv pip sync --python "$work/python/bin/python" --only-binary :all: --require-hashes "$root/v1/shared/bijux-docs/security/runtime/requirements.lock"
uv pip install --python "$work/python/bin/python" --no-deps "$work/wheel"/*.whl
uv pip check --python "$work/python/bin/python"
installed=$(env -u PYTHONPATH -u PYTHONHOME "$work/python/bin/python" -c 'from pathlib import Path; import bijux_mkdocs; print(Path(bijux_mkdocs.__file__).resolve().parent)')
"$python" -B -c 'from pathlib import Path; import sys; from v1.tooling.distribution.package import verify_install; print("Verified installed resources:", verify_install(Path(sys.argv[1]), Path(sys.argv[2])))' "$work/wheel"/*.whl "$installed"
for excluded in security tooling/scripts tooling/quality tooling/diagrams; do
    if [ -e "$installed/$excluded" ]; then
        echo "Repository control resource entered the renderer package: $excluded" >&2
        exit 1
    fi
done
for site in root nested; do
    mkdir -p "$work/$site/input/docs" "$work/$site/scratch"
    if [ "$site" = root ]; then site_url='https://example.invalid/'; else site_url='https://example.invalid/docs/'; fi
    printf 'site_name: Independent consumer\nsite_url: %s\ntheme:\n  name: material\n' "$site_url" > "$work/$site/input/mkdocs.yml"
    printf '# Independent consumer\n\nA standalone MkDocs page.\n' > "$work/$site/input/docs/index.md"
    printf '%s\n' '{"schema":1,"label":"Research sites","links":[{"key":"atlas","label":"Atlas","url":"https://example.org/atlas/"}]}' > "$work/$site/input/navigation.json"
    (
        cd "$work/$site"
        env -u PYTHONPATH -u PYTHONHOME -u PYTHONDONTWRITEBYTECODE "$work/python/bin/python" -c 'from pathlib import Path; import bijux_mkdocs.consumer as c; assert "site-packages" in str(Path(c.__file__).resolve())'
        env -u PYTHONPATH -u PYTHONHOME -u PYTHONDONTWRITEBYTECODE "$work/python/bin/python" -m bijux_mkdocs.consumer --input "$PWD/input" --output "$PWD/output" --scratch "$PWD/scratch" --directory navigation.json > receipt.json
        "$work/python/bin/python" -c 'from pathlib import Path; assert "Research sites" in Path("output/index.html").read_text()'
        "$work/python/bin/python" -c 'from pathlib import Path; assert "assets/bijux_logo.png" not in Path("output/index.html").read_text()'
        env -u PYTHONPATH -u PYTHONHOME -u PYTHONDONTWRITEBYTECODE "$work/python/bin/python" -m bijux_mkdocs.consumer --input "$PWD/input" --output "$PWD/output" --scratch "$PWD/scratch" --directory navigation.json --check "$PWD/receipt.json"
        cp output/index.html index-original.html
        printf '\nchanged\n' >> output/index.html
        if env -u PYTHONPATH -u PYTHONHOME -u PYTHONDONTWRITEBYTECODE "$work/python/bin/python" -m bijux_mkdocs.consumer --input "$PWD/input" --output "$PWD/output" --scratch "$PWD/scratch" --directory navigation.json --check "$PWD/receipt.json" > rejected.log 2>&1; then
            echo 'Changed output unexpectedly passed verification' >&2
            exit 1
        fi
        cp index-original.html output/index.html
        env -u PYTHONPATH -u PYTHONHOME -u PYTHONDONTWRITEBYTECODE "$work/python/bin/python" -m bijux_mkdocs.consumer --input "$PWD/input" --output "$PWD/output" --scratch "$PWD/scratch" --directory navigation.json --check "$PWD/receipt.json"
        "$work/python/bin/python" -B -c 'import json; p=json.load(open("receipt.json")); p["artifact_manifest"]["schema"]=2; json.dump(p,open("unsupported.json","w"))'
        if env -u PYTHONPATH -u PYTHONHOME -u PYTHONDONTWRITEBYTECODE "$work/python/bin/python" -m bijux_mkdocs.consumer --input "$PWD/input" --output "$PWD/output" --scratch "$PWD/scratch" --directory navigation.json --check "$PWD/unsupported.json" > unsupported.log 2>&1; then
            echo 'Unsupported artifact schema unexpectedly passed verification' >&2
            exit 1
        fi
    )
done
resource="$installed/tooling/configuration/shell_resources.py"
mv "$resource" "$work/shell_resources.py"
if ( cd "$work/root" && env -u PYTHONPATH -u PYTHONHOME "$work/python/bin/python" -m bijux_mkdocs.consumer --input "$PWD/input" --output "$PWD/output" --scratch "$PWD/scratch" --check "$PWD/receipt.json" > missing-resource.log 2>&1 ); then
    echo 'Missing installed resource unexpectedly passed verification' >&2
    exit 1
fi
mv "$work/shell_resources.py" "$resource"
printf 'Installed MkDocs wheel built and checked root and nested consumers: %s\n' "$work"
