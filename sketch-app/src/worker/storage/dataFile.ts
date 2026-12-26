import * as THREE from "three/webgpu";
import { writePsd } from "ag-psd";
import {
    MAX_LAYERS,
    PENCIL_GRADE_LIST,
    type LayerMeta,
    type PaperType,
    type PencilGrade,
    type ProjectSummary,
} from "../brush/types";
import {
    compressRgbaRle,
    decodeRgba,
    readBinaryFile,
    readBlobFile,
    writeBinaryFile,
    writeBlobFile,
} from "./utility";

const MAGIC = 0x48434b53; // "SKCH"
const FORMAT_VERSION_V1 = 1;
const FORMAT_VERSION = 2;
const HEADER_SIZE = 12;
const PROJECTS_DIR = "simple-sketch";
const STATE_FILE = "state.json";
const DATA_FILE = "data.bin";
const THUMB_FILE = "thumb.webp";
const THUMB_MAX_SIDE = 160;
const THUMB_QUALITY = 0.75;

export interface AutosaveMetadata {
    projectId: string;
    title: string;
    docWidth: number;
    docHeight: number;
    brushColor: number;
    brushAlpha?: number;
    brushSize: number;
    eraserSize: number;
    paperType?: PaperType;
    pencilGrade?: PencilGrade;
    layers?: LayerMeta[];
    activeLayerId?: string;
    savedAt: number;
}

export interface LayerPixelInput {
    meta: LayerMeta;
    renderTarget: THREE.RenderTarget;
}

export interface LoadedLayerData {
    meta: LayerMeta;
    rgba: Uint8Array;
}

export interface LoadedProjectData {
    metadata: AutosaveMetadata;
    layers: LoadedLayerData[];
}

/**
 * Reads an upright RGBA8 buffer from a RenderTarget, normalizing WebGL Y-flip.
 */
async function readRenderTargetRgba(
    renderer: THREE.WebGPURenderer,
    target: THREE.RenderTarget,
    width: number,
    height: number,
): Promise<Uint8Array> {
    const raw = await renderer.readRenderTargetPixelsAsync(
        target,
        0,
        0,
        width,
        height,
    );
    const rgba = new Uint8Array(
        raw.buffer,
        raw.byteOffset,
        width * height * 4,
    ).slice();

    if (
        "isWebGLBackend" in renderer.backend &&
        Boolean(renderer.backend.isWebGLBackend)
    ) {
        flipRowsInPlace(rgba, width, height);
    }
    return rgba;
}

/**
 * Exports all visible layers composited as a PNG Blob, optionally over paper.
 */
export async function exportAsPNG(
    renderer: THREE.WebGPURenderer,
    layers: readonly LayerPixelInput[],
    canvasWidth: number,
    canvasHeight: number,
    includePaper: boolean,
): Promise<Blob | null> {
    const exportCanvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const ctx = exportCanvas.getContext("2d");
    if (!ctx) return null;

    if (includePaper) {
        ctx.fillStyle = "#f8f7f3";
        ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    }

    const scratchCanvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const scratchCtx = scratchCanvas.getContext("2d");
    if (!scratchCtx) return null;

    for (const layer of layers) {
        if (!layer.meta.visible || layer.meta.opacity <= 0) {
            continue;
        }
        const rgba = await readRenderTargetRgba(
            renderer,
            layer.renderTarget,
            canvasWidth,
            canvasHeight,
        );
        const imageData = scratchCtx.createImageData(canvasWidth, canvasHeight);
        imageData.data.set(rgba);
        scratchCtx.putImageData(imageData, 0, 0);

        ctx.globalAlpha = layer.meta.opacity;
        ctx.drawImage(scratchCanvas, 0, 0);
    }
    ctx.globalAlpha = 1.0;

    return exportCanvas.convertToBlob({ type: "image/png" });
}

/**
 * Exports all layers as a multi-layer PSD Blob (Paper + each layer back-to-front).
 */
