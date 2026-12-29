/*! Open Megalomania — modified fork of Open Historia, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Shared, import-free helpers for AI endpoints and stored-secret references.
// Used by the browser (request building) and by the server (binding checks).

export const SECRET_REF_PREFIX = "ohref-v1-";
const SECRET_REF_SCAN = /ohref-v1-([A-Za-z0-9_-]{1,120})/g;
const SECRET_REF_EXACT = /^ohref-v1-([A-Za-z0-9_-]{1,120})$/;

export const secretRefFor = (connectionId) => `${SECRET_REF_PREFIX}${String(connectionId ?? "").trim()}`;

export const secretRefId = (value) => {
    const match = SECRET_REF_EXACT.exec(String(value ?? "").trim());
    return match ? match[1] : "";
};

export const isSecretRef = (value) => Boolean(secretRefId(value));

export const containsSecretRef = (value) => {
    SECRET_REF_SCAN.lastIndex = 0;
    return SECRET_REF_SCAN.test(String(value ?? ""));
};

// Every stored-key reference in the given strings (URL and header values).
export const collectSecretRefIds = (...values) => {
    const ids = new Set();
    for (const value of values) {
        if (value == null) continue;
        if (Array.isArray(value)) {
            for (const entry of value) {
                for (const id of collectSecretRefIds(entry)) ids.add(id);
            }
            continue;
        }
        if (typeof value === "object") {
            for (const entry of Object.values(value)) {
                for (const id of collectSecretRefIds(entry)) ids.add(id);
            }
            continue;
        }
        SECRET_REF_SCAN.lastIndex = 0;
        let match;
        while ((match = SECRET_REF_SCAN.exec(String(value))) !== null) ids.add(match[1]);
    }
    return ids;
};

export const replaceSecretRefs = (value, secret) => {
    SECRET_REF_SCAN.lastIndex = 0;
    return String(value ?? "").replace(SECRET_REF_SCAN, () => String(secret ?? ""));
};

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i;

// A compatibility base URL may be given as a base (with or without /v1) or as
// the full chat/messages endpoint. A bare host gets /v1 for the usual
// OpenAI/Anthropic-compatible servers; a full endpoint with an empty base path
// keeps the root. Query strings and credentials in a base URL are discarded.
export const normalizeApiBaseUrl = (endpoint, provider = "openai-compatible") => {
    let text = String(endpoint ?? "").trim();
    if (!text) return "";
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
        text = LOCAL_HOST.test(text) ? `http://${text}` : `https://${text}`;
    }
    let parsed;
    try {
        parsed = new URL(text);
    } catch {
        return "";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    let pathname = parsed.pathname.replace(/\/+$/, "");
    const suffixes = provider === "anthropic-compatible"
        ? ["/messages"]
        : ["/chat/completions", "/models", "/completions"];
    let stripped = false;
    for (const suffix of suffixes) {
        if (pathname.toLowerCase().endsWith(suffix)) {
            pathname = pathname.slice(0, -suffix.length).replace(/\/+$/, "");
            stripped = true;
            break;
        }
    }
    if (!pathname) pathname = stripped ? "" : "/v1";
    parsed.pathname = pathname || "/";
    return parsed.toString().replace(/\/+$/, "");
};

export const compatibleEndpointUrl = (endpoint, provider, leaf) => {
    const base = normalizeApiBaseUrl(endpoint, provider);
    return base ? `${base}${leaf.startsWith("/") ? leaf : `/${leaf}`}` : "";
};

const FIXED_BINDINGS = Object.freeze({
    gemini: Object.freeze({ origin: "https://generativelanguage.googleapis.com", pathPrefix: "/v1beta" }),
    openai: Object.freeze({ origin: "https://api.openai.com", pathPrefix: "/v1" }),
    anthropic: Object.freeze({ origin: "https://api.anthropic.com", pathPrefix: "/v1" }),
});

// What a stored key is allowed to be sent to. Compatible providers are bound to
// the exact origin and base path of the endpoint that was saved with the key;
// native providers are bound to their fixed API host.
export const connectionBinding = (provider, endpoint = "") => {
    const name = String(provider ?? "").trim();
    const fixed = FIXED_BINDINGS[name];
    if (fixed) return { provider: name, origin: fixed.origin, pathPrefix: fixed.pathPrefix };
    if (name !== "openai-compatible" && name !== "anthropic-compatible") return null;
    const base = normalizeApiBaseUrl(endpoint, name);
    if (!base) return null;
    let parsed;
    try {
        parsed = new URL(base);
    } catch {
        return null;
    }
    return {
        provider: name,
        origin: parsed.origin,
        pathPrefix: parsed.pathname.replace(/\/+$/, ""),
    };
};

export const bindingAllowsUrl = (binding, targetUrl) => {
    if (!binding || !binding.origin) return false;
    let parsed;
    try {
        parsed = new URL(String(targetUrl ?? ""));
    } catch {
        return false;
    }
    if (parsed.origin !== binding.origin) return false;
    const prefix = String(binding.pathPrefix ?? "").replace(/\/+$/, "");
    if (!prefix) return true;
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
};

export const sameConnectionBinding = (providerA, endpointA, providerB, endpointB) => {
    const a = connectionBinding(providerA, endpointA);
    const b = connectionBinding(providerB, endpointB);
    return Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b);
};
