-- qb:generated
-- Add stockmanship scorecard, Brace fleet mode, and battery/relief telemetry columns to herd_moves
ALTER TABLE "herd_moves" ADD COLUMN "fleet_mode" TEXT default 'single';
ALTER TABLE "herd_moves" ADD COLUMN "stockmanship_score" INTEGER default 0;
ALTER TABLE "herd_moves" ADD COLUMN "score_breakdown" TEXT default '{}';
ALTER TABLE "herd_moves" ADD COLUMN "battery_end_pct" INTEGER default 100;
ALTER TABLE "herd_moves" ADD COLUMN "relief_swaps" INTEGER default 0;