export async function exportAsPSD(
    renderer: THREE.WebGPURenderer,
    layers: readonly LayerPixelInput[],
    canvasWidth: number,
    canvasHeight: number,
): Promise<Blob | null> {
    const paperCanvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const paperCtx = paperCanvas.getContext("2d");
    if (!paperCtx) return null;
    paperCtx.fillStyle = "#f8f7f3";
    paperCtx.fillRect(0, 0, canvasWidth, canvasHeight);
    const paperImageData = paperCtx.getImageData(
        0,
        0,
        canvasWidth,
        canvasHeight,
    );

    const children: Array<{
        name: string;
        opacity?: number;
        hidden?: boolean;
        blendMode?: "normal";
        imageData: ImageData;
    }> = [
        {
            name: "Paper",
            imageData: paperImageData,
        },
    ];

    for (const layer of layers) {
        const rgba = await readRenderTargetRgba(
            renderer,
            layer.renderTarget,
            canvasWidth,
            canvasHeight,
        );
        const imageData = new ImageData(
            new Uint8ClampedArray(rgba),
            canvasWidth,
            canvasHeight,
        );
        children.push({
            name: layer.meta.name,
            opacity: layer.meta.opacity,
            hidden: !layer.meta.visible,
            blendMode: "normal",
            imageData,
        });
    }

    // Generate a multi-layer PSD compatible with Clip Studio Paint
    const psdBuffer = writePsd({
        width: canvasWidth,
        height: canvasHeight,
        children,
    });

    return new Blob([psdBuffer], { type: "application/octet-stream" });
}

/**
 * Generates a lightweight downscaled WebP thumbnail Blob compositing all visible layers over paper.
 */
export async function createThumbnailBlob(
    layers: ReadonlyArray<{
        rgba: Uint8Array;
        opacity: number;
        visible: boolean;
    }>,
    docWidth: number,
    docHeight: number,
    maxSide = THUMB_MAX_SIDE,
    quality = THUMB_QUALITY,
): Promise<Blob> {
    const scale = Math.min(1, maxSide / Math.max(docWidth, docHeight));
    const thumbW = Math.max(1, Math.round(docWidth * scale));
    const thumbH = Math.max(1, Math.round(docHeight * scale));

    const thumbCanvas = new OffscreenCanvas(thumbW, thumbH);
    const thumbCtx = thumbCanvas.getContext("2d")!;
    thumbCtx.fillStyle = "#f8f7f3";
    thumbCtx.fillRect(0, 0, thumbW, thumbH);

    for (const layer of layers) {
        if (!layer.visible || layer.opacity <= 0) {
            continue;
        }
        const imageData = new ImageData(
            new Uint8ClampedArray(layer.rgba),
            docWidth,
            docHeight,
        );
        thumbCtx.globalAlpha = layer.opacity;

        if (typeof createImageBitmap === "function") {
            const bitmap = await createImageBitmap(imageData, {
                resizeWidth: thumbW,
                resizeHeight: thumbH,
                resizeQuality: "medium",
            });
            try {
                thumbCtx.drawImage(bitmap, 0, 0, thumbW, thumbH);
            } finally {
                bitmap.close();
            }
        } else {
            const fullCanvas = new OffscreenCanvas(docWidth, docHeight);
            const fullCtx = fullCanvas.getContext("2d")!;
            fullCtx.putImageData(imageData, 0, 0);
            thumbCtx.drawImage(fullCanvas, 0, 0, thumbW, thumbH);
        }
    }
    thumbCtx.globalAlpha = 1.0;

    return thumbCanvas.convertToBlob({ type: "image/webp", quality });
}

/**
 * Returns the root OPFS directory handle for this application, or null if OPFS is unavailable.
 */
async function getProjectsDirectory(
    create: boolean,
): Promise<FileSystemDirectoryHandle | null> {
    if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) {
        return null;
    }
    try {
        const root = await navigator.storage.getDirectory();
        return await root.getDirectoryHandle(PROJECTS_DIR, { create });
    } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "NotFoundError") {
            return null;
        }
        console.warn("[OPFS] Storage directory unavailable:", err);
        return null;
    }
}

/**
 * Validates that an unknown value is a valid LayerMeta entry.
 */
function isValidLayerMeta(value: unknown): value is LayerMeta {
    if (typeof value !== "object" || value === null) return false;
    const obj = value as Record<string, unknown>;
    return (
        typeof obj.id === "string" &&
        obj.id.length > 0 &&
        typeof obj.name === "string" &&
        typeof obj.opacity === "number" &&
        Number.isFinite(obj.opacity) &&
        typeof obj.visible === "boolean"
    );
}

/**
 * Validates that an unknown parsed JSON object conforms to AutosaveMetadata.
 */
