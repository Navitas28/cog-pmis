/** Name of the local test database: pmis_test, or TEST_DATABASE_NAME when set (it must start with pmis_test). */
export function testDatabaseName(env: NodeJS.ProcessEnv = process.env) {
  const name = env.TEST_DATABASE_NAME || "pmis_test";
  if (!/^pmis_test\w*$/.test(name)) throw new Error(`Refusing to use test database ${name}: the name must start with pmis_test`);
  return name;
}
