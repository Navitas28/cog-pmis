import { Body, Controller, Get, HttpCode, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { parseInput } from "../common/errors";
import { Ctx, Public, type RequestContext, SignedIn } from "../common/request-context";
import { AuthService } from "./auth.service";
import { cookieOptions, SESSION_COOKIE, signSession } from "./session";

const loginInput = z.object({ email: z.string().email(), password: z.string().min(1), tenantCode: z.string().optional() });

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = parseInput(loginInput, body);
    const { ctx } = await this.auth.login(input.email, input.password, input.tenantCode);
    res.cookie(SESSION_COOKIE, await signSession(ctx), cookieOptions);
    return this.auth.me({ ...ctx, source: "ui" });
  }

  @Public()
  @Post("logout")
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, { path: "/" });
  }

  @Get("me")
  @SignedIn()
  me(@Ctx() ctx: RequestContext) {
    return this.auth.me(ctx);
  }
}
