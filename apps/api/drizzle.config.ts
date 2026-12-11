import { defineConfig } from "drizzle-kit";
import fs from "node:fs";

if (!process.env.DATABASE_URL && fs.existsSync("../../.env")) process.loadEnvFile("../../.env");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://pmis:pmis@localhost:5440/pmis" },
});
