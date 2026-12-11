import { Module } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import { CommonModule } from "./common/common.module";
import { DbModule } from "./common/db.module";
import { ProjectsModule } from "./projects/projects.module";

@Module({
  imports: [DbModule, CommonModule, AuthModule, ProjectsModule],
})
export class AppModule {}
