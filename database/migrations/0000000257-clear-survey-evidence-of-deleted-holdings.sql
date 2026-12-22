-- The next migration ties a survey to its holding. Surveys whose holding is
-- gone should have gone with it, and no page can show them.
DELETE FROM survey_evidence_files WHERE evidence_id IN (SELECT id FROM survey_evidence WHERE farm_id NOT IN (SELECT id FROM farms));
DELETE FROM survey_evidence WHERE farm_id NOT IN (SELECT id FROM farms);
