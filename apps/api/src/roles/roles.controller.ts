import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { memberActiveInput, memberInput, memberProjectsInput, memberRoleInput, roleInput } from "@pmis/shared";
import { parseInput } from "../common/errors";
import { Ctx, Permission, type RequestContext, SignedIn } from "../common/request-context";
import { RolesService } from "./roles.service";

/** Roles and who has them (domain model 5, ADR 0019). Managed under Company settings by roles with the users module. */
@Controller()
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  /** Every role of the tenant with its permissions. Not sensitive: screens use it to name roles, for example in approval workflows. */
  @Get("roles")
  @SignedIn()
  list(@Ctx() ctx: RequestContext) {
    return this.roles.list(ctx);
  }

  @Get("roles/:key")
  @SignedIn()
  get(@Ctx() ctx: RequestContext, @Param("key") key: string) {
    return this.roles.get(ctx, key);
  }

  @Post("roles")
  @Permission("users", "create")
  create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.roles.create(ctx, parseInput(roleInput, body));
  }

  @Put("roles/:key")
  @Permission("users", "edit")
  update(@Ctx() ctx: RequestContext, @Param("key") key: string, @Body() body: unknown) {
    return this.roles.update(ctx, key, parseInput(roleInput, body));
  }

  @Delete("roles/:key")
  @HttpCode(204)
  @Permission("users", "delete")
  async remove(@Ctx() ctx: RequestContext, @Param("key") key: string) {
    await this.roles.remove(ctx, key);
  }

  @Get("members")
  @Permission("users", "view")
  members(@Ctx() ctx: RequestContext) {
    return this.roles.members(ctx);
  }

  /** Adds a person, who then signs in with a code sent to their phone (shortcut 68). */
  @Post("members")
  @Permission("users", "create")
  add(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return this.roles.addMember(ctx, parseInput(memberInput, body));
  }

  @Put("members/:membershipId/projects")
  @Permission("users", "edit")
  setProjects(@Ctx() ctx: RequestContext, @Param("membershipId") membershipId: string, @Body() body: unknown) {
    return this.roles.setMemberProjects(ctx, membershipId, parseInput(memberProjectsInput, body).projectIds);
  }

  @Put("members/:membershipId/active")
  @Permission("users", "edit")
  setActive(@Ctx() ctx: RequestContext, @Param("membershipId") membershipId: string, @Body() body: unknown) {
    return this.roles.setMemberActive(ctx, membershipId, parseInput(memberActiveInput, body).active);
  }

  @Put("members/:membershipId/role")
  @Permission("users", "edit")
  setRole(@Ctx() ctx: RequestContext, @Param("membershipId") membershipId: string, @Body() body: unknown) {
    return this.roles.setMemberRole(ctx, membershipId, parseInput(memberRoleInput, body).role);
  }
}
