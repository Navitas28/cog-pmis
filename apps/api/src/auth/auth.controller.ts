import { Body, Controller, Get, HttpCode, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { normalizePhone, OTP_LENGTH } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, Public, type RequestContext, SignedIn } from "../common/request-context";
import { AuthService } from "./auth.service";
import { OtpService } from "./otp.service";
import { cookieOptions, SESSION_COOKIE, signSession } from "./session";

const loginInput = z.object({ email: z.string().email(), password: z.string().min(1), tenantCode: z.string().optional() });
const phone = z.string().transform((v, ctx) => normalizePhone(v) ?? (ctx.addIssue({ code: "custom", message: "Enter a valid mobile number" }), z.NEVER));
const otpRequestInput = z.object({ phone });
const otpVerifyInput = z.object({
  phone,
  code: z.string().trim().regex(new RegExp(`^\\d{${OTP_LENGTH}}$`), `Enter the ${OTP_LENGTH}-digit code`),
  tenantCode: z.string().optional(),
});

@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly otp: OtpService,
  ) {}

  /** Password sign-in, kept as a fallback for tenant admins only (ADR 0016). */
  @Public()
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = parseInput(loginInput, body);
    const { ctx } = await this.auth.login(input.email, input.password, input.tenantCode);
    res.cookie(SESSION_COOKIE, await signSession(ctx), cookieOptions);
    return this.auth.me({ ...ctx, source: "ui" });
  }

  /** Sends a one-time code to a phone (ADR 0016). Same answer whether or not the phone has an account. */
  @Public()
  @Post("otp/request")
  @HttpCode(200)
  requestOtp(@Body() body: unknown, @Req() req: Request) {
    const input = parseInput(otpRequestInput, body);
    return this.otp.request(input.phone, req.ip ?? req.socket.remoteAddress ?? "unknown");
  }

  /** Signs in with the code; sets the same session cookie as the password sign-in. */
  @Public()
  @Post("otp/verify")
  @HttpCode(200)
  async verifyOtp(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const input = parseInput(otpVerifyInput, body);
    const { ctx } = await this.otp.verify(input.phone, input.code, input.tenantCode);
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
