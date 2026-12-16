# AGENTS.md

Du arbejder på Bitburner-automationssuiten i dette repo. Svar brugeren på dansk, kort og konkret. Kode, commits og tekniske docs skrives på engelsk.

## Ufravigelige regler

1. **Læs altid `MISTAKES.md` ved start af hver opgave.** Når brugeren retter dig, eller du opdager en fejl undervejs, log den straks i `MISTAKES.md` i det fastlagte format — nyeste øverst. Format og eksempler står i filen.
2. **Brug altid Paseos progress-værktøjer detaljeret — også ved små opgaver.**
   - Start hver opgave med `progress_start` med en sigende titel, subtitle og `itemLabel`.
   - Opret en ticket pr. reelt trin med `progress_ticket_add` med titel, estimat i minutter, status og eventuel `source`.
   - Opdater tickets med `progress_ticket_update`, når et trin går i gang, skifter stage, bliver færdigt eller bliver blokeret. Brug `progress`/`detail`/`eta` ved længere kørsler.
   - Opdater `progress_ticker` ved hvert nyt trin, så panelet altid viser, hvad du laver lige nu.
   - Tilføj `progress_deliverable_add` for hver fil, rapport eller link brugeren kan gennemse.
   - Afslut først med `progress_finish` med én præcis linje om udfaldet, når opgaven er slut, alle tickets er `done` eller `skipped`, og der ikke er åbne spørgsmål.
   - Panelet er brugerens eneste indsigt i fremdriften. Start kørslen i den worktree/session hvor arbejdet faktisk foregår.
3. **Læs kilden før du ændrer den.** `docs/product.md` er kravledgeren; `STATUS.md`, `docs/ROADMAP.md` og relevante specs/research-noter beskriver den aktuelle tilstand. Spørg i stedet for at gætte, når et krav eller en grænseflade er uklar.
4. **Bevar sikkerheds- og arkitekturreglerne.** Ingen hemmeligheder i repoet; slet aldrig filer i spillet; ingen magiske thresholds uden for config (C1); følg de eksisterende mønstre med pure strategi, guarded executor, separate workers og fake NS.
5. **Verificér før du melder færdig.** Kør de relevante gates: `npm run typecheck`, `npm run lint`, `npm test` og `npm run test:acceptance`. Når spillogikken ændres, genbyg `game-upload/` med `node tools/push.mjs`. Rapportér kun det, der faktisk er kørt og bestået.
6. **Opdater dokumentationen sammen med ændringen.** Ændrer du adfærd, konfiguration eller kendte grænser, opdatér `STATUS.md` og relevante docs i samme arbejdsgang.
7. **Commit i afgrænsede bid.** Undlad at committe lokale værktøjsfiler som `.codex/`, `.mcp.json`, `.vitest/` og `opencode.json`. Push kun når brugeren beder om det.
8. **Build → Review → Test med adskilte agenter.** Hver issue eller større ændring gennemløber tre roller i rækkefølge: en Build-agent implementerer og committer, en uafhængig Review-agent læser diffen read-only, og en tredje Test-agent verificerer hver acceptance-kriterium og kører de fulde gates. Ingen agent godkender sit eget arbejde. Build retter fund i nye commits, og Review/Test gentages indtil alt er grønt. Roller, overdragelse og evidenskrav står i `docs/process.md`.

## Hurtig oversigt

- Produktkrav: `docs/product.md`
- Arkitektur og testregler: `docs/architecture.md`, `docs/testing.md`
- Næste skridt: `docs/ROADMAP.md`
- Nuværende status: `STATUS.md`
- Byg upload til spillet: `node tools/push.mjs`
- Fulde gates: `npm run typecheck && npm run lint && npm test && npm run test:acceptance`
