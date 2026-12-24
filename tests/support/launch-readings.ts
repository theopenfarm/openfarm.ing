/** A launch request that reports every gate, with nothing wrong. The two digests have to match the holding's own. */
export const READY_FOR_LAUNCH = {
  gnss: { fixQuality: 'rtk_fixed', satellitesVisible: 18, constellationCount: 3, horizontalAccuracyM: 0.02, velocityInnovationMs: 0.2, altitudeInnovationM: 0.3, positionJumpM: 0.1, cn0AnomalyDetected: false },
  rf: { wireguardPrimaryUp: true, wireguardBackupSimUp: true, outOfBandLorawanKillReady: true, noiseFloorRiseDb: 1, unexpectedGcsSystemIds: [], companionHeartbeatAgeMs: 200 },
  dock: {
    cabinetTamperSwitchOpen: false, cabinetShockDetected: false, tpmAttestationValid: true, physicalPortsLocked: true, nearestPresenceM: 12, lidCurrentRatio: 1, ambientTempC: 14, dewPointC: 8,
    cabinetHeaterHealthy: true, batterySerial: 'BAT-1', cellVoltageDeltaMv: 12, batteryTempC: 24, batteryTempRiseCPerMin: 0.1, cabinetVocHydrogenPpm: 3,
  },
  airspace: { notamFeedAgeMinutes: 4, activeTemporaryRestrictionOverlap: false, nearestMannedTrafficDistanceKm: null, remoteIdBroadcastVerified: true, operatorRegistrationId: 'DEU-OP-1', nearestLightningKm: null, windShearGustDeltaMs: 1 },
  ntrip: { casterUrl: 'ntrips://caster.example', tlsVerified: true, anchorDriftM: 0.02, baselineKm: 12, correctionAgeSeconds: 1 },
  dronePose: { xM: 0, yM: 0, altitudeAglM: 0 },
  roverPose: { xM: 80, yM: 10, altitudeAglM: 0 },
  flightControllerDigestSha256: 'a'.repeat(64),
  companionDigestSha256: 'a'.repeat(64),
}
