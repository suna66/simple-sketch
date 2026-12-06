import * as THREE from "three/webgpu";
import { writePsd } from "ag-psd";
import {
    PENCIL_GRADE_LIST,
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
const FORMAT_VERSION = 1;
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
    brushSize: number;
    eraserSize: number;
    paperType?: PaperType;
    pencilGrade?: PencilGrade;
    savedAt: number;
}

export interface LoadedProjectData {
    metadata: AutosaveMetadata;
    rgba: Uint8Array;
}

/**
 * Exports the drawing layer render target as a PNG Blob, optionally composited over paper.
 */
export async function exportAsPNG(
    renderer: THREE.WebGPURenderer,
    layerTarget: THREE.RenderTarget,
    canvasWidth: number,
    canvasHeight: number,
    includePaper: boolean,
): Promise<Blob | null> {
    const rawPixels = await renderer.readRenderTargetPixelsAsync(
        layerTarget,
        0,
        0,
        canvasWidth,
        canvasHeight,
    );

    const exportCanvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const ctx = exportCanvas.getContext("2d");
    if (!ctx) return null;

    const imageData = ctx.createImageData(canvasWidth, canvasHeight);
    const srcPixels = new Uint8ClampedArray(
        rawPixels.buffer,
        rawPixels.byteOffset,
        canvasWidth * canvasHeight * 4,
    );
    imageData.data.set(srcPixels);

    if (
        "isWebGLBackend" in renderer.backend &&
        renderer.backend.isWebGLBackend
    ) {
        const rgba = imageData.data;
        const rowBytes = canvasWidth * 4;
        const tempRow = new Uint8ClampedArray(rowBytes);
        for (let y = 0; y < Math.floor(canvasHeight / 2); y++) {
            const topOffset = y * rowBytes;
            const bottomOffset = (canvasHeight - 1 - y) * rowBytes;
            tempRow.set(rgba.subarray(topOffset, topOffset + rowBytes));
            rgba.copyWithin(topOffset, bottomOffset, bottomOffset + rowBytes);
            rgba.set(tempRow, bottomOffset);
        }
    }

    ctx.putImageData(imageData, 0, 0);

    if (includePaper) {
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#f8f7f3";
        ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    }

    const blob = await exportCanvas.convertToBlob({ type: "image/png" });
    return blob;
}

/**
 * Exports the drawing layer render target as a multi-layer PSD Blob (Paper + Sketch).
 */
export async function exportAsPSD(
    renderer: THREE.WebGPURenderer,
    layerTarget: THREE.RenderTarget,
    canvasWidth: number,
    canvasHeight: number,
): Promise<Blob | null> {
    const rawPixels = await renderer.readRenderTargetPixelsAsync(
        layerTarget,
        0,
        0,
        canvasWidth,
        canvasHeight,
    );

    const exportCanvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const ctx = exportCanvas.getContext("2d");
    if (!ctx) return null;

    const imageData = ctx.createImageData(canvasWidth, canvasHeight);
    const srcPixels = new Uint8ClampedArray(
        rawPixels.buffer,
        rawPixels.byteOffset,
        canvasWidth * canvasHeight * 4,
    );
    imageData.data.set(srcPixels);

    const paperCanvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const paperCtx = paperCanvas.getContext("2d")!;
    paperCtx.fillStyle = "#f8f7f3";
    paperCtx.fillRect(0, 0, canvasWidth, canvasHeight);
    const paperImageData = paperCtx.getImageData(
        0,
        0,
        canvasWidth,
        canvasHeight,
    );

    // Generate a multi-layer PSD compatible with Clip Studio Paint
    const psdBuffer = writePsd({
        width: canvasWidth,
        height: canvasHeight,
        children: [
            {
                name: "Paper",
                imageData: paperImageData,
            },
            {
                name: "Sketch",
                opacity: 1,
                blendMode: "normal",
                imageData: imageData,
            },
        ],
    });

    const blob = new Blob([psdBuffer], { type: "application/octet-stream" });
    return blob;
}

/**
 * Generates a lightweight downscaled WebP thumbnail Blob composited over the default paper background.
 */
