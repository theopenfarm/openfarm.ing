-- An incident purged under the retention policy used to keep the notes, labels
-- and case references in its response log. Only who did what and when stays,
-- as the purge writes it now. Rerunning changes nothing.
UPDATE security_incidents
SET response_log = CASE
  WHEN json_valid(response_log) THEN (
    SELECT json_group_array(json(entry)) FROM (
      SELECT json_object('at', json_extract(value, '$.at'), 'actor', json_extract(value, '$.actor'), 'action', json_extract(value, '$.action')) AS entry
      FROM json_each(security_incidents.response_log)
      WHERE type = 'object'
      ORDER BY key
    )
  )
  ELSE '[]'
END
WHERE purged_at IS NOT NULL AND response_log IS NOT NULL;

UPDATE security_incidents
SET feedback_label = ''
WHERE purged_at IS NOT NULL
  AND feedback_label NOT IN ('wildlife', 'livestock', 'weather', 'known_person', 'sensor_fault', 'other');
