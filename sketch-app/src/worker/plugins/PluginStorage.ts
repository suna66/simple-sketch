import { readBinaryFile, writeBinaryFile } from "../storage/utility";
import {
    BUILTIN_PLUGIN_IDS,
    parseBrushPluginManifest,
    type LoadedPluginRecord,
} from "./types";

const PLUGINS_ROOT_DIR = "plugins";
const MANIFEST_FILENAME = "manifest.json";
const STAMP_FILENAME = "stamp.png";

let persistenceRequested = false;

/**
 * Best-effort request for persistent storage to reduce mobile browser OPFS eviction.
 */
export async function requestPersistentStorage(): Promise<void> {
    if (persistenceRequested) return;
    persistenceRequested = true;
    try {
        if (
            typeof navigator !== "undefined" &&
            typeof navigator.storage?.persist === "function"
        ) {
            await navigator.storage.persist();
        }
    } catch {
        // Ignore if unsupported or denied by browser policy
    }
}

/**
 * Returns the OPFS directory handle storing external brush plugins.
 */
async function getPluginsRootDir(
    create: boolean,
): Promise<FileSystemDirectoryHandle | null> {
    if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) {
        return null;
    }
    const root = await navigator.storage.getDirectory();
    try {
        return await root.getDirectoryHandle(PLUGINS_ROOT_DIR, { create });
    } catch {
        return null;
    }
}

/**
 * Copies a Uint8Array slice into a standalone ArrayBuffer for writeBinaryFile.
 */
function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
}

/**
 * Persists an unpacked external plugin (manifest.json and optional stamp.png) into OPFS
 * using cross-browser Worker-compatible writes (including Safari/iOS WebKit).
 */
export async function saveStoredPlugin(
    record: LoadedPluginRecord,
): Promise<void> {
    await requestPersistentStorage();

    const root = await getPluginsRootDir(true);
    if (!root) {
        throw new Error("OPFS storage is unavailable");
    }

    const pluginId = record.manifest.id;
    try {
        await root.removeEntry(pluginId, { recursive: true });
    } catch {
        // Directory may not exist yet
    }

    const pluginDir = await root.getDirectoryHandle(pluginId, { create: true });
    const manifestJson = JSON.stringify(record.manifest, null, 4);
    await writeBinaryFile(
        pluginDir,
        MANIFEST_FILENAME,
        toExactArrayBuffer(new TextEncoder().encode(manifestJson)),
    );
    if (record.stampPngBytes) {
        await writeBinaryFile(
            pluginDir,
            STAMP_FILENAME,
            toExactArrayBuffer(record.stampPngBytes),
        );
    }
}

/**
 * Removes an external plugin directory from OPFS.
 */
export async function deleteStoredPlugin(pluginId: string): Promise<void> {
    const root = await getPluginsRootDir(false);
    if (!root) return;
    try {
        await root.removeEntry(pluginId, { recursive: true });
    } catch {
        // Ignore missing entries
    }
}

/**
 * Lazily reads the stored stamp PNG bytes for an external plugin from OPFS.
 */
export async function readStoredPluginStamp(
    pluginId: string,
): Promise<Uint8Array | null> {
    const root = await getPluginsRootDir(false);
    if (!root) return null;
    try {
        const pluginDir = await root.getDirectoryHandle(pluginId);
        const buffer = await readBinaryFile(pluginDir, STAMP_FILENAME);
        return buffer ? new Uint8Array(buffer) : null;
    } catch {
        return null;
    }
}

/**
 * Loads manifests for all externally installed plugins from OPFS without eagerly
 * buffering stamp PNG bytes into memory.
 */
export async function listStoredPlugins(): Promise<LoadedPluginRecord[]> {
    const root = await getPluginsRootDir(false);
    if (!root) return [];

    const results: LoadedPluginRecord[] = [];
    for await (const [entryName, handle] of root.entries()) {
        if (handle.kind !== "directory") continue;
        if (BUILTIN_PLUGIN_IDS.has(entryName)) continue;

        try {
            const pluginDir = await root.getDirectoryHandle(entryName);
            const manifestBuffer = await readBinaryFile(
                pluginDir,
                MANIFEST_FILENAME,
            );
            if (!manifestBuffer) continue;
            const rawJson: unknown = JSON.parse(
                new TextDecoder().decode(manifestBuffer),
            );
            const manifest = parseBrushPluginManifest(rawJson);
            if (BUILTIN_PLUGIN_IDS.has(manifest.id)) continue;

            results.push({
                manifest,
                stampPngBytes: null,
                isBuiltIn: false,
            });
        } catch {
            // Skip corrupted plugin directory
        }
    }

    return results;
}
