import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";
import { databaseLabel } from "./db/client";

export async function configureApp(app: import("@nestjs/common").INestApplication) {
  app.setGlobalPrefix("api/v1");
  app.use(cookieParser());
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  await configureApp(app);
  const port = Number(process.env.PORT ?? 3101);
  await app.listen(port);
  console.log(`API listening on http://localhost:${port}/api/v1 (database ${databaseLabel()})`);
}

if (require.main === module) void bootstrap();
