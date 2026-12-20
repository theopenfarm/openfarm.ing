-- The abort reasons the system writes itself are stored as codes since
-- 2026-12-20, so the dashboard can say them in the reader's language. Moves
-- stopped before that carry the English sentence instead; store the code
-- each sentence stands for. A reason somebody typed is left as it is.
-- Rerunning changes nothing.
UPDATE herd_moves
SET abort_reason = 'stopped_manually'
WHERE abort_reason = 'Stopped from the dashboard.';

UPDATE herd_moves
SET abort_reason = 'animals_missing'
WHERE abort_reason = 'Missing animals. Location reconciliation required.';
