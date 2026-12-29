// A worker that eats memory outside the V8 heap, as WebAssembly does: the heap cap never sees it.
const keep = [];
setInterval(() => keep.length < 64 && keep.push(Buffer.alloc(16 * 1024 * 1024, 1)), 10);
