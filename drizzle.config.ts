import { defineConfig } from 'drizzle-kit';

// Indica a Drizzle dónde está el esquema PostgreSQL y dónde escribir las migraciones.
export default defineConfig({
  dialect: 'postgresql',
  schema: './db/schema.ts',
  out: 'netlify/database/migrations'
});
