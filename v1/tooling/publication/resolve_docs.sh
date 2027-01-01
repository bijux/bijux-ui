#!/usr/bin/env bash
# Resolve the consumer-owned build and verification commands.
set -euo pipefail

if [[ -f ".github/docs-deploy.env" ]]; then
  # shellcheck disable=SC1091
  source ".github/docs-deploy.env"
fi

non_empty() {
  local value="$1"
  [[ -n "${value// }" ]]
}

from_vars_or_default() {
  local var_value="$1"
  local env_value="$2"
  local default_value="$3"
  if non_empty "$env_value"; then
    printf '%s\n' "$env_value"
    return
  fi
  if non_empty "$var_value"; then
    printf '%s\n' "$var_value"
    return
  fi
  printf '%s\n' "$default_value"
}

has_target() {
  local target="$1"
  make -prRn 2>/dev/null | awk -F':' -v t="$target" '$1 == t { found=1 } END { exit(found ? 0 : 1) }'
}

discover_command() {
  local explicit="$1"
  shift
  if non_empty "$explicit"; then
    printf '%s\n' "$explicit"
    return
  fi
  for candidate in "$@"; do
    if has_target "$candidate"; then
      printf 'make %s\n' "$candidate"
      return
    fi
  done
  printf '%s\n' ""
}

repository_name="${GITHUB_REPOSITORY#*/}"
if [[ "$repository_name" == "bijux.github.io" ]]; then
  default_site_url="https://bijux.io/"
else
  default_site_url="https://bijux.io/${repository_name}/"
fi

site_url="$(from_vars_or_default "$VARS_DOCS_SITE_URL" "${BIJUX_DOCS_SITE_URL:-}" "$default_site_url")"
site_dir="$(from_vars_or_default "$VARS_DOCS_SITE_DIR" "${BIJUX_DOCS_SITE_DIR:-}" "artifacts/docs/site")"

install_command="$(discover_command "$(from_vars_or_default "$VARS_DOCS_INSTALL_COMMAND" "${BIJUX_DOCS_INSTALL_COMMAND:-}" "")" gh-docs-install docs-install install)"
build_command="$(discover_command "$(from_vars_or_default "$VARS_DOCS_BUILD_COMMAND" "${BIJUX_DOCS_BUILD_COMMAND:-}" "")" gh-docs-build docs-check docs series-docs-build)"
verify_command="$(discover_command "$(from_vars_or_default "$VARS_DOCS_VERIFY_COMMAND" "${BIJUX_DOCS_VERIFY_COMMAND:-}" "")" gh-docs-verify docs-verify)"

python_version="$(from_vars_or_default "$VARS_DOCS_PYTHON_VERSION" "${BIJUX_DOCS_PYTHON_VERSION:-}" "3.11.17")"
node_version="$(from_vars_or_default "$VARS_DOCS_NODE_VERSION" "${BIJUX_DOCS_NODE_VERSION:-}" "22")"
rust_toolchain="$(from_vars_or_default "$VARS_DOCS_RUST_TOOLCHAIN" "${BIJUX_DOCS_RUST_TOOLCHAIN:-}" "stable")"

setup_python="$(from_vars_or_default "$VARS_DOCS_SETUP_PYTHON" "${BIJUX_DOCS_SETUP_PYTHON:-}" "")"
setup_uv="$(from_vars_or_default "$VARS_DOCS_SETUP_UV" "${BIJUX_DOCS_SETUP_UV:-}" "")"
setup_node="$(from_vars_or_default "$VARS_DOCS_SETUP_NODE" "${BIJUX_DOCS_SETUP_NODE:-}" "")"
setup_rust="$(from_vars_or_default "$VARS_DOCS_SETUP_RUST" "${BIJUX_DOCS_SETUP_RUST:-}" "")"

if ! non_empty "$setup_python"; then
  if [[ -f "pyproject.toml" || -f "mkdocs.yml" || -f "mkdocs.shared.yml" ]]; then
    setup_python="true"
  else
    setup_python="false"
  fi
fi

if ! non_empty "$setup_uv"; then
  [[ -f "uv.lock" ]] && setup_uv="true" || setup_uv="false"
fi

if ! non_empty "$setup_node"; then
  if [[ -f "package-lock.json" || -f "package.json" || -f "configs/sources/repository/docs/package-lock.json" ]]; then
    setup_node="true"
  else
    setup_node="false"
  fi
fi

if ! non_empty "$setup_rust"; then
  if [[ -f "Cargo.toml" || -f "rust-toolchain.toml" || -f "rust-toolchain" ]]; then
    setup_rust="true"
  else
    setup_rust="false"
  fi
fi

if ! non_empty "$build_command"; then
  echo "Unable to discover a docs build command. Set BIJUX_DOCS_BUILD_COMMAND." >&2
  exit 1
fi


test -n "${verify_command// }" || { echo "verification command: required before publication" >&2; exit 1; }
for value in "$site_url" "$site_dir" "$install_command" "$build_command" "$verify_command" "$python_version" "$node_version" "$rust_toolchain" "$setup_python" "$setup_uv" "$setup_node" "$setup_rust"; do
  [[ "$value" != *$'\n'* && "$value" != *$'\r'* ]] || { echo "Control characters forbidden in deploy configuration" >&2; exit 1; }
done
[[ "$site_dir" =~ ^artifacts/[A-Za-z0-9._/-]+$ && "$site_dir" != *'/../'* && "$site_dir" != */.. && "$site_dir" != *'//'* ]] || exit 1
test "$site_url" = "$default_site_url" || { echo "Site URL must match repository production identity" >&2; exit 1; }

{
  echo "site_url=${site_url}"
  echo "site_dir=${site_dir}"
  echo "install_command=${install_command}"
  echo "build_command=${build_command}"
  echo "verify_command=${verify_command}"
  echo "python_version=${python_version}"
  echo "node_version=${node_version}"
  echo "rust_toolchain=${rust_toolchain}"
  echo "setup_python=${setup_python}"
  echo "setup_uv=${setup_uv}"
  echo "setup_node=${setup_node}"
  echo "setup_rust=${setup_rust}"
} >> "$GITHUB_OUTPUT"
