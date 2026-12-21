-- The emergency halt records its stops under the code `emergency_halt` since
-- 2026-12-21, so the herding console can say it in the reader's language.
-- Moves it stopped before then carry the English default; store the code
-- instead. A reason somebody typed is left as it is. Rerunning changes nothing.
UPDATE herd_moves
SET abort_reason = 'emergency_halt'
WHERE abort_reason = 'Emergency fleet halt triggered by farmer.';
