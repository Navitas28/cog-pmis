import { Logger, Module } from "@nestjs/common";
import { HelpController } from "./help.controller";
import { GUIDE_LIBRARY, HELP_SAMPLE_FILES, HelpService } from "./help.service";
import { type GuideLibrary, loadGuideLibrary } from "./guides";
import { loadSamples } from "./samples";

/**
 * Tester guides, sample files and the test checklist for test companies (ADR 0028, ADR 0029). The guides are read
 * and checked when the module starts; an invalid guide stops the API from starting. Without a guides folder the
 * module logs a warning and serves an empty library.
 */
@Module({
  controllers: [HelpController],
  providers: [
    HelpService,
    { provide: GUIDE_LIBRARY, useFactory: () => loadGuideLibrary((message) => new Logger("HelpModule").warn(message)) },
    { provide: HELP_SAMPLE_FILES, useFactory: (library: GuideLibrary) => loadSamples(library), inject: [GUIDE_LIBRARY] },
  ],
})
export class HelpModule {}
