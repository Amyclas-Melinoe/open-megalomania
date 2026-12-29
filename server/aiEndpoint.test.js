// Unit tests for the shared AI endpoint helpers: opaque stored-secret refs,
// compatibility base-URL normalization, connection bindings and the check that
// keeps a stored key pointed at the endpoint it was saved with. Pure functions,
// no server or filesystem needed. Run with `node --test server/aiEndpoint.test.js`.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SECRET_REF_PREFIX,
  bindingAllowsUrl,
  collectSecretRefIds,
  compatibleEndpointUrl,
  connectionBinding,
  containsSecretRef,
  isSecretRef,
  normalizeApiBaseUrl,
  replaceSecretRefs,
  sameConnectionBinding,
  secretRefFor,
  secretRefId,
} from "./aiEndpoint.js";

// --- Opaque secret references ----------------------------------------------

test("secretRefFor builds an opaque ref and trims the connection id", () => {
  assert.equal(SECRET_REF_PREFIX, "ohref-v1-");
  assert.equal(secretRefFor("conn-1"), "ohref-v1-conn-1");
  assert.equal(secretRefFor("  conn_A  "), "ohref-v1-conn_A");
  assert.equal(secretRefFor("a".repeat(120)), `ohref-v1-${"a".repeat(120)}`);
  assert.equal(secretRefFor(null), "ohref-v1-");
  assert.equal(secretRefFor(undefined), "ohref-v1-");
});

test("secretRefId accepts only exact, well-formed refs", () => {
  assert.equal(secretRefId("ohref-v1-conn-1"), "conn-1");
  assert.equal(secretRefId("  ohref-v1-conn-1  "), "conn-1");
  assert.equal(secretRefId("ohref-v1-A_b-09"), "A_b-09");
  assert.equal(secretRefId(`ohref-v1-${"a".repeat(120)}`), "a".repeat(120));
  for (const bad of [
    "",
    null,
    undefined,
    "ohref-v1-",
    `ohref-v1-${"a".repeat(121)}`,
    "OHREF-V1-conn",
    "ohref-v2-conn",
    "Bearer ohref-v1-conn",
    "ohref-v1-conn extra",
    "ohref-v1-a.b",
    "ohref-v1-a/b",
    "ohref-v1-a:b",
    "https://example.com/?key=ohref-v1-conn",
  ]) {
    assert.equal(secretRefId(bad), "", `should not extract a ref from ${JSON.stringify(bad)}`);
  }
});

test("isSecretRef is true only for a standalone ref", () => {
  assert.equal(isSecretRef("ohref-v1-conn-1"), true);
  assert.equal(isSecretRef("  ohref-v1-conn-1  "), true);
  for (const value of ["", null, undefined, "ohref-v1-", "Bearer ohref-v1-conn-1", "ohref-v2-conn-1", "ohref-v1-a b"]) {
    assert.equal(isSecretRef(value), false, JSON.stringify(value));
  }
});

test("containsSecretRef finds a ref embedded in a URL or header", () => {
  assert.equal(containsSecretRef("ohref-v1-abc"), true);
  assert.equal(containsSecretRef("Bearer ohref-v1-abc"), true);
  assert.equal(containsSecretRef("http://127.0.0.1:11434/v1/chat/completions?key=ohref-v1-abc"), true);
  assert.equal(containsSecretRef("ohref-v2-abc"), false);
  assert.equal(containsSecretRef("ohref-v1-"), false);
  assert.equal(containsSecretRef("no refs here"), false);
  assert.equal(containsSecretRef(null), false);
  assert.equal(containsSecretRef(undefined), false);
  // Repeated calls must not be thrown off by the global regex's lastIndex.
  assert.equal(containsSecretRef("ohref-v1-abc"), true);
  assert.equal(containsSecretRef("ohref-v1-def"), true);
});

