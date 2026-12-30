import { Module } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { ImportsController } from "./imports.controller";
import { IMPORT_QUEUE_OPTIONS, IMPORT_QUEUE_POLICY, ImportsService } from "./imports.service";
import { pdfConverterConfig, scheduleConverterConfig } from "../env";
import { ConvertedScheduleReader } from "./readers/converted-schedule.reader";
import { ExcelReader } from "./readers/excel.reader";
import { MsProjectReader } from "./readers/msproject.reader";
import { PdfConverterClient } from "./readers/pdf-converter.client";
import { PdfReader } from "./readers/pdf.reader";
import { ScheduleConverterClient } from "./readers/schedule-converter.client";
import { TableJsonReader } from "./readers/table-json.reader";

/**
 * The metadata-driven import engine (ADR 0021). Entity adapters are providers of their own modules, marked with
 * @RegisterImportAdapter() and found at start; this module only brings the engine and the file readers, and the
 * schedule converter's client (ADR 0025), configured from SCHEDULE_CONVERTER_URL, for the project import too.
 */
@Module({
  imports: [DiscoveryModule],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    { provide: IMPORT_QUEUE_OPTIONS, useValue: IMPORT_QUEUE_POLICY },
    ExcelReader,
    MsProjectReader,
    ConvertedScheduleReader,
    TableJsonReader,
    PdfReader,
    { provide: PdfConverterClient, useFactory: () => new PdfConverterClient(pdfConverterConfig()) },
    { provide: ScheduleConverterClient, useFactory: () => new ScheduleConverterClient(scheduleConverterConfig()) },
  ],
  exports: [ImportsService, ScheduleConverterClient],
})
export class ImportsModule {}
