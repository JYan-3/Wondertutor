-- Commission rule change: tutors follow the base rate unless an admin set their own rate.
-- Clear rates the system copied in (on verification or when the base changed); keep admin-set ones.
UPDATE `TutorProfile` t
SET t.`commissionRate` = NULL
WHERE t.`commissionRate` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `TutorRateChange` r
    WHERE r.`tutorId` = t.`id` AND r.`kind` = 'COMMISSION' AND r.`adminId` IS NOT NULL
  );
