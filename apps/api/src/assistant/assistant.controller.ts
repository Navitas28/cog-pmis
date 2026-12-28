import { Body, Controller, Get, Post, Res } from "@nestjs/common";
import { assistantInput } from "@pmis/shared";
import type { Response } from "express";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext } from "../common/request-context";
import { AssistantService } from "./assistant.service";

const KEEP_ALIVE_MS = 15_000;

/** Cortex Analyst (ADR 0044). Reads only: it changes no record. */
@Controller("assistant")
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /**
   * Answers over server-sent events while it works: `stage` {name, detail}, `chunk` {text}, then one `done` (an
   * AssistantReply) or `error` {message}. Closing the connection stops the question.
   */
  @Post("ask")
  @Permission("assistant", "view")
  async ask(@Ctx() ctx: RequestContext, @Body() body: unknown, @Res() res: Response): Promise<void> {
    const input = parseInput(assistantInput, body);
    const stop = new AbortController();
    res.on("close", () => stop.abort());
    // Proxies must pass each event on at once, not collect them.
    res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    const send = (event: string, data: unknown) => {
      if (!res.writableEnded && !stop.signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const alive = setInterval(() => !stop.signal.aborted && res.write(": waiting\n\n"), KEEP_ALIVE_MS);
    try {
      const out = await this.assistant.ask(ctx, input, { stage: (name, detail) => send("stage", { name, detail }), chunk: (text) => send("chunk", { text }), signal: stop.signal });
      if ("reply" in out) send("done", out.reply);
      else send("error", { message: out.error });
    } finally {
      clearInterval(alive);
      res.end();
    }
  }

  /** `{ models }`: the models to choose from, or null without a language model. */
  @Get("models")
  @Permission("assistant", "view")
  models() {
    return { models: this.assistant.models() };
  }

  @Get("questions")
  @Permission("assistant", "view")
  async questions(@Ctx() ctx: RequestContext) {
    return this.assistant.questions(ctx);
  }
}
