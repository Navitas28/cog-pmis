import "reflect-metadata";
import { HttpAdapterHost, NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import type { Pool } from "pg";
import { DatabaseUnavailableFilter } from "./common/database-unavailable.filter";
import { PG_POOL } from "./common/db.module";
import { checkDatabaseConnection, databaseLabel } from "./db/client";
import { trustProxyHops } from "./env";
import { webAppHandlers, webDistDir } from "./web-app";

export async function configureApp(app: import("@nestjs/common").INestApplication, env: NodeJS.ProcessEnv = process.env) {
  // Read first, so a WEB_DIST_DIR without index.html stops the API before anything else is set up.
  const webDir = webDistDir(env);
  app.setGlobalPrefix("api/v1");
  // No X-Powered-By: Express header: it tells a scanner which framework to probe and serves nobody.
  (app as NestExpressApplication).disable("x-powered-by");
  // Behind a load balancer or proxy, TRUST_PROXY (the number of proxies, for example 1) makes req.ip the client's
  // address, which the login limits count (ADR 0016). Anything but a whole number stops the API here.
  const hops = trustProxyHops(env.TRUST_PROXY);
  if (hops !== undefined) (app as NestExpressApplication).set("trust proxy", hops);
  // The built web app, when WEB_DIST_DIR is set (docs/plans/docker-deployment.md, section 4.5); /api stays Nest's.
  if (webDir) app.use(...webAppHandlers(webDir));
  // The choices of a large import or the dates of a whole schedule name thousands of records.
  (app as NestExpressApplication).useBodyParser("json", { limit: "2mb" });
  app.use(cookieParser());
  app.useGlobalFilters(new DatabaseUnavailableFilter(app.get(HttpAdapterHost).httpAdapter));
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  await configureApp(app);
  await checkDatabaseConnection(app.get<Pool>(PG_POOL));
  const port = Number(process.env.PORT ?? 3101);
  await app.listen(port);
  console.log(`API listening on http://localhost:${port}/api/v1 (database ${databaseLabel()})`);
}

if (require.main === module) void bootstrap();
