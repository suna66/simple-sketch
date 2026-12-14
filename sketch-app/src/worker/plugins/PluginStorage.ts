import {
    BUILTIN_PLUGIN_IDS,
    parseBrushPluginManifest,
    type LoadedPluginRecord,
} from "./types";

const PLUGINS_ROOT_DIR = "plugins";
const MANIFEST_FILENAME = "manifest.json";
const STAMP_FILENAME = "stamp.png";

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
 * Writes raw bytes to an OPFS file inside the given directory.
 */
async function writeFileBytes(
    dir: FileSystemDirectoryHandle,
    fileName: string,
    bytes: Uint8Array,
): Promise<void> {
    const handle = await dir.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    try {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        await writable.write(copy);
    } finally {
        await writable.close();
    }
}

/**
 * Persists an unpacked external plugin (manifest.json and optional stamp.png) into OPFS.
 */
export async function saveStoredPlugin(
    record: LoadedPluginRecord,
): Promise<void> {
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
    await writeFileBytes(
        pluginDir,
        MANIFEST_FILENAME,
        new TextEncoder().encode(manifestJson),
    );
    if (record.stampPngBytes) {
        await writeFileBytes(pluginDir, STAMP_FILENAME, record.stampPngBytes);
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
 * Loads all externally installed plugins from OPFS, skipping invalid or reserved entries.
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
            const manifestFile = await (
                await pluginDir.getFileHandle(MANIFEST_FILENAME)
            ).getFile();
            const rawJson: unknown = JSON.parse(await manifestFile.text());
            const manifest = parseBrushPluginManifest(rawJson);
            if (BUILTIN_PLUGIN_IDS.has(manifest.id)) continue;

            let stampPngBytes: Uint8Array | null = null;
            if (manifest.stamp) {
                try {
                    const stampFile = await (
                        await pluginDir.getFileHandle(STAMP_FILENAME)
                    ).getFile();
                    stampPngBytes = new Uint8Array(
                        await stampFile.arrayBuffer(),
                    );
                } catch {
                    stampPngBytes = null;
                }
            }

            results.push({
                manifest,
                stampPngBytes,
                isBuiltIn: false,
            });
        } catch {
            // Skip corrupted plugin directory
        }
    }

    return results;
}
