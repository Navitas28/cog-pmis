import { Module } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import { BoqModule } from "./boq/boq.module";
import { CommonModule } from "./common/common.module";
import { DbModule } from "./common/db.module";
import { LocationsModule } from "./locations/locations.module";
import { ProjectsModule } from "./projects/projects.module";

@Module({
  imports: [DbModule, CommonModule, AuthModule, ProjectsModule, LocationsModule, BoqModule],
})
export class AppModule {}
