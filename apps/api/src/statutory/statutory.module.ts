import { Module } from "@nestjs/common";
import { StatutoryController } from "./statutory.controller";
import { StatutoryService } from "./statutory.service";

/** Statutory approvals and their verified documents (ADR 0035). */
@Module({ controllers: [StatutoryController], providers: [StatutoryService], exports: [StatutoryService] })
export class StatutoryModule {}
