/*! Open Megalomania — modified fork of Open Historia, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Test connection: one small non-game request through the local relay. Stored
// keys are never read here; the connection carries only its ohref reference and
// the relay resolves it after checking the endpoint binding.

import { normalizeApiBaseUrl } from "../../../server/aiEndpoint.js";
import { connectionRequestHeaders } from "./compatibleRequest.js";
import { isSecretRef } from "./secretStore.js";

const TEST_TIMEOUT_MS = 90000;
const MAX_ERROR_CHARS = 320;

const clip = (text) => {
    const clean = String(text ?? "").replace(/\s+/g, " ").trim();
    return clean.length > MAX_ERROR_CHARS ? `${clean.slice(0, MAX_ERROR_CHARS)}…` : clean;
};

const readBody = async (response) => {
    const text = await response.text().catch(() => "");
    try { return { text, json: JSON.parse(text) }; } catch { return { text, json: null }; }
};

const providerError = (status, payload, fallback) => {
    const data = payload?.json;
    const error = data?.error;
    const text = typeof error === "string" ? error
        : error && typeof error === "object" && typeof error.message === "string" ? error.message
            : data && typeof data.message === "string" ? data.message
                : payload?.text || fallback;
    return clip(text) || `${fallback} (${status})`;
};

const relayRequest = async (url, { method = "POST", headers = {}, payload } = {}) => {
    if (typeof fetch !== "function") throw new Error("The local relay is not available here.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
    try {
        return await fetch("/api/ai/relay", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url, method, headers, payload }),
            signal: controller.signal,
        });
    } catch (error) {
        if (error?.name === "AbortError") throw new Error(`No answer within ${Math.round(TEST_TIMEOUT_MS / 1000)}s.`);
        throw new Error("The local relay could not be reached. Start the local server and try again.");
    } finally {
        clearTimeout(timer);
    }
};

const firstModel = (payload) => {
    const rows = Array.isArray(payload?.json?.data) ? payload.json.data
        : Array.isArray(payload?.json?.models) ? payload.json.models : [];
    for (const row of rows) {
        const id = typeof row === "string" ? row : row?.id || row?.name || row?.model;
        if (typeof id === "string" && id.trim()) return id.trim();
    }
    return "";
};

const testOk = (startedAt, message, extra = "") => ({
    ok: true,
    message: `${message}${extra ? ` ${extra}` : ""}`,
    latencyMs: Math.max(0, Date.now() - startedAt),
});

const testFail = (startedAt, message) => ({
    ok: false,
    message,
    latencyMs: Math.max(0, Date.now() - startedAt),
});

const hasSavedKey = (connection) => isSecretRef(connection?.apiKey);
const hasAnyKeyText = (connection) => String(connection?.apiKey ?? "").trim().length > 0;
const needsSavedKey = (connection) => hasAnyKeyText(connection) && !hasSavedKey(connection);

const openAiStyleTest = async ({ provider, connection, model = "", startedAt }) => {
    const base = provider === "openai" ? "https://api.openai.com/v1" : normalizeApiBaseUrl(connection.endpoint, "openai-compatible");
    if (!base) return testFail(startedAt, "Enter a valid API base URL first.");
    // Native OpenAI always needs a saved key; a self-hosted endpoint may need
    // none. A plaintext key must never be relayed from browser settings.
    if ((provider === "openai" && !hasSavedKey(connection)) || needsSavedKey(connection)) {
        return testFail(startedAt, "Save an API key first, then test the connection.");
    }
    let headers;
    try {
        headers = {
            "Content-Type": "application/json",
            ...connectionRequestHeaders({
                provider,
                apiKey: connection.apiKey,
                authStyle: connection.authStyle,
                extraHeaders: connection.extraHeaders,
            }),
        };
    } catch (error) {
        return testFail(startedAt, error?.message || "The custom headers are not valid JSON.");
    }
    let chosenModel = String(model || connection.suggestedModel || "").trim();
    let modelCount = 0;
    // Listing models is optional: some OpenAI-compatible gateways expose only
    // chat/completions. A manual model still lets the test succeed.
    try {
        const modelsResponse = await relayRequest(`${base}/models`, { method: "GET", headers });
        const modelsPayload = await readBody(modelsResponse);
        if (modelsResponse.ok) {
            const count = Array.isArray(modelsPayload.json?.data) ? modelsPayload.json.data.length
                : Array.isArray(modelsPayload.json?.models) ? modelsPayload.json.models.length : 0;
            modelCount = count;
            if (!chosenModel) chosenModel = firstModel(modelsPayload);
        } else if (!chosenModel) {
            // Without a model there is nothing to chat with. Report the real
            // refusal (a bad key, a server error) rather than claiming the
            // endpoint offered no model. A manual model still goes on to chat.
            if (modelsResponse.status === 404 || modelsResponse.status === 405) {
                return testFail(startedAt, "The endpoint does not list its models. Enter a model and try again.");
            }
            return testFail(startedAt, `Endpoint answered ${modelsResponse.status}: ${providerError(modelsResponse.status, modelsPayload, "model list failed")}`);
        }
    } catch (error) {
        if (!chosenModel) return testFail(startedAt, error?.message || "Could not reach the endpoint.");
    }
    if (!chosenModel) return testFail(startedAt, "The endpoint answered but offered no model. Enter a model and try again.");
    const payload = {
        model: chosenModel,
        messages: [{ role: "user", content: "Reply with OK." }],
        max_tokens: 128,
        temperature: 0,
        stream: false,
    };
    let response = await relayRequest(`${base}/chat/completions`, { method: "POST", headers, payload });
    let body = await readBody(response);
    // Some newer OpenAI models renamed the output field. A model error naming
    // max_tokens gets one retry without the cap, not a failed test.
    if (!response.ok && response.status === 400 && /max_tokens|max_completion_tokens/i.test(body.text)) {
        const { max_tokens: _omit, ...withoutCap } = payload;
        response = await relayRequest(`${base}/chat/completions`, { method: "POST", headers, payload: withoutCap });
        body = await readBody(response);
    }
    if (!response.ok) return testFail(startedAt, `Endpoint answered ${response.status}: ${providerError(response.status, body, "request failed")}`);
    const reply = clip(body.json?.choices?.[0]?.message?.content || body.json?.choices?.[0]?.text || "");
    const extra = `${modelCount ? `${modelCount} model${modelCount === 1 ? "" : "s"} visible; ` : ""}${reply ? `reply: “${reply}”` : "chat request accepted"}.`;
    return testOk(startedAt, `Connection works (${chosenModel}).`, extra);
};

const anthropicStyleTest = async ({ provider, connection, model = "", startedAt }) => {
    const base = provider === "anthropic" ? "https://api.anthropic.com/v1" : normalizeApiBaseUrl(connection.endpoint, "anthropic-compatible");
    if (!base) return testFail(startedAt, "Enter a valid API base URL first.");
    if ((provider === "anthropic" && !hasSavedKey(connection)) || needsSavedKey(connection)) return testFail(startedAt, "Save an API key first, then test the connection.");
    let headers;
    try {
        headers = provider === "anthropic"
            ? {
                "Content-Type": "application/json",
                "anthropic-version": "2023-06-01",
                ...(hasSavedKey(connection) ? { "x-api-key": connection.apiKey } : {}),
            }
            : {
                "Content-Type": "application/json",
                "anthropic-version": "2023-06-01",
                ...connectionRequestHeaders({
                    provider,
                    apiKey: connection.apiKey,
                    authStyle: connection.authStyle,
                    extraHeaders: connection.extraHeaders,
                }),
            };
    } catch (error) {
        return testFail(startedAt, error?.message || "The custom headers are not valid JSON.");
    }
    const chosenModel = String(model || connection.suggestedModel || "claude-haiku-4-5").trim();
    const payload = {
        model: chosenModel,
        max_tokens: 128,
        messages: [{ role: "user", content: "Reply with OK." }],
    };
    const response = await relayRequest(`${base}/messages`, { method: "POST", headers, payload });
    const body = await readBody(response);
    if (!response.ok) return testFail(startedAt, `Endpoint answered ${response.status}: ${providerError(response.status, body, "request failed")}`);
    const blocks = Array.isArray(body.json?.content) ? body.json.content : [];
    const text = clip(blocks.filter((block) => block?.type === "text").map((block) => block.text).join(" "));
    return testOk(startedAt, `Connection works (${chosenModel}).`, text ? `reply: “${text}”` : "request accepted.");
};

const geminiTest = async ({ connection, model = "", startedAt }) => {
    if (!isSecretRef(connection.apiKey)) return testFail(startedAt, "Save a Gemini API key first, then test the connection.");
    const chosenModel = String(model || connection.suggestedModel || "gemini-3.5-flash-lite").trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(connection.apiKey)}`;
    const response = await relayRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        payload: {
            contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }],
            generationConfig: { maxOutputTokens: 128, temperature: 0 },
        },
    });
    const body = await readBody(response);
    if (!response.ok) return testFail(startedAt, `Gemini answered ${response.status}: ${providerError(response.status, body, "request failed")}`);
    const parts = body.json?.candidates?.[0]?.content?.parts ?? [];
    const reply = clip(parts.map((part) => part?.text ?? "").join(" "));
    return testOk(startedAt, `Connection works (${chosenModel}).`, reply ? `reply: “${reply}”` : "request accepted.");
};

// Never throws: a failed test is a result the Settings card can show plainly.
export const testAiConnection = async (connection, model = "") => {
    const startedAt = Date.now();
    try {
        const provider = String(connection?.provider ?? "").trim();
        if (provider === "agent") return testFail(startedAt, "Agent connections are tested by answering a request, not with this button.");
        if (provider === "openai" || provider === "openai-compatible") return await openAiStyleTest({ provider, connection, model, startedAt });
        if (provider === "anthropic" || provider === "anthropic-compatible") return await anthropicStyleTest({ provider, connection, model, startedAt });
        if (provider === "gemini") return await geminiTest({ connection, model, startedAt });
        return testFail(startedAt, "This provider has no connection test yet.");
    } catch (error) {
        return testFail(startedAt, error?.message || "The connection test failed.");
    }
};
