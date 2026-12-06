export type EncodedRgba =
    | {
          readonly encoding: "raw";
          readonly data: Uint8Array;
      }
    | {
          readonly encoding: "rle32";
          readonly data: Uint32Array;
      };

// Synchronous access handle type definition for OPFS Workers
interface FileSystemSyncAccessHandle {
    write(
        buffer: ArrayBuffer | ArrayBufferView,
        options?: { at?: number },
    ): number;
    truncate(newSize: number): void;
    flush(): void;
    close(): void;
}

interface FileSystemFileHandleWithSync extends FileSystemFileHandle {
    createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle>;
}

interface FileSystemFileHandleWithMove extends FileSystemFileHandle {
    move(newName: string): Promise<void>;
}

/**
 * Type guard checking whether a FileSystemFileHandle supports Worker-only synchronous access.
 */
const hasSyncAccessHandle = (
    handle: FileSystemFileHandle,
): handle is FileSystemFileHandleWithSync => {
    return (
        "createSyncAccessHandle" in handle &&
        typeof (handle as Partial<FileSystemFileHandleWithSync>)
            .createSyncAccessHandle === "function"
    );
};

/**
 * Type guard checking whether a FileSystemFileHandle supports atomic rename via move().
 */
const hasMoveMethod = (
    handle: FileSystemFileHandle,
): handle is FileSystemFileHandleWithMove => {
    return (
        "move" in handle &&
        typeof (handle as Partial<FileSystemFileHandleWithMove>).move ===
            "function"
    );
};

/**
 * Compresses RGBA pixel data using Uint32 run-length encoding.
 *
 * Layout: [runLength, value, runLength, value, ...]
 */
const compressRgbaRle = (rgba: Uint8Array): Uint32Array => {
    if ((rgba.byteLength & 3) !== 0) {
        throw new Error("RGBA byteLength must be divisible by 4.");
    }

    const source = new Uint32Array(
        rgba.buffer,
        rgba.byteOffset,
        rgba.byteLength >>> 2,
    );

    if (source.length === 0) {
        return new Uint32Array();
    }

    // Start with a compact buffer (64 KiB max) and grow on demand rather than
    // eagerly allocating source.length * 2 (~16 MB for full A4 canvas).
    const maxCapacity = source.length * 2;
    let capacity = Math.min(maxCapacity, 16384);
    let temporary = new Uint32Array(capacity);

    let sourceIndex = 0;
    let outputIndex = 0;

    while (sourceIndex < source.length) {
        const value = source[sourceIndex];

        let runLength = 1;

        while (
            sourceIndex + runLength < source.length &&
            source[sourceIndex + runLength] === value &&
            runLength < 0xffffffff
        ) {
            runLength++;
        }

        if (outputIndex + 2 > capacity) {
            capacity = Math.min(maxCapacity, capacity * 2);
            const grown = new Uint32Array(capacity);
            grown.set(temporary.subarray(0, outputIndex));
            temporary = grown;
        }

        temporary[outputIndex++] = runLength;
        temporary[outputIndex++] = value;

        sourceIndex += runLength;
    }

    // Copy only the used slice to avoid retaining excess capacity
    return temporary.slice(0, outputIndex);
};

/**
 * Compares raw and RLE sizes and returns the smaller representation.
 */
const encodeRgba = (rgba: Uint8Array): EncodedRgba => {
    const rle = compressRgbaRle(rgba);

    if (rle.byteLength < rgba.byteLength) {
        return {
            encoding: "rle32",
            data: rle,
        };
    }

    return {
        encoding: "raw",
        data: rgba.slice(),
    };
};

/**
 * Decodes stored RGBA pixel data back into a Uint8Array.
 */
const decodeRgba = (encoded: EncodedRgba, pixelCount: number): Uint8Array => {
    const expectedByteLength = pixelCount * 4;

    if (encoded.encoding === "raw") {
        if (encoded.data.byteLength !== expectedByteLength) {
            throw new Error(
                `Invalid raw data length: ` +
                    `expected=${expectedByteLength}, ` +
                    `actual=${encoded.data.byteLength}`,
            );
        }

        // Copy so the history buffer is not directly bound to a DataTexture
        return encoded.data.slice();
    }

    if ((encoded.data.length & 1) !== 0) {
        throw new Error("Invalid RLE data length.");
    }

    const output = new Uint32Array(pixelCount);

    let writeIndex = 0;

    for (let index = 0; index < encoded.data.length; index += 2) {
        const runLength = encoded.data[index];
        const value = encoded.data[index + 1];

        if (runLength === 0) {
            throw new Error("Invalid RLE data: runLength is zero.");
        }

        const writeEnd = writeIndex + runLength;

        if (writeEnd > pixelCount) {
            throw new Error("Invalid RLE data: output exceeds pixelCount.");
        }

        output.fill(value, writeIndex, writeEnd);

        writeIndex = writeEnd;
    }

    if (writeIndex !== pixelCount) {
        throw new Error(
            `Invalid RLE data: ` +
                `expected=${pixelCount}, ` +
                `actual=${writeIndex}`,
        );
    }

    return new Uint8Array(output.buffer);
};