test("collectSecretRefIds gathers deduplicated ids from URLs, headers, arrays and objects", () => {
  assert.deepEqual(
    [
      ...collectSecretRefIds(
        "http://127.0.0.1:11434/v1/chat/completions?api_key=ohref-v1-conn-a",
        "Bearer ohref-v1-conn-b",
        "ohref-v1-conn-a",
      ),
    ].sort(),
    ["conn-a", "conn-b"],
  );
  assert.deepEqual(
    [...collectSecretRefIds(["ohref-v1-arr-1", "Bearer ohref-v1-arr-2", null, 7])].sort(),
    ["arr-1", "arr-2"],
  );
  assert.deepEqual(
    [
      ...collectSecretRefIds({
        Authorization: "Bearer ohref-v1-obj-1",
        nested: { key: "ohref-v1-obj-2", empty: null },
        list: ["ohref-v1-obj-3", { deeper: "ohref-v1-obj-4" }],
      }),
    ].sort(),
    ["obj-1", "obj-2", "obj-3", "obj-4"],
  );
  // Two refs in one string are both collected.
  assert.deepEqual([...collectSecretRefIds("ohref-v1-one ohref-v1-two")].sort(), ["one", "two"]);
  // Empty inputs and non-refs are ignored.
  assert.equal(collectSecretRefIds().size, 0);
  assert.equal(collectSecretRefIds(null, undefined, "", "ohref-v2-x", "Bearer nope", 42).size, 0);
});

test("replaceSecretRefs replaces every ref and leaves the rest of the string alone", () => {
  assert.equal(replaceSecretRefs("Bearer ohref-v1-conn-a", "sk-key"), "Bearer sk-key");
  assert.equal(
    replaceSecretRefs("http://127.0.0.1:1/v1/x?key=ohref-v1-conn-a&other=2", "sk-key"),
    "http://127.0.0.1:1/v1/x?key=sk-key&other=2",
  );
  assert.equal(replaceSecretRefs("ohref-v1-a/ohref-v1-b", "k"), "k/k");
  assert.equal(replaceSecretRefs("nothing to replace", "k"), "nothing to replace");
  // The replacement is literal: "$&" and "$1" must not be expanded by String.replace.
  assert.equal(replaceSecretRefs("Bearer ohref-v1-a", "sk-$&-$1"), "Bearer sk-$&-$1");
  // A missing or empty secret removes the reference instead of leaking it.
  assert.equal(replaceSecretRefs("Bearer ohref-v1-a", ""), "Bearer ");
  assert.equal(replaceSecretRefs("ohref-v1-a", undefined), "");
  assert.equal(replaceSecretRefs("ohref-v1-a", null), "");
  assert.equal(replaceSecretRefs(null, "k"), "");
  // The global scan's lastIndex is reset between calls.
  assert.equal(replaceSecretRefs("ohref-v1-one", "1"), "1");
  assert.equal(replaceSecretRefs("ohref-v1-two", "2"), "2");
});

// --- Base URL normalization --------------------------------------------------

