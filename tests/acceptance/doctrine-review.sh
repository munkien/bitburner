#!/usr/bin/env bash
# Structure-aware acceptance checks for .tenet/runs/2026-11-18-doctrine-review.
# Every check parses an artifact's own sections/rows, never a whole-file keyword grep.
# Mutation probes operate ONLY on copies under a mktemp -d directory; the live
# artifacts are hashed at start and re-checked at exit.
# Run from the project root: bash tests/acceptance/doctrine-review.sh
set -u

RUN=".tenet/runs/2026-11-18-doctrine-review"
REVIEW="$RUN/review.md"
BACKLOG="$RUN/backlog.md"
PROJECT=".tenet/project"
CORPUS_BASELINE="$RUN/corpus-baseline.sha256"
FAIL=0

pass()    { printf 'PASS  %s\n' "$1"; }
fail()    { printf 'FAIL  %s\n' "$1"; FAIL=$((FAIL+1)); }
detail()  { printf '  %s\n' "$1"; }
hash_of() { sha256sum "$1" 2>/dev/null | awk '{print $1}'; }

# --- Artifact integrity baseline -------------------------------------------
REVIEW_SHA_START="$(hash_of "$REVIEW")"
BACKLOG_SHA_START="$(hash_of "$BACKLOG")"

# --- Mutation sandbox: every probe writes here, never under .tenet/runs/** ---
TMP_MUTATE="$(mktemp -d "${TMPDIR:-/tmp}/doctrine-review-mutate.XXXXXX")" \
  || { printf 'FAIL  cannot create temp dir for mutation probes\n'; exit 1; }
# Byte-for-byte start-of-run copies live only in the sandbox. They exist so a
# drift report can show exactly what changed; nothing ever writes them back.
cp "$REVIEW" "$TMP_MUTATE/review.orig"
cp "$BACKLOG" "$TMP_MUTATE/backlog.orig"

# A drift report must be self-diagnosing: expected hash, observed hash and the
# diff between the start-of-run copy and the live file. Without all three a
# reader cannot tell a script-side overwrite from a concurrent external edit.
report_integrity_drift() {
  local file="$1" expected="$2" observed="$3" orig="$4"
  printf '    file: %s\n' "$file"
  printf '    expected sha256: %s\n' "$expected"
  printf '    observed sha256: %s\n' "$observed"
  printf '    diff (start-of-run copy -> live file):\n'
  diff -u "$orig" "$file" 2>&1 | sed 's/^/    /' || true
}

cleanup() {
  local post_bad=0 ro bo
  # Re-check at exit so a change in the narrow window after the explicit guard
  # still fails the run. This trap never writes a live artifact; it only reads
  # hashes and diffs, then removes the sandbox. `exit` from an EXIT trap in
  # bash sets the final status without re-running the trap (verified separately).
  if [ -n "$REVIEW_SHA_START" ]; then
    ro="$(hash_of "$REVIEW")"
    if [ "$ro" != "$REVIEW_SHA_START" ]; then
      fail "artifact integrity at exit (after RESULT line): $REVIEW changed"
      report_integrity_drift "$REVIEW" "$REVIEW_SHA_START" "$ro" "$TMP_MUTATE/review.orig"
      post_bad=1
    fi
  fi
  if [ -n "$BACKLOG_SHA_START" ]; then
    bo="$(hash_of "$BACKLOG")"
    if [ "$bo" != "$BACKLOG_SHA_START" ]; then
      fail "artifact integrity at exit (after RESULT line): $BACKLOG changed"
      report_integrity_drift "$BACKLOG" "$BACKLOG_SHA_START" "$bo" "$TMP_MUTATE/backlog.orig"
      post_bad=1
    fi
  fi
  rm -rf "$TMP_MUTATE"
  [ "$post_bad" -eq 0 ] || exit 1
}
trap cleanup EXIT

