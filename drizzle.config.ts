import { defineConfig } from "drizzle-kit";

// Drizzle is schema-mirror only for now. DATABASE_URL (Supabase pooler) is
// not in the env registry yet, so no introspection/migration is run and
// the production database stays untouched. See src/lib/db/schema.ts.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema.ts",
  out: "./database/drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
  verbose: true,
});
