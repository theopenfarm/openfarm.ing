---
description: "Software that commands aircraft, rovers and docks can hurt people. What the server checks before anything moves, and what it leaves to the hardware."
---

# Cyber-physical and hardware security

When software commands multi-kilogram aircraft, autonomous ground rovers,
outdoor charging docks, and tractor application prescriptions, security failures
are physical safety failures. This guide documents every cyber-physical defense
implemented across Open Farming's positioning, C2, dock, rover, agronomy,
airspace, and platform layers.

The checks in sections 1, 2, 3 and 5 judge telemetry that is reported to the
server, at pre-flight. They do not run on an aircraft, a rover or a dock:
signing the MAVLink link belongs to the autopilot, and cutting a drivetrain's
power to the safety relay.

## 1. GNSS, RTK and NTRIP integrity

Implemented in `app/Support/security/positioning.ts`:

| Control | Function | Threshold / Enforcement |
|---|---|---|
| **GNSS vs. IMU/optical-flow/baro spoofing gate** | `assessGnssIntegrity()` | Flags velocity divergence `> 2.5 m/s`, altitude divergence `> 4.0 m`, position jump `> 3.0 m`, or SDR C/N0 repeater anomalies -> switches to `inertial_optical_hold` |
| **Authenticated NTRIP anchor guard** | `validateNtripAnchor()` | Requires `ntrips://` / `https://` TLS verification (or signed local base link), rejects RTCM3 base ECEF drift `> 0.25 m`, caps baseline at `35 km`, and rejects corrections older than `10 s` |
| **Accuracy-aware margin inflation** | `computeAccuracyMargins()` | Automatically widens property-line setbacks, privacy masks, and human/livestock standoffs by `3 * hAcc` when RTK Fix drops to Float/3D; blocks dock precision landing if `hAcc` exceeds mechanical funnel capture radius (`0.65 m`) |

## 2. Command-and-Control (C2) and FTS watchdog

Implemented in `app/Support/security/c2-integrity.ts`:

- **Dual-Plane Geofence Lock (`verifyDualPlaneGeofence`):** Before arming, both the Pixhawk/Cube flight controller NVRAM polygon digest AND the companion computer polygon digest must match the holding's registered `PerimeterZone.zone_digest_sha256`.
- **Split-Plane C2 & Independent FTS Watchdog (`assessRfLinkHealth`):** Primary telemetry runs over dual-SIM WireGuard mTLS (`Teltonika RUTX11`) paired with an independent sub-GHz LoRaWAN hardware recall/kill link. Noise-floor spikes `>= 15 dB`, unexpected MAVLink GCS system IDs, or companion heartbeat loss `> 2000 ms` revoke offboard control and command immediate Return-to-Dock / safe landing.

## 3. Autonomous dock physical and BMS fire security

Implemented in `app/Support/security/dock-safety.ts`:

| Threat | Defense | Action on trip |
|---|---|---|
| Physical pry / SD-card theft | Reed switch + 3-axis shock sensor without active NFC/FIDO2 maintenance ticket | Lock launch, set `zeroizeLocalCredentials: true`, report the tampering |
| LiPo / LiFePO4 charging fire | Cell voltage delta `>= 180 mV`, `dT/dt >= 2.0 C/min`, temp `>= 55 C`, or cabinet VOC/H2 `>= 150 ppm` | Open high-current DC charging contactor, quarantine battery serial, escalate Tier 3 fire alert |
| Offline compute tampering | TPM 2.0 PCR + `dm-verity` measured boot + disabled USB/UART ports | Refuse launch when attestation fails |
| Human/animal near opening lid | External 60 GHz mmWave radar (`< 3.0 m`) + lid motor current-limit pinch detection | Hold lid actuation and prop arming |
| Winter icing or jammed lid | Ambient `<= 1 C` near dewpoint with heater fault, or lid current `>= 145%` baseline | Lock aerial launch and automatically fall back to `OFR-1` ground rover |

## 4. Precision-ag supply chain, tractor ISOBUS, and vision anti-tamper

Implemented in `app/Support/agronomy/prescriptions.ts` and exposed at
`POST /api/security/prescriptions/verify`:

