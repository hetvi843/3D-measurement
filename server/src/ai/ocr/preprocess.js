// ASC 3D Takeoff — image preparation for the OCR / vision stages (TASK 3, step 2).
//
// Decodes the incoming data URL once, validates it, and measures it by reading the actual PNG
// or JPEG header — so downstream stages know the true pixel dimensions and can convert OCR
// coordinates into the normalized space everything else uses. A page whose dimensions cannot
// be read is rejected here rather than producing silently misaligned boundaries later.
//
// Where the PIXEL enhancement happens, and why it is not here: contrast/greyscale conditioning
// is done on the CLIENT, in the canvas that already holds the rendered page (see
// MeasurementCanvas), because that is where the pixels already live — sending a 20MB raster to
// the server to grey it and send it back would double the transfer for no gain, and the server
// has no image codec dependency. This module owns the parts that must be authoritative
// server-side: validation, true dimensions, byte limits, and a content hash that makes an
// analysis run reproducible and cacheable.

import { createHash } from 'crypto';
import { BadRequestError } from '../../lib/AppError.js';

const SUPPORTED = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

/**
 * @param {string} dataUrl "data:image/png;base64,...."
 * @param {object} [options]
 * @param {number} [options.maxBytes]
 * @returns {{ mime, base64, buffer, bytes, width, height, sha256 }}
 */
export function prepareImage(dataUrl, { maxBytes = 20_000_000 } = {}) {
  if (typeof dataUrl !== 'string') {
    throw new BadRequestError('An image data URL is required', { code: 'AI_IMAGE_REQUIRED' });
  }

  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl.trim());
  if (!match) {
    throw new BadRequestError('The image must be a base64 data URL', { code: 'AI_IMAGE_MALFORMED' });
  }

  const mime = match[1].toLowerCase();
  if (!SUPPORTED.has(mime)) {
    throw new BadRequestError(`Unsupported image type: ${mime}`, { code: 'AI_IMAGE_UNSUPPORTED' });
  }

  const base64 = match[2];
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) {
    throw new BadRequestError('The image is empty', { code: 'AI_IMAGE_EMPTY' });
  }
  if (buffer.length > maxBytes) {
    throw new BadRequestError(
      `The image is ${(buffer.length / 1e6).toFixed(1)}MB, over the ${(maxBytes / 1e6).toFixed(0)}MB limit`,
      { code: 'AI_IMAGE_TOO_LARGE' }
    );
  }

  const dimensions = readDimensions(buffer, mime);
  if (!dimensions) {
    throw new BadRequestError('Could not read the image dimensions', { code: 'AI_IMAGE_UNREADABLE' });
  }

  return {
    mime: mime === 'image/jpg' ? 'image/jpeg' : mime,
    base64,
    buffer,
    bytes: buffer.length,
    width: dimensions.width,
    height: dimensions.height,
    // Stable id for this exact raster — lets a run be replayed/compared and keeps analyses
    // idempotent when the user re-runs on an unchanged page.
    sha256: createHash('sha256').update(buffer).digest('hex'),
  };
}

/** Read intrinsic pixel dimensions straight from the container header. */
export function readDimensions(buffer, mime) {
  if (mime === 'image/png') return pngDimensions(buffer);
  if (mime === 'image/jpeg' || mime === 'image/jpg') return jpegDimensions(buffer);
  if (mime === 'image/webp') return webpDimensions(buffer);
  return null;
}

// PNG: 8-byte signature, then the IHDR chunk — width/height are big-endian u32 at bytes 16..24.
function pngDimensions(buffer) {
  if (buffer.length < 24) return null;
  const isPng =
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  if (!isPng) return null;
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// JPEG: walk the marker segments to the Start-Of-Frame (SOFn), which carries the dimensions.
// SOF0/1/2/3, 5-7, 9-11, 13-15 are frame headers; C4/C8/CC are not.
function jpegDimensions(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset++; // resync past padding
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    const isFrameHeader =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isFrameHeader) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}

// WebP (VP8/VP8L/VP8X). Only the header is needed.
function webpDimensions(buffer) {
  if (buffer.length < 30) return null;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const format = buffer.toString('ascii', 12, 16);
  if (format === 'VP8X') {
    return {
      width: 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)),
      height: 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)),
    };
  }
  if (format === 'VP8 ') {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  if (format === 'VP8L') {
    const bits = buffer.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  return null;
}

export default prepareImage;
