import { unzipSync } from "fflate";
import {
    parseBrushPluginManifest,
    type LoadedPluginRecord,
} from "./types";

const MAX_ZIP_FILES = 32;
const MAX_UNCOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_STAMP_DIMENSION = 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Normalizes and validates a ZIP entry path to prevent Zip Slip path traversal.
 */
function normalizeSafeEntryPath(entryPath: string): string {
    if (
        entryPath.includes("\0") ||
        entryPath.includes("\\") ||
        entryPath.startsWith("/")
    ) {
        throw new Error(`Unsafe ZIP entry path: ${entryPath}`);
    }
    const stripped = entryPath.replace(/^\.\//, "");
    const parts = stripped.split("/").filter((part) => part.length > 0);
    if (parts.some((part) => part === "." || part === "..")) {
        throw new Error(`Path traversal detected in ZIP: ${entryPath}`);
    }
    return parts.join("/");
}

/**
 * Verifies PNG magic bytes and decodes dimensions to enforce resolution limits.
 */
async function validatePngBytes(bytes: Uint8Array): Promise<void> {
    if (bytes.length < PNG_SIGNATURE.length) {
        throw new Error("Invalid stamp PNG file: too small");
    }
    for (let i = 0; i < PNG_SIGNATURE.length; i++) {
        if (bytes[i] !== PNG_SIGNATURE[i]) {
            throw new Error("Invalid stamp file: not a valid PNG");
        }
    }
    const blobBytes = new Uint8Array(bytes.byteLength);
    blobBytes.set(bytes);
    const bitmap = await createImageBitmap(
        new Blob([blobBytes], { type: "image/png" }),
    );
    try {
        if (
            bitmap.width <= 0 ||
            bitmap.height <= 0 ||
            bitmap.width > MAX_STAMP_DIMENSION ||
            bitmap.height > MAX_STAMP_DIMENSION
        ) {
            throw new Error(
                `Stamp PNG resolution ${bitmap.width}x${bitmap.height} exceeds ${MAX_STAMP_DIMENSION}x${MAX_STAMP_DIMENSION}`,
            );
        }
    } finally {
        bitmap.close();
    }
}

/**
 * Unpacks and validates a plugin ZIP archive into a manifest and optional stamp PNG bytes.
 */
export async function unpackPluginZip(
    zipBytes: Uint8Array,
    isBuiltIn: boolean,
): Promise<LoadedPluginRecord> {
    if (zipBytes.byteLength === 0 || zipBytes.byteLength > MAX_UNCOMPRESSED_BYTES) {
        throw new Error("Plugin ZIP size is empty or exceeds size limit");
    }

    let entries: Record<string, Uint8Array>;
    try {
        entries = unzipSync(zipBytes);
    } catch (error) {
        throw new Error(
            `Failed to decompress ZIP: ${error instanceof Error ? error.message : String(error)}`,
        );
    }

    const entryKeys = Object.keys(entries);
    if (entryKeys.length > MAX_ZIP_FILES) {
        throw new Error(`ZIP contains too many entries (${entryKeys.length})`);
    }

    let totalBytes = 0;
    const normalizedEntries = new Map<string, Uint8Array>();
    for (const rawKey of entryKeys) {
        if (rawKey.endsWith("/")) continue;
        const safePath = normalizeSafeEntryPath(rawKey);
        if (!safePath) continue;
        const content = entries[rawKey];
        totalBytes += content.byteLength;
        if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
            throw new Error("Uncompressed plugin contents exceed 10 MB limit");
        }
        normalizedEntries.set(safePath, content);
    }

    const manifestBytes = normalizedEntries.get("manifest.json");
    if (!manifestBytes) {
        throw new Error("Plugin ZIP is missing manifest.json");
    }

    let rawManifest: unknown;
    try {
        const jsonText = new TextDecoder().decode(manifestBytes);
        rawManifest = JSON.parse(jsonText);
    } catch {
        throw new Error("manifest.json is not valid JSON");
    }

    const manifest = parseBrushPluginManifest(rawManifest);

    let stampPngBytes: Uint8Array | null = null;
    if (manifest.stamp) {
        const stampData = normalizedEntries.get(manifest.stamp);
        if (!stampData) {
            throw new Error(`Missing stamp PNG in ZIP: ${manifest.stamp}`);
        }
        await validatePngBytes(stampData);
        stampPngBytes = stampData;
    }

    return {
        manifest,
        stampPngBytes,
        isBuiltIn,
    };
}
