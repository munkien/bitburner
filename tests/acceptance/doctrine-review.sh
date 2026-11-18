#!/usr/bin/env bash
# Acceptance checks for .tenet/runs/2026-11-18-doctrine-review
# Derived from scenarios.md (success 1-7, anti 1-8) and harness.md § Testing.
# Run from the project root: bash tests/acceptance/doctrine-review.sh
set -u

RUN=".tenet/runs/2026-11-18-doctrine-review"
REVIEW="$RUN/review.md"
BACKLOG="$RUN/backlog.md"
FAIL=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; FAIL=$((FAIL+1)); }

check() { # check <description> <command...>
  local desc="$1"; shift
  if "$@" >/dev/null 2>&1; then pass "$desc"; else fail "$desc"; fi
}

echo "== artifacts =="
[ -f "$REVIEW" ]  && pass "review.md exists"  || fail "review.md exists"
[ -f "$BACKLOG" ] && pass "backlog.md exists" || fail "backlog.md exists"

echo "== 51 requirement ids in the reference matrix =="
miss=0
for id in G1 G2 G3 G4 G5 \
          A1 A2 A3 A4 A5 A6 A7 A8 A9 A10 A11 A12 A13 A14 A15 A16 \
          B1 B2 B3 B4 B5 B6 \
          U1 U2 U3 U4 U5 U6 U7 U8 U9 U10 U11 \
          C1 C2 C3 C4 C5 \
          K1 K2 K3 K4 K5 K6 K7 K8; do
  grep -qE "(^|[^A-Za-z0-9])${id}([^0-9]|$)" "$REVIEW" 2>/dev/null || { echo "  missing id: $id"; miss=$((miss+1)); }
done
[ "$miss" -eq 0 ] && pass "all 51 requirement ids present" || fail "all 51 requirement ids present ($miss missing)"

echo "== finding shape (id + class + severity + citation) =="
if grep -qE '^#+ +F[0-9]+' "$REVIEW" 2>/dev/null; then
  pass "findings use F<n> headings"
  n=$(grep -cE '^#+ +F[0-9]+' "$REVIEW")
  echo "  findings found: $n"
  bad=0
  # every finding block must contain a doctrine-file citation and a severity keyword
  while read -r line; do
    start=$(echo "$line" | cut -d: -f1)
    block=$(sed -n "${start},$((start+14))p" "$REVIEW")
    echo "$block" | grep -qE '(overview|architecture|product|testing|design)\.md' || bad=$((bad+1))
    echo "$block" | grep -qE '\b(blocker|high|medium|low)\b' || bad=$((bad+1))
  done < <(grep -nE '^#+ +F[0-9]+' "$REVIEW")
  [ "$bad" -eq 0 ] && pass "every finding has a citation and a severity" || fail "every finding has a citation and a severity ($bad gaps)"
else
  fail "findings use F<n> headings"
fi

echo "== serves graph =="
for edge in "A1.*G1" "G2.*G1" "G3.*G1" "G4.*G2" "G5.*G1" "K6.*G3" "K7.*G1" "C5.*G2"; do
  label="${edge%%.*}->${edge##*.}"
  grep -qE "$edge" "$REVIEW" 2>/dev/null && pass "serves edge present: $label" || fail "serves edge present: $label"
done
check "acyclic claim stated" grep -qiE 'acyclic' "$REVIEW"

echo "== known unknowns =="
for k in "Remote API" "script format" "Offline Elevated" "distribution"; do
  grep -qiE "$k" "$REVIEW" 2>/dev/null && pass "known unknown dispositioned: $k" || fail "known unknown dispositioned: $k"
done

echo "== build-readiness verdict =="
grep -qiE 'build.readiness|verdict' "$REVIEW" 2>/dev/null && pass "verdict section present" || fail "verdict section present"

echo "== backlog item shape =="
if grep -qE '^- +R[0-9]+ ' "$BACKLOG" 2>/dev/null; then
  n=$(grep -cE '^- +R[0-9]+ ' "$BACKLOG")
  echo "  backlog items: $n"
  bad=0
  while read -r line; do
    for field in 'size [SML]' 'target:' 'depends on:' 'effort:' 'resolves:'; do
      echo "$line" | grep -qiE "$field" || { bad=$((bad+1)); echo "  item missing '$field': ${line:0:80}"; }
    done
  done < <(grep -E '^- +R[0-9]+ ' "$BACKLOG")
  [ "$bad" -eq 0 ] && pass "every backlog item is sized, targeted, ordered and linked" || fail "every backlog item is sized, targeted, ordered and linked ($bad gaps)"
else
  fail "backlog items use R<n> list entries"
fi

echo "== read-only corpus (hash baseline taken at run start) =="
if sha256sum -c "$RUN/corpus-baseline.sha256" >/dev/null 2>&1; then
  pass ".tenet/project/** unmodified"
else
  fail ".tenet/project/** unmodified"
  sha256sum -c "$RUN/corpus-baseline.sha256" 2>&1 | grep -v ': OK$'
fi

echo
if [ "$FAIL" -eq 0 ]; then
  echo "RESULT: PASS (all checks green)"
  exit 0
else
  echo "RESULT: FAIL ($FAIL check(s) failed)"
  exit 1
fi
