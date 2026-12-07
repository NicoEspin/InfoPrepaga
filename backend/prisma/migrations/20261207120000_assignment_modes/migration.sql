ALTER TABLE "assignment_state" ADD COLUMN "ignoreWorkload" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "assignment_settings_audit" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "previousValue" BOOLEAN NOT NULL,
    "newValue" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assignment_settings_audit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assignment_settings_audit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "assignment_settings_audit_createdAt_id_idx" ON "assignment_settings_audit"("createdAt", "id");
