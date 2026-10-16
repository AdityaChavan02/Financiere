/**
 * Must be the first import in the reader's worker. It points the WebAssembly runtime at the copies this app serves
 * itself. Left alone, the reader library looks for them on a public CDN: a request to a third party that the page's
 * security policy blocks, and that would defeat the point of reading documents on the device.
 */
import * as ort from "onnxruntime-web";

ort.env.wasm.wasmPaths = "/ort/";
// threads need the page to be cross-origin isolated (the server sends the headers); without it, one thread
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(4, Math.max(1, navigator.hardwareConcurrency ?? 2))
  : 1;
ort.env.wasm.proxy = false;

export { ort };
