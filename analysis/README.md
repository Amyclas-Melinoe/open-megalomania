<!-- Open Megalomania — modified fork of Open Historia, 2026-12-29. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Open Megalomania — Fork Planning and Evidence

> **Open Megalomania fork document (modified 2026-12-29).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

These documents are fork-specific planning material, not upstream Open Historia documentation.

- [System analysis](open-historia-system-analysis.md) — architecture, turn/AI pipeline, world state, authoring seams, and fork attachment points in the upstream code.
- [Fork plan](open-megalomania-fork-plan.md) — the Open Megalomania direction: abundant vs. constrained ledger, map-agnostic generation, scoped task execution, endgame milestones, and licensing rules.
- [M0 baseline flight check](m0-baseline-flight-check.md) — measured install/build/test/server/FMG/local-model baseline and remaining caveats.
- [M0 local-model skip evidence](m0-local-skip-summary.json) — persisted round 2 / event / simulation-history evidence from the six-hour local Erebus skip.
- [Secure connections verification](secure-connections-check.md) — the encrypted local key vault, compatible endpoints, provider catalog, diplomacy self-chat fix, test results and screenshots.
- [M1 vertical slice](m1-vertical-slice.md) — MapFacts v1, the pure economy ledger engine, engine-only time skip, and the read-only Ledger workspace with desktop/phone screenshots and reports.
- [OpenAI Compatible default setup](openai-compatible-default.md) — why Gemini was the first-run default, the endpoint-first onboarding that replaced it, and desktop/phone evidence.
- [Map-bound tokens v0](map-token-layer.md) — resource nodes and production buildings on MapFacts regions, token-scoped tracked variables, reserves, ownership transfer, build/expand/retool commands with cost and time, the Ledger Sites section, and a real-map demo.
- [Modern economy model](modern-economy-model.md) — the scenario-level modern industrial ruleset design (offices → GDP, mines/electricity/manufacturing, production lines, payroll, welfare, equipment table) developed from the Emutopia vs Kiwiland tabletop ruleset and procurement workbook.
- [Modern equipment table](modern-equipment-table.md) — the 97-row first-pass bill of materials (IC-days, metals, rare materials, parts, manpower) and the 90-entry catalog the engine ships (`modern-equipment.json` is the machine-readable copy).
- [Modern industrial economy + economy map sites](modern-industry.md) — the engine (`definition.modern`, production lines, payroll/workforce, welfare/population, equipment stockpiles), the Workshop Economy panel and MarkerPopup binding, map icons for economy sites, the Ledger's new sections, and real-UI evidence in [modern-industry-ui/](modern-industry-ui/).
- [Construction lines + Construction player UI](construction-lines.md) — the spec and implementation of construction lines (IC-days + materials + payroll, shared factory pool, automatic completion into map sites), generic per-token inputs with offices on electricity, the new player Construction drawer, and real-UI evidence in [construction-ui/](construction-ui/).
- [Playable modern economy follow-ups](playable-modern-followups.md) — the Industry drawer (production lines, retool/change product, tax rate), expand/retool construction jobs on existing sites with completion events, live factory-pool capacity, the Emutopia vs Kiwiland scenario verification, real-UI evidence in [playable-modern-ui/](playable-modern-ui/), and the bugs found and fixed while playing it.
- [Emutopia vs Kiwiland scenario](../scenarios/emutopia-kiwiland/README.md) — the standalone scenario bundle rebuilt on real Australia / New Zealand / New Caledonia geography (15 regions, 58 economy sites, 5 oil rigs, 72 markers, 17 cities, 8 starting formations), import instructions, opening strategy, build/verify script and evidence.
- [War economy, oil rigs and real geography](war-economy-followups.md) — the scenario rebuilt on real Australia / New Zealand / New Caledonia geometry (15 regions, 58 sites), Onshore and Offshore Oil Rigs feeding the Oil / Gas stockpile, player demolition, occupation/ capture/ combat destruction of buildings, the updated notice and catalog, and real-UI evidence in [war-economy-ui/](war-economy-ui/).
- [Map and region site actions](map-site-actions.md) — Expand / Retool / Demolish on a site's map card, a Construction shortcut on owned region cards, a searchable existing-site picker grouped by region, the `2026-12-map-site-actions` notice, cleanup of the old live save, and real-UI evidence in [map-site-actions-ui/](map-site-actions-ui/).
- [Ledger-mode Country panel](country-economy-tab.md) — the legacy AI-assessed Economy tab (measured at ~$1.95T GDP against the engine's ~$174.5B) is hidden in modern-ledger games and replaced by a Ledger shortcut; narrative games keep the old tab; the `2026-12-country-economy-ledger` notice and real-UI evidence in [country-economy-tab-ui/](country-economy-tab-ui/).

Full local test/build logs were retained in the working workspace during M0 and M1 and are deliberately not committed.
