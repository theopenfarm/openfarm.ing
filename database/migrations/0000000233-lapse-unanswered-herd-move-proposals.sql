-- A proposed move lapses 20 hours after it was made, since 2026-12-22, so an
-- unanswered one no longer holds back every newer move for its mob. Proposals
-- made before that have no window; give each the one it would have had.
-- Rerunning changes nothing.
UPDATE herd_moves
SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', COALESCE(created_at, 'now'), '+20 hours')
WHERE status = 'planned' AND expires_at IS NULL;
