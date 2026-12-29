// Unit tests for the server-side AI secret vault. They use a temporary data
// directory and an injected XOR-based encrypt/decrypt pair, so no OS credential
// store (DPAPI) is touched and the encrypted file can be inspected directly:
// the key must never appear in it, the blob must never be listed, and a new
// vault instance must be able to unlock what an old one wrote. The session-only
// path (non-Windows without injected crypto) is covered too.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createAiSecretVault, isSecretId } from "./aiSecrets.js";

const MAX_SECRET_LENGTH = 32 * 1024;
const XOR = 0x5a;
const NATIVE_OPENAI_BINDING = Object.freeze({
  provider: "openai",
  origin: "https://api.openai.com",
  pathPrefix: "/v1",
});

const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-ai-secrets-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const fakeProtect = (plainText) => {
  const bytes = Buffer.from(String(plainText), "utf8");
  for (let index = 0; index < bytes.length; index += 1) bytes[index] ^= XOR;
  return `enc:${bytes.toString("base64")}`;
};

const fakeUnprotect = (blob) => {
  if (typeof blob !== "string" || !blob.startsWith("enc:")) throw new Error("wrong key");
  const bytes = Buffer.from(blob.slice(4), "base64");
  for (let index = 0; index < bytes.length; index += 1) bytes[index] ^= XOR;
  return bytes.toString("utf8");
};

// A fresh counted pair per vault, so tests can see when encrypt/decrypt runs.
const makeCrypto = () => {
  const calls = { protect: 0, unprotect: 0 };
  return {
    calls,
    protect: (plainText) => {
      calls.protect += 1;
      return fakeProtect(plainText);
    },
    unprotect: (blob) => {
      calls.unprotect += 1;
      return fakeUnprotect(blob);
    },
  };
};

const readSecretsFile = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

test("set/get/list/delete round trip in persistent mode", (t) => {
  const dir = tempDir(t);
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });

  assert.equal(vault.persistent, true);
  assert.equal(vault.file, path.join(dir, "ai-secrets.json"));
  assert.deepEqual(vault.list(), []);
  assert.equal(vault.getSecret("conn-a"), null);

  const result = vault.setSecret({ id: "conn-a", apiKey: "  sk-secret-alpha  ", provider: "openai" });
  assert.deepEqual(result, { configured: true, persisted: true });
  assert.equal(crypto.calls.protect, 1);
  assert.equal(crypto.calls.unprotect, 0);

  // The key is trimmed on the way in, and the same-process cache avoids a decrypt.
  const stored = vault.getSecret("conn-a");
  assert.ok(stored && stored.secret === "sk-secret-alpha", "getSecret must return the trimmed key");
  assert.deepEqual(stored.binding, NATIVE_OPENAI_BINDING);
  assert.ok(vault.getSecret("  conn-a  ").secret === "sk-secret-alpha", "getSecret trims the id");
  assert.equal(crypto.calls.unprotect, 0, "a key saved by this vault instance is served from its cache");

  const listed = vault.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, "conn-a");
  assert.equal(listed[0].persisted, true);
  assert.equal(typeof listed[0].updatedAt, "string");
  assert.ok(!Number.isNaN(Date.parse(listed[0].updatedAt)), "updatedAt must be an ISO timestamp");
  assert.deepEqual(Object.keys(listed[0]).sort(), ["id", "persisted", "updatedAt"]);
  assert.equal(JSON.stringify(listed).includes("sk-secret-alpha"), false);

  assert.equal(vault.deleteSecret("conn-a"), true);
  assert.equal(vault.getSecret("conn-a"), null);
  assert.deepEqual(vault.list(), []);
  assert.equal(vault.deleteSecret("conn-a"), false);
  assert.equal(vault.deleteSecret("never-there"), false);
  assert.deepEqual(readSecretsFile(vault.file).secrets, {});
});

