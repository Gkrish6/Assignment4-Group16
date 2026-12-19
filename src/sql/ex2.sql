CREATE DATABASE IF NOT EXISTS f1_racing;
USE f1_racing;

-- Drop children first, then parents
DROP TABLE IF EXISTS Drives_In_Race;
DROP TABLE IF EXISTS Car_Part;
DROP TABLE IF EXISTS Manufacturing_Technique;
DROP TABLE IF EXISTS Measured_Performance;
DROP TABLE IF EXISTS Pit_Stop;
DROP TABLE IF EXISTS Penalty;
DROP TABLE IF EXISTS Incident;
DROP TABLE IF EXISTS Race_Result;
DROP TABLE IF EXISTS Race;
DROP TABLE IF EXISTS Circuit;
DROP TABLE IF EXISTS Car;
DROP TABLE IF EXISTS Driver;
DROP TABLE IF EXISTS Team;

CREATE TABLE Team (
    TeamID          INTEGER       NOT NULL,
    TeamName        VARCHAR(100)  NOT NULL,
    CountryOfOrigin VARCHAR(60)   NOT NULL,
    EngineSupplier  VARCHAR(100),
    CONSTRAINT pk_team PRIMARY KEY (TeamID),
    CONSTRAINT uq_team_name UNIQUE (TeamName)
);

