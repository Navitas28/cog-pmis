import { Module } from "@nestjs/common";
import { TasksModule } from "../tasks/tasks.module";
import { ApprovalRegistry } from "./approval-registry";
import { ApprovalsController } from "./approvals.controller";
import { ApprovalsService } from "./approvals.service";

/** The approval engine (ADR 0011). Modules with approvable records import it and register their record type. */
@Module({ imports: [TasksModule], controllers: [ApprovalsController], providers: [ApprovalRegistry, ApprovalsService], exports: [ApprovalRegistry, ApprovalsService] })
export class ApprovalsModule {}