test("the encrypted file holds no plaintext key and persists across vault instances", (t) => {
  const dir = tempDir(t);
  const key = "sk-file-secret-9f8e7d6c";
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
  vault.setSecret({
    id: "conn-file",
    apiKey: key,
    provider: "openai-compatible",
    endpoint: "http://localhost:11434/v1/chat/completions",
  });

  const file = path.join(dir, "ai-secrets.json");
  assert.equal(fs.existsSync(file), true);
  const raw = fs.readFileSync(file, "utf8");
  assert.equal(raw.includes(key), false, "the file must not contain the plaintext key");
  assert.equal(raw.includes(Buffer.from(key, "utf8").toString("base64")), false, "not merely base64 of the key");
  assert.equal(raw.includes(Buffer.from(key, "utf8").toString("hex")), false, "nor hex of the key");
  assert.equal(raw.includes(fakeProtect(key)), true, "the stored blob must be the ciphertext protect returned");

  const saved = JSON.parse(raw);
  assert.equal(saved.version, 1);
  assert.deepEqual(Object.keys(saved.secrets), ["conn-file"]);
  assert.equal(saved.secrets["conn-file"].blob, fakeProtect(key));
  assert.deepEqual(saved.secrets["conn-file"].binding, {
    provider: "openai-compatible",
    origin: "http://localhost:11434",
    pathPrefix: "/v1",
  });
  assert.equal(typeof saved.secrets["conn-file"].updatedAt, "string");

  // The list output cannot expose the key or the ciphertext either.
  const listText = JSON.stringify(vault.list());
  assert.equal(listText.includes(key), false);
  assert.equal(listText.includes(fakeProtect(key)), false);
  assert.equal(listText.includes("blob"), false);

  // A fresh vault instance reads the same file and decrypts the saved blob.
  const crypto2 = makeCrypto();
  const reopened = createAiSecretVault({ dataDir: dir, protect: crypto2.protect, unprotect: crypto2.unprotect });
  assert.deepEqual(reopened.list().map((entry) => entry.id), ["conn-file"]);
  assert.equal(reopened.list()[0].persisted, true);
  const unlocked = reopened.getSecret("conn-file");
  assert.ok(unlocked && unlocked.secret === key, "a new vault instance must unlock the persisted key");
  assert.equal(crypto2.calls.unprotect, 1, "the new instance must decrypt the blob instead of reading a cache");
  assert.ok(reopened.getSecret("conn-file").secret === key);
  assert.equal(crypto2.calls.unprotect, 1, "the decrypted key is cached per instance");
  assert.ok(unlocked.binding.origin === "http://localhost:11434");

  // Deletion persists across another restart.
  assert.equal(reopened.deleteSecret("conn-file"), true);
  assert.equal(reopened.getSecret("conn-file"), null);
  assert.deepEqual(readSecretsFile(file).secrets, {});
  const third = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
  assert.deepEqual(third.list(), []);
  assert.equal(third.getSecret("conn-file"), null);
  assert.equal(fs.readFileSync(file, "utf8").includes(key), false);
});

test("replacing a saved key overwrites the old ciphertext and clears the cache", (t) => {
  const dir = tempDir(t);
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
  const oldKey = "sk-old-key-111111";
  const newKey = "sk-new-key-222222";

  vault.setSecret({ id: "conn-replace", apiKey: oldKey, provider: "openai" });
  const oldBlob = readSecretsFile(vault.file).secrets["conn-replace"].blob;
  assert.equal(oldBlob, fakeProtect(oldKey));

  assert.deepEqual(vault.setSecret({ id: "conn-replace", apiKey: newKey, provider: "openai" }), {
    configured: true,
    persisted: true,
  });
  assert.ok(vault.getSecret("conn-replace").secret === newKey, "the same vault must return the replacement key");
  assert.equal(crypto.calls.protect, 2);

  const raw = fs.readFileSync(vault.file, "utf8");
  assert.equal(raw.includes(oldKey), false, "the replaced key must be gone from disk");
  assert.equal(raw.includes(newKey), false, "the replacement key must be encrypted on disk");
  const saved = readSecretsFile(vault.file);
  assert.equal(Object.keys(saved.secrets).length, 1);
  assert.notEqual(saved.secrets["conn-replace"].blob, oldBlob);
  assert.equal(saved.secrets["conn-replace"].blob, fakeProtect(newKey));
  assert.deepEqual(vault.list().map((entry) => entry.id), ["conn-replace"]);

  // A fresh vault unlocks the replacement, not the old key.
  const crypto2 = makeCrypto();
  const reopened = createAiSecretVault({ dataDir: dir, protect: crypto2.protect, unprotect: crypto2.unprotect });
  assert.ok(reopened.getSecret("conn-replace").secret === newKey, "a reopened vault must return the replacement key");
  assert.equal(crypto2.calls.unprotect, 1);
});

