// SPDX-License-Identifier: GPL-3.0-or-later
pragma solidity ^0.8.28;

import {DateLib} from "./DateLib.sol";

interface IGroth16Verifier {
    function verifyProof(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[7] calldata pubSignals
    ) external view returns (bool);
}

/// @title KYCGate
/// @notice Nimmt einen Zero-Knowledge-Nachweis entgegen (volljährig, Wohnsitz in der EU,
///         gültiges Credential eines bekannten Issuers) und markiert die einreichende Adresse
///         als verifiziert. Personenbezogene Daten gelangen nicht auf die Blockchain.
/// @dev Alle öffentlichen Signale außer Nullifier und Datum legt der Contract selbst fest.
///      Reihenfolge wie im Circuit:
///      [nullifier, issuerAx, issuerAy, currentDate, minAgeYears, scope, boundAddress]
contract KYCGate {
    /// Ordnung des Skalarfelds von BN254; alle öffentlichen Signale müssen kleiner sein.
    uint256 internal constant SNARK_SCALAR_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    IGroth16Verifier public immutable verifier;
    uint256 public immutable issuerAx;
    uint256 public immutable issuerAy;
    uint256 public immutable minAgeYears;
    /// Anwendungskennung für den Nullifier: an Chain und Contract-Adresse gebunden,
    /// damit Nullifier verschiedener Anwendungen nicht verknüpfbar sind.
    uint256 public immutable scope;

    /// Nullifier → Adresse, die ihn zuerst verwendet hat (Sybil-Schutz: ein Credential, eine Adresse).
    mapping(uint256 => address) public nullifierOwner;
    /// Adresse → Datum (JJJJMMTT) der letzten erfolgreichen Prüfung; 0 = nie verifiziert.
    mapping(address => uint256) public verifiedOn;

    event KycVerified(address indexed account, uint256 indexed nullifier, uint256 currentDate);

    error InvalidDate(uint256 provided, uint256 today);
    error NullifierAlreadyUsed(uint256 nullifier, address owner);
    error InvalidProof();

    constructor(IGroth16Verifier verifier_, uint256 issuerAx_, uint256 issuerAy_, uint8 minAgeYears_) {
        verifier = verifier_;
        issuerAx = issuerAx_;
        issuerAy = issuerAy_;
        minAgeYears = minAgeYears_;
        scope = uint256(keccak256(abi.encode(block.chainid, address(this)))) % SNARK_SCALAR_FIELD;
    }

    /// @param currentDate Datum (JJJJMMTT), mit dem der Beweis erzeugt wurde. Akzeptiert werden
    ///        heute und gestern (UTC), damit ein kurz vor Mitternacht erzeugter Beweis gültig bleibt.
    function verify(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256 nullifier,
        uint256 currentDate
    ) external {
        uint256 today = DateLib.toYYYYMMDD(block.timestamp);
        if (currentDate != today && currentDate != DateLib.toYYYYMMDD(block.timestamp - 1 days)) {
            revert InvalidDate(currentDate, today);
        }

        address owner = nullifierOwner[nullifier];
        if (owner != address(0) && owner != msg.sender) {
            revert NullifierAlreadyUsed(nullifier, owner);
        }

        uint256[7] memory pub = [
            nullifier,
            issuerAx,
            issuerAy,
            currentDate,
            minAgeYears,
            scope,
            uint256(uint160(msg.sender)) // Adressbindung: Schutz gegen Front-Running
        ];
        if (!verifier.verifyProof(pA, pB, pC, pub)) revert InvalidProof();

        nullifierOwner[nullifier] = msg.sender;
        verifiedOn[msg.sender] = currentDate;
        emit KycVerified(msg.sender, nullifier, currentDate);
    }

    function isVerified(address account) external view returns (bool) {
        return verifiedOn[account] != 0;
    }
}