function isValidAutosaveMetadata(value: unknown): value is AutosaveMetadata {
    if (typeof value !== "object" || value === null) return false;
    const obj = value as Record<string, unknown>;
    const validBrushAlpha =
        obj.brushAlpha === undefined ||
        (typeof obj.brushAlpha === "number" &&
            Number.isFinite(obj.brushAlpha) &&
            obj.brushAlpha >= 0 &&
            obj.brushAlpha <= 1);
    const validPaper =
        obj.paperType === undefined ||
        obj.paperType === "plain" ||
        obj.paperType === "ruled" ||
        obj.paperType === "grid";
    const validGrade =
        obj.pencilGrade === undefined ||
        (typeof obj.pencilGrade === "string" &&
            (PENCIL_GRADE_LIST as readonly string[]).includes(obj.pencilGrade));
    const validLayers =
        obj.layers === undefined ||
        (Array.isArray(obj.layers) &&
            obj.layers.length > 0 &&
            obj.layers.length <= MAX_LAYERS &&
            obj.layers.every(isValidLayerMeta));
    const validActiveLayerId =
        obj.activeLayerId === undefined ||
        typeof obj.activeLayerId === "string";

    return (
        typeof obj.projectId === "string" &&
        typeof obj.title === "string" &&
        typeof obj.docWidth === "number" &&
        obj.docWidth > 0 &&
        typeof obj.docHeight === "number" &&
        obj.docHeight > 0 &&
        typeof obj.brushColor === "number" &&
        validBrushAlpha &&
        typeof obj.brushSize === "number" &&
        typeof obj.eraserSize === "number" &&
        typeof obj.savedAt === "number" &&
        validPaper &&
        validGrade &&
        validLayers &&
        validActiveLayerId
    );
}

/**
 * Parses and validates the header and metadata JSON from a data.bin ArrayBuffer.
 */
function parseDataHeader(buffer: ArrayBuffer): {
    version: number;
    metadata: AutosaveMetadata;
    pixelDataOffset: number;
} | null {
    if (buffer.byteLength < HEADER_SIZE) return null;

    const view = new DataView(buffer);
    const magic = view.getUint32(0, true);
    const version = view.getUint32(4, true);
    const metaLen = view.getUint32(8, true);

    if (
        magic !== MAGIC ||
        (version !== FORMAT_VERSION_V1 && version !== FORMAT_VERSION)
    ) {
        return null;
    }

    const paddedMetaLen = (metaLen + 3) & ~3;
    const pixelDataOffset = HEADER_SIZE + paddedMetaLen;
    if (pixelDataOffset > buffer.byteLength) return null;

    try {
        const metaBytes = new Uint8Array(buffer, HEADER_SIZE, metaLen);
        const parsed: unknown = JSON.parse(new TextDecoder().decode(metaBytes));
        if (!isValidAutosaveMetadata(parsed)) return null;
        return { version, metadata: parsed, pixelDataOffset };
    } catch {
        return null;
    }
}

/**
 * Serializes all layers, metadata, and optional thumbnail into OPFS (FORMAT_VERSION = 2).
 * @returns True if the save succeeded, false otherwise.
 */
export async function saveData(
    name: string,
    renderer: THREE.WebGPURenderer,
    layers: readonly LayerPixelInput[],
    metadata: AutosaveMetadata,
    includeThumbnail = false,
): Promise<boolean> {
    try {
        const { docWidth, docHeight } = metadata;

        const layerInputs: Array<{
            rgba: Uint8Array;
            opacity: number;
            visible: boolean;
            rle: Uint32Array;
        }> = [];
        for (const layer of layers) {
            const rgba = await readRenderTargetRgba(
                renderer,
                layer.renderTarget,
                docWidth,
                docHeight,
            );
            const rle = compressRgbaRle(rgba);
            layerInputs.push({
                rgba,
                opacity: layer.meta.opacity,
                visible: layer.meta.visible,
                rle,
            });
        }

        const thumbBlob = includeThumbnail
            ? await createThumbnailBlob(
                  layerInputs,
                  docWidth,
                  docHeight,
                  THUMB_MAX_SIDE,
                  THUMB_QUALITY,
              )
            : null;

        const metaBytes = new TextEncoder().encode(JSON.stringify(metadata));
        const paddedMetaLen = (metaBytes.byteLength + 3) & ~3;

        let layersPayloadBytes = 4; // layerCount (Uint32)
        for (const item of layerInputs) {
            layersPayloadBytes += 4 + ((item.rle.byteLength + 3) & ~3);
        }

        const totalBytes = HEADER_SIZE + paddedMetaLen + layersPayloadBytes;
        const fileBuffer = new ArrayBuffer(totalBytes);
        const view = new DataView(fileBuffer);
        view.setUint32(0, MAGIC, true);
        view.setUint32(4, FORMAT_VERSION, true);
        view.setUint32(8, metaBytes.byteLength, true);

        new Uint8Array(fileBuffer, HEADER_SIZE, metaBytes.byteLength).set(
            metaBytes,
        );

        let offset = HEADER_SIZE + paddedMetaLen;
        view.setUint32(offset, layerInputs.length, true);
        offset += 4;

        for (const item of layerInputs) {
            const rleByteLen = item.rle.byteLength;
            view.setUint32(offset, rleByteLen, true);
            offset += 4;
            new Uint8Array(fileBuffer, offset, rleByteLen).set(
                new Uint8Array(
                    item.rle.buffer,
                    item.rle.byteOffset,
                    rleByteLen,
                ),
            );
            offset += (rleByteLen + 3) & ~3;
        }

        const projectsDir = await getProjectsDirectory(true);
        if (!projectsDir) return false;

        const projDir = await projectsDir.getDirectoryHandle(name, {
            create: true,
        });

        await writeBinaryFile(projDir, DATA_FILE, fileBuffer);
        if (thumbBlob) {
            await writeBlobFile(projDir, THUMB_FILE, thumbBlob);
        }
        return true;
    } catch (err: unknown) {
        console.error("[OPFS Autosave] Failed to save:", err);
        return false;
    }
}