test("empty, whitespace and oversized keys are rejected without touching storage", (t) => {
  const dir = tempDir(t);
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
  const file = path.join(dir, "ai-secrets.json");

  for (const apiKey of ["", "   ", "\t\n", null, undefined]) {
    assert.throws(
      () => vault.setSecret({ id: "conn-empty", apiKey, provider: "openai" }),
      /Paste an API key first/,
      JSON.stringify(apiKey),
    );
  }
  assert.equal(crypto.calls.protect, 0, "empty keys must be rejected before encryption");
  assert.equal(fs.existsSync(file), false, "rejected writes must not create the secrets file");
  assert.deepEqual(vault.list(), []);

  // A key exactly at the limit is accepted intact.
  const atLimit = "k".repeat(MAX_SECRET_LENGTH);
  assert.deepEqual(vault.setSecret({ id: "conn-limit", apiKey: atLimit, provider: "openai" }), {
    configured: true,
    persisted: true,
  });
  assert.ok(vault.getSecret("conn-limit").secret === atLimit, "a key at the maximum length must be stored intact");
  assert.equal(crypto.calls.protect, 1);

  // One character more is rejected, and the existing file is left byte-identical.
  const before = fs.readFileSync(file, "utf8");
  assert.throws(
    () => vault.setSecret({ id: "conn-too-long", apiKey: "k".repeat(MAX_SECRET_LENGTH + 1), provider: "openai" }),
    /too long to store/,
  );
  assert.equal(crypto.calls.protect, 1, "an oversized key must be rejected before encryption");
  assert.equal(fs.readFileSync(file, "utf8"), before, "a rejected key must not alter the file");
  assert.equal(vault.getSecret("conn-too-long"), null);
  assert.deepEqual(vault.list().map((entry) => entry.id), ["conn-limit"]);

  // Surrounding whitespace is trimmed before the length check and before storage.
  const padded = `  ${"p".repeat(MAX_SECRET_LENGTH - 1)}  `;
  assert.equal(vault.setSecret({ id: "conn-padded", apiKey: padded, provider: "openai" }).persisted, true);
  assert.ok(vault.getSecret("conn-padded").secret === "p".repeat(MAX_SECRET_LENGTH - 1));
});

test("a failing protect is reported and stores nothing", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  const vault = createAiSecretVault({
    dataDir: dir,
    protect: () => {
      throw new Error("no credential store");
    },
    unprotect: fakeUnprotect,
  });
  assert.throws(
    () => vault.setSecret({ id: "conn-fail", apiKey: "sk-fail", provider: "openai" }),
    /no credential store/,
  );
  assert.equal(vault.getSecret("conn-fail"), null);
  assert.deepEqual(vault.list(), []);
  assert.equal(fs.existsSync(file), false, "failed encryption must not write an empty or partial file");

  // A non-Error throw is normalised to an Error with a useful message.
  const nonError = createAiSecretVault({
    dataDir: dir,
    protect: () => {
      throw "boom";
    },
    unprotect: fakeUnprotect,
  });
  assert.throws(
    () => nonError.setSecret({ id: "conn-fail", apiKey: "sk-fail", provider: "openai" }),
    /saved key could not be encrypted/,
  );
  assert.deepEqual(nonError.list(), []);
  assert.equal(fs.existsSync(file), false);
});

test("a disk write failure rolls back the in-memory record", (t) => {
  const dir = tempDir(t);
  // The target path is a directory, so writing/renaming the encrypted file fails.
  const file = path.join(dir, "ai-secrets.json");
  fs.mkdirSync(file);
  const vault = createAiSecretVault({ filePath: file, protect: fakeProtect, unprotect: fakeUnprotect });
  assert.throws(
    () => vault.setSecret({ id: "conn-disk", apiKey: "sk-disk", provider: "openai" }),
    /could not be written to disk/,
  );
  assert.equal(vault.getSecret("conn-disk"), null);
  assert.deepEqual(vault.list(), []);
});

