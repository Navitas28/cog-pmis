import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { createDb, type Db } from "../db/client";
import type { Pool } from "pg";

export const DB = Symbol("DB");
export const PG_POOL = Symbol("PG_POOL");
export const InjectDb = () => Inject(DB);

const CONNECTION = Symbol("CONNECTION");
type Connection = ReturnType<typeof createDb>;

/** One pool per application, ended when it shuts down, so an application started after another one closed (a restart in tests) gets a pool of its own. */
@Global()
@Module({
  providers: [
    { provide: CONNECTION, useFactory: () => createDb() },
    { provide: DB, useFactory: (c: Connection) => c.db, inject: [CONNECTION] },
    { provide: PG_POOL, useFactory: (c: Connection) => c.pool, inject: [CONNECTION] },
  ],
  exports: [DB, PG_POOL],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}
  async onApplicationShutdown() {
    await this.pool.end();
  }
}

export type { Db };