/**
 * Loads and decodes a saved project (metadata and per-layer RGBA buffers) from OPFS.
 * Supports both FORMAT_VERSION = 1 (single layer) and FORMAT_VERSION = 2 (multi-layer).
 */
export async function loadData(
    name: string,
): Promise<LoadedProjectData | null> {
    try {
        const projectsDir = await getProjectsDirectory(false);
        if (!projectsDir) return null;

        let projDir: FileSystemDirectoryHandle;
        try {
            projDir = await projectsDir.getDirectoryHandle(name);
        } catch (err: unknown) {
            if (err instanceof DOMException && err.name === "NotFoundError") {
                return null;
            }
            throw err;
        }

        const buffer = await readBinaryFile(projDir, DATA_FILE);
        if (!buffer) return null;

        const header = parseDataHeader(buffer);
        if (!header) {
            console.warn("[OPFS] Corrupted project header:", name);
            return null;
        }

        const { version, metadata, pixelDataOffset } = header;
        const pixelCount = metadata.docWidth * metadata.docHeight;

        if (version === FORMAT_VERSION_V1) {
            const rleByteLength = buffer.byteLength - pixelDataOffset;
            if ((rleByteLength & 3) !== 0) {
                console.warn("[OPFS] Invalid RLE payload alignment:", name);
                return null;
            }
            const rleData = new Uint32Array(
                buffer,
                pixelDataOffset,
                rleByteLength >>> 2,
            );
            const rgba = decodeRgba(
                { encoding: "rle32", data: rleData },
                pixelCount,
            );
            return {
                metadata,
                layers: [
                    {
                        meta: {
                            id: "layer_1",
                            name: "Layer 1",
                            opacity: 1.0,
                            visible: true,
                        },
                        rgba,
                    },
                ],
            };
        }

        // FORMAT_VERSION = 2
        const view = new DataView(buffer);
        let offset = pixelDataOffset;
        if (offset + 4 > buffer.byteLength) return null;
        const layerCount = view.getUint32(offset, true);
        offset += 4;

        if (
            layerCount === 0 ||
            layerCount > MAX_LAYERS ||
            !metadata.layers ||
            metadata.layers.length !== layerCount
        ) {
            console.warn("[OPFS] Invalid v2 layer count:", name);
            return null;
        }

        const layers: LoadedLayerData[] = [];
        for (let i = 0; i < layerCount; i++) {
            if (offset + 4 > buffer.byteLength) return null;
            const rleByteLength = view.getUint32(offset, true);
            offset += 4;

            if (
                (rleByteLength & 3) !== 0 ||
                offset + rleByteLength > buffer.byteLength
            ) {
                console.warn("[OPFS] Invalid v2 layer payload:", name);
                return null;
            }

            const rleData = new Uint32Array(
                buffer,
                offset,
                rleByteLength >>> 2,
            );
            const rgba = decodeRgba(
                { encoding: "rle32", data: rleData },
                pixelCount,
            );
            layers.push({
                meta: metadata.layers[i],
                rgba,
            });
            offset += (rleByteLength + 3) & ~3;
        }

        return { metadata, layers };
    } catch (err: unknown) {
        console.warn("[OPFS] Failed to load project:", name, err);
        return null;
    }
}

/**
 * Reads only the fixed header and metadata JSON slice from data.bin without
 * loading the compressed pixel payload into memory.
 */
