import { BadRequestException } from "@nestjs/common";
import type { ZodType } from "zod";

/** Parses input with a zod schema and turns failures into a 400 with field-level messages. */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new BadRequestException({
      message: "Invalid input",
      issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return r.data;
}
