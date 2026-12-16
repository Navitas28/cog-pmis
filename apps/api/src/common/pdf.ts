/**
 * pdfmake set up once for every PDF the API renders (ADR 0017): the bundled Roboto font, and nothing read from
 * outside the process - no URLs, and no files but the fonts. Pictures are passed in as data URLs.
 */
import { createRequire } from "node:module";
import path from "node:path";
import pdfmake from "pdfmake";

const fontDir = path.join(path.dirname(createRequire(__filename).resolve("pdfmake/package.json")), "fonts", "Roboto");
pdfmake.setFonts({
  Roboto: {
    normal: path.join(fontDir, "Roboto-Regular.ttf"),
    bold: path.join(fontDir, "Roboto-Medium.ttf"),
    italics: path.join(fontDir, "Roboto-Italic.ttf"),
    bolditalics: path.join(fontDir, "Roboto-MediumItalic.ttf"),
  },
});
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((p) => path.resolve(p).startsWith(fontDir));

export { pdfmake };
