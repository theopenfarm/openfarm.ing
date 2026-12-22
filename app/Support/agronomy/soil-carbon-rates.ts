/**
 * Planning figures for the carbon a practice adds to the soil, in t CO2e per hectare
 * and year. The CRCF Regulation sets none, and trials differ widely: no-till often only
 * moves carbon upwards. So reduced tillage and no-till share the lower figure, and every
 * estimate in the app uses these same three.
 */
export const SOIL_CARBON_T_CO2E_PER_HA = { reducedTillage: 0.35, coverCrop: 0.45, strawRetained: 0.25 } as const