- **Hard Regulatory Agronomic Safety Clamps (`validateAgronomicSafetyClamps`):** Non-bypassable validation before any prescription export or heavy-lift flight:
  - `Düngeverordnung` nitrogen: the season's total may not exceed the field's determined nitrogen requirement (`nitrogenRequirementKgHa`, sec. 3 and 4), which in a `Rotes Gebiet` must already carry the sec. 13a reduction. A nitrogen prescription without that requirement is refused. Any single pass is also clamped to `120 kg N/ha` as a safety limit. The `170 kg N/ha` limit of sec. 6 applies to organic fertiliser nitrogen and is checked by the nutrient balance, not here.
  - `Pflanzenschutzgesetz` & `PflSchAnwV`: waterway buffer strips (`>= 10 m` plant protection, or `>= 5 m` when a permanent green strip is recorded under `PflSchAnwV §4a`; `>= 4 m` nitrogen), plant-protection single-pass safety clamp (`<= 8.0 L/ha`), hard ban on sealed/non-agricultural surfaces (`PflSchG §12(2)`) and protected areas such as NSG, Nationalparke, FFH, and WSG Zone I/II (`PflSchAnwV §4`), and strict `PflSchG §18(2)-(3)` prohibition on aerial plant-protection spraying except on qualifying steep-vineyard or forestry-crown terrain with an unexpired derogation reference and `>= 48 h` advance notice.
  - Class C heavy-lift hopper mass cap (`<= 40 kg`).
- **Signed `ISOXML` (`TASKDATA.XML`) Prescriptions (`signIsoxmlPrescription` / `verifyIsoxmlPrescription`):** Detached Ed25519 signature + SHA-256 digest prevents dosage tampering between cloud export, USB transfer, and tractor terminal import.
- **Hardware Read-Only CAN/ISOBUS Diode (`validateCanTelemetryDiode`):** Passive machinery and RTK theft telemetry gateways must have CAN TX hardware-disabled and galvanically/opto-isolated (`allowClass3Write: false`) so cloud compromise can never inject steering, PTO, or boom frames onto a tractor bus.
- **Signed Edge AI Model Bundles (`verifyEdgeModelBundle`, a library function no endpoint calls yet):** Ed25519 + SHA-256 verification of ONNX, TensorRT, and Hailo weights and class labels prevents weight poisoning that could hide intruders or misclassify livestock.
- **Camera Blinding, Spray-Paint & Thermal-Foil Evasion Check (`assessVisionCalibrationHealth`, a library function no camera feed is connected to yet):** Flags frame Shannon entropy collapse (`< 0.18`), sensor saturation (`> 85%` IR/visible laser blinding), moving sub-ambient thermal silhouettes (Mylar foil evasion), and radiometric calibration drift (`> 3.5 C`).

## 5. `OFR-1` ground rover and Airspace DAA

Implemented in `app/Support/security/rover-safety.ts` and
`app/Support/security/airspace.ts`:

- **3D Air-Ground Deconfliction (`checkAirGroundDeconfliction`):** Maintains a dynamic `15 m` horizontal / `12 m` vertical exclusion cylinder around `OFR-1` during dual barn/yard responses so drones neither collide with the rover nor blind LiDAR optics with downwash dust.
- **Airspace Pre-Flight & Cooperative DAA (`evaluateAirspaceGate`):** Fails closed when DIPUL/NOTAM geo-zone caches exceed 60 minutes, blocks active TFR overlaps, immediately yields airspace to ADS-B/FLARM manned traffic within `3 km` / `< 300 m AGL` (rescue helicopters, gliders), verifies EASA Direct Remote ID broadcast while blocking any leaked 3-character private operator suffix (`AMC1 Art. 14(6)`), enforces verified green flashing anti-collision lights for night operations (`UAS.OPEN.060(2)(g)`), enforces 120 m AGL ceilings and 1500 m VLOS visibility floors, grounds aerial launches with rover fallback on severe wind-shear gust spikes (`|windShearGustDeltaMs| >= 8.0 m/s`), and auto-grounds + isolates dock AC surge relays when lightning strikes within `15 km`.
- **EUROCAE ED-269 Temporal Zones & Full EASA Operation, SORA OSO, Pilot Currency, RED/ADR & Occurrence Compliance:** `POST /api/security/uspace-check` parses ED-269 `applicability` (`startDateTime`/`endDateTime`) windows fail-closed; `POST /api/fleet/easa-operation-check` enforces `(EU) 2019/947` & `2019/945` Open/Specific/STS/SORA 2.5 categories, pilot competency & 5-year expiry, `LuftVO §21h` setbacks, and `LuftVG §37` 750,000 SDR liability cover; `POST /api/fleet/sora-oso-check` audits SORA OSO #01-#24 robustness & Step #9 FTS; `POST /api/fleet/pilot-currency` verifies 90-day recency, zero-tolerance alcohol (`LuftVO §4a`), and `ArbZG` rest; `POST /api/fleet/red-battery-check` audits EU RED `2014/53/EU` radio limits and ADR / `(EU) 2023/1542` lithium battery safety; `GET/POST /api/fleet/occurrences` tracks mandatory 72-hour `Reg. (EU) 376/2014` ECCAIRS 2 occurrence filings and automatically holds autonomous drone dispatch (`dispatch.ts`) until inspector evidence release.
- **Passive Rogue-Drone Classification (`classifyPassiveDroneSighting`, a library function no receiver is connected to yet):** Strictly passive legal detection of unauthorized third-party scout/poacher drones via Remote ID, RF spectrum, and rotor acoustics (zero illegal RF jamming).