/**
 * Compares two RGBA buffers for equality, using Uint32 comparison when aligned.
 */
const isRgbaEqual = (left: Uint8Array, right: Uint8Array): boolean => {
    if (left.byteLength !== right.byteLength) {
        return false;
    }

    if (
        (left.byteLength & 3) !== 0 ||
        (left.byteOffset & 3) !== 0 ||
        (right.byteOffset & 3) !== 0
    ) {
        for (let index = 0; index < left.byteLength; index++) {
            if (left[index] !== right[index]) {
                return false;
            }
        }

        return true;
    }

    const left32 = new Uint32Array(
        left.buffer,
        left.byteOffset,
        left.byteLength >>> 2,
    );

    const right32 = new Uint32Array(
        right.buffer,
        right.byteOffset,
        right.byteLength >>> 2,
    );

    for (let index = 0; index < left32.length; index++) {
        if (left32[index] !== right32[index]) {
            return false;
        }
    }

    return true;
};

/**
 * Extracts a rectangular RGBA sub-region from a larger RGBA image buffer.
 */
const extractRgbaRegion = (
    source: Uint8Array,
    sourceWidth: number,
    offsetX: number,
    offsetY: number,
    width: number,
    height: number,
): Uint8Array => {
    if (offsetX < 0 || offsetY < 0 || width < 0 || height < 0) {
        throw new Error("Invalid RGBA extraction range.");
    }

    const destination = new Uint8Array(width * height * 4);

    const rowByteLength = width * 4;

    for (let row = 0; row < height; row++) {
        const sourceOffset = ((offsetY + row) * sourceWidth + offsetX) * 4;

        const destinationOffset = row * rowByteLength;

        destination.set(
            source.subarray(sourceOffset, sourceOffset + rowByteLength),
            destinationOffset,
        );
    }

    return destination;
};

/**
 * Writes an ArrayBuffer to a FileSystemFileHandle, preferring Worker-only
 * createSyncAccessHandle with fallback to createWritable.
 */
const writeToFileHandle = async (
    handle: FileSystemFileHandle,
    buffer: ArrayBuffer,
): Promise<void> => {
    if (hasSyncAccessHandle(handle)) {
        try {
            const access = await handle.createSyncAccessHandle();
            try {
                access.truncate(0);
                access.write(buffer, { at: 0 });
                access.flush();
            } finally {
                access.close();
            }
            return;
        } catch (err: unknown) {
            if (typeof handle.createWritable !== "function") {
                throw err;
            }
        }
    }
    const writable = await handle.createWritable();
    await writable.write(buffer);
    await writable.close();
};

/**
 * Writes an ArrayBuffer to an OPFS file, preferring atomic temp-file replacement
 * and falling back to direct overwrite if move() is unsupported or fails.
 */
const writeBinaryFile = async (
    dir: FileSystemDirectoryHandle,
    filename: string,
    buffer: ArrayBuffer,
): Promise<void> => {
    const tmpName = `${filename}.tmp`;
    try {
        const tmpHandle = await dir.getFileHandle(tmpName, { create: true });
        if (hasMoveMethod(tmpHandle)) {
            await writeToFileHandle(tmpHandle, buffer);
            await tmpHandle.move(filename);
            return;
        }
    } catch {
        // Fall back to direct overwrite if atomic temp-file move fails
    }

    const directHandle = await dir.getFileHandle(filename, { create: true });
    await writeToFileHandle(directHandle, buffer);
    try {
        await dir.removeEntry(tmpName);
    } catch {
        // Ignore if temp file does not exist or could not be removed
    }
};

/**
 * Reads an OPFS file as an ArrayBuffer, returning null if the file does not exist.
 */
const readBinaryFile = async (
    dir: FileSystemDirectoryHandle,
    filename: string,
): Promise<ArrayBuffer | null> => {
    try {
        const handle = await dir.getFileHandle(filename);
        const file = await handle.getFile();
        return await file.arrayBuffer();
    } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "NotFoundError") {
            return null;
        }
        throw err;
    }
};

/**
 * Reads an OPFS file as a Blob, returning null if the file does not exist.
 */
const readBlobFile = async (
    dir: FileSystemDirectoryHandle,
    filename: string,
): Promise<Blob | null> => {
    try {
        const handle = await dir.getFileHandle(filename);
        return await handle.getFile();
    } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "NotFoundError") {
            return null;
        }
        throw err;
    }
};

/**
 * Writes a Blob to an OPFS file via writeBinaryFile for cross-browser Worker compatibility
 * (including Safari where FileSystemFileHandle.createWritable is unavailable).
 */
const writeBlobFile = async (
    dir: FileSystemDirectoryHandle,
    filename: string,
    blob: Blob,
): Promise<void> => {
    const buffer = await blob.arrayBuffer();
    await writeBinaryFile(dir, filename, buffer);
};

export {
    compressRgbaRle,
    encodeRgba,
    isRgbaEqual,
    extractRgbaRegion,
    decodeRgba,
    writeBinaryFile,
    readBinaryFile,
    readBlobFile,
    writeBlobFile,
};
