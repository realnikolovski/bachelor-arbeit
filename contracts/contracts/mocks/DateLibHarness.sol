// SPDX-License-Identifier: GPL-3.0-or-later
pragma solidity ^0.8.28;

import {DateLib} from "../DateLib.sol";

/// Nur für Tests: macht die interne Bibliotheksfunktion aufrufbar.
contract DateLibHarness {
    function toYYYYMMDD(uint256 timestamp) external pure returns (uint256) {
        return DateLib.toYYYYMMDD(timestamp);
    }
}
