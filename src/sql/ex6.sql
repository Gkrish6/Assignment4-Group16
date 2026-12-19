USE f1_racing;

-- ============================================================
-- Modification 1: multi-row UPDATE with EXISTS subquery
-- Disqualify drivers who received a Disqualification penalty
-- ============================================================
SELECT ResultID, RaceID, DriverID, PointsAwarded, Status
FROM Race_Result;                            -- BEFORE

UPDATE Race_Result rr
SET rr.Status = 'Disqualified',
    rr.PointsAwarded = 0
WHERE EXISTS (SELECT 1 FROM Penalty p
              WHERE p.RaceID = rr.RaceID
                AND p.DriverID = rr.DriverID
                AND p.PenaltyType = 'Disqualification');

SELECT ResultID, RaceID, DriverID, PointsAwarded, Status
FROM Race_Result;                            -- AFTER

-- ============================================================
-- Modification 2: INSERT ... SELECT with subquery
-- 5-second time penalty for every driver in a collision who
-- has not already been penalised in that race
-- ============================================================
SELECT * FROM Penalty;                       -- BEFORE

INSERT INTO Penalty
    (PenaltyID, RaceID, DriverID, PenaltyType, TimePenalty, PositionPenalty, LapsIssued, Reason)
SELECT (SELECT COALESCE(MAX(PenaltyID), 0) FROM Penalty)
           + ROW_NUMBER() OVER (ORDER BY i.IncidentID),
       i.RaceID, i.DriverID, 'Time Penalty', 5, 0, NULL,
       CONCAT('Involved in a ', LOWER(i.IncidentType))
FROM Incident i
WHERE i.IncidentType = 'Collision'
  AND NOT EXISTS (SELECT 1 FROM Penalty p
                  WHERE p.RaceID = i.RaceID AND p.DriverID = i.DriverID);

SELECT * FROM Penalty;                       -- AFTER

-- ============================================================
-- Modification 3: selective range DELETE
-- Remove minor spins (no positions lost) from races in 2023
-- ============================================================
SELECT * FROM Incident;                      -- BEFORE

DELETE FROM Incident
WHERE IncidentType = 'Spin'
  AND PositionLost = 0
  AND RaceID IN (SELECT RaceID FROM Race
                 WHERE RaceDate BETWEEN '2023-01-01' AND '2023-12-31');

SELECT * FROM Incident;                      -- AFTER