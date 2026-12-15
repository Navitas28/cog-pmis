/**
 * Says whether the API's database is the local Docker one, for `make tester-setup`: exits 0 and prints "local" when
 * it is, exits 3 and prints the host when it is not. Reads the same settings as the API (repo-root .env, else local)
 * and never connects.
 */
import { databaseLabel, isLocalDatabase } from "./client";

if (isLocalDatabase()) {
  console.log("local");
} else {
  console.log(databaseLabel());
  process.exitCode = 3;
}