async function readProjectMetadataOnly(
    projDir: FileSystemDirectoryHandle,
): Promise<AutosaveMetadata | null> {
    let file: File;
    try {
        const handle = await projDir.getFileHandle(DATA_FILE);
        file = await handle.getFile();
    } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "NotFoundError") {
            return null;
        }
        throw err;
    }

    if (file.size < HEADER_SIZE) return null;

    const headerBuf = await file.slice(0, HEADER_SIZE).arrayBuffer();
    const view = new DataView(headerBuf);
    const magic = view.getUint32(0, true);
    const version = view.getUint32(4, true);
    const metaLen = view.getUint32(8, true);

    if (
        magic !== MAGIC ||
        (version !== FORMAT_VERSION_V1 && version !== FORMAT_VERSION)
    ) {
        return null;
    }
    if (HEADER_SIZE + metaLen > file.size) return null;

    try {
        const metaBuf = await file
            .slice(HEADER_SIZE, HEADER_SIZE + metaLen)
            .arrayBuffer();
        const parsed: unknown = JSON.parse(new TextDecoder().decode(metaBuf));
        return isValidAutosaveMetadata(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * Lists all valid saved projects in OPFS sorted by most recently saved first.
 */
export async function listProjects(): Promise<ProjectSummary[]> {
    const projectsDir = await getProjectsDirectory(false);
    if (!projectsDir) return [];

    const summaries: ProjectSummary[] = [];

    try {
        for await (const [entryName, handle] of projectsDir.entries()) {
            if (handle.kind !== "directory") continue;
            try {
                const projDir = await projectsDir.getDirectoryHandle(entryName);
                const metadata = await readProjectMetadataOnly(projDir);
                if (!metadata) continue;

                const thumbnailBlob = await readBlobFile(projDir, THUMB_FILE);
                summaries.push({
                    projectId: metadata.projectId,
                    title: metadata.title,
                    savedAt: metadata.savedAt,
                    thumbnailBlob,
                });
            } catch (err: unknown) {
                console.warn("[OPFS] Skipping unreadable project:", entryName, err);
            }
        }
    } catch (err: unknown) {
        console.warn("[OPFS] Failed to enumerate projects:", err);
        return [];
    }

    summaries.sort((a, b) => b.savedAt - a.savedAt);
    return summaries;
}

/**
 * Deletes a saved project directory from OPFS.
 */
export async function deleteProject(name: string): Promise<boolean> {
    try {
        const projectsDir = await getProjectsDirectory(false);
        if (!projectsDir) return false;
        await projectsDir.removeEntry(name, { recursive: true });
        return true;
    } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "NotFoundError") {
            return true;
        }
        console.error("[OPFS] Failed to delete project:", name, err);
        return false;
    }
}

/**
 * Persists the last opened project ID in OPFS state.json.
 */
export async function saveLastOpenedProjectId(
    projectId: string | null,
): Promise<void> {
    try {
        const projectsDir = await getProjectsDirectory(true);
        if (!projectsDir) return;
        const json = JSON.stringify({ lastOpenedProjectId: projectId });
        const bytes = new TextEncoder().encode(json);
        await writeBinaryFile(projectsDir, STATE_FILE, bytes.buffer);
    } catch (err: unknown) {
        console.warn("[OPFS] Failed to save state.json:", err);
    }
}

/**
 * Reads the last opened project ID from OPFS state.json, or null if unavailable.
 */
export async function loadLastOpenedProjectId(): Promise<string | null> {
    try {
        const projectsDir = await getProjectsDirectory(false);
        if (!projectsDir) return null;

        const buffer = await readBinaryFile(projectsDir, STATE_FILE);
        if (!buffer) return null;

        const parsed: unknown = JSON.parse(new TextDecoder().decode(buffer));
        if (typeof parsed !== "object" || parsed === null) return null;
        const value = (parsed as Record<string, unknown>).lastOpenedProjectId;
        return typeof value === "string" && value.length > 0 ? value : null;
    } catch (err: unknown) {
        console.warn("[OPFS] Failed to read state.json:", err);
        return null;
    }
}

/**
 * Vertically flips an RGBA pixel buffer in place (used to normalize WebGL readback orientation).
 */
function flipRowsInPlace(
    rgba: Uint8Array,
    width: number,
    height: number,
): void {
    const rowBytes = width * 4;
    const temp = new Uint8Array(rowBytes);
    for (let y = 0; y < Math.floor(height / 2); y++) {
        const top = y * rowBytes;
        const bottom = (height - 1 - y) * rowBytes;
        temp.set(rgba.subarray(top, top + rowBytes));
        rgba.copyWithin(top, bottom, bottom + rowBytes);
        rgba.set(temp, bottom);
    }
}
