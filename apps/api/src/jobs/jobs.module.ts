import { Global, Module } from "@nestjs/common";
import { bossOptions, jobsConfigFromEnv } from "./jobs-config";
import { JOBS_BOSS_OPTIONS, JOBS_CONFIG, JobsService } from "./jobs.service";

/** Background jobs (ADR 0020). Global, so any module can inject JobsService. */
@Global()
@Module({
  providers: [
    { provide: JOBS_CONFIG, useFactory: () => jobsConfigFromEnv(process.env) },
    // The running API never installs or changes the jobs schema; npm run db:migrate does.
    { provide: JOBS_BOSS_OPTIONS, useFactory: () => bossOptions(false) },
    JobsService,
  ],
  exports: [JobsService],
})
export class JobsModule {}
