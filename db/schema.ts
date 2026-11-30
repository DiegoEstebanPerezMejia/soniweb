import { bigint, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const sesiones = pgTable('sesion_pos', {
  clave: text().primaryKey(),
  idUsuario: bigint('id_usuario', { mode: 'bigint' }).notNull(),
  vence: timestamp({ withTimezone: true }).notNull(),
}, tabla => [index('sesion_pos_vence').on(tabla.vence)]);
