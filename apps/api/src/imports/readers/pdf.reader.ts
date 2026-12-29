import { Injectable } from "@nestjs/common";
import { type ImportFileReader, type ImportWorkbook, RegisterImportReader } from "./reader";
import { PdfConverterClient } from "./pdf-converter.client";
import { TableJsonReader, tableJsonBytes } from "./table-json.reader";

/**
 * PDFs, scans and photos, for BOQ items (ADR 0044): the PDF converter service reads the rows of the BoQ tables, and the engine
 * takes it from there, as for a sheet of Excel. The conversion is the reader's `prepare` step, so it runs once, in the
 * background job that reads the upload; its result is kept as a table file, which `open` reads.
 */
@Injectable()
@RegisterImportReader()
export class PdfReader implements ImportFileReader {
  readonly key = "pdf";
  readonly extensions = [".pdf", ".jpg", ".jpeg", ".png"];
  readonly formatNames = ["PDF", "photo"];
  readonly entities = ["boq_item"] as const;
  private readonly tables = new TableJsonReader();

  constructor(private readonly client: PdfConverterClient) {}

  accepts({ bytes }: { name: string; bytes: Buffer }) {
    const start = bytes.subarray(0, 5).toString("latin1");
    return start === "%PDF-" || start.startsWith("\xff\xd8\xff") || start.startsWith("\x89PNG");
  }

  async prepare({ bytes }: { name: string; bytes: Buffer }): Promise<Buffer> {
    return tableJsonBytes(await this.client.convert(bytes));
  }

  open(bytes: Buffer, opts: { maxRows: number }): Promise<ImportWorkbook> {
    return this.tables.open(bytes, opts);
  }
}
