/** The numbers the herding controller is tuned with. A change here changes how the aircraft flies: rerun the simulator. */

export const ARRIVE_RADIUS_M = 34
export const ARRIVED_MIN_SHARE = 0.85
export const ARRIVED_FULL_SHARE = 0.995
export const MAX_TAIL_FINISH_SECONDS = 105
export const MAX_STANDOFF_MULTIPLE = 2.8
export const BACK_OFF_PER_SEC = 0.08
export const CLOSE_IN_PER_SEC = 0.025
export const TOO_FAST = 0.66
export const STALLED = 0.38
export const REAR_WEIGHT = 0.48
export const MAX_ANCHOR_LAG = 2.2
export const MIN_GROUND_FRACTION = 0.72
export const STEER_LOOKAHEAD_M = 72
export const MAX_STEER = 0.95
export const EASE_AT = 0.40
export const GIVE_GROUND_AT = 1.45
export const REAR_QUARTER_ANGLE_RAD = 0.24
export const GATE_BALK_SWEEP_RAD = 0.45 // ~26 deg wide eye-catching sweep
export const PENDULUM_RAD_PER_SEC = 0.055
export const STANDOFF_CUSHION_M = 3.2
export const MAX_ELEVATION_RAD = 1.01