test("secret ids are validated on set, get and delete", (t) => {
  const dir = tempDir(t);
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });

  assert.equal(isSecretId("conn_A-09"), true);
  assert.equal(isSecretId(`a${"b".repeat(119)}`), true, "120 characters is the maximum valid id");
  assert.equal(isSecretId(`a${"b".repeat(120)}`), false, "121 characters is too long");
  for (const bad of ["", "   ", "bad id", "a/b", "a.b", "a:b", "a?b", `a${"b".repeat(120)}`, "../etc", null, undefined]) {
    assert.equal(isSecretId(bad), false, JSON.stringify(bad));
    assert.throws(
      () => vault.setSecret({ id: bad, apiKey: "sk-valid", provider: "openai" }),
      /not valid for a stored key/,
      JSON.stringify(bad),
    );
    assert.equal(vault.getSecret(bad), null, JSON.stringify(bad));
    assert.equal(vault.deleteSecret(bad), false, JSON.stringify(bad));
  }
  assert.equal(fs.existsSync(vault.file), false, "invalid ids must not write anything");
  assert.equal(crypto.calls.protect, 0);

  // A 120-character id works, and ids are trimmed before validation and storage.
  const maxId = `a${"b".repeat(119)}`;
  assert.equal(vault.setSecret({ id: maxId, apiKey: "sk-max", provider: "openai" }).persisted, true);
  assert.equal(vault.setSecret({ id: "  conn-trimmed  ", apiKey: "sk-valid", provider: "openai" }).persisted, true);
  assert.deepEqual(vault.list().map((entry) => entry.id), [maxId, "conn-trimmed"].sort());
  assert.ok(vault.getSecret(" conn-trimmed ").secret === "sk-valid");
  assert.equal(vault.deleteSecret(" conn-trimmed "), true);
  assert.equal(vault.deleteSecret(maxId), true);
  assert.deepEqual(vault.list(), []);
});

test("providers or endpoints without a connection binding are rejected", (t) => {
  const dir = tempDir(t);
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });

  const rejects = [
    { provider: "agent", endpoint: "http://localhost:11434/v1" },
    { provider: "unknown" },
    { provider: "" },
    { provider: null },
    { provider: undefined },
    { provider: "openai-compatible" },
    { provider: "openai-compatible", endpoint: "" },
    { provider: "openai-compatible", endpoint: "not a url" },
    { provider: "openai-compatible", endpoint: "ftp://example.com/v1" },
    { provider: "anthropic-compatible", endpoint: "" },
    { provider: "anthropic-compatible", endpoint: "ftp://example.com/v1" },
  ];
  for (const fields of rejects) {
    assert.throws(
      () => vault.setSecret({ id: "conn-unbound", apiKey: "sk-valid", ...fields }),
      /cannot hold a stored key/,
      JSON.stringify(fields),
    );
  }
  assert.equal(crypto.calls.protect, 0, "nothing is encrypted before the binding is validated");
  assert.equal(fs.existsSync(vault.file), false);
  assert.deepEqual(vault.list(), []);
  assert.equal(vault.getSecret("conn-unbound"), null);

  // Native and compatible providers with a valid binding are accepted and record it.
  const cases = [
    [
      { provider: "gemini" },
      { provider: "gemini", origin: "https://generativelanguage.googleapis.com", pathPrefix: "/v1beta" },
    ],
    [{ provider: "openai" }, NATIVE_OPENAI_BINDING],
    [
      { provider: "openai-compatible", endpoint: "localhost:11434/v1/chat/completions" },
      { provider: "openai-compatible", origin: "http://localhost:11434", pathPrefix: "/v1" },
    ],
    [
      { provider: "anthropic-compatible", endpoint: "https://gateway.example/v1/messages" },
      { provider: "anthropic-compatible", origin: "https://gateway.example", pathPrefix: "/v1" },
    ],
  ];
  cases.forEach(([fields, expected], index) => {
    const id = `conn-ok-${index}`;
    assert.deepEqual(vault.setSecret({ id, apiKey: `sk-case-${index}`, ...fields }), {
      configured: true,
      persisted: true,
    });
    assert.deepEqual(vault.getSecret(id).binding, expected);
  });
  assert.equal(crypto.calls.protect, cases.length);
});

