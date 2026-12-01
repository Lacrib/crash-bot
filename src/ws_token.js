/**
 * WS token generation using BC Game's wr_utils WebAssembly module.
 *
 * BC Game uses WASM to compute the authenticated p= parameter:
 *   prefix = t1(userAgent)         — sent to /test/?p=<prefix>
 *   p      = t2(testResponse, userAgent)  — used as p= in WS URL
 *
 * The WASM is extracted directly from the wr_utils JS bundle.
 */

import { readFileSync, existsSync } from 'fs';
import { fileURLToPath }  from 'url';
import path               from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.join(__dirname, '..', 'wr_utils.wasm');

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';

let _wasm = null;

async function loadWasm() {
  if (_wasm) return _wasm;

  let wasmBytes;

  if (existsSync(WASM_PATH)) {
    wasmBytes = readFileSync(WASM_PATH);
  } else {
    // Fetch and cache on first run
    console.log('[wasm] Downloading wr_utils.wasm from bc.game...');
    const res  = await fetch('https://bc.game/assets/wr_utils-DxNK4awl.js');
    const text = await res.text();
    const match = text.match(/data:application\/wasm;base64,([A-Za-z0-9+/=]+)/);
    if (!match) throw new Error('Could not extract WASM from wr_utils JS — BC Game may have updated their assets');
    wasmBytes = Buffer.from(match[1], 'base64');
    const { writeFileSync } = await import('fs');
    writeFileSync(WASM_PATH, wasmBytes);
    console.log(`[wasm] Saved ${wasmBytes.length} bytes to ${WASM_PATH}`);
  }
  // Instantiate
  const memory = new WebAssembly.Memory({ initial: 2, maximum: 32 });
  let _now = () => Date.now();

  const imports = {
    './wr_utils_bg.js': {
      __wbg_now_9c5990bda04c7e53: () => _now(),
      __wbindgen_throw: (ptr, len) => {
        const decoder = new TextDecoder();
        throw new Error(decoder.decode(new Uint8Array(wasmInst.exports.memory.buffer).subarray(ptr, ptr + len)));
      },
    },
  };

  const { instance } = await WebAssembly.instantiate(wasmBytes, imports);
  const wasmInst = instance;
  _wasm = wasmInst.exports;
  return _wasm;
}

// TextEncoder/Decoder helpers matching the JS bundle
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });

function wasmString(wasm, ptr, len) {
  return decoder.decode(new Uint8Array(wasm.memory.buffer).subarray(ptr >>> 0, (ptr >>> 0) + len));
}

let _strLen = 0;
function passString(wasm, str) {
  const bytes  = encoder.encode(str);
  const ptr    = wasm.__wbindgen_malloc(bytes.length, 1) >>> 0;
  new Uint8Array(wasm.memory.buffer).subarray(ptr, ptr + bytes.length).set(bytes);
  _strLen = bytes.length;
  return ptr;
}

function int32View(wasm) {
  return new Int32Array(wasm.memory.buffer);
}

export async function computeWsTokens(userAgent = UA) {
  const wasm  = await loadWasm();

  // t1(userAgent) → prefix
  const retPtr = wasm.__wbindgen_add_to_stack_pointer(-16);
  const uaPtr  = passString(wasm, userAgent);
  wasm.t1(retPtr, uaPtr, _strLen);
  const view   = int32View(wasm);
  const p1     = view[retPtr / 4];
  const p1len  = view[retPtr / 4 + 1];
  const prefix = wasmString(wasm, p1, p1len);
  wasm.__wbindgen_add_to_stack_pointer(16);
  wasm.__wbindgen_free(p1, p1len, 1);

  return { prefix };
}

export async function computeFinalP(testResponse, userAgent = UA) {
  const wasm = await loadWasm();

  // t2(testResponse, userAgent) → final p=
  const retPtr = wasm.__wbindgen_add_to_stack_pointer(-16);
  const tPtr   = passString(wasm, testResponse);
  const tLen   = _strLen;
  const uaPtr  = passString(wasm, userAgent);
  wasm.t2(retPtr, tPtr, tLen, uaPtr, _strLen);
  const view   = int32View(wasm);
  const p1     = view[retPtr / 4];
  const p1len  = view[retPtr / 4 + 1];
  const result = wasmString(wasm, p1, p1len);
  wasm.__wbindgen_add_to_stack_pointer(16);
  wasm.__wbindgen_free(p1, p1len, 1);

  return result;
}
