// Integration tests for the local AI secret broker: the real server is spawned
// against a temporary data directory and two fake local upstreams. A key is
// saved through PUT /api/ai/secrets/:id, listed without its value, and handed
// to the bound upstream by POST /api/ai/relay after the ohref-v1-<id> reference
// is resolved. Relaying that reference anywhere else — another port, hostname
// or path outside the saved base path — must be refused before any upstream is
// contacted. On Windows the server encrypts through DPAPI; elsewhere it has no
// OS credential store and keeps the key in process memory for this run, so the
// persistence assertions follow the platform.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { after, before, describe, test } from "node:test";

const SERVER = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "server.js");
const OS_PERSISTS = process.platform === "win32";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const waitForServer = async (port, child) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/server/network`, {
        signal: AbortSignal.timeout(500),
      });
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("server did not start in time");
};

// Stop a spawned server once. A child killed by a signal reports exitCode null
// (signalCode set), so checking only exitCode would wait forever for a second
// "exit" event that already fired.
const stopChild = async (spawned) => {
  if (!spawned || spawned.exitCode !== null || spawned.signalCode !== null) return;
  spawned.kill();
  await new Promise((resolve) => spawned.once("exit", resolve));
};

// The CSRF guard requires writes to carry the server's own origin.
const sameOrigin = (port) => ({ Origin: `http://127.0.0.1:${port}` });

const refFor = (id) => `ohref-v1-${id}`;
const newNonce = () => randomBytes(6).toString("hex");
const newKey = (label) => `sk-test-${label}-${randomBytes(12).toString("hex")}`;

