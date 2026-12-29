/*! Open Megalomania — modified fork of Open Historia, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Server-side secret broker for AI provider keys. Keys enter through a local-only
// API, are encrypted with the OS user's credentials (DPAPI on Windows), and are
// handed out only to the relay after its target is checked against the binding
// saved with the key. Nothing here ever returns a key to the browser.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./dataDir.js";
import { connectionBinding } from "./aiEndpoint.js";

const SECRET_ID = /^[A-Za-z0-9_-]{1,120}$/;
const MAX_SECRET_LENGTH = 32 * 1024;

// The secret travels over stdin as base64, never as a command-line argument or
// in a file in plaintext. The PowerShell process only sees the DPAPI script.
const DPAPI_PROTECT_PS = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $in=[Console]::In.ReadToEnd().Trim(); $bytes=[Convert]::FromBase64String($in); $out=[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($out))";
const DPAPI_UNPROTECT_PS = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $in=[Console]::In.ReadToEnd().Trim(); $bytes=[Convert]::FromBase64String($in); $out=[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($out))";

const runDpapi = (script, inputBase64) => {
    try {
        return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
            input: inputBase64,
            encoding: "utf8",
            timeout: 30000,
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
        }).trim();
    } catch {
        throw new Error("The operating-system credential store could not encrypt or unlock the saved key.");
    }
};

const dpapiProtect = (plainText) => runDpapi(DPAPI_PROTECT_PS, Buffer.from(plainText, "utf8").toString("base64"));
const dpapiUnprotect = (cipherText) => {
    const raw = runDpapi(DPAPI_UNPROTECT_PS, cipherText);
    try {
        return Buffer.from(raw, "base64").toString("utf8");
    } catch {
        throw new Error("The operating-system credential store returned an unreadable key.");
    }
};

const emptyFile = () => ({ version: 1, secrets: {} });

const readFileSafe = (file) => {
    try {
        if (!fs.existsSync(file)) return emptyFile();
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        const out = emptyFile();
        for (const [id, record] of Object.entries(parsed?.secrets ?? {})) {
            if (!SECRET_ID.test(id) || typeof record?.blob !== "string" || !record.blob) continue;
            if (!record.binding || typeof record.binding.origin !== "string") continue;
            out.secrets[id] = {
                blob: record.blob,
                binding: record.binding,
                updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : "",
            };
        }
        return out;
    } catch {
        return emptyFile();
    }
};

export const isSecretId = (value) => SECRET_ID.test(String(value ?? "").trim());

// Build a vault. Options let tests inject a tiny synchronous encrypt/decrypt pair
// and a temporary file instead of touching DPAPI or the real data directory.
export const createAiSecretVault = ({
    dataDir = DATA_DIR,
    platform = process.platform,
    protect = null,
    unprotect = null,
    filePath = "",
} = {}) => {
    const file = filePath || path.join(dataDir, "ai-secrets.json");
    const crypto = typeof protect === "function" && typeof unprotect === "function"
        ? { protect, unprotect }
        : platform === "win32"
            ? { protect: dpapiProtect, unprotect: dpapiUnprotect }
            : null;
    let stored = readFileSafe(file);
    // Session-only when no OS-backed store is available: the key lives in this
    // process, is never written to disk, and is gone after restart.
    const session = new Map();
    const plainCache = new Map();

    const persist = () => {
        if (!crypto) return false;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(temp, JSON.stringify({ version: 1, secrets: stored.secrets }, null, 2), { mode: 0o600 });
        fs.renameSync(temp, file);
        return true;
    };

    const requireId = (id) => {
        const text = String(id ?? "").trim();
        if (!SECRET_ID.test(text)) throw new Error("That connection id is not valid for a stored key.");
        return text;
    };

    const setSecret = ({ id, apiKey, provider, endpoint = "" } = {}) => {
        const keyId = requireId(id);
        const secret = String(apiKey ?? "").trim();
        if (!secret) throw new Error("Paste an API key first.");
        if (secret.length > MAX_SECRET_LENGTH) throw new Error("That API key is too long to store.");
        const binding = connectionBinding(provider, endpoint);
        if (!binding) throw new Error("This provider or endpoint cannot hold a stored key.");
        plainCache.delete(keyId);
        if (crypto) {
            let encrypted;
            try {
                encrypted = crypto.protect(secret);
            } catch (error) {
                throw error instanceof Error ? error : new Error("The saved key could not be encrypted.");
            }
            stored.secrets[keyId] = { blob: encrypted, binding, updatedAt: new Date().toISOString() };
            try {
                persist();
            } catch {
                delete stored.secrets[keyId];
                throw new Error("The encrypted key could not be written to disk.");
            }
            plainCache.set(keyId, secret);
            session.delete(keyId);
            return { configured: true, persisted: true };
        }
        session.set(keyId, { secret, binding, updatedAt: new Date().toISOString() });
        return { configured: true, persisted: false };
    };

    const getSecret = (id) => {
        const keyId = String(id ?? "").trim();
        if (!SECRET_ID.test(keyId)) return null;
        // A session key set on this machine takes precedence, including when an
        // old encrypted file from another system is sitting in the data dir.
        const onlySession = session.get(keyId);
        if (onlySession) return { secret: onlySession.secret, binding: onlySession.binding };
        const record = stored.secrets[keyId];
        if (record) {
            if (!crypto) {
                throw new Error("The key saved on disk was encrypted by another system and cannot be unlocked here. Save the key again in Settings.");
            }
            if (plainCache.has(keyId)) return { secret: plainCache.get(keyId), binding: record.binding };
            try {
                const secret = crypto.unprotect(record.blob);
                plainCache.set(keyId, secret);
                return { secret, binding: record.binding };
            } catch (error) {
                plainCache.delete(keyId);
                throw error instanceof Error ? error : new Error("The saved key could not be unlocked.");
            }
        }
        return null;
    };

    const deleteSecret = (id) => {
        const keyId = String(id ?? "").trim();
        if (!SECRET_ID.test(keyId)) return false;
        let removed = false;
        if (stored.secrets[keyId]) {
            delete stored.secrets[keyId];
            removed = true;
            persist();
        }
        if (session.delete(keyId)) removed = true;
        plainCache.delete(keyId);
        return removed;
    };

    const list = () => {
        const ids = new Set([...Object.keys(stored.secrets), ...session.keys()]);
        return [...ids].sort().map((id) => ({
            id,
            persisted: Boolean(stored.secrets[id]),
            ...(stored.secrets[id]?.updatedAt || session.get(id)?.updatedAt
                ? { updatedAt: stored.secrets[id]?.updatedAt || session.get(id)?.updatedAt }
                : {}),
        }));
    };

    return {
        file,
        persistent: Boolean(crypto),
        list,
        setSecret,
        getSecret,
        deleteSecret,
    };
};
