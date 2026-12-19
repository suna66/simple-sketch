import { unpackPluginZip } from "./PluginArchive";
import {
    deleteStoredPlugin,
    listStoredPlugins,
    readStoredPluginStamp,
    requestPersistentStorage,
    saveStoredPlugin,
} from "./PluginStorage";
import {
    BUILTIN_BRUSH_PLUGIN_ID,
    BUILTIN_ERASER_PLUGIN_ID,
    BUILTIN_PLUGIN_IDS,
    type BrushPluginManifest,
    type LoadedPluginRecord,
    type PluginCategory,
    type PluginImportResult,
    type PluginSummary,
} from "./types";

const BUILTIN_INDEX_URL = "/assets/plugin/index.json";

const FALLBACK_BUILTIN_MANIFESTS: readonly BrushPluginManifest[] = [
    {
        schemaVersion: 1,
        id: BUILTIN_BRUSH_PLUGIN_ID,
        name: "Pencil",
        version: "1.0.0",
        category: "brush",
        defaultSize: 4,
        supportsGrade: true,
        shader: {
            preset: "pencil",
            paperGrain: { enabled: true, scale: 1.2, min: 0.45 },
            threshold: { base: 1.0, pressureScale: 0.85, softness: 0.15 },
            opacity: { base: 0.25, pressureScale: 0.45 },
            alphaTest: 0.01,
        },
        stroke: {
            sizeScale: 1.0,
            minSize: 1.0,
            pressureAffectsSize: true,
            pressureAffectsOpacity: true,
            jitter: { ratio: 0.08, max: 1.5 },
            rotation: "random",
            defaultGradeConfig: {
                gamma: 0.85,
                maxDensity: 0.8,
                minSizeRatio: 0.4,
            },
        },
    },
    {
        schemaVersion: 1,
        id: BUILTIN_ERASER_PLUGIN_ID,
        name: "Eraser",
        version: "1.0.0",
        category: "eraser",
        defaultSize: 24,
        supportsGrade: false,
        shader: {
            preset: "eraser",
            paperGrain: { enabled: false, scale: 1.0, min: 1.0 },
            threshold: { base: 0.35, pressureScale: 0.0, softness: 0.65 },
            opacity: { base: 0.35, pressureScale: 0.65 },
            alphaTest: 0.005,
        },
        stroke: {
            sizeScale: 1.0,
            minSize: 1.0,
            pressureAffectsSize: false,
            pressureAffectsOpacity: false,
            rotation: "none",
            defaultGradeConfig: {
                gamma: 1.0,
                maxDensity: 1.0,
                minSizeRatio: 1.0,
            },
        },
    },
];

/**
 * Checks whether the decoded index.json payload contains a valid files array.
 */
function parseIndexFiles(raw: unknown): string[] {
    if (
        typeof raw !== "object" ||
        raw === null ||
        !("files" in raw) ||
        !Array.isArray(raw.files)
    ) {
        return [];
    }
    return raw.files.filter(
        (item): item is string =>
            typeof item === "string" &&
            item.endsWith(".zip") &&
            !item.includes("/") &&
            !item.includes(".."),
    );
}

/**
 * Manages built-in plugins loaded from `/assets/plugin/` and external plugins persisted in OPFS.
 */
export class PluginRegistry {
    private readonly plugins = new Map<string, LoadedPluginRecord>();
    private readonly builtInIds = new Set<string>(BUILTIN_PLUGIN_IDS);

    /**
     * Loads built-in ZIP packages and OPFS external plugins into the registry,
     * falling back to minimal built-in definitions if offline fetch fails.
     */
    async initialize(): Promise<void> {
        this.plugins.clear();
        void requestPersistentStorage();
        await this.loadBuiltInPlugins();
        this.ensureBuiltInFallbacks();

        const externalRecords = await listStoredPlugins();
        for (const record of externalRecords) {
            if (!this.builtInIds.has(record.manifest.id)) {
                this.plugins.set(record.manifest.id, record);
            }
        }
    }

    /**
     * Ensures default built-in brush and eraser exist even if network/cache fetch fails.
     */
    private ensureBuiltInFallbacks(): void {
        for (const manifest of FALLBACK_BUILTIN_MANIFESTS) {
            if (!this.plugins.has(manifest.id)) {
                this.builtInIds.add(manifest.id);
                this.plugins.set(manifest.id, {
                    manifest,
                    stampPngBytes: null,
                    isBuiltIn: true,
                });
            }
        }
    }

