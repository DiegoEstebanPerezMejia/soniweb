CREATE TABLE "sesion_pos" (
	"clave" text PRIMARY KEY,
	"id_usuario" bigint NOT NULL,
	"vence" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "sesion_pos_vence" ON "sesion_pos" ("vence");