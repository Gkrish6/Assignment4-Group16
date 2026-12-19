USE f1_racing;

CREATE VIEW ManufacturingCostAnalysis AS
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

SELECT * From ManufacturingCostAnalysis;
    
CREATE VIEW CarPerformance AS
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
SELECT * From CarPerformance;