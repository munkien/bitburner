# Mistakes

Fejl jeg er blevet rettet på. Læses ved start af hver opgave. Nyeste øverst.

Format pr. post: dato · hvad gik galt · korrekt adfærd · hvor det gælder.

<!-- Eksempel:
## 2026-01-01 — Gættede på timepris
- **Fejl:** Skrev en fakturaklad med antaget timepris i stedet for at spørge.
- **Korrekt:** Stop og stil maks. 3 korte spørgsmål når timepris mangler i kundefilen.
- **Gælder:** Alle faktura- og tilbudsopgaver.
-->

## 2026-12-15 — Fremdriften blev først rapporteret efter brugeren spurgte

- **Fejl:** Arbejdede igennem flere trin uden at starte en kørsel i Paseos Progress-panel, og panelet stod tomt, indtil brugeren bad om ETA og mindede om at bruge progress-værktøjerne.
- **Korrekt:** Start altid `progress_start` ved opgavens begrundelse, opret tickets pr. trin, opdater `progress_ticker` ved hvert nyt trin, læg deliverables ind og afslut med `progress_finish`. Det gælder også små opgaver.
- **Gælder:** Alle opgaver i repoet. Står nu i `AGENTS.md` regel 2.

## 2026-12-15 — Begyndte at flytte workers ud af home før scope var bekræftet

- **Fejl:** Opfattede «flyt ting ud af main.ts» som om alle langtidskørende module-workers også skulle flyttes væk fra `home`, og var nået at ændre launcherne, før brugeren præciserede at workers kan blive på `home` — kun hack-batcheren skal bruge alle servere.
- **Korrekt:** Bekræft scope og hvad der faktisk skal flyttes, før større refaktoreringer igangsættes; ryd op og gendan med det samme, når præciseringen kommer.
- **Gælder:** Arkitektur- og refaktoreringsopgaver, især når flere moduler berøres.
