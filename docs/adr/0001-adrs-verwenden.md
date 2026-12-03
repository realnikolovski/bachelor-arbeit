# ADR-0001: Architekturentscheidungen als ADRs dokumentieren

- **Status:** akzeptiert
- **Datum:** 2026-12-03
- **Betrifft:** alle

## Kontext

Der Prototyp entsteht parallel zur schriftlichen Arbeit unter hohem Zeitdruck (3 Wochen).
Entscheidungen müssen nachvollziehbar sein, damit sie in Kapitel 4 (Systementwurf) und
Kapitel 5 (Implementierung) begründet werden können.

## Entscheidung

Jede relevante Architektur- oder Technologieentscheidung wird als nummerierte Markdown-Datei
in `docs/adr/` festgehalten (Vorlage: `0000-vorlage.md`). Probleme, Fehlschläge und
Fehlinformationen, die keine Entscheidung sind, kommen in `docs/ENTWICKLUNGSLOG.md`.

## Betrachtete Alternativen

| Option | Vorteile | Nachteile |
|---|---|---|
| ADR | leichtgewichtig, versioniert, direkt zitierbar | keine Gesamtsicht |
| arc42 | vollständige Architekturdoku | zu umfangreich für 3 Wochen |

## Konsequenzen

Geringer Mehraufwand pro Entscheidung. Die Gesamtarchitektur wird in der Arbeit selbst
(Kap. 4) beschrieben, nicht in einem separaten Dokument.