CREATE TABLE Driver (
    DriverID    INTEGER      NOT NULL,
    FirstName   VARCHAR(50)  NOT NULL,
    LastName    VARCHAR(50)  NOT NULL,
    Nationality VARCHAR(60),
    DateOfBirth DATE,
    TeamID      INTEGER      NOT NULL,
    CONSTRAINT pk_driver PRIMARY KEY (DriverID),
    CONSTRAINT fk_driver_team FOREIGN KEY (TeamID)
        REFERENCES Team (TeamID) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE Car (
    CarID                 INTEGER       NOT NULL,
    TeamID                INTEGER       NOT NULL,
    DriverID              INTEGER,
    SeasonID              INTEGER       NOT NULL,
    ChassisNumber         VARCHAR(30)   NOT NULL,
    Chassis               VARCHAR(60),
    PowerUnitManufacturer VARCHAR(60),
    GearboxManufacturer   VARCHAR(60),
    Cost                  DECIMAL(12,2),
    CONSTRAINT pk_car PRIMARY KEY (CarID),
    CONSTRAINT uq_car_chassisnumber UNIQUE (ChassisNumber),
    CONSTRAINT fk_car_team FOREIGN KEY (TeamID)
        REFERENCES Team (TeamID) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_car_driver FOREIGN KEY (DriverID)
        REFERENCES Driver (DriverID) ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE Circuit (
    CircuitID       INTEGER       NOT NULL,
    CircuitName     VARCHAR(100)  NOT NULL,
    Country         VARCHAR(60)   NOT NULL,
    Location        VARCHAR(100),
    CircuitLength   DECIMAL(6,3)  NOT NULL,
    NumberOfCorners INTEGER,
    CONSTRAINT pk_circuit PRIMARY KEY (CircuitID),
    CONSTRAINT ck_circuit_length CHECK (CircuitLength > 0)
);

CREATE TABLE Race (
    RaceID       INTEGER       NOT NULL,
    CircuitID    INTEGER       NOT NULL,
    RaceName     VARCHAR(100)  NOT NULL,
    `Round`      INTEGER       NOT NULL,
    RaceDate     DATE          NOT NULL,
    RaceDistance DECIMAL(7,3),
    NumberOfLaps INTEGER,
    CONSTRAINT pk_race PRIMARY KEY (RaceID),
    CONSTRAINT fk_race_circuit FOREIGN KEY (CircuitID)
        REFERENCES Circuit (CircuitID) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE Race_Result (
    ResultID          INTEGER       NOT NULL,
    RaceID            INTEGER       NOT NULL,
    DriverID          INTEGER       NOT NULL,
    StartingGrid      INTEGER,
    FinishingPosition INTEGER,
    PointsAwarded     DECIMAL(4,1)  DEFAULT 0,
    TotalRaceTime     TIME(3),
    LapsCompleted     INTEGER,
    Status            VARCHAR(50),
    CONSTRAINT pk_race_result PRIMARY KEY (ResultID),
    CONSTRAINT uq_result_race_driver UNIQUE (RaceID, DriverID),
    CONSTRAINT fk_result_race FOREIGN KEY (RaceID)
        REFERENCES Race (RaceID) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_result_driver FOREIGN KEY (DriverID)
        REFERENCES Driver (DriverID) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE Incident (
    IncidentID   INTEGER       NOT NULL,
    RaceID       INTEGER       NOT NULL,
    DriverID     INTEGER       NOT NULL,
    CarID        INTEGER       NOT NULL,
    IncidentType VARCHAR(60),
    Description  VARCHAR(500),
    PositionLost INTEGER       DEFAULT 0,
    CONSTRAINT pk_incident PRIMARY KEY (IncidentID),
    CONSTRAINT fk_incident_race FOREIGN KEY (RaceID)
        REFERENCES Race (RaceID) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_incident_driver FOREIGN KEY (DriverID)
        REFERENCES Driver (DriverID) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_incident_car FOREIGN KEY (CarID)
        REFERENCES Car (CarID) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE Penalty (
    PenaltyID       INTEGER      NOT NULL,
    RaceID          INTEGER      NOT NULL,
    DriverID        INTEGER      NOT NULL,
    PenaltyType     VARCHAR(60)  NOT NULL,
    TimePenalty     INTEGER      DEFAULT 0,
    PositionPenalty INTEGER      DEFAULT 0,
    LapsIssued      INTEGER,
    Reason          VARCHAR(500),
    CONSTRAINT pk_penalty PRIMARY KEY (PenaltyID),
    CONSTRAINT fk_penalty_race FOREIGN KEY (RaceID)
        REFERENCES Race (RaceID) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_penalty_driver FOREIGN KEY (DriverID)
        REFERENCES Driver (DriverID) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE Pit_Stop (
    PitStopID       INTEGER       NOT NULL,
    RaceID          INTEGER       NOT NULL,
    DriverID        INTEGER       NOT NULL,
    PitStopTime     DECIMAL(6,3),
    PitStopDuration DECIMAL(6,3),
    StopTime        TIME,
    LapNumber       INTEGER       NOT NULL,
    CONSTRAINT pk_pit_stop PRIMARY KEY (PitStopID),
    CONSTRAINT fk_pit_race FOREIGN KEY (RaceID)
        REFERENCES Race (RaceID) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_pit_driver FOREIGN KEY (DriverID)
        REFERENCES Driver (DriverID) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE Measured_Performance (
    PerformanceID    INTEGER       NOT NULL,
    CarID            INTEGER       NOT NULL,
    CompressionRatio DECIMAL(5,2),
    DragCoefficient  DECIMAL(5,3),
    CarMass          DECIMAL(7,2),
    CONSTRAINT pk_measured_performance PRIMARY KEY (PerformanceID),
    CONSTRAINT fk_perf_car FOREIGN KEY (CarID)
        REFERENCES Car (CarID) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE TABLE Manufacturing_Technique (
    ManufacturingTechniqueID INTEGER       NOT NULL,
    TechniqueName            VARCHAR(100)  NOT NULL,
    Description              VARCHAR(500),
    Material                 VARCHAR(100),
    ComponentType            VARCHAR(100),
    ManufacturingTime        DECIMAL(8,2),
    CONSTRAINT pk_manufacturing_technique PRIMARY KEY (ManufacturingTechniqueID)
);

CREATE TABLE Car_Part (
    PartID                   INTEGER       NOT NULL,
    ManufacturingTechniqueID INTEGER       NOT NULL,
    CarID                    INTEGER       NOT NULL,
    MaterialCost             DECIMAL(10,2),
    LabourCost               DECIMAL(10,2),
    ComponentType            VARCHAR(100),
    ComponentName            VARCHAR(100),
    Mass                     DECIMAL(7,3),
    CONSTRAINT pk_car_part PRIMARY KEY (PartID),
    CONSTRAINT fk_part_technique FOREIGN KEY (ManufacturingTechniqueID)
        REFERENCES Manufacturing_Technique (ManufacturingTechniqueID)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_part_car FOREIGN KEY (CarID)
        REFERENCES Car (CarID) ON UPDATE CASCADE ON DELETE CASCADE
);

-- M:N "Drives in Race" (ternary: Race, Driver, Car)
CREATE TABLE Drives_In_Race (
    RaceID   INTEGER NOT NULL,
    DriverID INTEGER NOT NULL,
    CarID    INTEGER NOT NULL,
    CONSTRAINT pk_drives_in_race PRIMARY KEY (RaceID, DriverID),
    CONSTRAINT uq_drives_race_car UNIQUE (RaceID, CarID),
    CONSTRAINT fk_dir_race FOREIGN KEY (RaceID)
        REFERENCES Race (RaceID) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_dir_driver FOREIGN KEY (DriverID)
        REFERENCES Driver (DriverID) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_dir_car FOREIGN KEY (CarID)
        REFERENCES Car (CarID) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX idx_driver_lastname ON Driver (LastName);
CREATE INDEX idx_race_date ON Race (RaceDate);