#!/bin/sh
# Move the branch `live` to a tested commit. Coolify deploys that branch.
# Only ever forward: a run that finishes late leaves a newer release alone.
#
# Usage: release.sh <commit>     needs the full history (fetch-depth: 0 in CI)
set -eu
COMMIT=${1:?Usage: release.sh <commit>}
BRANCH=live

is_released() {
  # The branch does not exist before the first release
  [ -n "$(git ls-remote --heads origin "refs/heads/$BRANCH")" ] || return 1
  git fetch --quiet origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"
  git merge-base --is-ancestor "$COMMIT" "refs/remotes/origin/$BRANCH"
}

if is_released; then
  echo "$BRANCH already contains $COMMIT"
elif git push origin "$COMMIT:refs/heads/$BRANCH"; then
  echo "$BRANCH is now at $COMMIT"
elif is_released; then
  # A newer run was faster between the check and the push
  echo "$BRANCH already contains $COMMIT"
else
  echo "$BRANCH was not moved to $COMMIT" >&2
  exit 1
fi