export async function createThumbnailBlob(
    rgba: Uint8Array,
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

    // Avoid allocating a full-size intermediate OffscreenCanvas when createImageBitmap is available.
    const clamped = new Uint8ClampedArray(
        rgba.buffer,
        rgba.byteOffset,
        docWidth * docHeight * 4,
    );
    const imageData = new ImageData(
        new Uint8ClampedArray(clamped),
        docWidth,
        docHeight,
    );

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
 * Validates that an unknown parsed JSON object conforms to AutosaveMetadata.
 */
function isValidAutosaveMetadata(value: unknown): value is AutosaveMetadata {
    if (typeof value !== "object" || value === null) return false;
    const obj = value as Record<string, unknown>;
    const validPaper =
        obj.paperType === undefined ||
        obj.paperType === "plain" ||
        obj.paperType === "ruled" ||
        obj.paperType === "grid";
    const validGrade =
        obj.pencilGrade === undefined ||
        (typeof obj.pencilGrade === "string" &&
            (PENCIL_GRADE_LIST as readonly string[]).includes(obj.pencilGrade));

    return (
        typeof obj.projectId === "string" &&
        typeof obj.title === "string" &&
        typeof obj.docWidth === "number" &&
        obj.docWidth > 0 &&
        typeof obj.docHeight === "number" &&
        obj.docHeight > 0 &&
        typeof obj.brushColor === "number" &&
        typeof obj.brushSize === "number" &&
        typeof obj.eraserSize === "number" &&
        typeof obj.savedAt === "number" &&
        validPaper &&
        validGrade
    );
}

/**
 * Parses and validates the header and metadata JSON from a data.bin ArrayBuffer.
 */
function parseDataHeader(
    buffer: ArrayBuffer,
): { metadata: AutosaveMetadata; pixelDataOffset: number } | null {
    if (buffer.byteLength < HEADER_SIZE) return null;

    const view = new DataView(buffer);
    const magic = view.getUint32(0, true);
    const version = view.getUint32(4, true);
    const metaLen = view.getUint32(8, true);

    if (magic !== MAGIC || version !== FORMAT_VERSION) return null;

    const paddedMetaLen = (metaLen + 3) & ~3;
    const pixelDataOffset = HEADER_SIZE + paddedMetaLen;
    if (pixelDataOffset > buffer.byteLength) return null;

    try {
        const metaBytes = new Uint8Array(buffer, HEADER_SIZE, metaLen);
        const parsed: unknown = JSON.parse(new TextDecoder().decode(metaBytes));
        if (!isValidAutosaveMetadata(parsed)) return null;
        return { metadata: parsed, pixelDataOffset };
    } catch {
        return null;
    }
}

/**
 * Serializes the active layer pixels, metadata, and optional thumbnail into OPFS under the project directory.
 * @returns True if the save succeeded, false otherwise.
 */
export async function saveData(
    name: string,
    renderer: THREE.WebGPURenderer,
    layerTarget: THREE.RenderTarget,
    metadata: AutosaveMetadata,
    includeThumbnail = false,
): Promise<boolean> {
    try {
        const { docWidth, docHeight } = metadata;

        const raw = await renderer.readRenderTargetPixelsAsync(
            layerTarget,
            0,
            0,
            docWidth,
            docHeight,
        );
        const isWebGLBackend =
            "isWebGLBackend" in renderer.backend &&
            Boolean(renderer.backend.isWebGLBackend);
        const rgba = new Uint8Array(
            raw.buffer,
            raw.byteOffset,
            docWidth * docHeight * 4,
        );
        if (isWebGLBackend) {
            flipRowsInPlace(rgba, docWidth, docHeight);
        }

        const thumbBlob = includeThumbnail
            ? await createThumbnailBlob(
                  rgba,
                  docWidth,
                  docHeight,
                  THUMB_MAX_SIDE,
                  THUMB_QUALITY,
              )
            : null;

        const rleData = compressRgbaRle(rgba);
        const metaBytes = new TextEncoder().encode(JSON.stringify(metadata));
        // Pad to a 4-byte boundary to preserve Uint32Array alignment
        const paddedMetaLen = (metaBytes.byteLength + 3) & ~3;
        const totalBytes = HEADER_SIZE + paddedMetaLen + rleData.byteLength;

        const fileBuffer = new ArrayBuffer(totalBytes);
        const view = new DataView(fileBuffer);
        view.setUint32(0, MAGIC, true);
        view.setUint32(4, FORMAT_VERSION, true);
        view.setUint32(8, metaBytes.byteLength, true);

        new Uint8Array(fileBuffer, HEADER_SIZE, metaBytes.byteLength).set(
            metaBytes,
        );
        new Uint8Array(
            fileBuffer,
            HEADER_SIZE + paddedMetaLen,
            rleData.byteLength,
        ).set(new Uint8Array(rleData.buffer));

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
 * Loads and decodes a saved project (metadata and RGBA pixel buffer) from OPFS.
 * Returns null safely if the project does not exist or its binary data is corrupted.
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

        const { metadata, pixelDataOffset } = header;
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
            metadata.docWidth * metadata.docHeight,
        );
        return { metadata, rgba };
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

    if (magic !== MAGIC || version !== FORMAT_VERSION) return null;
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
