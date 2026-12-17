/**
 * Turns a DWG drawing into DXF in the browser (ADR 0036), so the DXF viewer can draw it. Loaded only for a DWG file:
 * it brings libredwg as WebAssembly (about 8 MB, fetched once and cached by the browser).
 */
export async function dwgToDxfUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The drawing could not be fetched (${res.status})`);
  const bytes = await res.arrayBuffer();
  const { LibreDwg } = await import("@mlightcad/libredwg-web");
  const libredwg = await LibreDwg.create("/libredwg");
  const dxf = libredwg.dwg_write_dxf(bytes);
  if (!dxf?.length) throw new Error("This DWG could not be read");
  return URL.createObjectURL(new Blob([dxf as BlobPart], { type: "application/dxf" }));
}
