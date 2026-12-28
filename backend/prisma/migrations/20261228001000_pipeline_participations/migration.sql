-- Additive preparation only. No lead, movement or saved report is rewritten.
CREATE TABLE pipeline_period_state (id INTEGER PRIMARY KEY CHECK (id = 1), ready BOOLEAN NOT NULL DEFAULT false);
INSERT INTO pipeline_period_state(id) VALUES (1);
CREATE TABLE pipeline_participations (
 "leadId" TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE ON UPDATE CASCADE,
 month VARCHAR(7) NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 stage "CommercialStage", "stageEnteredAt" TIMESTAMPTZ(3),
 "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT pipeline_participations_pkey PRIMARY KEY ("leadId", month)
);
CREATE INDEX "pipeline_participations_month_stage_leadId_idx" ON pipeline_participations(month, stage, "leadId");

-- Reconstruct only a provable stage. Before tracking began, return NULL rather than
-- claiming that today's stage was the stage at an old month's close.
CREATE FUNCTION pipeline_seed_participation(lead_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE l leads%ROWTYPE; period_month TEXT; cutoff TIMESTAMPTZ; stage_value "CommercialStage"; entered TIMESTAMPTZ;
BEGIN
 SELECT * INTO l FROM leads WHERE id = lead_id;
 IF NOT FOUND OR l."portfolioClass" <> 'ACTIVE' THEN RETURN; END IF;
 -- An activation may already establish a different period. Never invent an
 -- original participation for a lead that already has a verified membership.
 IF EXISTS (SELECT 1 FROM pipeline_participations WHERE "leadId" = l.id) THEN RETURN; END IF;
 period_month := CASE WHEN l."intakeMode" = 'HISTORICAL' THEN to_char(l."originDate", 'YYYY-MM')
                     ELSE to_char((l."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM') END;
 IF period_month IS NULL THEN RETURN; END IF;
 cutoff := (to_date(period_month || '-01', 'YYYY-MM-DD') + INTERVAL '1 month') AT TIME ZONE 'America/Argentina/Buenos_Aires';
 IF l."commercialStartedAt" < cutoff THEN
   SELECT "to", "effectiveAt" INTO stage_value, entered FROM commercial_movements
    WHERE "leadId" = l.id AND "effectiveAt" < cutoff ORDER BY "effectiveAt" DESC, "leadVersion" DESC LIMIT 1;
   IF NOT FOUND THEN
     SELECT "from" INTO stage_value FROM commercial_movements
      WHERE "leadId" = l.id ORDER BY "effectiveAt", "leadVersion" LIMIT 1;
     IF NOT FOUND THEN stage_value := l."commercialStage"; END IF;
     entered := l."commercialStartedAt";
   END IF;
 END IF;
 INSERT INTO pipeline_participations("leadId", month, stage, "stageEnteredAt")
 VALUES (l.id, period_month, stage_value, entered) ON CONFLICT DO NOTHING;
END; $$;

-- Cover all existing intake channels, including old application versions during
-- the preparation release. This runs in the same transaction as the lead write.
CREATE FUNCTION track_pipeline_participation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_month TEXT := to_char(clock_timestamp() AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM');
BEGIN
 IF TG_OP = 'INSERT' THEN
   PERFORM pipeline_seed_participation(NEW.id);
 ELSIF NEW."portfolioClass" = 'ACTIVE' AND OLD."portfolioClass" <> 'ACTIVE' THEN
   INSERT INTO pipeline_participations("leadId", month, stage, "stageEnteredAt")
    VALUES (NEW.id, current_month, NEW."commercialStage", COALESCE((SELECT "effectiveAt" FROM commercial_movements WHERE "leadId" = NEW.id ORDER BY "effectiveAt" DESC, "leadVersion" DESC LIMIT 1), NEW."commercialStartedAt")) ON CONFLICT DO NOTHING;
 END IF;
 IF TG_OP = 'UPDATE' AND NEW."commercialStage" IS DISTINCT FROM OLD."commercialStage" THEN
   UPDATE pipeline_participations SET stage = NEW."commercialStage", "stageEnteredAt" = clock_timestamp()
    WHERE "leadId" = NEW.id AND month = current_month;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER track_pipeline_participation AFTER INSERT OR UPDATE OF "commercialStage", "portfolioClass" ON leads
 FOR EACH ROW EXECUTE FUNCTION track_pipeline_participation();
