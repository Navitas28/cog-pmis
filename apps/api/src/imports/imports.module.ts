import { Module } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { ImportsController } from "./imports.controller";
import { ImportsService } from "./imports.service";
import { ExcelReader } from "./readers/excel.reader";
import { MsProjectReader } from "./readers/msproject.reader";
import { TableJsonReader } from "./readers/table-json.reader";

/**
 * The metadata-driven import engine (ADR 0021). Entity adapters are providers of their own modules, marked with
 * @RegisterImportAdapter() and found at start; this module only brings the engine and the file readers.
 */
@Module({ imports: [DiscoveryModule], controllers: [ImportsController], providers: [ImportsService, ExcelReader, MsProjectReader, TableJsonReader], exports: [ImportsService] })
export class ImportsModule {}