# Print only the body of the exact "## <title>" section, up to the next "## ".
extract_section() {
  local file="$1" title="$2"
  awk -v t="$title" '
    function heading(s) { return s ~ /^##[[:space:]]/ }
    {
      if (!inside && heading($0)) {
        h = $0; sub(/^##[[:space:]]+/, "", h); sub(/[[:space:]]+$/, "", h)
        if (h == t) { inside = 1; next }
      }
      if (inside && heading($0)) exit
      if (inside) print
    }
  ' "$file"
}

IDS="$(echo G{1..5} A{1..16} B{1..6} U{1..11} C{1..5} K{1..8})"

echo "== artifacts =="
[ -f "$REVIEW" ]  && pass "artifact: review.md exists"  || fail "artifact: review.md exists"
[ -f "$BACKLOG" ] && pass "artifact: backlog.md exists" || fail "artifact: backlog.md exists"

# C1 — Per-finding shape: parse each "### F<n>" block up to the next heading.
c1_finding_shape() {
  local sec out count bad
  sec="$(extract_section "$REVIEW" "Findings")"
  out="$(printf '%s\n' "$sec" | awk '
    function trim(v) { sub(/^[[:space:]]+/, "", v); sub(/[[:space:]]+$/, "", v); return v }
    function value(line,   v) { v = line; sub(/^[^:]*:[[:space:]]*/, "", v); return v }
    function flush(   ok) {
      if (id == "") return
      ok = 1
      expected = "F" (n + 1)
      if (id != expected) { printf "  id out of sequence: %s (expected %s)\n", id, expected; ok = 0 }
      if (trim(f_file) !~ /(overview|architecture|product|testing|design)[.]md/) { printf "  %s: file: missing or invalid (%s)\n", id, f_file; ok = 0 }
      if (f_sec !~ /[^[:space:]]/) { printf "  %s: section: empty\n", id; ok = 0 }
      if (trim(f_class) !~ /^(contradiction|gap|unscoped|ambiguous|stale|unbuildable-as-scoped)$/) { printf "  %s: class: invalid (%s)\n", id, f_class; ok = 0 }
      if (trim(f_sev) !~ /^(blocker|high|medium|low)$/) { printf "  %s: severity: invalid (%s)\n", id, f_sev; ok = 0 }
      if (f_claim !~ /[^[:space:]]/) { printf "  %s: claim: empty\n", id; ok = 0 }
      if (f_ev !~ /[^[:space:]]/) { printf "  %s: evidence: empty\n", id; ok = 0 }
      if (f_cons !~ /[^[:space:]]/) { printf "  %s: consequence: empty\n", id; ok = 0 }
      n++
      if (!ok) bad++
    }
    /^### F[0-9]+/ {
      flush()
      id = $0; sub(/^###[[:space:]]+/, "", id); sub(/[[:space:]].*$/, "", id)
      f_file = f_sec = f_class = f_sev = f_claim = f_ev = f_cons = ""
      next
    }
    /^### / { flush(); id = ""; next }
    {
      if (id == "") next
      if      ($0 ~ /^file:/)        f_file  = value($0)
      else if ($0 ~ /^section:/)     f_sec   = value($0)
      else if ($0 ~ /^class:/)       f_class = value($0)
      else if ($0 ~ /^severity:/)    f_sev   = value($0)
      else if ($0 ~ /^claim:/)       f_claim = value($0)
      else if ($0 ~ /^evidence:/)    f_ev    = value($0)
      else if ($0 ~ /^consequence:/) f_cons  = value($0)
    }
    END { flush(); printf "TOTAL %d BAD %d\n", n, bad }
  ')"
  printf '%s\n' "$out" | grep '^  ' || true
  count="$(printf '%s\n' "$out" | awk '/^TOTAL /{print $2}')"
  bad="$(printf '%s\n' "$out" | awk '/^TOTAL /{print $4}')"
  if [ "${bad:-1}" -eq 0 ] && [ "${count:-0}" -gt 0 ]; then
    pass "C1 per-finding shape (${count} findings, all fields present, ids contiguous)"
  else
    fail "C1 per-finding shape (${bad:-?} bad of ${count:-0} findings)"
  fi
}

# C2 — Reference Matrix: parse only that section's table rows.
c2_matrix() {
  local sec out count bad
  sec="$(extract_section "$REVIEW" "Reference Matrix")"
  out="$(printf '%s\n' "$sec" | awk -v ids="$IDS" '
    BEGIN { nb = split(ids, arr, " "); for (i = 1; i <= nb; i++) want[arr[i]] = 1 }
    /^\|/ {
      n = split($0, c, "|")
      if (n < 5) next
      id = c[2]; gsub(/^[[:space:]]+|[[:space:]]+$/, "", id)
      if (id !~ /^[A-Z]+[0-9]+$/) next
      if (!(id in want)) { printf "  unknown id in matrix: %s\n", id; bad++ }
      if (seen[id]++) { printf "  duplicate id in matrix: %s\n", id; bad++ }
      d = c[4]; gsub(/^[[:space:]]+|[[:space:]]+$/, "", d)
      if (d !~ /^(resolvable|dangling|contradictory)$/) { printf "  %s: bad disposition (%s)\n", id, d; bad++ }
      count++
    }
    END {
      for (k in want) if (!(k in seen)) { printf "  missing id in matrix: %s\n", k; bad++ }
      printf "TOTAL %d BAD %d\n", count, bad
    }
  ')"
  printf '%s\n' "$out" | grep '^  ' || true
  count="$(printf '%s\n' "$out" | awk '/^TOTAL /{print $2}')"
  bad="$(printf '%s\n' "$out" | awk '/^TOTAL /{print $4}')"
  if [ "${bad:-1}" -eq 0 ] && [ "${count:-0}" -eq 51 ]; then
    pass "C2 matrix rows (51 unique ids, valid disposition cells)"
  else
    fail "C2 matrix rows (${count:-0} rows, ${bad:-?} gaps; need 51)"
  fi
}

# C3 — Verdict: exactly one allowed form, three concrete ordered jobs with
# doctrine references, no placeholders, and an explicit falsifiability line.
# Sets globals VV_BAD / VV_FORM; prints only detail lines. Parameterised so the
# mutation probes can run it against a temp-dir copy of review.md.
validate_verdict() {
  local file="$1" sec can_count cannot_count form bad=0
  local joblines cnt ords line title ref_ok docpath tok
  sec="$(extract_section "$file" "Build-Readiness Verdict")"
  VV_BAD=0; VV_FORM=""

  # Exactly one of the two allowed verdict-form sentences.
  can_count="$(printf '%s\n' "$sec" | grep -oiE 'A DAG can be derived' | wc -l | tr -d ' ')"
  cannot_count="$(printf '%s\n' "$sec" | grep -oiE 'cannot be derived,?[[:space:]]+because' | wc -l | tr -d ' ')"
  if [ "${can_count:-0}" -eq 1 ] && [ "${cannot_count:-0}" -eq 0 ]; then
    form=can
  elif [ "${can_count:-0}" -eq 0 ] && [ "${cannot_count:-0}" -eq 1 ]; then
    form=cannot
  else
    detail "verdict needs exactly one of 'A DAG can be derived' / 'cannot be derived, because' (can=${can_count:-0}, cannot=${cannot_count:-0})"
    VV_BAD=1
    return
  fi
  VV_FORM="$form"

  # Both forms must declare how the verdict could be wrong.
  if ! printf '%s\n' "$sec" | grep -qiE 'falsifiable|this verdict is wrong'; then
    detail "verdict section does not state falsifiability ('falsifiable' or 'this verdict is wrong')"
    bad=$((bad+1))
  fi

  if [ "$form" = can ]; then
    joblines="$(printf '%s\n' "$sec" | grep -E '^[[:space:]]*([0-9]+\.[[:space:]]|[-*][[:space:]])' || true)"
    cnt="$(printf '%s\n' "$joblines" | grep -c . || true)"
    if [ "${cnt:-0}" -ne 3 ]; then
      detail "can-form needs exactly 3 first-job titles in dependency order; found ${cnt:-0}"
      bad=$((bad+1))
    fi
    ords="$(printf '%s\n' "$joblines" | awk '
      /^[[:space:]]*[0-9]+\./ {
        v = $0; sub(/^[[:space:]]*/, "", v); sub(/\..*$/, "", v); k++
        if ((v + 0) != k) printf "  first-job numbers out of order: %s\n", v
      }
      END { if (k > 0 && k != 3) printf "  fewer or more than 3 numbered first jobs\n" }
    ')"
    if [ -n "$ords" ]; then printf '%s\n' "$ords"; bad=$((bad+1)); fi
    while IFS= read -r line; do
      [ -z "$line" ] && continue
      title="$(printf '%s\n' "$line" | sed -E 's/^[[:space:]]*([0-9]+\.[[:space:]]+|[-*][[:space:]]+)//')"
      if printf '%s\n' "$title" | grep -qiE '^(job|task|step)[[:space:]]+(one|two|three|1|2|3)([^[:alnum:]_]|$)'; then
        detail "placeholder first-job title: ${title:0:60}"
        bad=$((bad+1))
        continue
      fi
      # Concreteness is proven generically: the title must name a real doctrine
      # file (path exists on disk) or a requirement id that product.md contains.
      # No per-report noun list is used.
      ref_ok=0
      for docpath in $(printf '%s\n' "$title" | grep -oE '[A-Za-z0-9_.-]+\.md' || true); do
        [ -f "$PROJECT/$docpath" ] && ref_ok=1
      done
      if [ "$ref_ok" -eq 0 ]; then
        for tok in $(printf '%s\n' "$title" | grep -oE '[A-Z]+[0-9]+' || true); do
          if grep -qE "(^|[^A-Za-z0-9])${tok}([^0-9]|$)" "$PROJECT/product.md"; then
            ref_ok=1; break
          fi
        done
      fi
      [ "$ref_ok" -eq 1 ] \
        || { detail "first-job title has no doctrine reference: ${title:0:60}"; bad=$((bad+1)); }
    done <<< "$joblines"
    # Dependency order must be stated, not assumed: a later item points back.
    printf '%s\n' "$joblines" | grep -qiE 'jobs?[[:space:]]+[123]([[:space:]]+and[[:space:]]+(jobs?[[:space:]]+)?[123])?' \
      || { detail "job titles do not state their dependency order (no earlier-job reference)"; bad=$((bad+1)); }
  else
    printf '%s\n' "$sec" | grep -qE '(overview|architecture|product|testing|design)[.]md' \
      || { detail "cannot-form must name a doctrine file to edit"; bad=$((bad+1)); }
    printf '%s\n' "$sec" | grep -qE 'section|§' \
      || { detail "cannot-form must name a section to edit"; bad=$((bad+1)); }
    printf '%s\n' "$sec" | grep -qE 'F[0-9]+' \
      || { detail "cannot-form must name the F<n> id it closes"; bad=$((bad+1)); }
  fi
  VV_BAD=$bad
}

c3_verdict() {
  local file="${1:-$REVIEW}"
  validate_verdict "$file"
  if [ "${VV_BAD:-1}" -eq 0 ]; then
    pass "C3 verdict falsifiability (${VV_FORM} form, exact form, 3 concrete ordered jobs, falsifiable)"
  else
    fail "C3 verdict falsifiability (${VV_BAD} gaps)"
  fi
}

# C4 — Known Unknowns: each item must own a line with its own disposition.
c4_unknowns() {
  local sec bad line pat
  sec="$(extract_section "$REVIEW" "Known Unknowns")"
  bad=0
  for pat in 'Remote API' 'script format' 'Offline Elevated' 'distribution'; do
    line="$(printf '%s\n' "$sec" | grep -iE "$pat" | head -1)"
    if [ -z "$line" ]; then
      detail "no Known Unknowns line for: $pat"
      bad=$((bad+1))
      continue
    fi
    if ! printf '%s\n' "$line" | grep -qE '`(researched|risk)`'; then
      detail "$pat: no backtick-delimited disposition keyword on its own line"
      bad=$((bad+1))
      continue
    fi
    if printf '%s\n' "$line" | grep -qE '`researched`'; then
      printf '%s\n' "$line" | grep -qE 'F[0-9]+' \
        || { detail "$pat: researched without an F<n> reference"; bad=$((bad+1)); }
      printf '%s\n' "$line" | grep -qE 'research/[^ ]*[.]md' \
        || { detail "$pat: researched without a research/ file path"; bad=$((bad+1)); }
    else
      printf '%s\n' "$line" | grep -qiE 'owner' \
        || { detail "$pat: risk without an owner"; bad=$((bad+1)); }
      printf '%s\n' "$line" | grep -qiE 'timing' \
        || { detail "$pat: risk without a timing"; bad=$((bad+1)); }
    fi
  done
  if [ "$bad" -eq 0 ]; then
    pass "C4 known-unknown dispositions (4 items, each with disposition + evidence/owner)"
  else
    fail "C4 known-unknown dispositions ($bad gaps)"
  fi
}

# C5 — Serves Graph: derive the expected edge set from product.md, check each row's verdicts.
c5_serves() {
  local sec edges row verdict table_edges e bad src dst
  sec="$(extract_section "$REVIEW" "Serves Graph")"
  bad=0
  edges="$(grep -E '^- [A-Z]+[0-9]+ .*serves: [A-Z]+[0-9]+' "$PROJECT/product.md" \
           | sed -E 's/^- ([A-Z]+[0-9]+).*serves: ([A-Z]+[0-9]+).*/\1 -> \2/' || true)"
  if [ -z "$edges" ]; then
    detail "no serves: edges found in product.md"
    fail "C5 serves graph"
    return
  fi
  while IFS= read -r edge; do
    [ -z "$edge" ] && continue
    src="${edge%% -> *}"; dst="${edge##* -> }"
    row="$(printf '%s\n' "$sec" | grep -F "| $src -> $dst |" | head -1)"
    if [ -z "$row" ]; then
      detail "edge missing from Serves Graph: $edge"
      bad=$((bad+1))
      continue
    fi
    verdict="$(printf '%s\n' "$row" | awk -F'|' '{
      t = $3; a = $4
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", t); gsub(/^[[:space:]]+|[[:space:]]+$/, "", a)
      print (t ~ /^(yes|no)/ ? "T" : "-") (a ~ /^yes$/ ? "A" : "-")
    }')"
    if [ "$verdict" != "TA" ]; then
      detail "edge $edge lacks target-resolves/acyclic verdict (got $verdict)"
      bad=$((bad+1))
    fi
  done <<< "$edges"
  table_edges="$(printf '%s\n' "$sec" \
    | grep -E '^\| [A-Z]+[0-9]+ -> [A-Z]+[0-9]+ \|' \
    | sed -E 's/^\| ([A-Z]+[0-9]+ -> [A-Z]+[0-9]+) \|.*/\1/' || true)"
  while IFS= read -r e; do
    [ -z "$e" ] && continue
    printf '%s\n' "$edges" | grep -qF "$e" \
      || { detail "invented edge in Serves Graph: $e"; bad=$((bad+1)); }
  done <<< "$table_edges"
  printf '%s\n' "$sec" | grep -qiE 'graph is acyclic' \
    || { detail "Serves Graph does not state the graph is acyclic"; bad=$((bad+1)); }
  if [ "$bad" -eq 0 ]; then
    pass "C5 serves graph (all product.md edges listed with verdicts, acyclic stated)"
  else
    fail "C5 serves graph ($bad gaps)"
  fi
}

# C6 — Citation accuracy: first quoted sentence of each finding must exist verbatim
# (whitespace-normalised) in the doctrine file named on its own file: line.
c6_citations() {
  local sec rows id file seg nseg ncorpus prefix bad
  sec="$(extract_section "$REVIEW" "Findings")"
  rows="$(printf '%s\n' "$sec" | awk '
    /^### F[0-9]+/ { id = $0; sub(/^### /, "", id); sub(/[[:space:]].*$/, "", id); file = ""; ev = ""; next }
    /^file:/ { file = $0; sub(/^file:[ ]*/, "", file); next }
    /^evidence:/ {
      ev = $0; sub(/^evidence:[ ]*/, "", ev)
      q = ev; sub(/^[^"]*"/, "", q); sub(/".*$/, "", q)
      seg = q; sub(/ \.\.\. .*$/, "", seg)
      printf "%s\t%s\t%s\n", id, file, seg
    }
  ')"
  bad=0
  while IFS=$'\t' read -r id file seg; do
    [ -z "$id" ] && continue
    if [ ! -f "$PROJECT/$file" ]; then
      detail "$id: cited file not found: $file"
      bad=$((bad+1))
      continue
    fi
    nseg="$(printf '%s' "$seg" | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//')"
    ncorpus="$(sed -E 's/[[:space:]]+/ /g' "$PROJECT/$file")"
    prefix="${nseg:0:80}"
    if [ "${#prefix}" -lt 40 ]; then
      detail "$id: evidence quote too short to verify (${#prefix} chars)"
      bad=$((bad+1))
      continue
    fi
    if ! printf '%s' "$ncorpus" | grep -qF "$prefix"; then
      detail "$id: quote not found in $file: $prefix"
      bad=$((bad+1))
    fi
  done <<< "$rows"
  if [ "$bad" -eq 0 ]; then
    pass "C6 citation accuracy (every evidence quote located in its cited file)"
  else
    fail "C6 citation accuracy ($bad unlocated quotes)"
  fi
}

# C7 — Severity integrity: no blocker with a dispatchable verdict; most-severe first.
c7_severity() {
  local fsec vsec bad blockers ords
  fsec="$(extract_section "$REVIEW" "Findings")"
  vsec="$(extract_section "$REVIEW" "Build-Readiness Verdict")"
  bad=0
  blockers="$(printf '%s\n' "$fsec" | grep -c '^severity: blocker' || true)"
  if [ "${blockers:-0}" -gt 0 ] && printf '%s\n' "$vsec" | grep -qiE 'can be derived'; then
    detail "severity inflation: ${blockers} blocker finding(s) while verdict says a DAG can be derived"
    bad=$((bad+1))
  fi
  ords="$(printf '%s\n' "$fsec" | awk '
    function rank(s) { if (s == "blocker") return 0; if (s == "high") return 1; if (s == "medium") return 2; if (s == "low") return 3; return 99 }
    /^severity:/ {
      v = $0; sub(/^severity:[ ]*/, "", v); r = rank(v)
      if (n > 0 && r < prev) printf "  severity order violation: %s after rank %d (blocker=0, high=1, medium=2, low=3)\n", v, prev
      prev = r; n++
    }
    END { if (n == 0) print "  no severities found" }
  ')"
  if [ -n "$ords" ]; then printf '%s\n' "$ords"; bad=$((bad+1)); fi
  if [ "$bad" -eq 0 ]; then
    pass "C7 severity integrity (no inflation, ordered most-severe first)"
  else
    fail "C7 severity integrity ($bad gaps)"
  fi
}

# C8 field validators. Each prints detail lines and returns non-zero on a bad
# value. Parameterised by project dir so probes can use a temp-dir copy.

# Normalise a cited section name or a real heading to a comparable key. Both go
# through the same transform: drop a leading "§ " (citations) or "#+ " (headings),
# drop a trailing parenthetical requirement id such as (G1) or (U2, U3), trim,
# lowercase. This is derived from the corpus, never from a word list.
norm_section() {
  printf '%s' "$1" \
    | sed -E 's/^[[:space:]]*§[[:space:]]*//' \
    | sed -E 's/^[[:space:]]*#+[[:space:]]+//' \
    | sed -E 's/[[:space:]]*\([A-Z]+[0-9]+([[:space:]]*,[[:space:]]*[A-Z]+[0-9]+)*\)[[:space:]]*$//' \
    | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' \
    | tr '[:upper:]' '[:lower:]'
}

# Cached, normalised headings for a doctrine file. Keyed by the full path so the
# temp-dir project copies used by probes cannot collide with the live corpus.
declare -A HEADING_CACHE=()
file_headings() {
  local project="$1" path="$2" h key
  key="$project/$path"
  if [ -z "${HEADING_CACHE[$key]+x}" ]; then
    HEADING_CACHE[$key]=""
    while IFS= read -r h; do
      HEADING_CACHE[$key]="${HEADING_CACHE[$key]}$(norm_section "$h")
"
    done < <(grep -E '^#+[[:space:]]' "$key")
  fi
  printf '%s\n' "${HEADING_CACHE[$key]}"
}

# Dependency identity keys for a target spec. Unlike norm_section this KEEPS the
# trailing parenthetical id, so an edit to (A1) and an edit to (A16) in the same
# section are distinct; only a genuinely shared section/requirement collides.
# A part with no filename inherits the previous part's file.
deps_keys() {
  local target="$1" part path sec cur="" key
  local -a parts
  IFS=';' read -ra parts <<< "$target"
  for part in "${parts[@]}"; do
    part="$(printf '%s' "$part" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
    [ -n "$part" ] || continue
    path="$(printf '%s\n' "$part" | grep -oE '[A-Za-z0-9_.-]+\.md' | head -1 || true)"
    [ -n "$path" ] && cur="$path"
    [ -n "$cur" ] || continue
    case "$part" in
      *§*) sec="${part#*§}" ;;
      *) continue ;;
    esac
    sec="$(printf '%s' "$sec" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' | tr '[:upper:]' '[:lower:]')"
    [ -n "$sec" ] || continue
    printf '%s|%s\n' "$cur" "$sec"
  done
}

validate_target() {
  local target="$1" project="$2" bad=0 nf=0
  local part path sec current_file="" cnorm hnorm heading matched
  local -a parts
  IFS=';' read -ra parts <<< "$target"
  for part in "${parts[@]}"; do
    part="$(printf '%s' "$part" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
    [ -n "$part" ] || continue
    path="$(printf '%s\n' "$part" | grep -oE '[A-Za-z0-9_.-]+\.md' | head -1 || true)"
    [ -n "$path" ] && current_file="$path"
    if [ -z "$current_file" ]; then
      detail "target part names no doctrine file: ${part:0:60}"
      bad=$((bad+1)); continue
    fi
    # Existence is checked before the section so a path mutation still reports
    # the path defect, matching the other field validators' convention.
    if [ ! -f "$project/$current_file" ]; then
      detail "target path does not exist: $current_file"
      bad=$((bad+1)); continue
    fi
    case "$part" in
      *§*) sec="${part#*§}" ;;
      *) detail "target names no section: ${part:0:60}"; bad=$((bad+1)); continue ;;
    esac
    cnorm="$(norm_section "$sec")"
    if [ -z "$cnorm" ]; then
      detail "target section empty: ${part:0:60}"
      bad=$((bad+1)); continue
    fi
    matched=0
    while IFS= read -r hnorm; do
      [ -n "$hnorm" ] || continue
      if [ "$hnorm" = "$cnorm" ]; then matched=1; break; fi
      # A citation may extend a heading ("§ Traceability Notes and the affected
      # requirement rows" -> "## Traceability Notes"); quoted case patterns keep
      # the prefix test literal so headings like "[derived]" are not globs.
      case "$cnorm" in "$hnorm"*) matched=1; break ;; esac
      case "$hnorm" in "$cnorm"*) matched=1; break ;; esac
    done < <(file_headings "$project" "$current_file")
    if [ "$matched" -ne 1 ]; then
      detail "target section not found in $current_file: ${sec:0:60}"
      bad=$((bad+1))
    fi
    nf=$((nf+1))
  done
  if [ "$nf" -eq 0 ]; then
    detail "target names no section spec: ${target:0:70}"
    bad=$((bad+1))
  fi
  return "$bad"
}

