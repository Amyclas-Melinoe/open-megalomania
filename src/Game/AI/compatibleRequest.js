/*! Open Megalomania — modified fork of Open Historia, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Non-secret request settings for OpenAI/Anthropic-compatible connections.
// The API key field carries only the opaque ohref reference in this module.

export const AUTH_STYLE_OPTIONS = Object.freeze([
    Object.freeze({ value: "bearer", label: "Authorization: Bearer" }),
    Object.freeze({ value: "x-api-key", label: "x-api-key header" }),
    Object.freeze({ value: "api-key", label: "api-key header" }),
    Object.freeze({ value: "none", label: "No auth header" }),
]);

const AUTH_STYLES = new Set(AUTH_STYLE_OPTIONS.map((option) => option.value));
const SENSITIVE_HEADERS = new Set(["authorization", "x-api-key", "api-key", "cookie", "proxy-authorization"]);
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

export const defaultAuthStyle = (provider) => (provider === "anthropic-compatible" ? "x-api-key" : "bearer");

export const normalizeAuthStyle = (value, provider) => {
    const text = String(value ?? "").trim();
    return AUTH_STYLES.has(text) ? text : defaultAuthStyle(provider);
};

export const parseExtraHeaders = (value) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
        const headers = {};
        for (const [name, entry] of Object.entries(value)) {
            const key = String(name ?? "").trim();
            if (!HEADER_NAME.test(key)) return { headers: {}, error: `"${key}" is not a valid header name.` };
            if (SENSITIVE_HEADERS.has(key.toLowerCase())) {
                return { headers: {}, error: `Use the auth style for ${key}; custom headers cannot carry Authorization or API-key headers.` };
            }
            const text = String(entry ?? "");
            if (/[\r\n]/.test(text)) return { headers: {}, error: `The ${key} header contains a line break.` };
            headers[key] = text;
        }
        return { headers, error: "" };
    }
    const text = String(value ?? "").trim();
    if (!text) return { headers: {}, error: "" };
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { headers: {}, error: "Custom headers must be a JSON object, for example {\"X-Title\":\"Open Megalomania\"}." };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { headers: {}, error: "Custom headers must be a JSON object." };
    }
    return parseExtraHeaders(parsed);
};

// Headers to add to a compatible provider request. `{{API_KEY}}` in an extra
// header becomes the same opaque reference as apiKey, so the relay alone ever
// substitutes the saved secret.
export const connectionRequestHeaders = ({ provider, apiKey = "", authStyle = "", extraHeaders = "" } = {}) => {
    const headers = {};
    const key = String(apiKey ?? "").trim();
    const style = normalizeAuthStyle(authStyle, provider);
    if (key && style === "bearer") headers.Authorization = `Bearer ${key}`;
    else if (key && style === "x-api-key") headers["x-api-key"] = key;
    else if (key && style === "api-key") headers["api-key"] = key;
    const parsed = parseExtraHeaders(extraHeaders);
    if (parsed.error) throw new Error(parsed.error);
    for (const [name, value] of Object.entries(parsed.headers)) {
        headers[name] = value.replace(/\{\{API_KEY\}\}/g, key);
    }
    return headers;
};
