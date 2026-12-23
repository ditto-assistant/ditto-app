#!/bin/bash
set -euo pipefail
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat > "$tmp/bin/git" <<'GIT'
#!/bin/bash
set -euo pipefail
case " $* " in
  *' ls-remote '*)
    [[ "${TEST_REMOTE_FAIL:-}" != true ]] || exit 1
    printf '%s' "${TEST_MARKERS:-}"
    ;;
  *' tag '*) printf 'tag\n' >> "$TEST_LOG" ;;
  *' push '*) printf 'push\n' >> "$TEST_LOG"; [[ "${TEST_PUSH_FAIL:-}" != true ]] ;;
  *) exit 1 ;;
esac
GIT
chmod +x "$tmp/bin/git"
export PATH="$tmp/bin:$PATH" GH_TOKEN=stub REPO=example/repo TEST_LOG="$tmp/log"
claim="$root/scripts/ios-release/claim.sh"
assert_result() {
  local expected=$1 version=$2 markers=$3 actual
  : > "$TEST_LOG"
  if VERSION="$version" TEST_MARKERS="$markers" bash "$claim" > /dev/null 2>&1; then actual=pass; else actual=fail; fi
  [[ "$actual" == "$expected" ]] || { echo "Expected $expected for $version" >&2; exit 1; }
  if [[ "$expected" == pass ]]; then [[ $(wc -l < "$TEST_LOG") -eq 2 ]]; else [[ ! -s "$TEST_LOG" ]]; fi
}
marker=$'abc\trefs/tags/ios/v3.10.0\n'
assert_result pass 3.11.0 "$marker"
assert_result fail 3.10.0 "$marker"
assert_result fail 3.9.0 "$marker"
assert_result fail '3.11.0;bad' ''
: > "$TEST_LOG"
if VERSION=3.11.0 TEST_REMOTE_FAIL=true bash "$claim" >/dev/null 2>&1; then echo 'Remote failure must stop' >&2; exit 1; fi
[[ ! -s "$TEST_LOG" ]]
: > "$TEST_LOG"
if VERSION=3.11.0 TEST_PUSH_FAIL=true bash "$claim" >/dev/null 2>&1; then echo 'Push failure must stop' >&2; exit 1; fi
printf 'Six claim safety cases passed\n'