## 6. Unified Cyber-Physical Pre-Flight API

`POST /api/security/preflight` (`CyberPhysicalPreflightAction`) evaluates all
seven telemetry gates together (GNSS/RTK, NTRIP anchor, dual-plane geofence,
RF/C2/FTS, dock BMS/tamper/TPM/radar/icing, airspace/NOTAM/ADS-B/wind-shear/lightning,
and `OFR-1` deconfliction) alongside holding-level EASA regulatory blocks
(active EASA occurrence aircraft groundings `launchHold`, expired Specific-category
SORA permits, and overdue 72-hour ECCAIRS 2 filings). It returns either `200 OK`
(`launchPermitted: true`) or `422 Unprocessable Entity` with explicit
`blockingReasons` and `fallbackToRover`.

A reading that is not reported never counts as clear. Each one the gates decide
on has to be in the request with the right type, or the launch is blocked and
`blockingReasons` names it (`"dock.batteryTempC"`). Send `null` for
`airspace.nearestMannedTrafficDistanceKm` and `airspace.nearestLightningKm` when
the receiver works and sees none; a close aircraft without an altitude counts as
a low one. Set `ntripInUse: false` when flying from a local RTK base without
NTRIP, and `roverOnSite: false` when no `OFR-1` rover is operating in the
mission zone. `airspace.operatorRegistrationId` is the drone's own operator
number, and a flight permit does not stand in for it.

Example fail-closed `422 Unprocessable Entity` response when lightning is
detected inside 15 km or a required dock reading is omitted:

```json
{
  "launchPermitted": false,
  "fallbackToRover": true,
  "blockingReasons": [
    "airspace.lightning_within_15km",
    "dock.batteryTempC"
  ],
  "gates": {
    "airspace": { "ok": false, "isolateDockAcSurge": true },
    "dock": { "ok": false, "missingFields": ["dock.batteryTempC"] }
  }
}
```

## 7. Application and platform security hardening

In addition to cyber-physical defenses, Open Farming hardens the web, API,
desktop, and mobile control plane:

- **Unified MFA enforcement:** Password and OAuth (`SocialCallbackAction`) sign-ins uniformly enforce TOTP 2FA challenges and passkey-only policies before issuing sessions.
- **Fail-closed CSRF and Fetch Metadata:** Production `isSameOriginRequest()` rejects cross-site `Sec-Fetch-Site`, refuses cookie-bearing state changes without a verified same-origin signal, and never trusts incoming `Host` headers.
- **Holding-scoped ownership and atomic transitions:** All dashboard, herding, native, and security endpoints enforce holding ownership (`ownedFarmIds`), capability/visit-gate invariants, and atomic SQL `WHERE status = ? RETURNING id` state transitions.
- **Desktop and native client confinement:** Local discovery (`app/Desktop/local-discovery.ts`) enforces loopback `Host`, rejects `Origin: null` and runs behind the launcher's session check, so only the app's own window gets an answer. Scanning project folders for `.env` sign-ins is off until somebody turns it on in Settings, and turning it off again forgets the sign-ins it found. The scan confines `scanRoots` and symlinks to `$HOME` and caps `.env` reads at 64 KiB. Remote farm URLs use HTTPS only. The native apps keep sign-in tokens in the platform's keychain, and signing out of a holding ends its session on the server.
- **Transport, storage, and disclosure:** SQLite runs with `PRAGMA secure_delete = ON`, private console routes send `Cache-Control: private, no-store`, CSP is enforced (`reportOnly: false` in `config/server.ts`) and reports violations to `/api/security/csp-report`, realtime defaults to `127.0.0.1` / `wss`, and responsible disclosure metadata is served at `/.well-known/security.txt`.

## 8. Cryptographic trust, zero-trust edge, envelope KMS, and non-repudiation

Backed by reusable primitives in `@stacksjs/security` and holding-scoped support modules under `app/Support/security/`:

