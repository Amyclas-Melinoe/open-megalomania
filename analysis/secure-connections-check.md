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
- Diplomatic chats no longer open on the player's own country: the region popup
  and Country panel hide the chat control there (the Advisor Report, Stats and
  country intel stay), and the chat opener refuses such a target from any other
  caller. A direct thread's `countries` list holds only the non-player side, so
  a self-addressed thread had nobody to answer and every line failed with
  “This chat has no valid counterpart.” Existing self-only threads are closed
  once the player's country is known, so they leave Contacts while the record
  stays in storage as history.
- Native OpenAI, Anthropic and Gemini requests go through the local relay when
  their key is stored; compatible zero-key local endpoints still work directly.
- A player-facing update notice is in `src/Game/GameUI/updates/notes.js`
  (`2026-12-secure-connections`), with its interface strings added to
  `public/lang/catalog-en.json`.

## Automated checks

Run from the fork root on 2026-12-29:

| Check | Result |
|---|---|
| `npm test` | **8875 tests, 8871 pass, 0 fail**, 2 skipped, 2 todo (51.5 s) |
| `node --test server/aiEndpoint.test.js server/aiSecrets.test.js server/aiSecretRelay.test.js` | 50 pass, 0 fail |
| `node --test src/Game/AI/compatibleRequest.test.js src/Game/AI/secretStore.test.js src/Game/AI/connectionTest.test.js` | 67 pass, 0 fail |
| `node --test src/Game/AI/providerConfig.test.js src/Game/GameUI/apiSetupChoices.test.js src/Game/AI/promptNamesNotIds.test.js` | 63 pass, 0 fail |
| `node --test src/runtime/gameState.chatCounterparts.test.js src/Game/GameUI/ownCountryChat.test.js` | 4 pass, 0 fail |
| `node --test src/Game/GameUI/updates/updateNotices.test.js src/noGradients.test.js src/runtime/i18nCatalog.test.js` (with the own-country tests in the same run) | 28 pass, 0 fail |
| `npm run build` | passed (92 s under simultaneous test-server load) |
| ESLint on changed/new files | exit 0, no new warnings (pre-existing warnings only) |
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

### Diplomacy self-chat fix

The report was “This chat has no valid counterpart.” every time the player wrote
in a “Singapore — Direct diplomatic channel” thread. That thread's only
participant was the player's own country: a chat's `countries` list is the
non-player side of the table, and older builds allowed the chat button on the
player's own country. No model was called, so the connection was not at fault.

Verified with an isolated copy of the save served on port 3017, so the live
campaign and its chat log stayed untouched:

- The built UI entered the game on the copied save and opened Diplomacy; the old
  self-chat (`chat-my8ku0hd-jea66`) was automatically marked `closed` and
  Contacts showed “No diplomatic conversations yet. Start one below.”
- From **Start New Chat** the run picked **Malaysia**, sent
  “What variables in Singapore are currently tracked?”, and received the leader
  reply **“Putrajaya asks Singapore to clarify what it means.”** in 5.75 s from
  `glm-5.3-flash` through the saved z.ai connection.
- Browser `ai_connections` still held only
  `ohref-v1-conn_my8kv5sg_pbxy80`; no bearer key appeared in browser storage or
  on screen. The relay resolved the reference against the copied vault.
- The copied save afterwards held the open Malaysia thread (2 messages) and the
  closed legacy Singapore thread; the live save's chat log was unchanged.

The test copy and its temporary server were removed afterwards. The live game
needs one refresh to load the rebuilt client; its existing self-chat closes the
next time Diplomacy is opened.

### Screenshots (diplomacy fix)

- `analysis/secure-ui/diplomacy-selfchat-closed.png` — Contacts after the
  self-chat was closed, with the new own-country guard active.
- `analysis/secure-ui/diplomacy-glm-reply.png` — the new Malaysia thread with
  the player question and GLM's leader reply.

Machine-readable output: `analysis/secure-ui/diplomacy-selfchat-report.json`
(`ok: true`, `selfChatClosed: true`, `replyElapsedMs: 5750`).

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
