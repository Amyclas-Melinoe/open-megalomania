/*! Open Megalomania — modified fork of Open Historia, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Browser side of the local secret broker. A key is written once and never read
// back; connections carry only an opaque ohref-v1-<connectionId> reference that
// the relay resolves after checking the endpoint binding.

import { isSecretRef, secretRefFor, secretRefId } from "../../../server/aiEndpoint.js";

export { isSecretRef, secretRefFor, secretRefId };

const SECRETS_API = "/api/ai/secrets";

const errorMessageFrom = async (response, fallback) => {
    try {
        const data = await response.json();
        return String(data?.error || data?.message || fallback);
    } catch {
        return fallback;
    }
};

const brokerRequest = async (path, options) => {
    if (typeof fetch !== "function") {
        throw new Error("Secure key storage needs the local Open Megalomania server.");
    }
    let response;
    try {
        response = await fetch(path, { cache: "no-store", ...options });
    } catch {
        throw new Error("Secure key storage is not reachable. Start the local server and try again.");
    }
    if (!response.ok) {
        throw new Error(await errorMessageFrom(response, "The local key store refused the request."));
    }
    return response.json().catch(() => ({}));
};

// Store or replace a key. Returns only the reference the browser may keep.
export const saveConnectionSecret = async (connectionId, apiKey, { provider, endpoint = "" } = {}) => {
    const id = String(connectionId ?? "").trim();
    const key = String(apiKey ?? "").trim();
    if (!id) throw new Error("Save the connection before adding its key.");
    if (!key) throw new Error("Paste an API key first.");
    const result = await brokerRequest(`${SECRETS_API}/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key, provider, endpoint }),
    });
    return { ref: secretRefFor(id), persisted: result?.persisted !== false };
};

export const deleteConnectionSecret = async (connectionId) => {
    const id = String(connectionId ?? "").trim();
    if (!id) return false;
    const result = await brokerRequest(`${SECRETS_API}/${encodeURIComponent(id)}`, { method: "DELETE" });
    return result?.removed !== false;
};

// IDs that currently have a key on the local server. No key material is returned.
export const listConnectionSecrets = async () => {
    const result = await brokerRequest(SECRETS_API, { method: "GET" });
    return Array.isArray(result?.secrets) ? result.secrets : [];
};
