<!-- Open Megalomania — modified fork of Open Historia, 2026-12-29. Licensed AGPL-3.0-or-later; see LICENSE. -->

# OpenAI Compatible as the First-Run Default

> **Open Megalomania fork document (modified 2026-12-29).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

**Date:** 2026-12-29 (Asia/Singapore)
**Branch:** `feat/openai-compatible-default`, stacked on `feat/m1-mapfacts-ledger` (`84e80705`)
**Scope:** Make the open protocol the default AI setup for a new game, and stop presenting Gemini as the default/free option.

## Why Gemini was the default

It was upstream Open Historia's choice, not a fork decision:

- `DEFAULT_PROVIDER` in `src/Game/AI/providerConfig.js` was `"gemini"`.
- On first launch the legacy-settings migration created a key-less Gemini connection and seeded `GEMINI_DEFAULT_CHAIN` (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`) as the Fallback list.
- The start-of-game prompt (`apiSetupPrompt.jsx`) opened on three cards with **Gemini — "Best free option"** first and a Google AI Studio tutorial; this dates to an upstream owner request on 2026-11-07.
- The earlier secure-connections work reordered the Settings provider catalog so **OpenAI Compatible** already sits first, but that catalog order did not change `DEFAULT_PROVIDER`, the migration default, or the first-run cards.

Gemini's free tier is rate-limited and not a dependable default, and most local servers and open models speak the OpenAI-compatible protocol. The fork now defaults to that protocol.

## What changed

### Default provider and fresh install

- `DEFAULT_PROVIDER = "openai-compatible"` in `src/Game/AI/providerConfig.js`.
- The OpenAI Compatible endpoint setting no longer carries `http://localhost:11434/v1` as a migration default. The setup form offers that address as its starting value; a fresh install has **no endpoint** and therefore reads as unconfigured (`isFallbackListConfigured() === false`), so the setup prompt still asks for one.
- A fresh storage now migrates to one blank OpenAI Compatible Connection and one blank entry (`model: ""`, `endpoint: ""`). Saving an endpoint completes that Connection rather than creating a duplicate.
- `readAiSetup` in `src/Game/GameUI/main.jsx` falls back to `DEFAULT_PROVIDER` instead of the hard-coded `"gemini"`.
- **Existing installs are unchanged**: an old `api_provider: "gemini"` (or any stored provider) migrates exactly as before, and an existing Connection/Fallback list is never rewritten. Untouched old Gemini installs keep the Gemini default chain.

### First-run prompt

`src/Game/GameUI/apiSetupPrompt.jsx` now opens on:

| Card | Label | What it opens |
|---|---|---|
| **OpenAI Compatible** | Local servers and open models | Endpoint form directly: API endpoint prefilled `http://localhost:11434/v1`, optional API key, optional model. No provider select. A local endpoint shows "My key has no request limit: On" and sets the switch on save. |
| **Command Code** | Best quality option | Unchanged: GOAT plan link, API keys page, key only (address and GLM 5.3 Flash filled in). |
| **Custom** | Gemini, OpenAI, Anthropic, or any provider | Provider select with all gateways and native providers; choosing Gemini shows its key guide and tutorial. |

- The chooser intro now names the default: "…OpenAI Compatible has a server endpoint missing." No "Best free option" text and no Gemini default card remain.
- Gemini is still fully supported under **Custom**; its key guide and the privacy-preserving tutorial (YouTube frame only after the press, no thumbnail requests) are unchanged, except the guide no longer says "A Gemini key is free."
- Saving the OpenAI Compatible choice with the prefilled local endpoint needs no key and touches no secret-broker endpoint; it writes one connection `{ provider: "openai-compatible", endpoint: "http://localhost:11434/v1" }` and an entry whose blank model means "pick a chat model from the server".
- The API endpoint, key and model steps use the same secret-store path as Custom; keys are stored server-side as references and never in browser storage.

### Notice, catalog and tests

- New top update notice `2026-12-openai-compatible-default` ("Start with your own model", minor, 2026-12-29, beta) in `src/Game/GameUI/updates/notes.js`; preview at `?updateNotice=2026-12-openai-compatible-default`.
- `public/lang/catalog-en.json` +9 entries for the new labels, helper text and notice lines (15,353 → 15,362 total).
- Updated tests: `providerConfig.test.js` (fresh default now blank OpenAI Compatible; explicit Gemini installs and migrations unchanged), `apiSetupChoices.test.js` (cards/endpoint flow/save/Gemini under Custom/switch behavior), `runtime/settingsLog.test.js` (fresh default has no request limit, so lookups are active), `ledgerUiArchitecture.test.js` (later notices may sit above the Ledger notice). `apiSetupVideo.test.js` still passes unchanged.

## Verification

| Check | Result |
|---|---|
| Full test suite (`npm test`) | **8,954 tests, 8,950 pass, 0 fail, 2 skipped, 2 todo** |
| Client build (`npm run build`) | Passed, exit 0 |
| ESLint on changed files | 0 errors |
| `git diff --check` | Clean |
| Real-browser smoke (isolated demo server `http://127.0.0.1:3018`, fresh headless profile) | Passed: first card OpenAI Compatible, intro names it, no "Best free option"/Gemini card; endpoint prefilled `http://localhost:11434/v1`; optional key/model present; switch on; Save and play closes the prompt; one OpenAI Compatible connection + one entry written; no raw secrets; phone 390×844 no horizontal overflow; notice preview shown |
| Local model inference itself | Not exercised in this pass: a server at `http://localhost:11434/v1` was not running, so this verifies setup/configuring, not a live model call |

### Screenshots and report

In [`analysis/setup-ux/`](setup-ux/):

| File | Shows |
|---|---|
| [setup-openai-chooser.png](setup-ux/setup-openai-chooser.png) | Desktop chooser: OpenAI Compatible first, Command Code, Custom. |
| [setup-openai-chooser-phone.png](setup-ux/setup-openai-chooser-phone.png) | Phone chooser (390×844). |
| [setup-openai-endpoint.png](setup-ux/setup-openai-endpoint.png) | Desktop endpoint-first OpenAI Compatible step. |
| [setup-openai-endpoint-phone.png](setup-ux/setup-openai-endpoint-phone.png) | Phone OpenAI Compatible step. |
| [update-notice-openai-compatible-default.png](setup-ux/update-notice-openai-compatible-default.png) | Desktop notice "Start with your own model". |
| [update-notice-openai-compatible-default-phone.png](setup-ux/update-notice-openai-compatible-default-phone.png) | Phone notice. |
| [openai-default-report.json](setup-ux/openai-default-report.json) | Card order/text, endpoint value, switch state, saved connection/entry, phone overflow checks, notice text. |

The live server on `:3000` and the user's save were not used; the demo server on `:3018` served only UI reads for these captures.

## What this does not do

- It does not remove or downgrade Gemini support: it remains under Custom with its guide.
- It does not auto-discover a local model or start Ollama/LM Studio; it asks for the endpoint and lets a blank model mean "ask the server".
- It does not touch existing conversations/connections or migration history.