validate_depends() {
  local value="$1" ids="$2" id="$3" tok bad=0
  value="$(printf '%s\n' "$value" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
  if [ -z "$value" ]; then
    detail "$id: depends on is blank"; return 1
  fi
  if ! printf '%s\n' "$value" | grep -qE '^(none|R[0-9]+([[:space:]]*,[[:space:]]*R[0-9]+)*)$'; then
    detail "$id: depends on must be 'none' or existing R-ids, got '${value:0:40}'"; return 1
  fi
  [ "$value" = none ] && return 0
  while IFS= read -r tok; do
    [ -z "$tok" ] && continue
    case " $ids " in *" $tok "*) ;; *) detail "$id: depends on unknown R-id $tok"; bad=$((bad+1)) ;; esac
    [ "$tok" = "$id" ] && { detail "$id: depends on itself"; bad=$((bad+1)); }
  done <<< "$(printf '%s\n' "$value" | grep -oE 'R[0-9]+' || true)"
  return "$bad"
}

validate_effort() {
  local value="$1" id="$2"
  value="$(printf '%s\n' "$value" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
  if printf '%s\n' "$value" | grep -qE '^[0-9]+([.][0-9]+)?[[:space:]]*[-–—][[:space:]]*[0-9]+([.][0-9]+)?[[:space:]]+(min|mins|minutes|h|hr|hrs|hours)$'; then
    return 0
  fi
  detail "$id: effort must be a numeric range (e.g. 15-30 min, 0.5-2 h), got '${value:0:40}'"
  return 1
}