test("normalizeApiBaseUrl: bare hosts default to http on loopback and https elsewhere", () => {
  assert.equal(normalizeApiBaseUrl("localhost:11434"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("LOCALHOST:11434"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("127.0.0.1:11434"), "http://127.0.0.1:11434/v1");
  assert.equal(normalizeApiBaseUrl("[::1]:11434"), "http://[::1]:11434/v1");
  assert.equal(normalizeApiBaseUrl("localhost"), "http://localhost/v1");
  assert.equal(normalizeApiBaseUrl("api.example.com"), "https://api.example.com/v1");
  assert.equal(normalizeApiBaseUrl("api.example.com:8443"), "https://api.example.com:8443/v1");
  assert.equal(normalizeApiBaseUrl("api.example.com/v1"), "https://api.example.com/v1");
  // A name that merely starts with a loopback word is a remote host.
  assert.equal(normalizeApiBaseUrl("localhost.example.com"), "https://localhost.example.com/v1");
  assert.equal(normalizeApiBaseUrl("127.0.0.2"), "https://127.0.0.2/v1");
});

test("normalizeApiBaseUrl: base URLs keep their path and lose trailing slashes, query and credentials", () => {
  assert.equal(normalizeApiBaseUrl("http://localhost:11434"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("http://localhost:11434/"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("http://localhost:11434/v1"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("http://localhost:11434/v1/"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("http://localhost:11434/v1///"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("https://api.example.com/openai/v1/"), "https://api.example.com/openai/v1");
  assert.equal(normalizeApiBaseUrl("http://localhost:11434/v2"), "http://localhost:11434/v2");
  assert.equal(
    normalizeApiBaseUrl("https://user:password@api.example.com/v1?api-key=leak#frag"),
    "https://api.example.com/v1",
  );
  assert.equal(normalizeApiBaseUrl("http://user:pass@localhost:11434/v1?x=1"), "http://localhost:11434/v1");
  assert.equal(normalizeApiBaseUrl("api.example.com/v1?x=1#y"), "https://api.example.com/v1");
});

test("normalizeApiBaseUrl: full OpenAI-compatible endpoints collapse to their base", () => {
  for (const leaf of ["/chat/completions", "/completions", "/models"]) {
    assert.equal(normalizeApiBaseUrl(`http://localhost:11434/v1${leaf}`), "http://localhost:11434/v1", leaf);
    assert.equal(
      normalizeApiBaseUrl(`https://api.example.com/proxy/v1${leaf}/`),
      "https://api.example.com/proxy/v1",
      leaf,
    );
  }
  // The suffix match ignores case, query and trailing slashes.
  assert.equal(
    normalizeApiBaseUrl("http://localhost:11434/v1/Chat/Completions?x=1"),
    "http://localhost:11434/v1",
  );
  // A full endpoint with no base path keeps the origin root — no invented /v1.
  assert.equal(normalizeApiBaseUrl("http://localhost:11434/chat/completions"), "http://localhost:11434");
  assert.equal(normalizeApiBaseUrl("https://api.example.com/models"), "https://api.example.com");
  assert.equal(normalizeApiBaseUrl("https://api.example.com/models?x=1"), "https://api.example.com");
  // Only a suffix is stripped: an endpoint that merely contains one is kept.
  assert.equal(
    normalizeApiBaseUrl("https://api.example.com/v1/chat/completions/extra"),
    "https://api.example.com/v1/chat/completions/extra",
  );
});

test("normalizeApiBaseUrl: anthropic-compatible strips /messages only for that provider", () => {
  assert.equal(
    normalizeApiBaseUrl("https://api.anthropic.com/v1/messages", "anthropic-compatible"),
    "https://api.anthropic.com/v1",
  );
  assert.equal(
    normalizeApiBaseUrl("https://gateway.example/anthropic/v1/messages/", "anthropic-compatible"),
    "https://gateway.example/anthropic/v1",
  );
  assert.equal(normalizeApiBaseUrl("https://gateway.example/messages", "anthropic-compatible"), "https://gateway.example");
  assert.equal(
    normalizeApiBaseUrl("localhost:11434/v1/messages", "anthropic-compatible"),
    "http://localhost:11434/v1",
  );
  // OpenAI-compatible does not strip /messages; Anthropic-compatible does not strip OpenAI leaves.
  assert.equal(
    normalizeApiBaseUrl("https://gateway.example/v1/messages", "openai-compatible"),
    "https://gateway.example/v1/messages",
  );
  assert.equal(
    normalizeApiBaseUrl("https://gateway.example/v1/chat/completions", "anthropic-compatible"),
    "https://gateway.example/v1/chat/completions",
  );
  // The default provider is openai-compatible.
  assert.equal(
    normalizeApiBaseUrl("https://api.anthropic.com/v1/messages"),
    "https://api.anthropic.com/v1/messages",
  );
});

test("normalizeApiBaseUrl: empty, non-http(s) and malformed endpoints are rejected", () => {
  for (const bad of [
    "",
    "   ",
    null,
    undefined,
    "not a url",
    "http://",
    "https://[bad",
    "ftp://example.com/v1",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "ws://localhost:11434/v1",
  ]) {
    assert.equal(normalizeApiBaseUrl(bad), "", JSON.stringify(bad));
  }
});

test("compatibleEndpointUrl builds request URLs from the normalized base", () => {
  assert.equal(
    compatibleEndpointUrl("localhost:11434", "openai-compatible", "/chat/completions"),
    "http://localhost:11434/v1/chat/completions",
  );
  assert.equal(
    compatibleEndpointUrl("http://localhost:11434/v1/chat/completions", "openai-compatible", "/models"),
    "http://localhost:11434/v1/models",
  );
  assert.equal(
    compatibleEndpointUrl("http://localhost:11434/v1", "openai-compatible", "models"),
    "http://localhost:11434/v1/models",
  );
  assert.equal(
    compatibleEndpointUrl("https://gateway.example/v1/messages", "anthropic-compatible", "/messages"),
    "https://gateway.example/v1/messages",
  );
  assert.equal(
    compatibleEndpointUrl("https://api.example.com/chat/completions", "openai-compatible", "/chat/completions"),
    "https://api.example.com/chat/completions",
  );
  assert.equal(compatibleEndpointUrl("", "openai-compatible", "/chat/completions"), "");
});

// --- Connection bindings -----------------------------------------------------

test("connectionBinding: native providers are pinned to their fixed API host", () => {
  assert.deepEqual(connectionBinding("gemini"), {
    provider: "gemini",
    origin: "https://generativelanguage.googleapis.com",
    pathPrefix: "/v1beta",
  });
  assert.deepEqual(connectionBinding("openai"), {
    provider: "openai",
    origin: "https://api.openai.com",
    pathPrefix: "/v1",
  });
  assert.deepEqual(connectionBinding("anthropic"), {
    provider: "anthropic",
    origin: "https://api.anthropic.com",
    pathPrefix: "/v1",
  });
  // The endpoint is ignored for a native provider: a key cannot be redirected to another host.
  assert.deepEqual(connectionBinding("openai", "http://localhost:11434/v1"), {
    provider: "openai",
    origin: "https://api.openai.com",
    pathPrefix: "/v1",
  });
  assert.deepEqual(connectionBinding("  anthropic  "), {
    provider: "anthropic",
    origin: "https://api.anthropic.com",
    pathPrefix: "/v1",
  });
});

test("connectionBinding: compatible providers bind to the exact origin and base path", () => {
  assert.deepEqual(connectionBinding("openai-compatible", "localhost:11434"), {
    provider: "openai-compatible",
    origin: "http://localhost:11434",
    pathPrefix: "/v1",
  });
  assert.deepEqual(connectionBinding("openai-compatible", "http://localhost:11434/v1/chat/completions"), {
    provider: "openai-compatible",
    origin: "http://localhost:11434",
    pathPrefix: "/v1",
  });
  assert.deepEqual(connectionBinding("openai-compatible", "https://api.example.com/proxy/v1/models?x=1"), {
    provider: "openai-compatible",
    origin: "https://api.example.com",
    pathPrefix: "/proxy/v1",
  });
  assert.deepEqual(connectionBinding("anthropic-compatible", "https://gateway.example/v1/messages"), {
    provider: "anthropic-compatible",
    origin: "https://gateway.example",
    pathPrefix: "/v1",
  });
  // A full endpoint with no base path binds to the origin root.
  assert.deepEqual(connectionBinding("openai-compatible", "http://localhost:11434/chat/completions"), {
    provider: "openai-compatible",
    origin: "http://localhost:11434",
    pathPrefix: "",
  });
  // Credentials and query do not become part of the binding.
  assert.deepEqual(connectionBinding("openai-compatible", "https://user:pass@api.example.com/v1?x=1"), {
    provider: "openai-compatible",
    origin: "https://api.example.com",
    pathPrefix: "/v1",
  });
});

test("connectionBinding: unsupported providers, agent and invalid endpoints have no binding", () => {
  for (const provider of ["agent", "custom", "unknown", "", null, undefined, "OpenAI"]) {
    assert.equal(connectionBinding(provider, "https://api.example.com/v1"), null, String(provider));
  }
  for (const endpoint of ["", "   ", null, undefined, "not a url", "ftp://example.com/v1"]) {
    assert.equal(connectionBinding("openai-compatible", endpoint), null, JSON.stringify(endpoint));
    assert.equal(connectionBinding("anthropic-compatible", endpoint), null, JSON.stringify(endpoint));
  }
});

const LOCAL_V1 = Object.freeze({ provider: "openai-compatible", origin: "http://localhost:11434", pathPrefix: "/v1" });

test("bindingAllowsUrl: same origin and base path, including subpaths, are allowed", () => {
  for (const target of [
    "http://localhost:11434/v1",
    "http://localhost:11434/v1/",
    "http://localhost:11434/v1/chat/completions",
    "http://localhost:11434/v1/models",
    "http://localhost:11434/v1/embeddings/deep/path?x=1#frag",
    "http://LOCALHOST:11434/v1/chat/completions",
    "http://localhost:11434/v1/chat/completions?api_key=ohref-v1-abc",
    "http://user:pass@localhost:11434/v1/models",
  ]) {
    assert.equal(bindingAllowsUrl(LOCAL_V1, target), true, target);
  }
});

test("bindingAllowsUrl: a different origin, port or scheme is refused", () => {
  for (const target of [
    "http://localhost:11435/v1/chat/completions",
    "http://127.0.0.1:11434/v1/chat/completions",
    "https://localhost:11434/v1/chat/completions",
    "http://evil.example/v1/chat/completions",
    "http://localhost.evil.example:11434/v1/chat/completions",
    "http://localhost:11434@evil.example/v1/chat/completions",
  ]) {
    assert.equal(bindingAllowsUrl(LOCAL_V1, target), false, target);
  }
});

test("bindingAllowsUrl: another port on the same host is another origin", () => {
  const binding = { provider: "openai-compatible", origin: "http://localhost:8080", pathPrefix: "/v1" };
  assert.equal(bindingAllowsUrl(binding, "http://localhost:8080/v1/chat/completions"), true);
  assert.equal(bindingAllowsUrl(binding, "http://localhost:8081/v1/chat/completions"), false);
  assert.equal(bindingAllowsUrl(binding, "http://localhost/v1/chat/completions"), false);
  assert.equal(bindingAllowsUrl(binding, "https://localhost:8080/v1/chat/completions"), false);
  // An HTTPS binding refuses plain HTTP on the same host:port.
  const secure = { provider: "openai-compatible", origin: "https://api.example.com", pathPrefix: "/v1" };
  assert.equal(bindingAllowsUrl(secure, "https://api.example.com/v1/models"), true);
  assert.equal(bindingAllowsUrl(secure, "http://api.example.com/v1/models"), false);
});

test("bindingAllowsUrl: path prefixes match whole segments only", () => {
  for (const target of [
    "http://localhost:11434/v10/chat/completions",
    "http://localhost:11434/v1beta/models",
    "http://localhost:11434/v1x/chat/completions",
    "http://localhost:11434/v2/chat/completions",
    "http://localhost:11434/chat/completions",
    "http://localhost:11434/",
    "http://localhost:11434/api/v1/chat/completions",
    "http://localhost:11434/v1/../v2/chat/completions",
    "http://localhost:11434/v1/%2e%2e/v2/chat/completions",
  ]) {
    assert.equal(bindingAllowsUrl(LOCAL_V1, target), false, target);
  }
  // A deeper prefix behaves the same way.
  const deep = { provider: "openai-compatible", origin: "https://api.example.com", pathPrefix: "/proxy/v1" };
  assert.equal(bindingAllowsUrl(deep, "https://api.example.com/proxy/v1/chat/completions"), true);
  assert.equal(bindingAllowsUrl(deep, "https://api.example.com/proxy/v1"), true);
  assert.equal(bindingAllowsUrl(deep, "https://api.example.com/proxy/v10/chat/completions"), false);
  assert.equal(bindingAllowsUrl(deep, "https://api.example.com/v1/chat/completions"), false);
});

test("bindingAllowsUrl: an empty or root path prefix allows any path on that origin", () => {
  for (const prefix of ["", "/", undefined, null]) {
    const binding = { provider: "openai-compatible", origin: "http://localhost:11434", pathPrefix: prefix };
    assert.equal(bindingAllowsUrl(binding, "http://localhost:11434/"), true, String(prefix));
    assert.equal(bindingAllowsUrl(binding, "http://localhost:11434/chat/completions"), true, String(prefix));
    assert.equal(bindingAllowsUrl(binding, "http://localhost:11434/anything/else?x=1"), true, String(prefix));
    assert.equal(bindingAllowsUrl(binding, "http://localhost:11435/chat/completions"), false, String(prefix));
    assert.equal(bindingAllowsUrl(binding, "http://evil.example/chat/completions"), false, String(prefix));
  }
  // A binding object with no pathPrefix property at all is also root-bound.
  assert.equal(bindingAllowsUrl({ origin: "http://localhost:11434" }, "http://localhost:11434/v1/chat/completions"), true);
});

test("bindingAllowsUrl: missing bindings and invalid target URLs are refused", () => {
  for (const binding of [null, undefined, {}, { origin: "" }, { origin: null }]) {
    assert.equal(bindingAllowsUrl(binding, "http://localhost:11434/v1/chat/completions"), false, String(binding));
  }
  for (const target of ["", "   ", null, undefined, "not a url", "/relative/path", "file:///etc/passwd"]) {
    assert.equal(bindingAllowsUrl(LOCAL_V1, target), false, JSON.stringify(target));
  }
  // A non-http scheme with the same host is still a different origin.
  assert.equal(bindingAllowsUrl(LOCAL_V1, "ftp://localhost:11434/v1/models"), false);
  assert.equal(bindingAllowsUrl(LOCAL_V1, "ws://localhost:11434/v1/models"), false);
});

test("sameConnectionBinding: equivalent endpoints for the same provider match", () => {
  assert.equal(
    sameConnectionBinding(
      "openai-compatible",
      "http://localhost:11434",
      "openai-compatible",
      "http://localhost:11434/v1/chat/completions",
    ),
    true,
  );
  assert.equal(
    sameConnectionBinding(
      "openai-compatible",
      "http://localhost:11434/v1/",
      "openai-compatible",
      "http://localhost:11434/v1/models",
    ),
    true,
  );
  assert.equal(
    sameConnectionBinding(
      "anthropic-compatible",
      "https://gateway.example/v1/messages",
      "anthropic-compatible",
      "https://gateway.example/v1",
    ),
    true,
  );
  assert.equal(
    sameConnectionBinding("openai-compatible", "localhost:11434", "openai-compatible", "http://LOCALHOST:11434/v1"),
    true,
  );
  // Native providers are fixed to their own host whatever endpoint is written down.
  assert.equal(sameConnectionBinding("openai", "https://api.openai.com/v1", "openai", "http://evil.example"), true);
  assert.equal(sameConnectionBinding("openai", "anything", "openai", ""), true);
});

test("sameConnectionBinding: different provider, path, origin or port do not match", () => {
  assert.equal(
    sameConnectionBinding(
      "openai-compatible",
      "http://localhost:11434/v1",
      "openai-compatible",
      "http://localhost:11434/v2",
    ),
    false,
  );
  assert.equal(
    sameConnectionBinding(
      "openai-compatible",
      "http://localhost:11434/v1",
      "openai-compatible",
      "http://localhost:11435/v1",
    ),
    false,
  );
  assert.equal(
    sameConnectionBinding(
      "openai-compatible",
      "http://localhost:11434/v1",
      "anthropic-compatible",
      "http://localhost:11434/v1",
    ),
    false,
  );
  assert.equal(
    sameConnectionBinding("openai", "", "openai-compatible", "https://api.openai.com/v1"),
    false,
  );
  assert.equal(sameConnectionBinding("gemini", "", "openai", ""), false);
  assert.equal(
    sameConnectionBinding(
      "openai-compatible",
      "https://api.example.com/v1",
      "openai-compatible",
      "http://api.example.com/v1",
    ),
    false,
  );
  assert.equal(sameConnectionBinding("openai", "", "agent", ""), false);
  assert.equal(
    sameConnectionBinding("openai-compatible", "", "anthropic-compatible", ""),
    false,
    "two invalid bindings do not match each other",
  );
  assert.equal(sameConnectionBinding("unknown-a", "", "unknown-b", ""), false);
  assert.equal(sameConnectionBinding("openai-compatible", "ftp://bad.example/v1", "openai-compatible", "ftp://bad.example/v1"), false);
});
