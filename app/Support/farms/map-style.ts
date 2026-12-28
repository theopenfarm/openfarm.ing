/** Shared by the maps drawn here and the one that moves in the browser, so it imports nothing. */

/** The site's own colours (public/site.css), so the map belongs to the page. */
export const MAP_PALETTES = {
  light: { background: '#eef2e7', land: '#eef2e7', green: '#d9e6c8', wood: '#c6d9b3', water: '#b9d5e0', waterOutline: '#97bccb', waterway: '#a3c6d4', roadMajor: '#ffffff', motorway: '#f3d9b8', roadMinor: '#ffffff', roadCasing: '#d2dac4', buildings: '#dfe5d3', boundary: '#aab69a', label: '#10160d', labelHalo: '#f7f9f3', labelMuted: '#4c5745', labelMinor: '#667259', waterLabel: '#3c6b80' },
  dark: { background: '#101610', land: '#131a13', green: '#1c2a19', wood: '#20351d', water: '#1b3b48', waterOutline: '#2d5a6e', waterway: '#28505f', roadMajor: '#5c6b51', motorway: '#8a7046', roadMinor: '#46533d', roadCasing: '#141b12', buildings: '#28331f', boundary: '#4a5742', label: '#e9eee4', labelHalo: '#0c0f0b', labelMuted: '#a3b09a', labelMinor: '#8e9b84', waterLabel: '#8fb9cb' },
} as const
export type MapTheme = keyof typeof MAP_PALETTES