# C8 — Backlog shape + value validation + resolves integrity + coverage.
# Sets global VB_BAD; prints only detail lines. Parameterised for probes.
validate_backlog() {
  local backlog="$1" review="$2" project="$3"
  local isec dsec fsec bad=0 count line id target_val depends_val effort_val rpart rid resolved="" hid ids
  local key owner depids processed=""
  local -A KEY_OWNERS=()
  if [ ! -f "$backlog" ]; then
    detail "backlog.md missing: $backlog"; VB_BAD=1; return
  fi
  isec="$(extract_section "$backlog" "Items")"
  dsec="$(extract_section "$backlog" "Deferred")"
  fsec="$(extract_section "$review" "Findings")"
  if ! printf '%s\n' "$isec" | grep -qE '^- +R[0-9]+ '; then
    detail "no R<n> items in the ## Items section"; VB_BAD=1; return
  fi
  count="$(printf '%s\n' "$isec" | grep -cE '^- +R[0-9]+ ' || true)"
  ids="$(printf '%s\n' "$isec" | grep -E '^- +R[0-9]+ ' | sed -E 's/^- +(R[0-9]+).*/\1/' | tr '\n' ' ')"
  # First pass: register which earlier item first owns each dependency key.
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    id="$(printf '%s\n' "$line" | sed -E 's/^- +(R[0-9]+).*/\1/')"
    target_val="$(printf '%s\n' "$line" | sed -nE 's/.*target:[[:space:]]*//p' | sed -E 's/[[:space:]]+—[[:space:]]+depends on:.*$//')"
    while IFS= read -r key; do
      [ -z "$key" ] && continue
      if [ -n "${KEY_OWNERS[$key]:-}" ]; then
        KEY_OWNERS[$key]="${KEY_OWNERS[$key]} $id"
      else
        KEY_OWNERS[$key]="$id"
      fi
    done < <(deps_keys "$target_val")
  done < <(printf '%s\n' "$isec" | grep -E '^- +R[0-9]+ ')
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    id="$(printf '%s\n' "$line" | sed -E 's/^- +(R[0-9]+).*/\1/')"
    processed="$processed $id"
    if ! printf '%s\n' "$line" | grep -qE '\[size[[:space:]]+[SML]\]'; then
      detail "$id: size must be exactly S, M or L"; bad=$((bad+1))
    fi
    target_val="$(printf '%s\n' "$line" | sed -nE 's/.*target:[[:space:]]*//p' | sed -E 's/[[:space:]]+—[[:space:]]+depends on:.*$//')"
    validate_target "$target_val" "$project" || bad=$((bad+1))
    depends_val="$(printf '%s\n' "$line" | sed -nE 's/.*depends on:[[:space:]]*//p' | sed -E 's/[[:space:]]+—[[:space:]]+effort:.*$//')"
    validate_depends "$depends_val" "$ids" "$id" || bad=$((bad+1))
    # Structural rule: "none" is legal only when no earlier item targets the
    # same file + section; if an earlier item shares a target, name its id.
    depids="$(printf '%s\n' "$depends_val" | grep -oE 'R[0-9]+' | tr '\n' ' ' || true)"
    while IFS= read -r key; do
      [ -z "$key" ] && continue
      for owner in ${KEY_OWNERS[$key]:-}; do
        [ "$owner" = "$id" ] && continue
        # Only an EARLIER item creates the obligation to name a dependency.
        case " $processed " in *" $owner "*) ;; *) continue ;; esac
        case " $depids " in
          *" $owner "*) ;;
          *) detail "$id: shares target section with $owner ($key) but 'depends on' does not name it"; bad=$((bad+1)) ;;
        esac
      done
    done < <(deps_keys "$target_val")
    effort_val="$(printf '%s\n' "$line" | sed -nE 's/.*effort:[[:space:]]*//p' | sed -E 's/[[:space:]]+—[[:space:]]+resolves:.*$//')"
    validate_effort "$effort_val" "$id" || bad=$((bad+1))
    rpart="$(printf '%s\n' "$line" | sed -nE 's/.*resolves:[[:space:]]*//p')"
    local found=0
    for rid in $(printf '%s' "$rpart" | grep -oE 'F[0-9]+' || true); do
      found=1
      printf '%s\n' "$fsec" | grep -qE "^### ${rid}([[:space:]]|$)" \
        || { detail "resolves: unknown finding id $rid"; bad=$((bad+1)); }
      resolved="$resolved $rid"
    done
    [ "$found" -eq 1 ] || { detail "$id: resolves names no finding id"; bad=$((bad+1)); }
  done < <(printf '%s\n' "$isec" | grep -E '^- +R[0-9]+ ')
  for hid in $(printf '%s\n' "$fsec" | awk '
      /^### F[0-9]+/ { id = $0; sub(/^### /, "", id); sub(/[[:space:]].*$/, "", id) }
      /^severity: (high|blocker)[[:space:]]*$/ { print id }
    '); do
    case " $resolved " in *" $hid "*) continue ;; esac
    # Only bullet-line deferral entries count. A prose sentence that merely
    # mentions F<n> (e.g. "F3→R1") is not a deferral and cannot cover a finding.
    if ! printf '%s\n' "$dsec" | grep -E '^[[:space:]]*[-*][[:space:]]' \
         | grep -qE "(^|[^0-9])$hid([^0-9]|$)"; then
      detail "high/blocker finding $hid neither resolved nor deferred"; bad=$((bad+1))
    fi
  done
  VB_COUNT="$count"
  VB_BAD=$bad
}

