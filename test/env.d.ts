type BotEnv = import("../src/env").Env;
type TestMigrations = import("cloudflare:test").D1Migration[];

declare namespace Cloudflare {
  interface Env extends BotEnv {
    TEST_MIGRATIONS: TestMigrations;
  }
}
