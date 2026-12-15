// SPDX-License-Identifier: GPL-3.0-or-later
pragma solidity ^0.8.28;

/// @title DateLib
/// @notice Wandelt einen Unix-Zeitstempel (UTC) in ein Datum im Format JJJJMMTT um,
///         passend zur Datumsdarstellung im KYC-Circuit.
/// @dev Algorithmus „civil_from_days“ nach H. Hinnant (Gregorianischer Kalender, proleptisch).
///      Für Zeitstempel ab 1970-01-01 sind alle Zwischenwerte nicht negativ, daher genügen
///      vorzeichenlose Ganzzahlen.
library DateLib {
    function toYYYYMMDD(uint256 timestamp) internal pure returns (uint256) {
        uint256 z = timestamp / 1 days + 719468;           // Tage seit 0000-03-01
        uint256 era = z / 146097;                          // 400-Jahres-Zyklen
        uint256 doe = z - era * 146097;                    // Tag im Zyklus      [0, 146096]
        uint256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; // Jahr im Zyklus [0, 399]
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // Tag im Jahr ab 1. März [0, 365]
        uint256 mp = (5 * doy + 2) / 153;                  // Monat ab März      [0, 11]
        uint256 d = doy - (153 * mp + 2) / 5 + 1;          //                    [1, 31]
        uint256 m = mp < 10 ? mp + 3 : mp - 9;             //                    [1, 12]
        uint256 y = yoe + era * 400 + (m <= 2 ? 1 : 0);
        return y * 10000 + m * 100 + d;
    }
}