c8_backlog() {
  local file="${1:-$BACKLOG}" review="${2:-$REVIEW}" project="${3:-$PROJECT}"
  validate_backlog "$file" "$review" "$project"
  if [ "${VB_BAD:-1}" -eq 0 ]; then
    pass "C8 backlog shape (${VB_COUNT:-0} items, valid values, resolves intact, high/blocker covered)"
  else
    fail "C8 backlog shape (${VB_BAD} gaps)"
  fi
}

# C9 — Reference Matrix disposition consistency. The set of ids IMPLICATED in a
# contradiction is derived from the defining FINDINGS, not from row notes. The
# defining finding ids are still parsed from the disposition key (never hard-coded),
# so editing the key moves the bar. For each defining finding, the requirement ids
# on its section:/evidence:/consequence: lines are collected and validated against
# the 51 real rows read from product.md; id-like tokens that are not rows are
# ignored. The union must all be `contradictory`, and no `contradictory` row may be
# an orphan (outside the union with a note that cites no defining finding).
# Parameterised so probes can run on a temp-dir copy.
# Sets globals C9_BAD and C9_SET; prints only detail lines.
validate_matrix_consistency() {
  local review="$1" product="${2:-$PROJECT/product.md}"
  local sec key part defining fid bad=0 rows id disp note mentions cand row
  local implied="" product_ids fsec block fmt
  C9_SET=""

  sec="$(extract_section "$review" "Reference Matrix")"
  key="$(printf '%s\n' "$sec" | grep -m1 'Disposition key:' || true)"
  # Isolate the contradiction clause: text after `contradictory` =, up to its
  # sentence-ending period. Backticks stay literal because the sed is single-quoted.
  part="$(printf '%s\n' "$key" | sed -E 's/.*`contradictory`[[:space:]]*=[[:space:]]*//; s/[.].*$//')"
  defining="$(printf '%s\n' "$part" | grep -oE 'F[0-9]+' | sort -u | tr '\n' ' ')"
  if [ -z "$(printf '%s' "$defining" | tr -d '[:space:]')" ]; then
    detail "C9: cannot parse contradiction-defining finding ids from disposition key"
    C9_BAD=1
    return
  fi

  # The 51 authoritative ids come from the real rows in product.md, not from a
  # literal in this script. The fenced example in that file repeats G1/K1, but
  # sort -u makes the row set exact.
  product_ids="$(grep -oE '^- [A-Z]+[0-9]+ \[[a-z]+' "$product" \
                 | grep -oE '[A-Z]+[0-9]+' | sort -u | tr '\n' ' ')"

  # Build the implicated set from the finding bodies. Walk defining ids in
  # numeric order; within each finding sort its collected ids so the printed
  # set is deterministic and visibly derived rather than pasted in.
  fsec="$(extract_section "$review" "Findings")"
  for fid in $defining; do
    block="$(printf '%s\n' "$fsec" | awk -v pat="^${fid}([^0-9]|$)" '
      $0 ~ /^### / {
        head = $0; sub(/^###[[:space:]]+/, "", head); sub(/[[:space:]].*$/, "", head)
        if (inb) exit
        if (head ~ pat) { inb = 1; next }
      }
      inb { print }
    ')"
    [ -n "$block" ] || { detail "$fid: defining finding block not found in Findings"; bad=$((bad+1)); continue; }
    while IFS= read -r cand; do
      [ -z "$cand" ] && continue
      case " $product_ids " in
        *" $cand "*) ;;
        *) continue ;;  # id-like token that is not a real product.md row
      esac
      case " $implied " in *" $cand "*) ;; *) implied="$implied $cand" ;; esac
    done < <(printf '%s\n' "$block" \
             | grep -E '^(section|evidence|consequence):' \
             | grep -oE '[A-Z]+[0-9]+' | sort -u)
  done
  implied="$(printf '%s' "$implied" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
  fmt="$(printf '%s' "$implied" | sed -E 's/ /, /g')"
  C9_SET="{$fmt}"

  if [ -z "$implied" ]; then
    detail "C9: no requirement ids collected from the defining finding bodies"
    C9_BAD=$((bad+1))
    return
  fi

  rows="$(printf '%s\n' "$sec" | awk '
    /^\|/ {
      n = split($0, c, "|"); if (n < 5) next
      id = c[2]; gsub(/^[[:space:]]+|[[:space:]]+$/, "", id)
      if (id !~ /^[A-Z]+[0-9]+$/) next
      disp = c[4]; gsub(/^[[:space:]]+|[[:space:]]+$/, "", disp)
      note = c[5]; gsub(/^[[:space:]]+|[[:space:]]+$/, "", note)
      printf "%s\t%s\t%s\n", id, disp, note
    }')"

  # Assertion 1: every finding-implicated row must carry `contradictory`.
  # This is the check the note-only version lacked: a K3 row whose note cites
  # no finding could silently revert to `resolvable` and still pass.
  for id in $implied; do
    row="$(printf '%s\n' "$rows" | awk -F'\t' -v k="$id" '$1 == k { print; exit }')"
    if [ -z "$row" ]; then
      detail "$id: implicated by defining findings but missing from the matrix"
      bad=$((bad+1))
      continue
    fi
    disp="$(printf '%s\n' "$row" | awk -F'\t' '{ print $2 }')"
    if [ "$disp" != "contradictory" ]; then
      detail "$id: implicated by defining findings but disposition is '$disp'"
      bad=$((bad+1))
    fi
  done

  # Assertion 2: no orphan contradictory rows. A row may be `contradictory`
  # only if the findings implicate it, or its note cites a defining finding.
  # Assertion 3 (kept as a redundant guard): a note that cites a defining
  # finding must not describe a `resolvable` row.
  while IFS=$'\t' read -r id disp note; do
    [ -z "$id" ] && continue
    mentions=0
    for fid in $defining; do
      if printf '%s\n' "$note" | grep -qE "(^|[^0-9])${fid}([^0-9]|$)"; then mentions=1; break; fi
    done
    if [ "$disp" = "contradictory" ]; then
      case " $implied " in *" $id "*) ;; *)
        if [ "$mentions" -eq 0 ]; then
          detail "$id: contradictory but not implicated by any defining finding and note cites none"
          bad=$((bad+1))
        fi
        ;;
      esac
    elif [ "$mentions" -eq 1 ]; then
      detail "$id: note cites contradiction-defining finding but disposition is '$disp'"
      bad=$((bad+1))
    fi
  done <<< "$rows"
  C9_BAD=$bad
}

