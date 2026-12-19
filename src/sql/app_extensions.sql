USE f1_racing;

-- 1) Manufacturing-time deviation needs an "actual" time to compare with the
--    technique's standard time (Manufacturing_Technique.ManufacturingTime).
--    The course schema stores no actual time, so this column is added and filled
--    with a deterministic synthetic value: 0.88x - 1.63x of the standard time,
--    skewed so most parts land near target and a minority run over.
ALTER TABLE Car_Part ADD COLUMN ActualManufacturingTime DECIMAL(8,2) NULL;

UPDATE Car_Part cp
JOIN Manufacturing_Technique t ON t.ManufacturingTechniqueID = cp.ManufacturingTechniqueID
SET cp.ActualManufacturingTime = ROUND(
      t.ManufacturingTime
      * (0.88 + 0.75 * POW(((cp.PartID * 7919) MOD 97) / 97.0, 3)),
      2);

-- 2) Pinned records (drivers, teams, races), kept per username so they follow your login system later.
DROP TABLE IF EXISTS App_Pin;
CREATE TABLE App_Pin (
    Username VARCHAR(40) NOT NULL,
    Kind     VARCHAR(20) NOT NULL,   -- 'driver' | 'team' | 'race'
    RefID    INT         NOT NULL,
    PinnedAt TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (Username, Kind, RefID)
);

-- 3) Remembers which ex6 tools were run from the "Data tools" page.
DROP TABLE IF EXISTS App_Maintenance;
CREATE TABLE App_Maintenance (
    ID          INT       NOT NULL PRIMARY KEY,
    RanAt       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    RowsChanged INT
);
