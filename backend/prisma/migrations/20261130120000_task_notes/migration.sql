CREATE TABLE "task_notes" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "task_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "task_notes_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "commercial_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "task_notes_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "task_notes_taskId_createdAt_id_idx" ON "task_notes"("taskId", "createdAt", "id");
