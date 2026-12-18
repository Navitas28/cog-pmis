// A worker that eats memory until its heap cap stops it.
const keep = [];
for (;;) keep.push(new Array(1_000_000).fill(Math.random()));
