-- The next migration requires the holding on every finding. Each one has a
-- flight and every flight a holding, so none is left without. Rerunning
-- changes nothing.
UPDATE detections
SET farm_id = (SELECT m.farm_id FROM missions m WHERE m.id = detections.mission_id)
WHERE farm_id IS NULL;