test("list and the HTTP-shaped metadata never expose keys, blobs or bindings", (t) => {
  const dir = tempDir(t);
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
  const keyA = "sk-alpha-secret-key-0001";
  const keyB = "sk-beta-secret-key-0002";
  vault.setSecret({ id: "conn-b", apiKey: keyB, provider: "openai" });
  vault.setSecret({
    id: "conn-a",
    apiKey: keyA,
    provider: "openai-compatible",
    endpoint: "http://localhost:11434/v1",
  });

  const listed = vault.list();
  assert.deepEqual(listed.map((entry) => entry.id), ["conn-a", "conn-b"], "entries are sorted by id");
  for (const entry of listed) {
    assert.deepEqual(Object.keys(entry).sort(), ["id", "persisted", "updatedAt"]);
    assert.equal(typeof entry.id, "string");
    assert.equal(entry.persisted, true);
    assert.equal(typeof entry.updatedAt, "string");
  }
  const text = JSON.stringify(listed);
  for (const forbidden of [
    keyA,
    keyB,
    fakeProtect(keyA),
    fakeProtect(keyB),
    "enc:",
    "blob",
    "binding",
    "origin",
    "pathPrefix",
    "apiKey",
    '"secret"',
  ]) {
    assert.equal(text.includes(forbidden), false, `list output must not include ${forbidden}`);
  }
  for (const field of ["secret", "blob", "apiKey", "binding"]) {
    assert.equal(field in listed[0], false, `list entries must not carry ${field}`);
  }
});

test("without an OS credential store the vault is session-only and never writes a file", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  const vault = createAiSecretVault({ dataDir: dir, platform: "linux" });

  assert.equal(vault.persistent, false);
  assert.deepEqual(vault.list(), []);
  const result = vault.setSecret({ id: "conn-session", apiKey: "sk-session-key", provider: "openai" });
  assert.deepEqual(result, { configured: true, persisted: false });
  assert.equal(fs.existsSync(file), false, "session-only keys must never be written to disk");
  assert.equal(fs.readdirSync(dir).length, 0, "the data directory must stay empty");

  const stored = vault.getSecret("conn-session");
  assert.ok(stored && stored.secret === "sk-session-key", "the session key must work in this process");
  assert.deepEqual(stored.binding, NATIVE_OPENAI_BINDING);

  const listed = vault.list();
  assert.deepEqual(listed.map((entry) => entry.id), ["conn-session"]);
  assert.equal(listed[0].persisted, false);
  assert.equal(typeof listed[0].updatedAt, "string");
  assert.equal(JSON.stringify(listed).includes("sk-session-key"), false);
  assert.equal(fs.existsSync(file), false, "listing must not trigger a write either");

  // A second vault instance has no access to session-only keys.
  const other = createAiSecretVault({ dataDir: dir, platform: "linux" });
  assert.deepEqual(other.list(), []);
  assert.equal(other.getSecret("conn-session"), null);

  // Deleting works in-process and still writes nothing.
  assert.equal(vault.deleteSecret("conn-session"), true);
  assert.equal(vault.getSecret("conn-session"), null);
  assert.deepEqual(vault.list(), []);
  assert.equal(vault.deleteSecret("conn-session"), false);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("session-only mode also applies on darwin and to invalid writes", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  const mac = createAiSecretVault({ dataDir: dir, platform: "darwin" });
  assert.equal(mac.persistent, false);
  assert.throws(
    () => mac.setSecret({ id: "conn-mac", apiKey: "", provider: "openai" }),
    /Paste an API key first/,
  );
  assert.throws(
    () => mac.setSecret({ id: "conn-mac", apiKey: "sk-mac", provider: "agent" }),
    /cannot hold a stored key/,
  );
  assert.deepEqual(mac.list(), []);
  assert.equal(fs.existsSync(file), false);
});