- **Zero-trust edge onboarding & hardware attestation:** Single-use 15-minute `of_boot_...` bootstrap tokens (`POST /api/security/devices/enroll`), Ed25519 proof-of-possession, X.509 mTLS certificate pinning & chain/expiry validation (`POST /api/security/mtls-verify`, `POST /api/security/clock-cert-guard`), and declarative firmware semver / PCR allowlist / secure-boot / JTAG-lock attestation (`POST /api/security/fpe-attestation`).
- **Sender-constrained credentials & offline revocation:** RFC 9449 Ed25519 DPoP proofs with `jti` replay protection (`POST /api/security/dpop-verify`), compact Island-Mode Bloom revocation filters (`POST /api/security/bloom-revocation`), offline-attenuable HMAC-chained contractor Macaroons (`POST /api/security/macaroon`), and prefix-revocable ephemeral secret leases (`POST /api/security/secret-leases`).
- **Append-only audit integrity & non-repudiation:** Domain-separated SHA-256 Merkle inclusion proofs (`GET /api/security/merkle-anchor`), Ed25519 Signed Tree Heads preventing log rollback or split-view equivocation (`GET/POST /api/security/signed-tree-head`), GF(256) Shamir secret-sharing escrow & Key Transparency log (`POST /api/security/shamir-escrow`, `/api/security/key-transparency`), RFC 7797 detached-payload Ed25519 JWS chunked manifests (`POST /api/security/detached-jws`), AES-256-GCM KEK/DEK envelope encryption (`POST /api/security/envelope-kms`), and chained Ed25519 non-repudiation receipts (`POST /api/security/signed-receipt`).
- **Edge telemetry freshness & file integrity:** Per-device monotonic telemetry sequence guard, RTC clock-skew checks (`<= 5 s`), SHA-256 File-Integrity Monitoring over security configs and gates (`GET /api/security/fim-status`, `./buddy security:fim-audit`), and canary honey-token tripwires (`GET/POST /api/security/canaries`).

## 9. Supply-chain, EU AI Act governance, privacy, and chaos readiness

- **EU Cyber Resilience Act (CRA) & SLSA v1.0:** CycloneDX v1.5 Software Bill of Materials export (`GET /api/security/sbom`, `./buddy ops:sbom`), Ed25519 in-toto / SLSA v1.0 build provenance attestations (`POST /api/security/slsa-attest`), and `package.json` supply-chain policy checks (`./buddy security:deps-audit`).
- **EU AI Act (Reg. 2024/1689) & GDPR Art. 7:** Human-in-the-loop (HITL) sign-off ledger with confidence/staleness manual fallback (`GET/POST /api/security/ai-act`), hash-chained GDPR consent ledger (`POST /api/security/consents`), clearance-gated egress DLP redaction (`POST /api/security/egress-dlp`), `k >= 5` + Laplace differential-privacy cooperative benchmarks (`POST /api/security/coop-benchmarks`), and format-preserving `Betriebsnummer`/ear-tag pseudonymization (`POST /api/security/fpe-attestation`).
- **Observability, policy lifecycles & chaos drills:** OCSF v1.1 NDJSON and ArcSight CEF SIEM export (`GET /api/security/siem/export`), rolling SLO error-budget (`GET /api/security/slo-quota`), owner-approved break-glass access (`GET/POST /api/security/break-glass`), RFC 8594 regulatory policy sunset auditing (`GET /api/security/policy-sunsets`, `./buddy security:sunset-audit`), and opt-in deterministic chaos failover drills (`POST /api/security/chaos-drill`).

## 10. Physical farm-safety & infrastructure guards

- **Perimeter & fire safety:** German `Wolfschutz` (`>= 4000 V`) electric fence & earthing audit (`POST /api/security/fence-energizer`), hay-barn `>= 70 C` spontaneous-combustion probe & `DIN EN 62305` lightning/PV SPD surge compliance (`POST /api/security/barn-fire`), and slurry/silo/cold-store H2S/CH4/O2 life-safety telemetry (`POST /api/security/storage-hazard`).
- **Labor, fuel & road safety:** SVLFG lone-worker dead-man switch (`POST /api/security/lone-worker`), seasonal crew `MiLoG`/`SvEV`/`ArbStV` compliance (`POST /api/security/seasonal-crew`), `AwSV` diesel/AdBlue tank bunding (`POST /api/fleet/fuel-tank-awsv`), and `StVZO §32/§34` agricultural road-transport weight/width compliance (`POST /api/fleet/road-transport`).

## Related pages

- [Regulatory compliance matrix](/guide/regulatory-compliance)
- [Farm and property security](/guide/farm-security)
- [Docks](/build/docks)
- [Positioning and RTK](/build/positioning)
- [Airframes and C2](/build/airframes)
- [OFR-1 safety and regulation](/robotics/safety-and-regulation)
- [HTTP API reference](/guide/api)
