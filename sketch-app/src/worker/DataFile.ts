import * as THREE from "three/webgpu";
import { writePsd } from "ag-psd";
import { compressRgbaRle, writeBinaryFile, writeBlobFile } from "./Utility";

const MAGIC = 0x48434b53; // "SKCH"
const FORMAT_VERSION = 1;
const PROJECTS_DIR = "simple-sketch";
//const TEMP_FILE = "autosave.tmp";

export interface AutosaveMetadata {
    projectId: string;
    title: string;
    docWidth: number;
    docHeight: number;
    brushColor: number;
    brushSize: number;
    eraserSize: number;
    savedAt: number;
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
 * Generates a downscaled WebP thumbnail Blob composited over the default paper background.
 */
export async function createThumbnailBlob(
    rgba: Uint8Array,
    docWidth: number,
    docHeight: number,
    maxSide: number,
): Promise<Blob> {
    const scale = Math.min(1, maxSide / Math.max(docWidth, docHeight));
    const thumbW = Math.max(1, Math.round(docWidth * scale));
    const thumbH = Math.max(1, Math.round(docHeight * scale));

    const fullCanvas = new OffscreenCanvas(docWidth, docHeight);
    const fullCtx = fullCanvas.getContext("2d")!;
    const imgData = fullCtx.createImageData(docWidth, docHeight);
    imgData.data.set(rgba);
    fullCtx.putImageData(imgData, 0, 0);

    const thumbCanvas = new OffscreenCanvas(thumbW, thumbH);
    const thumbCtx = thumbCanvas.getContext("2d")!;
    thumbCtx.fillStyle = "#f8f7f3";
    thumbCtx.fillRect(0, 0, thumbW, thumbH);
    thumbCtx.drawImage(fullCanvas, 0, 0, thumbW, thumbH);

    return thumbCanvas.convertToBlob({ type: "image/webp", quality: 0.85 });
}

/**
 * Serializes the active layer pixels, metadata, and thumbnail into OPFS under the project directory.
 */
export async function saveData(
    name: string,
    renderer: THREE.WebGPURenderer,
    layerTarget: THREE.RenderTarget,
    metadata: AutosaveMetadata,
): Promise<void> {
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
        const thumbBlob = await createThumbnailBlob(
            rgba,
            docWidth,
            docHeight,
            320,
        );
        const rleData = compressRgbaRle(rgba);
        const metaBytes = new TextEncoder().encode(JSON.stringify(metadata));
        // Pad to a 4-byte boundary to preserve Uint32Array alignment
        const paddedMetaLen = (metaBytes.byteLength + 3) & ~3;
        const headerSize = 12;
        const totalBytes = headerSize + paddedMetaLen + rleData.byteLength;

        const fileBuffer = new ArrayBuffer(totalBytes);
        const view = new DataView(fileBuffer);
        view.setUint32(0, MAGIC, true);
        view.setUint32(4, FORMAT_VERSION, true);
        view.setUint32(8, metaBytes.byteLength, true);

        new Uint8Array(fileBuffer, headerSize, metaBytes.byteLength).set(
            metaBytes,
        );
        new Uint8Array(
            fileBuffer,
            headerSize + paddedMetaLen,
            rleData.byteLength,
        ).set(new Uint8Array(rleData.buffer));

        const root = await navigator.storage.getDirectory();
        const projectsDir = await root.getDirectoryHandle(PROJECTS_DIR, {
            create: true,
        });
        const projDir = await projectsDir.getDirectoryHandle(name, {
            create: true,
        });

        await writeBinaryFile(projDir, "data.bin", fileBuffer);
        await writeBlobFile(projDir, "thumb.webp", thumbBlob);
    } catch (err) {
        console.error("[OPFS Autosave] Failed to save:", err);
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