    /**
     * Fetches built-in ZIP archives listed in `/assets/plugin/index.json`.
     */
    private async loadBuiltInPlugins(): Promise<void> {
        try {
            const indexRes = await fetch(BUILTIN_INDEX_URL);
            if (!indexRes.ok) {
                throw new Error(
                    `Failed to fetch ${BUILTIN_INDEX_URL}: ${indexRes.status}`,
                );
            }
            const rawIndex: unknown = await indexRes.json();
            const zipFiles = parseIndexFiles(rawIndex);

            for (const fileName of zipFiles) {
                const zipRes = await fetch(`/assets/plugin/${fileName}`);
                if (!zipRes.ok) continue;
                const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
                const record = await unpackPluginZip(zipBytes, true);
                this.builtInIds.add(record.manifest.id);
                this.plugins.set(record.manifest.id, record);
            }
        } catch (error) {
            console.error("Failed to load built-in plugins:", error);
        }
    }

    /**
     * Unpacks, validates, and persists an external plugin ZIP archive.
     * Rejects overwriting any built-in plugin ID.
     */
    async importFromZip(
        zipBuffer: ArrayBuffer,
    ): Promise<{ result: PluginImportResult; record?: LoadedPluginRecord }> {
        try {
            const record = await unpackPluginZip(
                new Uint8Array(zipBuffer),
                false,
            );
            if (this.builtInIds.has(record.manifest.id)) {
                return {
                    result: {
                        ok: false,
                        message: `Cannot overwrite built-in plugin ID "${record.manifest.id}"`,
                    },
                };
            }
            await saveStoredPlugin(record);
            // Release PNG bytes from registry memory; they are read on demand from OPFS.
            const storedRecord: LoadedPluginRecord = {
                manifest: record.manifest,
                stampPngBytes: null,
                isBuiltIn: false,
            };
            this.plugins.set(record.manifest.id, storedRecord);
            return {
                result: {
                    ok: true,
                    pluginId: record.manifest.id,
                },
                record: storedRecord,
            };
        } catch (error) {
            return {
                result: {
                    ok: false,
                    message:
                        error instanceof Error
                            ? error.message
                            : "Failed to import plugin ZIP",
                },
            };
        }
    }

    /**
     * Resolves stamp PNG bytes for a plugin, lazily reading external stamps from OPFS.
     */
    async resolveStampPngBytes(pluginId: string): Promise<Uint8Array | null> {
        const record = this.plugins.get(pluginId);
        if (!record) return null;
        if (record.stampPngBytes) {
            return record.stampPngBytes;
        }
        if (!record.isBuiltIn && record.manifest.stamp) {
            return await readStoredPluginStamp(pluginId);
        }
        return null;
    }

    /**
     * Deletes an external plugin from OPFS and the in-memory registry.
     */
    async deletePlugin(pluginId: string): Promise<boolean> {
        if (this.builtInIds.has(pluginId)) {
            return false;
        }
        const existing = this.plugins.get(pluginId);
        if (!existing || existing.isBuiltIn) {
            return false;
        }
        await deleteStoredPlugin(pluginId);
        this.plugins.delete(pluginId);
        return true;
    }

    /**
     * Returns a loaded plugin record by ID, if registered.
     */
    getPlugin(pluginId: string): LoadedPluginRecord | undefined {
        return this.plugins.get(pluginId);
    }

    /**
     * Returns the default built-in plugin ID for a given category.
     */
    getDefaultId(category: PluginCategory): string {
        return category === "eraser"
            ? BUILTIN_ERASER_PLUGIN_ID
            : BUILTIN_BRUSH_PLUGIN_ID;
    }

    /**
     * Lists UI-facing summaries for all registered plugins (built-ins first, then external sorted by name).
     */
    getSummaries(): PluginSummary[] {
        const list = Array.from(this.plugins.values()).map((record) => ({
            id: record.manifest.id,
            name: record.manifest.name,
            version: record.manifest.version,
            category: record.manifest.category,
            defaultSize: record.manifest.defaultSize,
            supportsGrade: record.manifest.supportsGrade,
            isBuiltIn: record.isBuiltIn,
        }));
        list.sort((a, b) => {
            if (a.isBuiltIn !== b.isBuiltIn) return a.isBuiltIn ? -1 : 1;
            if (a.category !== b.category) {
                return a.category === "brush" ? -1 : 1;
            }
            return a.name.localeCompare(b.name);
        });
        return list;
    }
}
