#!/usr/bin/env bash
# Merge a Khao Pad release tag into the update branch `khaopad-update/<tag>`.
#
# Used by .github/workflows/khaopad-update.yml, twice: once in the
# read-only verify job (which then runs the checks on the result), and
# once in the push job, which must arrive at the SAME tree before it is
# allowed to push. See docs/UPDATING.md.
#
# Inputs (environment variables only; never interpolated by Actions):
#   TAG            release tag, must match ^v[0-9]+\.[0-9]+\.[0-9]+$
#   BASE_SHA       commit of the default branch to build on (optional;
#                  default: origin/$DEFAULT_BRANCH)
#   DEFAULT_BRANCH default branch name (default: main)
#   BRANCH_SHA     expected commit of an existing remote update branch, or
#                  "none" (optional; when set, a mismatch aborts)
#   UPSTREAM_URL   engine repo (default: https://github.com/codustry/khaopad.git)
#
# Output lines (to $GITHUB_OUTPUT when set): base_sha, branch, branch_sha,
# tree. Marker lines on stdout, read back by the admin page:
#   KHAOPAD_CONFLICT <path>         a file the merge left conflicted
#   KHAOPAD_WORKFLOW_CHANGE <path>  a workflow file the update changes
#
# Exit codes: 0 merged; 2 conflicts; 3 workflow files changed; 4 bad
# input or the branch moved; 5 the default branch already has this tag.
#
# Portable to bash 3.2 (macOS /bin/bash, for self-hosted Mac runners): no
# mapfile, no arrays (an empty one trips `set -u` there), no GNU-only flags.
set -euo pipefail

TAG="${TAG:-}"
DEFAULT_BRANCH="${DEFAULT_BRANCH:-main}"
UPSTREAM_URL="${UPSTREAM_URL:-https://github.com/codustry/khaopad.git}"
OUT="${GITHUB_OUTPUT:-/dev/null}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"

if [[ ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::error::Invalid release tag (expected vX.Y.Z)."
  exit 4
fi
if [[ ! "$DEFAULT_BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]]; then
  echo "::error::Invalid default branch name."
  exit 4
fi
BRANCH="khaopad-update/${TAG}"

git config user.name >/dev/null 2>&1 || git config user.name "github-actions[bot]"
git config user.email >/dev/null 2>&1 ||
  git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

git fetch --no-tags --quiet "$UPSTREAM_URL" "+refs/tags/${TAG}:refs/tags/${TAG}"

BASE_SHA="${BASE_SHA:-$(git rev-parse "refs/remotes/origin/${DEFAULT_BRANCH}")}"
if [[ ! "$BASE_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::BASE_SHA is not a commit id."
  exit 4
fi

if git merge-base --is-ancestor "refs/tags/${TAG}" "$BASE_SHA"; then
  echo "::error::${DEFAULT_BRANCH} already includes ${TAG}; nothing to update."
  exit 5
fi

CURRENT_BRANCH_SHA="none"
if git rev-parse -q --verify "refs/remotes/origin/${BRANCH}" >/dev/null; then
  CURRENT_BRANCH_SHA="$(git rev-parse "refs/remotes/origin/${BRANCH}")"
fi
if [[ -n "${BRANCH_SHA:-}" && "$BRANCH_SHA" != "$CURRENT_BRANCH_SHA" ]]; then
  echo "::error::${BRANCH} moved since the checks ran (${BRANCH_SHA} -> ${CURRENT_BRANCH_SHA}). Run Prepare again."
  exit 4
fi

# Number of non-empty lines in $1.
count_lines() {
  if [[ -z "$1" ]]; then echo 0; else printf '%s\n' "$1" | grep -c .; fi
}

report_conflicts() {
  local what="$1" files
  files="$(git diff --name-only --diff-filter=U)"
  echo "::error::Merging ${what} conflicts in $(count_lines "$files") file(s). A developer must resolve them."
  {
    echo "### Needs a developer: merge conflicts"
    echo
    echo "Merging \`${what}\` into \`${BRANCH}\` conflicts in:"
    echo
    if [[ -n "$files" ]]; then printf '%s\n' "$files" | sed 's/.*/- `&`/'; fi
  } >>"$SUMMARY"
  if [[ -n "$files" ]]; then printf '%s\n' "$files" | sed 's/^/KHAOPAD_CONFLICT /'; fi
  git merge --abort || true
  exit 2
}

if [[ "$CURRENT_BRANCH_SHA" != "none" ]]; then
  # Build on the existing branch so a developer's fix pushed to it is
  # kept, and bring it up to date with the default branch first.
  git checkout --quiet -B "$BRANCH" "$CURRENT_BRANCH_SHA"
  git merge --no-edit --quiet -m "Merge ${DEFAULT_BRANCH} into ${BRANCH}" "$BASE_SHA" ||
    report_conflicts "$DEFAULT_BRANCH"
else
  git checkout --quiet -B "$BRANCH" "$BASE_SHA"
fi

git merge --no-edit --quiet -m "Update Khao Pad to ${TAG}" "refs/tags/${TAG}" ||
  report_conflicts "$TAG"

# GITHUB_TOKEN cannot push changes to .github/workflows (GitHub refuses
# them without the `workflows` permission, which that token never has),
# and workflow changes deserve a human reading them anyway.
wf="$(git diff --name-only "$BASE_SHA" HEAD -- .github/workflows)"
if [[ -n "$wf" ]]; then
  echo "::error::This update changes $(count_lines "$wf") workflow file(s); merge it by hand."
  {
    echo "### Needs a developer: workflow files changed"
    echo
    printf '%s\n' "$wf" | sed 's/.*/- `&`/'
  } >>"$SUMMARY"
  printf '%s\n' "$wf" | sed 's/^/KHAOPAD_WORKFLOW_CHANGE /'
  exit 3
fi

TREE="$(git rev-parse 'HEAD^{tree}')"
{
  echo "base_sha=${BASE_SHA}"
  echo "branch=${BRANCH}"
  echo "branch_sha=${CURRENT_BRANCH_SHA}"
  echo "tree=${TREE}"
} >>"$OUT"
echo "Merged ${TAG} into ${BRANCH} (base ${BASE_SHA:0:12}, tree ${TREE:0:12})."
