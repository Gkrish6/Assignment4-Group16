
USE f1_racing;

-- Query 1: Driver Championship Standings
-- Calculates the total points earned by each driver.
SELECT
    Driver.DriverID,
    Driver.FirstName,
    Driver.LastName,
    SUM(Race_Result.PointsAwarded) AS TotalPoints
FROM Driver
JOIN Race_Result
    ON Driver.DriverID = Race_Result.DriverID
GROUP BY Driver.DriverID, Driver.FirstName, Driver.LastName
ORDER BY TotalPoints DESC
LIMIT 20;

-- Query 2: Constructor Championship Standings
-- Calculates the total points earned by each team.
SELECT
    Team.TeamID,
    Team.TeamName,
    SUM(Race_Result.PointsAwarded) AS TotalPoints
FROM Team
JOIN Driver
    ON Team.TeamID = Driver.TeamID
JOIN Race_Result
    ON Driver.DriverID = Race_Result.DriverID
GROUP BY Team.TeamID, Team.TeamName
ORDER BY TotalPoints DESC
LIMIT 20;


-- Query 3: Average Pit Stop Duration
-- Finds the average pit stop duration for each driver.
SELECT
    Driver.DriverID,
    Driver.FirstName,
    Driver.LastName,
    AVG(Pit_Stop.PitStopDuration) AS AveragePitStopDuration
FROM Driver
JOIN Pit_Stop
    ON Driver.DriverID = Pit_Stop.DriverID
GROUP BY Driver.DriverID, Driver.FirstName, Driver.LastName
ORDER BY AveragePitStopDuration ASC
LIMIT 20;


-- Query 4: Driver Penalty Analysis
-- Counts how many penalties each driver received.
SELECT
    Driver.FirstName,
    Driver.LastName,
    Penalty.PenaltyType,
    COUNT(Penalty.PenaltyID) AS TotalPenalties
FROM Driver
JOIN Penalty
    ON Driver.DriverID = Penalty.DriverID
GROUP BY Driver.DriverID, Driver.FirstName,
         Driver.LastName, Penalty.PenaltyType
ORDER BY TotalPenalties DESC
LIMIT 20;


-- Query 5: Race Incident Report
-- Displays incidents, the race where they occurred,
-- and the driver involved.
SELECT
    Race.RaceName,
    Driver.FirstName,
    Driver.LastName,
    Incident.IncidentType,
    Incident.Description,
    Incident.PositionLost
FROM Incident
JOIN Race
    ON Incident.RaceID = Race.RaceID
JOIN Driver
    ON Incident.DriverID = Driver.DriverID
ORDER BY Incident.PositionLost DESC
LIMIT 10;


-- Query 6: Manufacturing Technique Cost Analysis
-- Calculates the total manufacturing cost associated
-- with each manufacturing technique.
SELECT
    Manufacturing_Technique.TechniqueName,
    COUNT(Car_Part.PartID) AS PartsProduced,
    SUM(Car_Part.MaterialCost + Car_Part.LabourCost)
        AS TotalManufacturingCost
FROM Manufacturing_Technique
JOIN Car_Part
    ON Manufacturing_Technique.ManufacturingTechniqueID =
       Car_Part.ManufacturingTechniqueID
GROUP BY Manufacturing_Technique.ManufacturingTechniqueID,
         Manufacturing_Technique.TechniqueName
ORDER BY TotalManufacturingCost DESC
LIMIT 20;


-- Query 7: Cars With Below-Average Drag Coefficient
-- Finds cars with a drag coefficient below the overall average.
SELECT
    Car.CarID,
    Car.ChassisNumber,
    Measured_Performance.DragCoefficient
FROM Car
JOIN Measured_Performance
    ON Car.CarID = Measured_Performance.CarID
WHERE Measured_Performance.DragCoefficient <
    (SELECT AVG(DragCoefficient)
     FROM Measured_Performance
     WHERE DragCoefficient IS NOT NULL)
ORDER BY Measured_Performance.DragCoefficient ASC
LIMIT 20;