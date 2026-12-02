/**
 * Origin Private File System (OPFS) Progressive Movie Storage
 *
 * Writes received MP4 chunks directly to browser-managed disk storage without
 * accumulating the movie in JavaScript RAM.
 *
 * Does NOT silently fall back to in-memory Blob arrays if OPFS writable streams
 * are unavailable, because multi-gigabyte movies would crash browser tabs.
 */

const MOVIES_DIR = 'chill-movies';
const OPFS_WRITE_BUFFER_BYTES = 1024 * 1024; // 1 MiB write coalescing buffer

export interface StorageCapability {
  supported: boolean;
  reason?: string;
}

export interface QuotaCheckResult {
  ok: boolean;
  availableBytes?: number;
  requiredBytes: number;
  reason?: string;
}

export interface OpfsMovieWriter {
  writeChunk: (chunk: Uint8Array) => Promise<void>;
  finalize: () => Promise<File>;
  abort: () => Promise<void>;
}

export function checkOpfsSupport(): StorageCapability {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== 'function'
  ) {
    return {
      supported: false,
      reason:
        'Your browser does not support Origin Private File System (OPFS) storage. Use a modern Chrome, Edge, or Firefox browser to receive large MP4 files safely.',
    };
  }

  if (
    typeof FileSystemFileHandle === 'undefined' ||
    typeof FileSystemFileHandle.prototype.createWritable !== 'function'
  ) {
    return {
      supported: false,
      reason:
        'Your browser does not support progressive OPFS file writing (createWritable). To avoid out-of-memory crashes, receiving movies is disabled on this browser.',
    };
  }

  return { supported: true };
}

export async function checkStorageQuota(
  requiredBytes: number,
): Promise<QuotaCheckResult> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return { ok: true, requiredBytes };
  }

  try {
    const estimate = await navigator.storage.estimate();
    if (
      typeof estimate.quota === 'number' &&
      typeof estimate.usage === 'number'
    ) {
      const availableBytes = Math.max(0, estimate.quota - estimate.usage);
      // Require 5% headroom for browser metadata
      if (availableBytes < requiredBytes * 1.05) {
        return {
          ok: false,
          availableBytes,
          requiredBytes,
          reason: `Not enough browser storage space. Available: ${formatBytesShort(availableBytes)}, needed: ${formatBytesShort(requiredBytes)}.`,
        };
      }
      return { ok: true, availableBytes, requiredBytes };
    }
  } catch {
    // Estimate can fail in private browsing; allow write attempt and catch QuotaExceededError
  }

  return { ok: true, requiredBytes };
}

function getSafeFileName(transferId: string): string {
  const cleanId = transferId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `chill-${cleanId}.mp4`;
}

export async function createOpfsMovieWriter(
  transferId: string,
): Promise<OpfsMovieWriter> {
  const support = checkOpfsSupport();
  if (!support.supported) {
    throw new Error(support.reason ?? 'OPFS is not supported.');
  }

  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(MOVIES_DIR, { create: true });
  const fileName = getSafeFileName(transferId);
  const fileHandle = await dir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  let writeBuffer = new Uint8Array(OPFS_WRITE_BUFFER_BYTES);
  let bufferedBytes = 0;
  let closed = false;

  const flushWriteBuffer = async () => {
    if (bufferedBytes === 0) return;
    const slice = writeBuffer.slice(0, bufferedBytes);
    bufferedBytes = 0;
    await writable.write(slice.buffer);
  };

  return {
    async writeChunk(chunk: Uint8Array) {
      if (closed) {
        throw new Error('Storage writer is already closed.');
      }

      if (chunk.byteLength >= OPFS_WRITE_BUFFER_BYTES) {
        await flushWriteBuffer();
        const directCopy = new Uint8Array(chunk).buffer;
        await writable.write(directCopy);
        return;
      }

      if (bufferedBytes + chunk.byteLength > OPFS_WRITE_BUFFER_BYTES) {
        await flushWriteBuffer();
      }

      writeBuffer.set(chunk, bufferedBytes);
      bufferedBytes += chunk.byteLength;
    },

    async finalize() {
      if (!closed) {
        await flushWriteBuffer();
        closed = true;
        await writable.close();
      }
      return fileHandle.getFile();
    },

    async abort() {
      bufferedBytes = 0;
      if (!closed) {
        closed = true;
        try {
          await writable.abort();
        } catch {
          // Ignore abort errors
        }
      }
      try {
        await dir.removeEntry(fileName);
      } catch {
        // Ignore if already removed
      }
    },
  };
}

export async function loadOpfsMovie(
  transferId: string,
  expectedFileName: string,
  expectedSizeBytes: number,
): Promise<File | null> {
  const support = checkOpfsSupport();
  if (!support.supported) return null;

  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(MOVIES_DIR, { create: false });
    const fileHandle = await dir.getFileHandle(getSafeFileName(transferId), {
      create: false,
    });
    const storedFile = await fileHandle.getFile();
    if (storedFile.size !== expectedSizeBytes || storedFile.size <= 0) {
      return null;
    }
    return new File([storedFile], expectedFileName, {
      type: 'video/mp4',
      lastModified: storedFile.lastModified,
    });
  } catch {
    return null;
  }
}

export async function deleteOpfsMovie(transferId: string): Promise<void> {
  const support = checkOpfsSupport();
  if (!support.supported) return;

  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(MOVIES_DIR, { create: false });
    await dir.removeEntry(getSafeFileName(transferId));
  } catch {
    // Ignore if missing
  }
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
