USE f1_racing;

-- Run after the generated data is loaded; every inserted value comes from existing rows.
-- The three inserts build next season's calendar from the latest season in Race.
SET @lastRace   := (SELECT COALESCE(MAX(RaceID), 0) FROM Race);
SET @lastSeason := (SELECT MAX(YEAR(RaceDate)) FROM Race);

SELECT CircuitID, RaceName, `Round`, RaceDate, RaceDistance, NumberOfLaps
INTO @circuit, @name, @round, @date, @distance, @laps
FROM Race
WHERE YEAR(RaceDate) = @lastSeason
ORDER BY RaceDate
LIMIT 1;

-- INSERT 1: VALUES (first race of the latest season, one year later)
INSERT INTO Race (RaceID, CircuitID, RaceName, `Round`, RaceDate, RaceDistance, NumberOfLaps)
VALUES (@lastRace + 1, @circuit, @name, @round, DATE_ADD(@date, INTERVAL 1 YEAR), @distance, @laps);

SELECT * FROM Race;

-- INSERT 2: INSERT ... SELECT with a join (races at the 3 longest circuits, distance = laps x length)
INSERT INTO Race (RaceID, CircuitID, RaceName, `Round`, RaceDate, RaceDistance, NumberOfLaps)
SELECT mx.MaxID + ROW_NUMBER() OVER (ORDER BY c.CircuitLength DESC),
       r.CircuitID,
       r.RaceName,
       r.`Round`,
       DATE_ADD(r.RaceDate, INTERVAL 1 YEAR),
       ROUND(r.NumberOfLaps * c.CircuitLength, 3),
       r.NumberOfLaps
FROM Race r
JOIN Circuit c ON c.CircuitID = r.CircuitID
CROSS JOIN (SELECT MAX(RaceID) AS MaxID FROM Race) AS mx
WHERE YEAR(r.RaceDate) = @lastSeason
  AND r.RaceDate <> @date
ORDER BY c.CircuitLength DESC
LIMIT 3;

SELECT * FROM Race;

-- INSERT 3: copy the rest of the latest season, skipping races already added
INSERT INTO Race (RaceID, CircuitID, RaceName, `Round`, RaceDate, RaceDistance, NumberOfLaps)
SELECT mx.MaxID + ROW_NUMBER() OVER (ORDER BY r.RaceDate),
       r.CircuitID,
       r.RaceName,
       r.`Round`,
       DATE_ADD(r.RaceDate, INTERVAL 1 YEAR),
       r.RaceDistance,
       r.NumberOfLaps
FROM Race r
CROSS JOIN (SELECT MAX(RaceID) AS MaxID FROM Race) AS mx
WHERE YEAR(r.RaceDate) = @lastSeason
  AND NOT EXISTS (
        SELECT 1 FROM Race x
        WHERE x.CircuitID = r.CircuitID
          AND x.RaceDate = DATE_ADD(r.RaceDate, INTERVAL 1 YEAR)
  );

SELECT * FROM Race;
