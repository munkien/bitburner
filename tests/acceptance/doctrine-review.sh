#!/usr/bin/env bash
# Structure-aware acceptance checks for .tenet/runs/2026-11-18-doctrine-review.
# Every check parses an artifact's own sections/rows, never a whole-file keyword grep.
# Run from the project root: bash tests/acceptance/doctrine-review.sh
set -u

RUN=".tenet/runs/2026-11-18-doctrine-review"
REVIEW="$RUN/review.md"
BACKLOG="$RUN/backlog.md"
PRODUCT=".tenet/project/product.md"
FAIL=0

pass()    { printf 'PASS  %s\n' "$1"; }
fail()    { printf 'FAIL  %s\n' "$1"; FAIL=$((FAIL+1)); }
detail()  { printf '  %s\n' "$1"; }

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

# C3 — Verdict falsifiability, scoped to the Build-Readiness Verdict section.
c3_verdict() {
  local sec bad form joblines cnt ords
  sec="$(extract_section "$REVIEW" "Build-Readiness Verdict")"
  bad=0
  if printf '%s\n' "$sec" | grep -qiE 'can be derived|a DAG can'; then
    form=can
  elif printf '%s\n' "$sec" | grep -qiE 'cannot be derived|cannot derive|can.t be derived'; then
    form=cannot
  else
    detail "verdict names neither allowed form"
    fail "C3 verdict falsifiability"
    return
  fi
  if [ "$form" = can ]; then
    joblines="$(printf '%s\n' "$sec" | grep -E '^[[:space:]]*([0-9]+\.[[:space:]]|[-*][[:space:]])' || true)"
    cnt="$(printf '%s\n' "$joblines" | grep -c . || true)"
    if [ "${cnt:-0}" -lt 3 ]; then
      detail "can-form needs >= 3 first-job titles in order; found ${cnt:-0}"
      bad=$((bad+1))
    fi
    ords="$(printf '%s\n' "$joblines" | awk '
      /^[[:space:]]*[0-9]+\./ {
        v = $0; sub(/^[[:space:]]*/, "", v); sub(/\..*$/, "", v); k++
        if ((v + 0) != k) printf "  first-job numbers out of order: %s\n", v
      }
      END { if (k > 0 && k < 3) printf "  fewer than 3 numbered first jobs\n" }
    ')"
    if [ -n "$ords" ]; then printf '%s\n' "$ords"; bad=$((bad+1)); fi
  else
    printf '%s\n' "$sec" | grep -qE '(overview|architecture|product|testing|design)[.]md' \
      || { detail "cannot-form must name a doctrine file to edit"; bad=$((bad+1)); }
    printf '%s\n' "$sec" | grep -qE 'section|§' \
      || { detail "cannot-form must name a section to edit"; bad=$((bad+1)); }
    printf '%s\n' "$sec" | grep -qE 'F[0-9]+' \
      || { detail "cannot-form must name the F<n> id it closes"; bad=$((bad+1)); }
  fi
  if [ "$bad" -eq 0 ]; then
    pass "C3 verdict falsifiability ($form form, concrete/disprovable)"
  else
    fail "C3 verdict falsifiability ($bad gaps)"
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
  edges="$(grep -E '^- [A-Z]+[0-9]+ .*serves: [A-Z]+[0-9]+' "$PRODUCT" \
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
  # No invented edges: every table edge must be one product.md declares.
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
    if [ ! -f ".tenet/project/$file" ]; then
      detail "$id: cited file not found: $file"
      bad=$((bad+1))
      continue
    fi
    nseg="$(printf '%s' "$seg" | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//')"
    ncorpus="$(sed -E 's/[[:space:]]+/ /g' ".tenet/project/$file")"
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

# C8 — Backlog shape (## Items only) + resolves referential integrity + high/blocker coverage.
c8_backlog() {
  local isec dsec fsec bad count line rpart rid resolved hid
  if [ ! -f "$BACKLOG" ]; then
    fail "C8 backlog shape (backlog.md missing)"
    return
  fi
  isec="$(extract_section "$BACKLOG" "Items")"
  dsec="$(extract_section "$BACKLOG" "Deferred")"
  fsec="$(extract_section "$REVIEW" "Findings")"
  bad=0
  if ! printf '%s\n' "$isec" | grep -qE '^- +R[0-9]+ '; then
    detail "no R<n> items in the ## Items section"
    fail "C8 backlog shape"
    return
  fi
  count="$(printf '%s\n' "$isec" | grep -cE '^- +R[0-9]+ ' || true)"
  resolved=""
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    for field in 'size [SML]' 'target:' 'depends on:' 'effort:' 'resolves:'; do
      printf '%s\n' "$line" | grep -qiE "$field" \
        || { detail "item missing '$field': ${line:0:70}"; bad=$((bad+1)); }
    done
    rpart="$(printf '%s\n' "$line" | sed -nE 's/.*resolves:[[:space:]]*//p')"
    for rid in $(printf '%s' "$rpart" | grep -oE 'F[0-9]+' || true); do
      printf '%s\n' "$fsec" | grep -qE "^### ${rid}([[:space:]]|$)" \
        || { detail "resolves: unknown finding id $rid"; bad=$((bad+1)); }
      resolved="$resolved $rid"
    done
  done < <(printf '%s\n' "$isec" | grep -E '^- +R[0-9]+ ')
  # Every blocker/high finding must be resolved by an item or listed under Deferred.
  for hid in $(printf '%s\n' "$fsec" | awk '
      /^### F[0-9]+/ { id = $0; sub(/^### /, "", id); sub(/[[:space:]].*$/, "", id) }
      /^severity: (high|blocker)[[:space:]]*$/ { print id }
    '); do
    case " $resolved " in *" $hid "*) continue ;; esac
    printf '%s\n' "$dsec" | grep -qE "(^|[^0-9])$hid([^0-9]|$)" \
      || { detail "high/blocker finding $hid neither resolved nor deferred"; bad=$((bad+1)); }
  done
  if [ "$bad" -eq 0 ]; then
    pass "C8 backlog shape (${count} items, valid resolves, high/blocker covered)"
  else
    fail "C8 backlog shape ($bad gaps)"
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
