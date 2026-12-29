# Secure connections patch — verification notes

Branch: `feat/secure-connections`  
Date: 2026-12-29

## What this branch changes

- AI provider keys are stored by the local game server, not in browser storage.
  On Windows the vault uses the current user's DPAPI credentials
  (`server/aiSecrets.js`), writing ciphertext and the endpoint binding to
  `<data dir>/ai-secrets.json`. Other platforms are session-only unless an
  OS-backed crypto implementation is supplied.
- The browser holds only an opaque `ohref-v1-<connectionId>` reference in
  `ai_connections`. `updateConnection` rejects raw keys, and
  `purgeLegacyBrowserSecrets` removes keys left by older builds; they must be
  pasted again in Settings.
- `POST /api/ai/relay` resolves a stored-key reference only from loopback, only
  for the origin/path the key was saved with, and never more than one reference
  per request. The key is never returned by the secrets API.
- Settings → AI → Connections now has write-only key entry (Save / Replace /
  Remove), a Test connection button, configurable auth style, and non-secret
  custom headers. OpenAI-compatible and Anthropic-compatible endpoints accept a
  base URL or a full `/chat/completions` / `/messages` URL.
- The provider catalog now puts **Gateways and self-hosted** first, with
  **OpenAI Compatible** at the top, followed by Anthropic Compatible, then the
  native APIs and the subscription Agent. Its scroll box has an always-reserved,
  clearly visible scrollbar and a “Scroll the list to see every provider” cue.
- Native OpenAI, Anthropic and Gemini requests go through the local relay when
  their key is stored; compatible zero-key local endpoints still work directly.
- A player-facing update notice is in `src/Game/GameUI/updates/notes.js`
  (`2026-12-secure-connections`), with its interface strings added to
  `public/lang/catalog-en.json`.

## Automated checks

Run from the fork root on 2026-12-29:

| Check | Result |
|---|---|
| `npm test` | **8871 tests, 8867 pass, 0 fail**, 2 skipped, 2 todo (54.6 s) |
| `node --test server/aiEndpoint.test.js server/aiSecrets.test.js server/aiSecretRelay.test.js` | 50 pass, 0 fail |
| `node --test src/Game/AI/compatibleRequest.test.js src/Game/AI/secretStore.test.js src/Game/AI/connectionTest.test.js` | 67 pass, 0 fail |
| `node --test src/Game/AI/providerConfig.test.js src/Game/GameUI/apiSetupChoices.test.js src/Game/AI/promptNamesNotIds.test.js` | 63 pass, 0 fail |
| `node --test src/Game/GameUI/updates/updateNotices.test.js src/noGradients.test.js src/runtime/i18nCatalog.test.js` | 13 pass, 0 fail |
| `npm run build` | passed (41.9 s) |
| ESLint on changed/new files | exit 0, one pre-existing `react-hooks/set-state-in-effect` warning at `settings.jsx` provider catalog |
| `git diff --check` | clean |

The server relay suite covers the real server process, a fake upstream, real
DPAPI persistence on Windows, ref substitution in headers and query, refusal of
other origins/ports/path prefixes, multiple refs, unknown refs, deletion, and a
cold restart. See `server/aiSecretRelay.test.js`.

## Manual / UI evidence

### Real Erebus endpoint

With the game server on port 3000 and Erebus at
`http://127.0.0.1:11447/v1`, Settings → AI → Connections → Edit “Erebus local”
→ **Test connection** returned:

`Connection works (Erebus-RP-Engine-26B-A4B-Q8). 1 model visible; reply: “OK.”. (6285 ms)`

The connection had no saved key, so this exercised the relay path for a
zero-key local compatible endpoint.

### Save key and test through the real broker

A separate headless-Chrome run used a local OpenAI-compatible stub on
`http://127.0.0.1:11555/v1` that accepts only a made-up demo key. Through the
built Settings UI it typed the demo key, clicked Save key, then Test connection:

- Test result: `Connection works (stub-local-model). 1 model visible; reply: “STUB OK”. (4 ms)`
- Browser `ai_connections` stored `apiKey: "ohref-v1-conn_stub_demo"`; the raw
  demo key was absent from all of `localStorage`.
- `GET /api/ai/secrets` returned only `{ id, persisted, updatedAt }`.
- `server/data/ai-secrets.json` held a DPAPI ciphertext (328 base64 chars), the
  binding `{ provider: openai-compatible, origin: http://127.0.0.1:11555,
  pathPrefix: /v1 }`, and did **not** contain the plaintext key.
- The demo secret was deleted from the vault after the run; `GET /api/ai/secrets`
  then returned `{"secrets":[]}`.

Machine-readable output: `analysis/secure-ui/evidence-report.json`.

### Screenshots

- `analysis/secure-ui/settings-key-saved.png` — key stored, write-only field
  empty with “Stored — paste a new key to replace it”, Replace key / Remove saved
  key buttons, row shows “key stored”.
- `analysis/secure-ui/settings-secure-connection.png` — Test connection success
  message in the built UI.
- `analysis/secure-ui/update-notice-secure-connections.png` — update notice,
  desktop width.
- `analysis/secure-ui/update-notice-secure-connections-phone.png` — update
  notice at 390 px.
- `analysis/secure-ui/provider-panel-top.png` — provider catalog at the top:
  OpenAI Compatible first, visible scrollbar, scroll cue.
- `analysis/secure-ui/provider-panel-bottom.png` — the same catalog scrolled to
  the end: OpenAI, Anthropic and Your own Agent.
- `analysis/secure-ui/provider-panel-phone.png` — the catalog at 390 px, with
  the scrollbar and cue still visible.

### Provider catalog measurements

Headless Chrome checks of the built Settings panel recorded:

- provider order: OpenAI Compatible, Anthropic Compatible, Gemini, OpenAI,
  Anthropic, Your own Agent;
- group order: Gateways and self-hosted, Native APIs, Your subscription;
- the first provider is OpenAI Compatible and marked Active;
- the catalog is 444 px tall inside a 208 px viewport, and scrolls its full
  236 px range;
- computed `scrollbar-width` is `auto` with a visible track/thumb colour
  (`rgba(255, 255, 255, 0.42)` on `rgba(255, 255, 255, 0.07)`), and the cue is
  present.

Machine-readable output: `analysis/secure-ui/provider-panel-report.json`.

## Limits and follow-ups

- The hosted website build has no per-user OS-backed vault. Saved keys are
  intentionally unavailable there; the UI says they need the desktop app or the
  local server. Local models without a key still work.
- On platforms without an OS-backed store (non-Windows here), keys are kept for
  the server process session only. An encrypted file copied from another
  platform is reported clearly and is not overwritten.
- Anthropic batch submission is disabled for stored-key connections because the
  batch protocol does not go through the relay; those calls run synchronously.
- A local process running as the same OS user can ask the relay to call the
  bound endpoint, but the secrets API never returns the key itself. The vault
  file is bound to the connection's provider/origin/base path.
- No pull request was opened by this run; the branch was committed and pushed.
