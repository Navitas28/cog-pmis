import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, StreamableFile } from "@nestjs/common";
import { dailyNoteInput, mediaCompleteInput, mediaUploadInput } from "@pmis/shared";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { DailyReportService } from "./daily-report.service";
import { REPORT_VERSIONS, type ReportVersion } from "./daily-report-pdf";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** The daily report and the site team's daily notes (domain model 12.5, ADR 0034). Anyone who sees progress reads; anyone who records progress writes. */
@Controller("projects/:projectId")
export class DailyReportController {
  constructor(private readonly reports: DailyReportService) {}

  @Get("daily-report")
  @Permission("progress", "view")
  report(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("date") date?: string) {
    return this.reports.report(ctx, projectId, date ? parseInput(isoDate, date) : undefined);
  }

  /** The report as a PDF. The customer version leaves out blockers, hindrances and AI observations. */
  @Get("daily-report/pdf")
  @Permission("progress", "view")
  async pdf(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("date") date?: string, @Query("version") version?: string) {
    const v = parseInput(z.enum(REPORT_VERSIONS).default("internal"), version) as ReportVersion;
    const { pdf, fileName } = await this.reports.pdf(ctx, projectId, date ? parseInput(isoDate, date) : undefined, v);
    return new StreamableFile(pdf, { type: "application/pdf", disposition: `attachment; filename="${fileName}"`, length: pdf.length });
  }

  /** Points of progress per day for the chart, ending on the given day (today by default). */
  @Get("daily-report/series")
  @Permission("progress", "view")
  series(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("date") date?: string, @Query("days") days?: string) {
    return this.reports.series(ctx, projectId, date ? parseInput(isoDate, date) : undefined, days ? parseInput(z.coerce.number().int().min(1).max(366), days) : 30);
  }

  @Get("daily-notes")
  @Permission("progress", "view")
  notes(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Query("date") date?: string) {
    return this.reports.listNotes(ctx, projectId, date ? parseInput(isoDate, date) : undefined);
  }

  /** Saves the caller's own note for the day: one per person per day, every field optional. */
  @Put("daily-notes")
  @Permission("progress", "create")
  save(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Body() body: unknown) {
    return this.reports.saveNote(ctx, projectId, parseInput(dailyNoteInput, body));
  }

  @Delete("daily-notes/:id")
  @HttpCode(204)
  @Permission("progress", "create")
  remove(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string) {
    return this.reports.removeNote(ctx, projectId, id);
  }

  @Post("daily-notes/:id/photos/uploads")
  @Permission("progress", "create")
  startPhotos(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    const input = parseInput(mediaUploadInput.pick({ files: true }), body);
    return this.reports.startPhotos(ctx, projectId, id, input.files);
  }

  @Post("daily-notes/:id/photos/complete")
  @Permission("progress", "create")
  completePhotos(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Body() body: unknown) {
    return this.reports.completePhotos(ctx, projectId, id, parseInput(mediaCompleteInput, body).mediaIds);
  }

  @Delete("daily-notes/:id/photos/:mediaId")
  @HttpCode(204)
  @Permission("progress", "create")
  removePhoto(@Ctx() ctx: RequestContext, @Param("projectId") projectId: string, @Param("id") id: string, @Param("mediaId") mediaId: string) {
    return this.reports.removePhoto(ctx, projectId, id, mediaId);
  }
}