test("injected crypto overrides the platform and persists on any platform", (t) => {
  const dir = tempDir(t);
  const crypto = makeCrypto();
  const vault = createAiSecretVault({
    dataDir: dir,
    platform: "linux",
    protect: crypto.protect,
    unprotect: crypto.unprotect,
  });
  assert.equal(vault.persistent, true);
  assert.deepEqual(vault.setSecret({ id: "conn-linux", apiKey: "sk-linux", provider: "openai" }), {
    configured: true,
    persisted: true,
  });
  assert.equal(fs.existsSync(vault.file), true);
  const reopened = createAiSecretVault({
    dataDir: dir,
    platform: "darwin",
    protect: crypto.protect,
    unprotect: crypto.unprotect,
  });
  assert.ok(reopened.getSecret("conn-linux").secret === "sk-linux");
});

test("filePath overrides the data directory location", (t) => {
  const dir = tempDir(t);
  const custom = path.join(dir, "nested", "custom-secrets.json");
  const crypto = makeCrypto();
  const vault = createAiSecretVault({
    dataDir: path.join(dir, "ignored"),
    filePath: custom,
    protect: crypto.protect,
    unprotect: crypto.unprotect,
  });
  assert.equal(vault.file, custom);
  vault.setSecret({ id: "conn-custom", apiKey: "sk-custom", provider: "openai" });
  assert.equal(fs.existsSync(custom), true);
  assert.equal(fs.existsSync(path.join(dir, "ignored")), false, "the dataDir must not be created when filePath is set");
});

test("a corrupt secrets file falls back to an empty vault and is replaced on the next save", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  fs.writeFileSync(file, "{ this is not json", "utf8");
  const crypto = makeCrypto();
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });

  assert.deepEqual(vault.list(), []);
  assert.equal(vault.getSecret("anything"), null);
  assert.equal(vault.deleteSecret("anything"), false);
  assert.equal(fs.readFileSync(file, "utf8"), "{ this is not json", "merely opening a corrupt file must not overwrite it");

  assert.deepEqual(vault.setSecret({ id: "conn-recover", apiKey: "sk-recover", provider: "openai" }), {
    configured: true,
    persisted: true,
  });
  const saved = readSecretsFile(file);
  assert.deepEqual(Object.keys(saved.secrets), ["conn-recover"]);
  assert.ok(vault.getSecret("conn-recover").secret === "sk-recover");

  const reopened = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
  assert.deepEqual(reopened.list().map((entry) => entry.id), ["conn-recover"]);
  assert.ok(reopened.getSecret("conn-recover").secret === "sk-recover");
});

test("non-object secrets files are treated as empty", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  const crypto = makeCrypto();
  const contents = [
    "null",
    "[]",
    "42",
    '"text"',
    "{}",
    JSON.stringify({ secrets: [] }),
    JSON.stringify({ secrets: "nope" }),
    JSON.stringify({ version: 1, secrets: null }),
  ];
  for (const text of contents) {
    fs.writeFileSync(file, text, "utf8");
    const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
    assert.deepEqual(vault.list(), [], text);
    assert.equal(vault.getSecret("anything"), null, text);
  }
});

