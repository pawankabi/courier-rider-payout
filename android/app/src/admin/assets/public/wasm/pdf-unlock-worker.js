/* eslint-disable no-restricted-globals */
/**
 * Dedicated Web Worker for 100% Lossless, Instant, Client-Side PDF Password Removal
 * Powered by QPDF (WebAssembly) — supports RC4-40, RC4-128, AES-128, AES-256 (R5/R6).
 * Preserves 100% original vector text, fonts, HD images, layout, and clarity with zero re-encoding.
 */

let stderrBuffer = [];
const originalConsoleError = console.error.bind(console);
console.error = function (...args) {
  try {
    const line = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
    if (line) stderrBuffer.push(line);
  } catch (_) {}
};

// Load Emscripten QPDF factory script (binds console.error at load time)
importScripts('/wasm/qpdf.js');

const QPDF_WASM_URL = '/wasm/qpdf.wasm';

async function createQpdfInstance() {
  stderrBuffer = [];
  if (typeof Module !== 'function') {
    throw new Error('QPDF engine failed to initialize');
  }
  return await Module({
    locateFile: (file) => {
      if (file && file.endsWith('.wasm')) {
        return QPDF_WASM_URL;
      }
      return '/wasm/' + file;
    },
  });
}

function safeUnlink(fs, filePath) {
  try {
    fs.unlink(filePath);
  } catch (_) {}
}

function hasPdfHeader(bytes) {
  if (!bytes || bytes.length < 5) return false;
  // Standard PDFs start with %PDF- within first 1024 bytes
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

self.onmessage = async function (event) {
  const { id, action, buffer, password } = event.data || {};

  try {
    if (action === 'warmup') {
      // Pre-fetch WASM into browser cache so subsequent unlock is instant
      await fetch(QPDF_WASM_URL).catch(() => {});
      self.postMessage({ id, ok: true, warmed: true });
      return;
    }

    const inputBytes = new Uint8Array(buffer);
    if (!hasPdfHeader(inputBytes)) {
      self.postMessage({
        id,
        ok: false,
        code: 'INVALID_PDF',
        error: 'यह फ़ाइल मान्य PDF नहीं है। कृपया सही .pdf फ़ाइल चुनें।',
      });
      return;
    }

    if (action === 'inspect') {
      const qpdf = await createQpdfInstance();
      qpdf.FS.writeFile('/inspect.pdf', inputBytes);

      let isEncCode = -1;
      try {
        isEncCode = qpdf.callMain(['--is-encrypted', '/inspect.pdf']);
      } catch (_) {
        isEncCode = 2;
      }
      const stderrText = stderrBuffer.join('\n').toLowerCase();
      safeUnlink(qpdf.FS, '/inspect.pdf');

      if (stderrText.includes('invalid password')) {
        self.postMessage({
          id,
          ok: true,
          status: 'password_required',
        });
        return;
      }

      if (isEncCode === 0) {
        // Encrypted with empty user password (owner restrictions only)
        self.postMessage({
          id,
          ok: true,
          status: 'owner_locked_only',
        });
        return;
      }

      if (
        stderrText.includes('damaged') ||
        stderrText.includes('not a pdf') ||
        stderrText.includes('damaged file') ||
        stderrText.includes('unable to find')
      ) {
        self.postMessage({
          id,
          ok: false,
          code: 'CORRUPTED_PDF',
          error: 'यह PDF फ़ाइल क्षतिग्रस्त (corrupted) है या पढ़ी नहीं जा सकी।',
        });
        return;
      }

      self.postMessage({
        id,
        ok: true,
        status: 'already_unlocked',
      });
      return;
    }

    if (action === 'unlock') {
      const startedAt = performance.now();
      const qpdf = await createQpdfInstance();
      qpdf.FS.writeFile('/input.pdf', inputBytes);

      const pwd = typeof password === 'string' ? password : '';
      const args = [
        ...(pwd.length > 0 ? [`--password=${pwd}`] : []),
        '--decrypt',
        '/input.pdf',
        '/output.pdf',
      ];

      let exitCode = -1;
      try {
        exitCode = qpdf.callMain(args);
      } catch (callErr) {
        exitCode = 2;
        if (callErr && callErr.message) {
          stderrBuffer.push(String(callErr.message));
        }
      }

      const stderrText = stderrBuffer.join('\n');
      const stderrLower = stderrText.toLowerCase();

      // QPDF returns 0 on clean success, 3 on success with minor PDF structure warnings
      let outputBytes = null;
      if (exitCode === 0 || exitCode === 3) {
        try {
          outputBytes = qpdf.FS.readFile('/output.pdf');
        } catch (_) {
          outputBytes = null;
        }
      }

      safeUnlink(qpdf.FS, '/input.pdf');
      safeUnlink(qpdf.FS, '/output.pdf');

      if (outputBytes && outputBytes.byteLength > 0) {
        // Copy out of WASM linear memory so transferable ArrayBuffer is detached cleanly
        const cleanCopy = new Uint8Array(outputBytes.byteLength);
        cleanCopy.set(outputBytes);
        const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
        self.postMessage(
          {
            id,
            ok: true,
            buffer: cleanCopy.buffer,
            sizeBytes: cleanCopy.byteLength,
            durationMs,
            hadMinorWarnings: exitCode === 3,
          },
          [cleanCopy.buffer]
        );
        return;
      }

      if (stderrLower.includes('invalid password')) {
        self.postMessage({
          id,
          ok: false,
          code: 'WRONG_PASSWORD',
          error: 'गलत पासवर्ड! कृपया सही PDF पासवर्ड दर्ज करें (बड़े/छोटे अक्षरों का ध्यान रखें)।',
        });
        return;
      }

      if (stderrLower.includes('not a pdf') || stderrLower.includes('damaged')) {
        self.postMessage({
          id,
          ok: false,
          code: 'CORRUPTED_PDF',
          error: 'यह PDF फ़ाइल क्षतिग्रस्त है या इसका फॉर्मेट समर्थित नहीं है।',
        });
        return;
      }

      self.postMessage({
        id,
        ok: false,
        code: 'DECRYPT_FAILED',
        error: 'PDF अनलॉक नहीं हो सकी। कृपया पासवर्ड जांचें और दोबारा प्रयास करें।',
        details: stderrText || `Exit code ${exitCode}`,
      });
      return;
    }

    self.postMessage({
      id,
      ok: false,
      code: 'UNKNOWN_ACTION',
      error: 'अमान्य अनुरोध।',
    });
  } catch (err) {
    originalConsoleError('[PDF Unlock Worker Error]', err);
    self.postMessage({
      id,
      ok: false,
      code: 'WORKER_ERROR',
      error: 'PDF अनलॉक इंजन लोड करने में समस्या आई। कृपया पेज रिफ्रेश करके दोबारा कोशिश करें।',
      details: err && err.message ? err.message : String(err),
    });
  }
};
