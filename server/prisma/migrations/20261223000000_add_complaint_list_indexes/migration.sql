-- Speeds up "My complaints" and status-filtered queues, both sorted by newest first
CREATE INDEX IF NOT EXISTS "complaints_citizenId_createdAt_idx" ON "complaints"("citizenId", "createdAt");
CREATE INDEX IF NOT EXISTS "complaints_status_createdAt_idx" ON "complaints"("status", "createdAt");