test("malformed records in the secrets file are ignored while valid records survive", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  const crypto = makeCrypto();
  const key = "sk-valid-record-key";
  const validBlob = fakeProtect(key);
  const goodBinding = { provider: "openai", origin: "https://api.openai.com", pathPrefix: "/v1" };
  const records = {
    "valid-one": { blob: validBlob, binding: goodBinding, updatedAt: "2026-01-02T03:04:05.000Z" },
    "valid-no-timestamp": { blob: fakeProtect("sk-second"), binding: goodBinding, updatedAt: 42 },
    "bad id": { blob: validBlob, binding: goodBinding },
    "bad-blob-empty": { blob: "", binding: goodBinding },
    "bad-blob-type": { blob: { nested: true }, binding: goodBinding },
    "bad-binding": { blob: validBlob },
    "bad-binding-origin": { blob: validBlob, binding: { origin: 123 } },
    "bad-record": null,
    "bad-record-string": "nope",
  };
  fs.writeFileSync(file, JSON.stringify({ version: 1, secrets: records }), "utf8");
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });

  assert.deepEqual(vault.list().map((entry) => entry.id), ["valid-no-timestamp", "valid-one"]);
  const listed = vault.list();
  assert.equal(listed[0].persisted, true);
  assert.equal("updatedAt" in listed[0], false, "a non-string updatedAt is dropped, not exposed");
  assert.equal(listed[1].updatedAt, "2026-01-02T03:04:05.000Z");

  assert.equal(vault.getSecret("bad id"), null);
  assert.equal(vault.getSecret("bad-blob-empty"), null);
  assert.equal(vault.getSecret("bad-blob-type"), null);
  assert.equal(vault.getSecret("bad-binding"), null);
  assert.equal(vault.getSecret("bad-binding-origin"), null);
  assert.equal(vault.getSecret("bad-record"), null);
  assert.equal(vault.getSecret("bad-record-string"), null);
  assert.ok(vault.getSecret("valid-one").secret === key);
  assert.ok(vault.getSecret("valid-no-timestamp").secret === "sk-second");
});

test("a record whose blob cannot be unlocked throws and is not cached as a key", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  const crypto = makeCrypto();
  const binding = { provider: "openai", origin: "https://api.openai.com", pathPrefix: "/v1" };
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      secrets: {
        "conn-bad-blob": { blob: "not-a-valid-ciphertext", binding, updatedAt: "2026-01-01T00:00:00.000Z" },
      },
    }),
    "utf8",
  );
  const vault = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });

  assert.throws(() => vault.getSecret("conn-bad-blob"), /wrong key/);
  assert.equal(crypto.calls.unprotect, 1);
  assert.throws(() => vault.getSecret("conn-bad-blob"), /wrong key/);
  assert.equal(crypto.calls.unprotect, 2, "a failed unlock must not be cached");
  assert.deepEqual(vault.list().map((entry) => entry.id), ["conn-bad-blob"], "metadata still lists");

  // Saving a fresh key for the same id repairs the record.
  assert.deepEqual(vault.setSecret({ id: "conn-bad-blob", apiKey: "sk-repaired", provider: "openai" }), {
    configured: true,
    persisted: true,
  });
  assert.ok(vault.getSecret("conn-bad-blob").secret === "sk-repaired");
  assert.equal(readSecretsFile(file).secrets["conn-bad-blob"].blob, fakeProtect("sk-repaired"));
});

test("an encrypted file from another platform is reported clearly, and a session key still works", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "ai-secrets.json");
  const crypto = makeCrypto();
  const writer = createAiSecretVault({ dataDir: dir, protect: crypto.protect, unprotect: crypto.unprotect });
  writer.setSecret({ id: "conn-from-windows", apiKey: "sk-written-on-windows", provider: "openai" });

  // A system without an OS credential store cannot unlock that ciphertext.
  const reader = createAiSecretVault({ dataDir: dir, platform: "linux" });
  assert.deepEqual(reader.list().map((entry) => [entry.id, entry.persisted]), [["conn-from-windows", true]]);
  assert.throws(
    () => reader.getSecret("conn-from-windows"),
    /encrypted by another system and cannot be unlocked here/,
    "a missing decryptor is a clear error, not a TypeError",
  );

  // Pasting a fresh key on this system keeps it for this session, and that
  // session key takes precedence over the unreadable record on disk.
  assert.deepEqual(
    reader.setSecret({ id: "conn-from-windows", apiKey: "sk-session-replacement", provider: "openai" }),
    { configured: true, persisted: false },
  );
  assert.equal(reader.getSecret("conn-from-windows").secret, "sk-session-replacement");
  assert.equal(fs.existsSync(file), true, "the original encrypted file is left untouched");
  assert.equal(fs.readFileSync(file, "utf8").includes("sk-session-replacement"), false);

  // A fresh non-Windows process cannot unlock the file and has no session key.
  const restarted = createAiSecretVault({ dataDir: dir, platform: "linux" });
  assert.throws(() => restarted.getSecret("conn-from-windows"), /cannot be unlocked here/);
});