c9_matrix_consistency() {
  local review="${1:-$REVIEW}" product="${2:-$PROJECT/product.md}"
  validate_matrix_consistency "$review" "$product"
  if [ "${C9_BAD:-1}" -eq 0 ]; then
    pass "C9 matrix disposition consistency (implicated set derived from findings: ${C9_SET:-?}; every implicated row contradictory, no orphan contradictory rows)"
  else
    fail "C9 matrix disposition consistency (${C9_BAD} gaps; implicated set ${C9_SET:-?})"
  fi
}

echo "== C1 per-finding shape ==";          c1_finding_shape
echo "== C2 matrix rows ==";                c2_matrix
echo "== C3 verdict falsifiability ==";      c3_verdict
echo "== C4 known-unknown dispositions ==";  c4_unknowns
echo "== C5 serves graph ==";               c5_serves
echo "== C6 citation accuracy ==";          c6_citations
echo "== C7 severity integrity ==";         c7_severity
echo "== C8 backlog shape ==";              c8_backlog
echo "== C9 matrix disposition consistency =="; c9_matrix_consistency

# --- Mutation self-tests ---------------------------------------------------
# Every probe mutates a COPY in TMP_MUTATE. The live review.md/backlog.md are
# never written; the integrity guard below proves that.
mutation_self_tests() {
  local tmp="$TMP_MUTATE" out expect name
  echo "== mutation self-tests (temp-dir copies only) =="
  mkdir -p "$tmp/project"
  cp "$PROJECT"/*.md "$tmp/project/"

  run_backlog_probe() {
    name="$1"; expect="$2"; expr="$3"
    cp "$BACKLOG" "$tmp/backlog.md"
    sed -E "$expr" "$BACKLOG" > "$tmp/backlog.md"
    VB_BAD=0
    validate_backlog "$tmp/backlog.md" "$tmp/review.md" "$tmp/project" > "$tmp/out.txt"
    if [ "${VB_BAD:-0}" -gt 0 ] && grep -qiF -- "$expect" "$tmp/out.txt"; then
      pass "mutation probe: $name rejected"
    else
      fail "mutation probe: $name NOT rejected (VB_BAD=${VB_BAD:-0})"
      cat "$tmp/out.txt"
    fi
  }
  run_verdict_probe() {
    name="$1"; expect="$2"; script="$3"
    cp "$REVIEW" "$tmp/review.md"
    printf '%s\n' "$script" > "$tmp/mutate-verdict.awk"
    awk -f "$tmp/mutate-verdict.awk" "$REVIEW" > "$tmp/review-mut.md"
    VV_BAD=0
    validate_verdict "$tmp/review-mut.md" > "$tmp/out.txt"
    if [ "${VV_BAD:-0}" -gt 0 ] && grep -qiF -- "$expect" "$tmp/out.txt"; then
      pass "mutation probe: $name rejected"
    else
      fail "mutation probe: $name NOT rejected (VV_BAD=${VV_BAD:-0})"
      cat "$tmp/out.txt"
    fi
  }
  run_c9_probe() {
    name="$1"; expect="$2"; expr="$3"
    sed -E "$expr" "$REVIEW" > "$tmp/review-c9.md"
    C9_BAD=0; C9_SET=""
    validate_matrix_consistency "$tmp/review-c9.md" "$PROJECT/product.md" > "$tmp/out.txt"
    if [ "${C9_BAD:-0}" -gt 0 ] && grep -qiF -- "$expect" "$tmp/out.txt"; then
      pass "mutation probe: $name rejected"
    else
      fail "mutation probe: $name NOT rejected (C9_BAD=${C9_BAD:-0})"
      cat "$tmp/out.txt"
    fi
  }

  cp "$REVIEW" "$tmp/review.md"
  run_backlog_probe "target: unknown path" "target path does not exist" \
    '/^- R1 / s|target: [^—]+|target: NOWHERE\/FICTION.md |'
  run_backlog_probe "depends on: unknown id" "R99" \
    '/^- R1 / s|depends on: [^—]+|depends on: R99 |'
  run_backlog_probe "effort: TBD" "effort must be a numeric range" \
    '/^- R1 / s|effort: [^—]+|effort: TBD |'
  run_backlog_probe "size: XL" "size must be exactly" \
    '/^- R1 / s|\[size S\]|[size XL]|'
  run_backlog_probe "resolves: F99" "unknown finding id F99" \
    '/^- R1 / s|resolves: F3|resolves: F99|'
  run_verdict_probe "loose one-line verdict" "exactly one of" \
    '/^A DAG can be derived from this doctrine as written[.]/ { print "A DAG can proceed with three jobs."; next } { print }'
  run_verdict_probe "generic placeholder jobs" "placeholder first-job title" \
    '/^1[.] / { print "1. job one"; next } /^2[.] / { print "2. job two"; next } /^3[.] / { print "3. job three"; next } { print }'

  # 4a — nonsense section name that contains a real generic word ("Section").
  # The old validator passed because the word "section" occurs in product.md.
  run_backlog_probe "nonsense section with generic word" "target section not found" \
    '/^- R1 / s|target: [^—]+|target: product.md § Banana Section (G1) |'

  # 4b — drop the item resolution for a high finding while its number still
  # appears in a ## Deferred prose sentence. Only bullet entries may cover.
  run_backlog_probe "deferred prose covers dropped high finding" "neither resolved nor deferred" \
    '/^- R1 / s|resolves: F3|resolves: F14|'

  # 4c — turn a dependent item's "none" back to a free dependency while it
  # shares a target file+section with an earlier item (R10 shares R9's section).
  run_backlog_probe "dependent item claims none" "shares target section with" \
    '/^- R10 / s|depends on: R9|depends on: none|'

  # 4d — delete the falsifiability statement from the verdict section.
  run_verdict_probe "falsifiability statement removed" "does not state falsifiability" \
    '/^## Build-Readiness Verdict$/ { insec=1; print; next }
     insec && /^## / { insec=0 }
     insec && /falsifiable|this verdict is wrong/ { next }
     { print }'

  # 4e — replace the whole verdict body with the exact generic stub from the
  # task; it must be rejected (placeholder titles, no corpus references).
  run_verdict_probe "generic stub verdict body" "placeholder first-job title" \
    '/^## Build-Readiness Verdict$/ {
       print; print ""; print "A DAG can be derived."
       print "1. job one"; print "2. job two"; print "3. job three"
       skip=1; next
     }
     skip && /^## / { skip=0 }
     !skip { print }'

  # C9(a) — the exact test_critic repro: revert K3 to its original defective
  # state. Its old note cites no defining finding, so a note-only check cannot
  # see it; only a findings-derived implicated set catches the silent escape.
  run_c9_probe "C9 K3 reverted, note cites no finding" "implicated by defining findings" \
    '/^\| K3 \|/ s@\| contradictory \|.*@\| resolvable \| Declares serves: G1; harness is first-job material. \|@'

  # C9(b) — flip a different implicated row (G3) back to resolvable while
  # leaving its note byte-for-byte unchanged; C9 must still reject the row.
  run_c9_probe "C9 contradiction row flipped, note unchanged" "implicated by defining findings" \
    '/^\| G3 \|/ s@\| contradictory \|@\| resolvable \|@'
}
mutation_self_tests

# --- Artifact integrity guard: live artifacts must be byte-for-byte unchanged -
echo "== artifact integrity =="
REVIEW_SHA_END="$(hash_of "$REVIEW")"
if [ "$REVIEW_SHA_END" = "$REVIEW_SHA_START" ]; then
  pass "artifact integrity: review.md unchanged ($REVIEW_SHA_START)"
else
  fail "artifact integrity: review.md changed during this run"
  report_integrity_drift "$REVIEW" "$REVIEW_SHA_START" "$REVIEW_SHA_END" "$TMP_MUTATE/review.orig"
fi
BACKLOG_SHA_END="$(hash_of "$BACKLOG")"
if [ "$BACKLOG_SHA_END" = "$BACKLOG_SHA_START" ]; then
  pass "artifact integrity: backlog.md unchanged ($BACKLOG_SHA_START)"
else
  fail "artifact integrity: backlog.md changed during this run"
  report_integrity_drift "$BACKLOG" "$BACKLOG_SHA_START" "$BACKLOG_SHA_END" "$TMP_MUTATE/backlog.orig"
fi

echo "== read-only corpus (hash baseline taken at run start) =="
if sha256sum -c "$CORPUS_BASELINE" >/dev/null 2>&1; then
  pass ".tenet/project/** unmodified"
else
  fail ".tenet/project/** unmodified"
  sha256sum -c "$CORPUS_BASELINE" 2>&1 | grep -v ': OK$'
fi

echo
if [ "$FAIL" -eq 0 ]; then
  echo "RESULT: PASS (all checks green)"
  exit 0
else
  echo "RESULT: FAIL ($FAIL check(s) failed)"
  exit 1
fi
