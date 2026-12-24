import { Module } from "@nestjs/common";
import { cadConverterConfig } from "../env";
import { TasksModule } from "../tasks/tasks.module";
import { CadConverter } from "./cad/cad-converter.port";
import { HttpCadConverter } from "./cad/cad-converter.http";
import { DesignDerive } from "./cad/design-derive";
import { DesignController } from "./design.controller";
import { DesignFoldersService } from "./design-folders.service";
import { DesignLinksService } from "./design-links.service";
import { DesignService } from "./design.service";
import { DesignSweep } from "./design-sweep";

/** Design files, their versions and the design freeze (domain model 16, ADR 0043): review work is handed out as tasks. */
@Module({
  imports: [TasksModule],
  controllers: [DesignController],
  providers: [DesignService, DesignFoldersService, DesignLinksService, DesignSweep, DesignDerive, { provide: CadConverter, useFactory: () => new HttpCadConverter(cadConverterConfig()) }],
})
export class DesignModule {}