describe("AI secret broker and relay binding", () => {
  let dataDir;
  let port;
  let child;
  let upstreamA;
  let upstreamB;
  const children = [];
  const upstreamServers = [];

  // A fake upstream that records exactly what reached it (method, URL, headers
  // and body) so a test can assert both what was sent and that nothing was.
  const startUpstream = async () => {
    const requests = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        requests.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    upstreamServers.push(server);
    return { origin: `http://127.0.0.1:${server.address().port}`, requests };
  };

  const putSecret = (id, apiKey, { provider, endpoint } = {}) =>
    fetch(`http://127.0.0.1:${port}/api/ai/secrets/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...sameOrigin(port) },
      body: JSON.stringify({ apiKey, provider, endpoint }),
      signal: AbortSignal.timeout(20000),
    });

  const deleteSecret = (id) =>
    fetch(`http://127.0.0.1:${port}/api/ai/secrets/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: sameOrigin(port),
      signal: AbortSignal.timeout(20000),
    });

  const listSecrets = () =>
    fetch(`http://127.0.0.1:${port}/api/ai/secrets`, { signal: AbortSignal.timeout(20000) });

  const relay = (body) =>
    fetch(`http://127.0.0.1:${port}/api/ai/relay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...sameOrigin(port) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });

  const secretsFile = () => path.join(dataDir, "ai-secrets.json");

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-ai-secret-relay-"));
    upstreamA = await startUpstream();
    upstreamB = await startUpstream();
    port = await freePort();
    child = spawn(process.execPath, [SERVER], {
      env: { ...process.env, OH_DATA_DIR: dataDir, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    child.stdout.resume();
    child.stderr.resume();
    await waitForServer(port, child);
  });

  after(async () => {
    for (const spawned of children) {
      await stopChild(spawned);
    }
    for (const server of upstreamServers) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("PUT saves a key and GET lists only metadata, never the key or its ciphertext", async () => {
    const id = `conn-store-${newNonce()}`;
    const key = newKey("store");
    const saved = await putSecret(id, key, {
      provider: "openai-compatible",
      endpoint: `${upstreamA.origin}/v1/chat/completions`,
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { configured: true, persisted: OS_PERSISTS });

    const listing = await listSecrets();
    assert.equal(listing.status, 200);
    const listText = await listing.text();
    assert.equal(listText.includes(key), false, "the secret listing must never contain the key");
    const { secrets } = JSON.parse(listText);
    assert.ok(Array.isArray(secrets));
    const entry = secrets.find((candidate) => candidate.id === id);
    assert.ok(entry, "the saved key must be listed under its connection id");
    assert.deepEqual(Object.keys(entry).sort(), ["id", "persisted", "updatedAt"]);
    assert.equal(entry.persisted, OS_PERSISTS);
    assert.equal(typeof entry.updatedAt, "string");
    assert.equal(listText.includes("blob"), false);
    assert.equal(listText.includes("binding"), false);
    assert.equal(listText.includes("apiKey"), false);
    assert.equal(listText.includes('"secret"'), false);

    const file = secretsFile();
    if (OS_PERSISTS) {
      assert.equal(fs.existsSync(file), true);
      const raw = fs.readFileSync(file, "utf8");
      assert.equal(raw.includes(key), false, "the saved key must not be on disk in plaintext");
      assert.equal(raw.includes(Buffer.from(key, "utf8").toString("base64")), false, "nor merely base64");
      const record = JSON.parse(raw).secrets[id];
      assert.equal(typeof record.blob, "string");
      assert.ok(record.blob.length > 0);
      assert.equal(listText.includes(record.blob), false, "the listing must not expose the encrypted blob");
    } else {
      assert.equal(fs.existsSync(file), false, "without an OS credential store the key stays in memory");
    }

    const removed = await deleteSecret(id);
    assert.equal(removed.status, 200);
    assert.deepEqual(await removed.json(), { configured: false, removed: true });
    const afterListing = await listSecrets();
    assert.equal(afterListing.status, 200);
    const afterText = await afterListing.text();
    assert.equal(afterText.includes(`"${id}"`), false, "the stored key must be gone from the listing");
  });

  test("relay resolves an ohref reference for the bound upstream in headers and query", async () => {
    const id = `conn-relay-${newNonce()}`;
    // URL-significant characters prove the query carries the encoded key while
    // the Authorization header carries it verbatim.
    const key = `sk-oh-${newNonce()}-A+B/C=D&E?F`;
    const saved = await putSecret(id, key, {
      provider: "openai-compatible",
      endpoint: `${upstreamA.origin}/v1/chat/completions`,
    });
    assert.equal(saved.status, 200);

    const beforeCount = upstreamA.requests.length;
    const response = await relay({
      url: `${upstreamA.origin}/v1/chat/completions?api_key=${refFor(id)}`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(id)}`, "x-other": "kept" },
      payload: { model: "test-model", messages: [{ role: "user", content: "hi" }] },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(upstreamA.requests.length, beforeCount + 1, "the bound upstream must be called exactly once");

    const seen = upstreamA.requests[beforeCount];
    assert.equal(seen.method, "POST");
    const seenUrl = new URL(seen.url, upstreamA.origin);
    assert.equal(seenUrl.pathname, "/v1/chat/completions");
    assert.ok(seenUrl.searchParams.get("api_key") === key, "the upstream query must carry the resolved key");
    assert.ok(seen.headers.authorization === `Bearer ${key}`, "the upstream Authorization header must carry the resolved key");
    assert.equal(seen.headers["x-other"], "kept");
    for (const value of [seen.url, ...Object.values(seen.headers).map(String)]) {
      assert.equal(value.includes("ohref"), false, "no reference may reach the upstream");
      assert.equal(value.includes(id), false, "the connection id must not reach the upstream");
    }
    assert.deepEqual(JSON.parse(seen.body), {
      model: "test-model",
      messages: [{ role: "user", content: "hi" }],
    });

    // A header-only reference on a subpath of the bound base works too.
    const second = await relay({
      url: `${upstreamA.origin}/v1/models`,
      method: "GET",
      headers: { Authorization: `Bearer ${refFor(id)}` },
    });
    assert.equal(second.status, 200);
    assert.equal(upstreamA.requests.length, beforeCount + 2);
    const modelsSeen = upstreamA.requests[beforeCount + 1];
    assert.equal(modelsSeen.method, "GET");
    assert.equal(modelsSeen.url, "/v1/models");
    assert.ok(modelsSeen.headers.authorization === `Bearer ${key}`, "header-only ref must resolve on a bound subpath");
    assert.equal(JSON.stringify(modelsSeen.headers).includes("ohref"), false);

    const removed = await deleteSecret(id);
    assert.equal(removed.status, 200);
  });

  test("relay refuses a bound reference aimed at another origin, port or path, without calling upstream", async () => {
    const id = `conn-bound-${newNonce()}`;
    const key = newKey("bound");
    const saved = await putSecret(id, key, {
      provider: "openai-compatible",
      endpoint: `${upstreamA.origin}/v1`,
    });
    assert.equal(saved.status, 200);

    // Sanity check: the bound base path is allowed before the refused attempts.
    const allowed = await relay({
      url: `${upstreamA.origin}/v1/chat/completions`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(id)}` },
      payload: { probe: true },
    });
    assert.equal(allowed.status, 200);
    const aBefore = upstreamA.requests.length;
    const bBefore = upstreamB.requests.length;
    const portA = new URL(upstreamA.origin).port;

    const refusedTargets = [
      // Another port is another origin.
      `${upstreamB.origin}/v1/chat/completions`,
      // The same port under another hostname is another origin too.
      `http://localhost:${portA}/v1/chat/completions`,
      // Another scheme on the same host and port is another origin.
      `https://127.0.0.1:${portA}/v1/chat/completions`,
      // Paths outside the saved /v1 base, including prefix lookalikes.
      `${upstreamA.origin}/v2/chat/completions`,
      `${upstreamA.origin}/v10/chat/completions`,
      `${upstreamA.origin}/v1beta/models`,
      `${upstreamA.origin}/v1x/chat/completions`,
      `${upstreamA.origin}/chat/completions`,
      `${upstreamA.origin}/`,
      // Traversal that resolves out of /v1 must not pass either.
      `${upstreamA.origin}/v1/../v2/chat/completions`,
      `${upstreamA.origin}/v1/%2e%2e/v2/chat/completions`,
    ];
    for (const target of refusedTargets) {
      const response = await relay({
        url: target,
        method: "POST",
        headers: { Authorization: `Bearer ${refFor(id)}` },
        payload: { probe: true },
      });
      assert.equal(response.status, 403, `${target} must be refused with 403`);
      const text = await response.text();
      assert.match(text, /bound to a different endpoint/i, `${target} refusal should say the key is bound elsewhere`);
      assert.equal(text.includes(key), false, "a refusal must not echo the key");
    }
    assert.equal(upstreamA.requests.length, aBefore, "no refused target may reach the bound upstream");
    assert.equal(upstreamB.requests.length, bBefore, "the other upstream must never be called");

    // The key is intact and still only usable for its bound endpoint.
    const stillWorking = await relay({
      url: `${upstreamA.origin}/v1/models`,
      method: "GET",
      headers: { Authorization: `Bearer ${refFor(id)}` },
    });
    assert.equal(stillWorking.status, 200);
    assert.equal(upstreamA.requests.length, aBefore + 1);

    const removed = await deleteSecret(id);
    assert.equal(removed.status, 200);
  });

  test("relay rejects a request naming more than one stored key", async () => {
    const idA = `conn-multi-${newNonce()}-a`;
    const idB = `conn-multi-${newNonce()}-b`;
    const keyA = newKey("multi-a");
    const keyB = newKey("multi-b");
    for (const [id, key] of [
      [idA, keyA],
      [idB, keyB],
    ]) {
      const saved = await putSecret(id, key, {
        provider: "openai-compatible",
        endpoint: `${upstreamA.origin}/v1`,
      });
      assert.equal(saved.status, 200);
    }
    const beforeCount = upstreamA.requests.length;

    // One reference in the URL and a different one in a header.
    const crossRef = await relay({
      url: `${upstreamA.origin}/v1/chat/completions?api_key=${refFor(idB)}`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(idA)}` },
      payload: {},
    });
    assert.equal(crossRef.status, 400);
    const crossText = await crossRef.text();
    assert.match(crossText, /only one saved key/i);
    assert.equal(crossText.includes(keyA), false);
    assert.equal(crossText.includes(keyB), false);

    // Two references in the same header string also count as two.
    const sameHeader = await relay({
      url: `${upstreamA.origin}/v1/chat/completions`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(idA)} ${refFor(idB)}` },
      payload: {},
    });
    assert.equal(sameHeader.status, 400);
    assert.match(await sameHeader.text(), /only one saved key/i);
    assert.equal(upstreamA.requests.length, beforeCount, "a multi-ref request must not reach any upstream");

    // The same reference repeated is still a single key and is allowed.
    const repeated = await relay({
      url: `${upstreamA.origin}/v1/chat/completions?api_key=${refFor(idA)}`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(idA)}` },
      payload: {},
    });
    assert.equal(repeated.status, 200);
    assert.equal(upstreamA.requests.length, beforeCount + 1);

    for (const id of [idA, idB]) {
      assert.equal((await deleteSecret(id)).status, 200);
    }
  });

  test("relay rejects a reference to an unknown key", async () => {
    const beforeCount = upstreamA.requests.length;
    const unknownId = `missing-${newNonce()}`;
    const response = await relay({
      url: `${upstreamA.origin}/v1/chat/completions`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(unknownId)}` },
      payload: {},
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.match(body.error, /no longer available/i);
    assert.equal(upstreamA.requests.length, beforeCount, "an unknown ref must not reach any upstream");
  });

  test("relay without a stored-key reference still forwards unchanged", async () => {
    const beforeCount = upstreamA.requests.length;
    const response = await relay({
      url: `${upstreamA.origin}/v1/chat/completions`,
      method: "POST",
      headers: { Authorization: "Bearer plain-connection-key", "x-custom": "kept" },
      payload: { hello: "world" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(upstreamA.requests.length, beforeCount + 1);
    const seen = upstreamA.requests[beforeCount];
    assert.equal(seen.url, "/v1/chat/completions");
    assert.equal(seen.headers.authorization, "Bearer plain-connection-key");
    assert.equal(seen.headers["x-custom"], "kept");
    assert.deepEqual(JSON.parse(seen.body), { hello: "world" });
  });

  test("DELETE removes a key and a later relay naming its reference fails", async () => {
    const id = `conn-delete-${newNonce()}`;
    const key = newKey("delete");
    const saved = await putSecret(id, key, {
      provider: "openai-compatible",
      endpoint: `${upstreamA.origin}/v1`,
    });
    assert.equal(saved.status, 200);
    const working = await relay({
      url: `${upstreamA.origin}/v1/chat/completions`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(id)}` },
      payload: {},
    });
    assert.equal(working.status, 200);

    const removal = await deleteSecret(id);
    assert.equal(removal.status, 200);
    assert.deepEqual(await removal.json(), { configured: false, removed: true });
    const { secrets } = await (await listSecrets()).json();
    assert.equal(secrets.some((entry) => entry.id === id), false, "a deleted key must disappear from the listing");

    const beforeCount = upstreamA.requests.length;
    const afterDelete = await relay({
      url: `${upstreamA.origin}/v1/chat/completions`,
      method: "POST",
      headers: { Authorization: `Bearer ${refFor(id)}` },
      payload: {},
    });
    assert.equal(afterDelete.status, 400);
    assert.match((await afterDelete.json()).error, /no longer available/i);
    assert.equal(upstreamA.requests.length, beforeCount, "a deleted key must not be sent anywhere");

    // Removing it again is a no-op, not an error.
    const again = await deleteSecret(id);
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { configured: false, removed: false });

    if (OS_PERSISTS) {
      const raw = JSON.parse(fs.readFileSync(secretsFile(), "utf8"));
      assert.equal(id in raw.secrets, false, "the deleted record must be gone from disk");
    }
  });

  test(
    "a saved key survives a server restart and is decrypted for the bound relay",
    { skip: OS_PERSISTS ? false : "session-only on this platform; cross-process persistence needs an OS credential store" },
    async () => {
      const id = `conn-restart-${newNonce()}`;
      const key = newKey("restart");
      const saved = await putSecret(id, key, {
        provider: "openai-compatible",
        endpoint: `${upstreamA.origin}/v1`,
      });
      assert.equal(saved.status, 200);
      assert.deepEqual(await saved.json(), { configured: true, persisted: true });

      // A second server process starts cold against the same data directory. It
      // has no in-memory cache, so serving the relay must unlock the protected
      // blob from the file (DPAPI on Windows).
      const secondPort = await freePort();
      const secondChild = spawn(process.execPath, [SERVER], {
        env: { ...process.env, OH_DATA_DIR: dataDir, PORT: String(secondPort) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      children.push(secondChild);
      secondChild.stdout.resume();
      secondChild.stderr.resume();
      await waitForServer(secondPort, secondChild);

      const listing = await fetch(`http://127.0.0.1:${secondPort}/api/ai/secrets`, {
        signal: AbortSignal.timeout(20000),
      });
      assert.equal(listing.status, 200);
      const listText = await listing.text();
      const { secrets } = JSON.parse(listText);
      const entry = secrets.find((candidate) => candidate.id === id);
      assert.ok(entry && entry.persisted === true, "a restarted server must list the persisted key");
      assert.equal(listText.includes(key), false, "the restarted server's listing must not expose the key");

      const beforeCount = upstreamA.requests.length;
      const response = await fetch(`http://127.0.0.1:${secondPort}/api/ai/relay`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${secondPort}` },
        body: JSON.stringify({
          url: `${upstreamA.origin}/v1/chat/completions`,
          method: "POST",
          headers: { Authorization: `Bearer ${refFor(id)}` },
          payload: { afterRestart: true },
        }),
        signal: AbortSignal.timeout(20000),
      });
      assert.equal(response.status, 200);
      assert.equal(upstreamA.requests.length, beforeCount + 1);
      const seen = upstreamA.requests[beforeCount];
      assert.ok(seen.headers.authorization === `Bearer ${key}`, "the restarted server must decrypt and send the saved key");
      assert.deepEqual(JSON.parse(seen.body), { afterRestart: true });

      // Delete through the long-running server so both processes agree on the
      // file before the second process is stopped.
      assert.equal((await deleteSecret(id)).status, 200);
      await stopChild(secondChild);
      const raw = JSON.parse(fs.readFileSync(secretsFile(), "utf8"));
      assert.equal(id in raw.secrets, false, "the restart test key must be deleted from disk");
    },
  );

  test("PUT rejects an empty key, invalid id and unsupported provider without storing anything", async () => {
    const before = (await (await listSecrets()).json()).secrets;

    const empty = await putSecret(`conn-empty-${newNonce()}`, "   ", { provider: "openai" });
    assert.equal(empty.status, 400);
    assert.match((await empty.json()).error, /Paste an API key first/);

    const agent = await putSecret(`conn-agent-${newNonce()}`, newKey("agent"), { provider: "agent" });
    assert.equal(agent.status, 400);
    assert.match((await agent.json()).error, /cannot hold a stored key/);

    const unknown = await putSecret(`conn-unknown-${newNonce()}`, newKey("unknown"), {
      provider: "nonsense",
      endpoint: "http://localhost:11434/v1",
    });
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).error, /cannot hold a stored key/);

    const badId = await putSecret("bad.id", newKey("id"), { provider: "openai" });
    assert.equal(badId.status, 400);
    assert.match((await badId.json()).error, /not valid for a stored key/);

    const after = (await (await listSecrets()).json()).secrets;
    assert.deepEqual(after, before, "rejected writes must not change the listing");
  });
});
