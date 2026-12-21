-- Detections and treatment maps are scoped by holding now, so each row takes
-- the farm of the flight that produced it. A row whose flight is gone keeps
-- no farm and so belongs to no one, which is how the mission scope it
-- replaces treated it too. Rerunning changes nothing.
UPDATE detections
SET farm_id = (SELECT m.farm_id FROM missions m WHERE m.id = detections.mission_id)
WHERE farm_id IS NULL;

UPDATE treatment_maps
SET farm_id = (SELECT m.farm_id FROM missions m WHERE m.id = treatment_maps.mission_id)
WHERE farm_id IS NULL;
