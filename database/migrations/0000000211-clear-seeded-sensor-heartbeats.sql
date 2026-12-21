-- Until the edge dock heartbeat endpoint, nothing recorded a sensor heartbeat:
-- every stored last_heartbeat_at is the time the starter sensors were seeded,
-- and the watchdog flagged those sensors offline 15 minutes later. Clear the
-- seed times, so these sensors show as awaiting their first heartbeat, and put
-- the ones the watchdog flagged back to their seeded status.
UPDATE security_sensors SET status = 'online' WHERE status = 'offline' AND last_heartbeat_at IS NOT NULL;
UPDATE security_sensors SET last_heartbeat_at = NULL WHERE last_heartbeat_at IS NOT NULL;
