/**
 * Graphical engineering schematics for the herding playground (EN / DE / NL).
 *
 * Pure SVG styled exclusively with CSS custom properties from `public/site.css`
 * so every diagram tracks light and dark themes automatically with zero script.
 */

import type { Envelope, LivestockSpecies } from './envelope'
import type { HerdingLocale } from './i18n'
import type { SimState, World } from './sim'
import { DEFAULT_AIRFRAME_ACOUSTICS, SPECIES_AUDIOMETRIC_OFFSET_DB } from './acoustics'
import { elevationAtM } from './environment'
import { clamp, vec } from './geometry'
import { formatFixed, formatNumber } from '../translations'
import { escapeMarkup } from '../markup'

function compactSvg(parts: string[]): string {
  return parts
    .join('')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function renderControlLoopDiagram(
  title?: string,
  locale: HerdingLocale = 'en',
): string {
  const copy = locale === 'de'
    ? {
        title: title ?? 'Geschlossener 1-Hz-Regelkreis für autonomes Hüten',
        authTitle: 'MENSCHLICHE FREIGABE',
        authSub: 'FRIERT KORRIDOR & TIERWOHL-GRENZEN VOR START EIN',
        bbTitle: 'TIERSCHG §3 BLACK-BOX-REKORDER',
        bbSub: 'PROTOKOLLIERT JEDEN TAKT, MANÖVER & GANGHINWEIS',
        loop: '1 HZ REGELKREIS: DROHNE <-> WEIDE & HERDE',
        foot: 'DETERMINISTISCHER REGLER: IDENTISCHER CODE AUF DIESER SEITE, IN TESTS & IM FLUG',
        stages: [
          { x: 18, step: '01 SEHEN', name: 'OPTIK + KALMAN', detail: 'Einzeltier-Spur + Tempo', detail2: 'Aussetzer-Überbrückung', accent: false },
          { x: 190, step: '02 LESEN', name: 'EINZEL-ETHOLOGIE', detail: 'Flucht-, Dreh- & Teilidx', detail2: 'Prüft nervöstes Tier', accent: false },
          { x: 362, step: '03 LENKEN', name: 'HÜTEHUND-PILOT', detail: '21 Hütehund-Manöver', detail2: 'Balance + Tordosierung', accent: true },
          { x: 534, step: '04 DÄMPFEN', name: 'AKUSTIK + TEMPO', detail: 'Steig- & Ruck-Deckel', detail2: 'Art-Gehör + Windvektor', accent: false },
          { x: 706, step: '05 BEGRENZEN', name: 'EASA-SOLLWERT', detail: '120 m AGL + Geofence', detail2: '3D-Hindernis + RTH', accent: false },
        ],
      }
    : locale === 'nl'
      ? {
          title: title ?? 'Gesloten 1 Hz regellus voor autonoom drijven',
          authTitle: 'MENSELIJKE GOEDKEURING',
          authSub: 'BEVRIEST CORRIDOR & WELZIJNSGRENZEN VOOR START',
          bbTitle: 'TIERSCHG PAR. 3 BLACK-BOX RECORDER',
          bbSub: 'LOGT ELKE SECONDE, MANOEUVRE & GANGSIGNAAL',
          loop: '1 HZ GESLOTEN LUS: DRONE <-> PERCEEL & KOPPEL',
          foot: 'DETERMINISTISCHE REGELAAR: ZELFDE CODE OP DEZE PAGINA, IN TESTS & IN DE VLUCHT',
          stages: [
            { x: 18, step: '01 ZIEN', name: 'OPTIEK + KALMAN', detail: 'Individueel spoor + vaart', detail2: 'Overbrugt beeldval', accent: false },
            { x: 190, step: '02 LEZEN', name: 'INDIVIDU-ETHOLOGIE', detail: 'Vlucht-, draai- & splits', detail2: 'Bewaakt onrustigste dier', accent: false },
            { x: 362, step: '03 STUREN', name: 'HERDERSHOND-PILOOT', detail: '21 herders-manoeuvres', detail2: 'Balans + hekdosering', accent: true },
            { x: 534, step: '04 DEMPEN', name: 'AKOESTIEK + TEMPO', detail: 'Stijg- & schoklimiet', detail2: 'Soortgehoor + wind', accent: false },
            { x: 706, step: '05 BEGRENZEN', name: 'EASA-SETPOINT', detail: '120 m AGL + geofence', detail2: '3D-obstakel + RTH', accent: false },
          ],
        }
      : {
          title: title ?? 'Closed-loop autonomous herding controller architecture',
          authTitle: 'HUMAN AUTHORISATION GATE',
          authSub: 'FREEZES CORRIDOR + WELFARE ENVELOPE BEFORE TAKE-OFF',
          bbTitle: 'TIERSCHG SEC. 3 BLACK-BOX RECORDER',
          bbSub: 'LOGS EVERY TICK, MANEUVER, EASE-OFF & VET GAIT FLAG',
          loop: '1 HZ CLOSED LOOP: AIRCRAFT <-> PADDOCK & HERD',
          foot: 'DETERMINISTIC CONTROLLER MODULE: SAME CODE ON THIS PAGE, IN UNIT TESTS & ON OFFBOARD FLIGHT',
          stages: [
            { x: 18, step: '01 SENSE', name: 'VISION + KALMAN', detail: 'Per-animal track + vel', detail2: 'Dropout coasting filter', accent: false },
            { x: 190, step: '02 READ', name: 'INDIVIDUAL ETHOLOGY', detail: 'Bolt, turn & split idx', detail2: 'Watches worst animal', accent: false },
            { x: 362, step: '03 DECIDE', name: 'STOCKDOG PILOT', detail: '21 stockdog maneuvers', detail2: 'Balance + gate pacing', accent: true },
            { x: 534, step: '04 GOVERN', name: 'ACOUSTIC + PACE', detail: 'Climb & jerk soft-cap', detail2: 'Species audio + wind', accent: false },
            { x: 706, step: '05 CLAMP', name: 'EASA SETPOINT', detail: '120 m AGL + geofence', detail2: '3D obs + quiet RTH', accent: false },
          ],
        }

  const boxW = 156
  const parts: string[] = [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 880 232" role="img" aria-label="${escapeMarkup(copy.title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(copy.title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="872" height="224" rx="8"/>',
    '<rect class="td-card" x="18" y="16" width="406" height="34" rx="5"/>',
    `<text class="td-label" x="28" y="30">${escapeMarkup(copy.authTitle)}</text>`,
    `<text class="td-label-muted" x="28" y="43">${escapeMarkup(copy.authSub)}</text>`,
    '<rect class="td-card-accent" x="456" y="16" width="406" height="34" rx="5"/>',
    `<text class="td-label" x="466" y="30">${escapeMarkup(copy.bbTitle)}</text>`,
    `<text class="td-label-muted" x="466" y="43">${escapeMarkup(copy.bbSub)}</text>`,
    '<line class="td-flight" x1="440" y1="50" x2="440" y2="68"/>',
    '<path class="td-retreat" d="M 436 63 L 440 68 L 444 63"/>',
    '<line class="td-flight-alt" x1="784" y1="70" x2="784" y2="50"/>',
    '<path class="td-retreat" d="M 780 55 L 784 50 L 788 55"/>',
  ]

  copy.stages.forEach((stage, index) => {
    const cls = stage.accent ? 'td-card-accent' : 'td-card'
    parts.push(
      `<rect class="${cls}" x="${stage.x}" y="70" width="${boxW}" height="86" rx="6"/>`,
      `<text class="td-label" x="${stage.x + 10}" y="88">${escapeMarkup(stage.step)}</text>`,
      `<text class="td-label" x="${stage.x + 10}" y="106">${escapeMarkup(stage.name)}</text>`,
      `<text class="td-label-muted" x="${stage.x + 10}" y="126">${escapeMarkup(stage.detail)}</text>`,
      `<text class="td-label-muted" x="${stage.x + 10}" y="141">${escapeMarkup(stage.detail2)}</text>`,
    )
    if (index < copy.stages.length - 1) {
      const x1 = stage.x + boxW
      const x2 = copy.stages[index + 1]!.x
      parts.push(
        `<line class="td-flight" x1="${x1}" y1="113" x2="${x2}" y2="113"/>`,
        `<path class="td-retreat" d="M ${x2 - 5} 108 L ${x2 - 1} 113 L ${x2 - 5} 118"/>`,
      )
    }
  })

  parts.push(
    '<path class="td-flight" d="M 784 156 L 784 188 L 96 188 L 96 156"/>',
    '<path class="td-retreat" d="M 91 162 L 96 156 L 101 162"/>',
    '<rect class="td-field" x="284" y="174" width="312" height="26" rx="5"/>',
    `<text class="td-label" x="440" y="191" text-anchor="middle">${escapeMarkup(copy.loop)}</text>`,
    `<text class="td-label-muted" x="440" y="216" text-anchor="middle">${escapeMarkup(copy.foot)}</text>`,
    '</svg>',
  )

  return compactSvg(parts)
}

export function renderVerticalPressureDiagram(
  envelope: Envelope,
  peakAltitudeM: number,
  peakSplDb: number,
  title?: string,
  locale: HerdingLocale = 'en',
): string {
  const minAlt = Math.round(envelope.minAltitudeM)
  const maxAlt = Math.round(envelope.maxAltitudeM)
  const peakAlt = Math.round(clamp(peakAltitudeM, minAlt, maxAlt))
  const standoff = Math.round(envelope.minStandoffM)

  const copy = locale === 'de'
    ? {
        title: title ?? 'Seitenprofil der vertikalen Druckentlastung',
        ceiling: `OBERGRENZE ${maxAlt} M AGL (OPEN <= 120 M)`,
        from: 'ABGEGRAST',
        to: 'FRISCH',
        zone: 'FLUCHTZONE',
        herd: 'HERDE',
        walk: 'SCHRITT',
        start: `START ${minAlt} M`,
        peak: `SPITZE ${peakAlt} M`,
        climbs: 'STEIGT ZUERST',
        slant: `SCHRÄG >= ${standoff} M`,
        noise: `SPITZE ${formatFixed(peakSplDb, 1, 'de')} DB(A)`,
        held: 'POSITION BLEIBT HINTER HERDE',
        foot: 'STEIGEN SENKT ROTORSCHALL & DRUCK OHNE BALANCEVERLUST',
      }
    : locale === 'nl'
      ? {
          title: title ?? 'Zijaanzicht verticale drukontlasting door stijgen',
          ceiling: `PLAFOND ${maxAlt} M AGL (OPEN <= 120 M)`,
          from: 'AFGEGRAASD',
          to: 'VERS GRAS',
          zone: 'VLUCHTZONE',
          herd: 'KOPPEL',
          walk: 'STAPTEMPO',
          start: `START ${minAlt} M`,
          peak: `PIEK ${peakAlt} M`,
          climbs: 'STIJGT EERST',
          slant: `SCHUIN >= ${standoff} M`,
          noise: `PIEK ${formatFixed(peakSplDb, 1, 'nl')} DB(A)`,
          held: 'POSITIE BLIJFT ACHTER KOPPEL',
          foot: 'STIJGEN VERLAAGT ROTORGELUID & DRUK ZONDER BALANSVERLIES',
        }
      : {
          title: title ?? 'Side profile of vertical pressure-release climb',
          ceiling: `CEILING ${maxAlt} M AGL (OPEN CATEGORY <= 120 M)`,
          from: 'GRAZED BLOCK',
          to: 'FRESH BLOCK',
          zone: 'FLIGHT ZONE',
          herd: 'HERD',
          walk: 'CALM WALK',
          start: `START ${minAlt} M`,
          peak: `PEAK ${peakAlt} M`,
          climbs: 'CLIMBS FIRST',
          slant: `SLANT >= ${standoff} M`,
          noise: `PEAK NOISE ${peakSplDb.toFixed(1)} DB(A)`,
          held: 'POSITION HELD BEHIND MOB',
          foot: 'STEPPING UP CUTS ROTOR DB & VISUAL LOOMING WITHOUT LOSING BALANCE',
        }

  const groundY = 184
  const ceilingY = 32
  const altY = (alt: number) => groundY - clamp(alt / Math.max(maxAlt, 1), 0.1, 1) * (groundY - ceilingY)

  const lowY = Math.min(groundY - 26, altY(minAlt))
  const highY = Math.max(ceilingY + 14, Math.min(lowY - 34, altY(Math.max(peakAlt, minAlt + 18))))

  return compactSvg([
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 420 232" role="img" aria-label="${escapeMarkup(copy.title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(copy.title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="412" height="224" rx="8"/>',
    `<line class="td-grid" x1="20" y1="${ceilingY}" x2="400" y2="${ceilingY}"/>`,
    `<text class="td-label-muted" x="24" y="${ceilingY - 6}">${escapeMarkup(copy.ceiling)}</text>`,
    `<rect class="td-field" x="20" y="${groundY}" width="380" height="16" rx="2"/>`,
    `<text class="td-label-muted" x="28" y="196">${escapeMarkup(copy.from)}</text>`,
    `<text class="td-label-muted" x="314" y="196">${escapeMarkup(copy.to)}</text>`,
    '<path class="td-standoff" d="M 190 184 A 74 74 0 0 1 338 184"/>',
    `<text class="td-label-muted" x="264" y="124" text-anchor="middle">${escapeMarkup(copy.zone)}</text>`,
    '<circle class="td-stock" cx="244" cy="179" r="4"/>',
    '<circle class="td-stock" cx="256" cy="178" r="4.2"/>',
    '<circle class="td-stock" cx="269" cy="179" r="4"/>',
    '<circle class="td-stock" cx="282" cy="178" r="4"/>',
    '<circle class="td-dot" cx="262" cy="171" r="3.2"/>',
    `<text class="td-label" x="264" y="159" text-anchor="middle">${escapeMarkup(copy.herd)}</text>`,
    `<text class="td-label-muted" x="366" y="160" text-anchor="middle">${escapeMarkup(copy.walk)}</text>`,
    '<path class="td-retreat" d="M 344 172 L 390 172 M 384 167 L 390 172 L 384 177"/>',
    `<line class="td-grid" x1="114" y1="${highY}" x2="114" y2="${groundY}"/>`,
    `<line class="td-flight" x1="114" y1="${lowY - 6}" x2="114" y2="${highY + 8}"/>`,
    `<path class="td-retreat" d="M 109 ${highY + 14} L 114 ${highY + 8} L 119 ${highY + 14}"/>`,
    `<line class="td-flight-alt" x1="114" y1="${lowY}" x2="242" y2="178"/>`,
    `<line class="td-flight" x1="114" y1="${highY}" x2="242" y2="178"/>`,
    `<circle class="td-waypoint" cx="114" cy="${lowY}" r="5"/>`,
    `<text class="td-label-muted" x="24" y="${lowY + 3}">${escapeMarkup(copy.start)}</text>`,
    `<circle class="td-drone-ring" cx="114" cy="${highY}" r="14"/>`,
    `<circle class="td-drone" cx="114" cy="${highY}" r="5.5"/>`,
    `<text class="td-label" x="24" y="${highY - 4}">${escapeMarkup(copy.peak)}</text>`,
    `<text class="td-label-muted" x="24" y="${highY + 9}">${escapeMarkup(copy.climbs)}</text>`,
    '<rect class="td-card" x="228" y="42" width="168" height="58" rx="6"/>',
    `<text class="td-label" x="238" y="60">${escapeMarkup(copy.slant)}</text>`,
    `<text class="td-label-muted" x="238" y="76">${escapeMarkup(copy.noise)}</text>`,
    `<text class="td-label-muted" x="238" y="90">${escapeMarkup(copy.held)}</text>`,
    `<text class="td-label-muted" x="210" y="218" text-anchor="middle">${escapeMarkup(copy.foot)}</text>`,
    '</svg>',
  ])
}

export function renderAcousticBudgetDiagram(
  species: LivestockSpecies,
  envelope: Envelope,
  peakSplDb: number,
  title?: string,
  locale: HerdingLocale = 'en',
): string {
  const ceiling = envelope.maxReceivedSplDb
  const headroom = Math.max(0, ceiling - peakSplDb)
  const speciesOffset = SPECIES_AUDIOMETRIC_OFFSET_DB[species] ?? 1.5
  const hoverBase = DEFAULT_AIRFRAME_ACOUSTICS.hoverSpl1mDb

  const minDb = 30
  const maxDb = 65
  const xFor = (db: number) => 24 + clamp((db - minDb) / (maxDb - minDb), 0, 1) * 368
  const ceilingX = xFor(ceiling)
  const peakX = xFor(peakSplDb)
  const ambientX = xFor(36)

  const spNames: Record<HerdingLocale, Record<LivestockSpecies, string>> = {
    en: { cattle: 'CATTLE', goats: 'GOATS', sheep: 'SHEEP', horses: 'HORSES' },
    de: { cattle: 'RINDER', goats: 'ZIEGEN', sheep: 'SCHAFE', horses: 'PFERDE' },
    nl: { cattle: 'RUND', goats: 'GEIT', sheep: 'SCHAAP', horses: 'PAARD' },
  }

  const copy = locale === 'de'
    ? {
        title: title ?? 'Aeroakustik- und Tierarten-Hörbudget',
        source: `QUELLE ${hoverBase} DB(1M) + STEIGEN / SCHUB / RUCK / WIND`,
        formula: `- 20 LOG10(SCHRÄG M) - GRASDÄMPFUNG + ${spNames.de[species]} (+${formatFixed(speciesOffset, 1, 'de')} DB)`,
        received: 'SCHALLPEGEL AM NÄCHSTEN TIER: DB(A)',
        peak: `SPITZE ${formatFixed(peakSplDb, 1, 'de')} DB`,
        limit: `GRENZE ${ceiling} DB`,
        headroom: `SCHALLRESERVE: ${formatFixed(headroom, 1, 'de')} DB UNTER DER OBERGRENZE`,
        weighting: 'HOCHTON-GEHÖRGEWICHTUNG NACH TIERART (4 BIS 16 KHZ)',
        foot: 'STEIGRATE WIRD LIVE BEGRENZT, DAMIT KEIN ROTOR-TON AUSREISST',
      }
    : locale === 'nl'
      ? {
          title: title ?? 'Aeroakoestisch en soortspecifiek geluidsbudget',
          source: `BRON ${hoverBase} DB(1M) + STIJGEN / VERSNELLING / WIND`,
          formula: `- 20 LOG10(SCHUIN M) - GRASDEMPING + ${spNames.nl[species]} (+${formatFixed(speciesOffset, 1, 'nl')} DB)`,
          received: 'ONTVANGEN BIJ DICHTSTBIJZIJNDE DIER: DB(A)',
          peak: `PIEK ${formatFixed(peakSplDb, 1, 'nl')} DB`,
          limit: `LIMIET ${ceiling} DB`,
          headroom: `STILTERUIMTE: ${formatFixed(headroom, 1, 'nl')} DB ONDER HET PLAFOND`,
          weighting: 'HOOGFREQUENTIE-GEHOORWEGING PER DIERSOORT (4 TOT 16 KHZ)',
          foot: 'STIJGSNELHEID WORDT LIVE BEGRENSD ZODAT GELUID ONDER LIMIET BLIJFT',
        }
      : {
          title: title ?? 'Aeroacoustic and species audiogram sound budget',
          source: `SOURCE ${hoverBase} DB(1M) + CLIMB / ACCEL / JERK / WIND`,
          formula: `- 20 LOG10(SLANT M) - GRASS ABSORPTION + ${spNames.en[species]} (+${formatFixed(speciesOffset, 1, 'en')} DB)`,
          received: 'RECEIVED AT NEAREST ANIMAL: DB(A)',
          peak: `PEAK ${peakSplDb.toFixed(1)} DB`,
          limit: `LIMIT ${ceiling} DB`,
          headroom: `QUIET HEADROOM: ${headroom.toFixed(1)} DB BELOW ENVELOPE CEILING`,
          weighting: 'SPECIES HIGH-FREQUENCY HEARING WEIGHTING (4 TO 16 KHZ)',
          foot: 'CLIMB RATE IS CAPPED LIVE SO ROTOR PITCH NEVER SPIKES ABOVE CEILING',
        }

  const speciesRows: { key: LivestockSpecies, label: string }[] = (['cattle', 'goats', 'sheep', 'horses'] as const).map(key => ({
    key,
    label: `${spNames[locale][key]} (+${formatFixed(SPECIES_AUDIOMETRIC_OFFSET_DB[key], 1, locale)} DB)`,
  }))

  const parts: string[] = [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 420 232" role="img" aria-label="${escapeMarkup(copy.title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(copy.title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="412" height="224" rx="8"/>',
    '<rect class="td-card" x="18" y="16" width="384" height="44" rx="6"/>',
    `<text class="td-label" x="28" y="34">${escapeMarkup(copy.source)}</text>`,
    `<text class="td-label-muted" x="28" y="50">${escapeMarkup(copy.formula)}</text>`,
    `<text class="td-label" x="24" y="80">${escapeMarkup(copy.received)}</text>`,
    '<rect class="td-boom-off" x="24" y="92" width="368" height="16" rx="4"/>',
    `<rect class="td-field" x="24" y="92" width="${(ambientX - 24).toFixed(1)}" height="16" rx="4"/>`,
    `<rect class="td-bar-pass" x="${ambientX.toFixed(1)}" y="92" width="${Math.max(4, peakX - ambientX).toFixed(1)}" height="16" rx="2"/>`,
    `<line class="td-flight" x1="${ceilingX.toFixed(1)}" y1="84" x2="${ceilingX.toFixed(1)}" y2="118"/>`,
    `<circle class="td-drone" cx="${peakX.toFixed(1)}" cy="100" r="4.5"/>`,
    '<text class="td-label-muted" x="24" y="126">30 DB</text>',
    `<text class="td-label" x="${Math.max(76, Math.min(peakX - 18, ceilingX - 78)).toFixed(1)}" y="138">${escapeMarkup(copy.peak)}</text>`,
    `<text class="td-label" x="${Math.min(ceilingX + 5, 314).toFixed(1)}" y="126">${escapeMarkup(copy.limit)}</text>`,
    `<text class="td-label-muted" x="24" y="152">${escapeMarkup(copy.headroom)}</text>`,
    `<text class="td-label-muted" x="24" y="172">${escapeMarkup(copy.weighting)}</text>`,
  ]

  speciesRows.forEach((row, index) => {
    const bx = 20 + index * 96
    const active = row.key === species
    parts.push(
      `<rect class="${active ? 'td-card-accent' : 'td-card'}" x="${bx}" y="180" width="90" height="24" rx="4"/>`,
      `<text class="${active ? 'td-label' : 'td-label-muted'}" x="${bx + 45}" y="195" text-anchor="middle">${escapeMarkup(row.label)}</text>`,
    )
  })

  parts.push(
    `<text class="td-label-muted" x="210" y="220" text-anchor="middle">${escapeMarkup(copy.foot)}</text>`,
    '</svg>',
  )

  return compactSvg(parts)
}

export function renderBraceGeometryDiagram(
  title?: string,
  locale: HerdingLocale = 'en',
): string {
  const copy = locale === 'de'
    ? {
        title: title ?? 'Zwei-Drohnen-Brace-Geometrie und offener Fluchtkegel',
        deg: '>= 240 GRAD',
        cone1: 'OFFENER',
        cone2: 'FLUCHTKEGEL',
        driver: 'TREIBER',
        driverSub: 'HECK-BALANCE',
        wingman: 'WINGMAN',
        wingmanSub: 'FLANKENSCHUTZ',
        sep1: 'ABST. >= 16 M H',
        sep2: 'ODER >= 10 M V',
        pincer: 'MAX ZANGE <= 120 GRAD',
        budget1: '1 SCHALLBUDGET',
        budget2: 'DB1 + DB2 <= GRENZE',
        foot: 'KREIST HERDEN NIE EIN: BEIDE DROHNEN TEILEN EIN SCHALLBUDGET',
      }
    : locale === 'nl'
      ? {
          title: title ?? 'Twee-drones Brace-geometrie en open vluchtkegel',
          deg: '>= 240 GRAD',
          cone1: 'OPEN',
          cone2: 'VLUCHTKEGEL',
          driver: 'DRIJVER',
          driverSub: 'ACHTER-BALANS',
          wingman: 'WINGMAN',
          wingmanSub: 'FLANKBEWAKING',
          sep1: 'AFST. >= 16 M H',
          sep2: 'OF >= 10 M V',
          pincer: 'MAX TANG <= 120 GRAD',
          budget1: '1 GELUIDSBUDGET',
          budget2: 'DB1 + DB2 <= LIMIET',
          foot: 'SLUIT VEE NOOIT IN: BEIDE DRONES DELEN EEN GELUIDSPLAFOND',
        }
      : {
          title: title ?? 'Two-drone cooperative Brace geometry and anti-pincer escape cone',
          deg: '>= 240 DEG',
          cone1: 'OPEN ESCAPE',
          cone2: 'CONE',
          driver: 'DRIVER',
          driverSub: 'REAR BALANCE',
          wingman: 'WINGMAN',
          wingmanSub: 'HIGH FLANK GUARD',
          sep1: 'SEP >= 16 M H',
          sep2: 'OR >= 10 M V',
          pincer: 'MAX PINCER <= 120 DEG',
          budget1: '1 SHARED BUDGET',
          budget2: 'DB1 + DB2 <= LIMIT',
          foot: 'NEVER SURROUNDS STOCK: BOTH AIRCRAFT SHARE ONE ACOUSTIC CEILING',
        }

  return compactSvg([
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 420 232" role="img" aria-label="${escapeMarkup(copy.title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(copy.title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="412" height="224" rx="8"/>',
    '<path class="td-field" d="M 218 118 L 138 64 A 96 96 0 1 1 138 172 Z"/>',
    '<path class="td-standoff" d="M 218 118 L 138 64 A 96 96 0 0 0 138 172 Z"/>',
    '<circle class="td-stock" cx="212" cy="112" r="4.2"/>',
    '<circle class="td-stock" cx="224" cy="116" r="4.2"/>',
    '<circle class="td-stock" cx="218" cy="126" r="4.2"/>',
    '<circle class="td-stock" cx="230" cy="108" r="4"/>',
    '<circle class="td-stock" cx="206" cy="122" r="4"/>',
    '<path class="td-retreat" d="M 244 118 L 296 118 M 289 112 L 296 118 L 289 124"/>',
    `<text class="td-label" x="272" y="102" text-anchor="middle">${escapeMarkup(copy.deg)}</text>`,
    `<text class="td-label-muted" x="272" y="138" text-anchor="middle">${escapeMarkup(copy.cone1)}</text>`,
    `<text class="td-label-muted" x="272" y="149" text-anchor="middle">${escapeMarkup(copy.cone2)}</text>`,
    '<line class="td-flight" x1="108" y1="128" x2="218" y2="118"/>',
    '<circle class="td-drone-ring" cx="108" cy="128" r="13"/>',
    '<circle class="td-drone" cx="108" cy="128" r="5.5"/>',
    `<text class="td-label" x="20" y="130">${escapeMarkup(copy.driver)}</text>`,
    `<text class="td-label-muted" x="20" y="143">${escapeMarkup(copy.driverSub)}</text>`,
    '<line class="td-flight-alt" x1="148" y1="56" x2="218" y2="118"/>',
    '<circle class="td-waypoint" cx="148" cy="56" r="6"/>',
    `<text class="td-label" x="20" y="54">${escapeMarkup(copy.wingman)}</text>`,
    `<text class="td-label-muted" x="20" y="67">${escapeMarkup(copy.wingmanSub)}</text>`,
    '<line class="td-fence" x1="108" y1="128" x2="148" y2="56"/>',
    `<text class="td-label" x="20" y="96">${escapeMarkup(copy.sep1)}</text>`,
    `<text class="td-label-muted" x="20" y="108">${escapeMarkup(copy.sep2)}</text>`,
    `<text class="td-label" x="128" y="190">${escapeMarkup(copy.pincer)}</text>`,
    '<rect class="td-card" x="288" y="16" width="116" height="44" rx="5"/>',
    `<text class="td-label" x="296" y="33">${escapeMarkup(copy.budget1)}</text>`,
    `<text class="td-label-muted" x="296" y="49">${escapeMarkup(copy.budget2)}</text>`,
    `<text class="td-label-muted" x="210" y="218" text-anchor="middle">${escapeMarkup(copy.foot)}</text>`,
    '</svg>',
  ])
}

export function renderSafetyLadderDiagram(
  envelope: Envelope,
  status: string,
  easeOffs: number,
  peakAltitudeM: number,
  title?: string,
  locale: HerdingLocale = 'en',
): string {
  const climbed = peakAltitudeM > envelope.minAltitudeM * 1.35
  const eased = easeOffs > 0
  const stopped = status === 'aborted'

  const copy = locale === 'de'
    ? {
        title: title ?? 'Fünfstufige deterministische Sicherheitsleiter',
        engaged: 'AKTIV',
        standby: 'BEREIT',
        rungs: [
          { tag: '01', name: 'EINGEWÖHNUNG', desc1: 'Fluchtdistanz sanft', desc2: 'live ermitteln', active: true },
          { tag: '02', name: 'RUHIGER SCHRITT', desc1: `Tempo <= ${formatNumber(envelope.maxMobSpeedMs, 'de', 6)} m/s`, desc2: `Abstand >= ${formatNumber(envelope.minStandoffM, 'de', 6)} m`, active: !stopped || easeOffs > 0 },
          { tag: '03', name: 'ZUERST STEIGEN', desc1: 'Druck nach oben abbauen', desc2: `Bis ${Math.round(envelope.maxAltitudeM)} m AGL`, active: climbed },
          { tag: '04', name: 'ENTLASTEN & RUHEN', desc1: `Beruhigen ${formatNumber(envelope.settleSeconds, 'de', 6)} s`, desc2: `Budget ${easeOffs} / ${envelope.maxEaseOffs}`, active: eased },
          { tag: '05', name: 'LEISES RTH + MENSCH', desc1: 'Weiträumiger Rückflug', desc2: '+ Übergabe an Person', active: stopped },
        ],
        footer: stopped
          ? 'DIESER LAUF ERREICHTE STUFE 05: REGLER STOPPT IM TIERWOHL-LIMIT UND ÜBERGIBT AN MENSCH'
          : eased
            ? `DIESER LAUF NUTZTE STUFEN 01 BIS 04 (${easeOffs} ENTLASTUNGEN) UND ENDETE RUHIG`
            : climbed
              ? 'DIESER LAUF BLIEB AUF STUFEN 01 BIS 03 DURCH REINE HÖHENENTLASTUNG'
              : 'DIESER LAUF ENDETE AUF STUFEN 01 BIS 02 MIT NULL ENTLASTUNGEN',
      }
    : locale === 'nl'
      ? {
          title: title ?? 'Vijftraps deterministische veiligheidsladder',
          engaged: 'ACTIEF',
          standby: 'GEREED',
          rungs: [
            { tag: '01', name: 'GEWENNING', desc1: 'Vluchtzone zacht', desc2: 'live verkennen', active: true },
            { tag: '02', name: 'RUSTIGE STAP', desc1: `Tempo <= ${formatNumber(envelope.maxMobSpeedMs, 'nl', 6)} m/s`, desc2: `Afstand >= ${formatNumber(envelope.minStandoffM, 'nl', 6)} m`, active: !stopped || easeOffs > 0 },
            { tag: '03', name: 'EERST STIJGEN', desc1: 'Druk omhoog verlagen', desc2: `Tot ${Math.round(envelope.maxAltitudeM)} m AGL`, active: climbed },
            { tag: '04', name: 'ONTLASTEN & RUST', desc1: `Kalmte ${formatNumber(envelope.settleSeconds, 'nl', 6)} s`, desc2: `Budget ${easeOffs} / ${envelope.maxEaseOffs}`, active: eased },
            { tag: '05', name: 'STILLE RTH + MENS', desc1: 'Ruime omweg om vee', desc2: '+ menselijke overdracht', active: stopped },
          ],
          footer: stopped
            ? 'DEZE RUN BEREIKTE TRAP 05: REGELAAR STOPT BINNEN WELZIJNSGRENS EN DRAAGT OVER'
            : eased
              ? `DEZE RUN GEBRUIKTE TRAP 01 TOT 04 (${easeOffs}X ONTLAST) EN RONDDE KALM AF`
              : climbed
                ? 'DEZE RUN BLEEF KALM OP TRAP 01 TOT 03 VIA STILLE HOOGTEVERLAGING'
                : 'DEZE RUN RONDDE AF OP TRAP 01 TOT 02 MET NUL ONDERBREKINGEN',
        }
      : {
          title: title ?? 'Five-rung deterministic safety escalation ladder',
          engaged: 'ENGAGED',
          standby: 'STANDBY',
          rungs: [
            { tag: '01', name: 'ACCLIMATE & PROBE', desc1: 'Discover live flight', desc2: 'zone softly first', active: true },
            { tag: '02', name: 'BALANCED WALK', desc1: `Pace <= ${envelope.maxMobSpeedMs} m/s`, desc2: `Standoff >= ${envelope.minStandoffM} m`, active: !stopped || easeOffs > 0 },
            { tag: '03', name: 'CLIMB FIRST', desc1: 'Shed pressure upward', desc2: `Up to ${Math.round(envelope.maxAltitudeM)} m AGL`, active: climbed },
            { tag: '04', name: 'EASE OFF & SETTLE', desc1: `Hold calm ${envelope.settleSeconds} s`, desc2: `Budget ${easeOffs} / ${envelope.maxEaseOffs}`, active: eased },
            { tag: '05', name: 'QUIET RTH + HUMAN', desc1: 'Wide detour clear of', desc2: 'mob + human handoff', active: stopped },
          ],
          footer: stopped
            ? 'THIS RUN REACHED RUNG 05: CONTROLLER STOPPED INSIDE WELFARE LIMITS AND HANDED OFF TO A PERSON'
            : eased
              ? `THIS RUN USED RUNGS 01 TO 04 (${easeOffs} EASE-OFFS) AND FINISHED CALMLY WITHOUT HITTING ABORT`
              : climbed
                ? 'THIS RUN STAYED CALM ON RUNGS 01 TO 03 USING QUIET HEIGHT RELEASE ALONE'
                : 'THIS RUN FINISHED ON RUNGS 01 TO 02 WITH ZERO EASE-OFFS NEEDED',
        }

  const boxW = 156
  const parts: string[] = [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 880 144" role="img" aria-label="${escapeMarkup(copy.title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(copy.title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="872" height="136" rx="8"/>',
  ]

  copy.rungs.forEach((rung, index) => {
    const x = 18 + index * 172
    const cls = rung.active ? 'td-card-accent' : 'td-card'
    parts.push(
      `<rect class="${cls}" x="${x}" y="18" width="${boxW}" height="88" rx="6"/>`,
      `<text class="td-label" x="${x + 10}" y="36">${escapeMarkup(rung.tag)} ${rung.active ? copy.engaged : copy.standby}</text>`,
      `<text class="td-label" x="${x + 10}" y="54">${escapeMarkup(rung.name)}</text>`,
      `<text class="td-label-muted" x="${x + 10}" y="74">${escapeMarkup(rung.desc1)}</text>`,
      `<text class="td-label-muted" x="${x + 10}" y="89">${escapeMarkup(rung.desc2)}</text>`,
    )
    if (index < copy.rungs.length - 1) {
      const x1 = x + boxW
      const x2 = x + 172
      parts.push(
        `<line class="td-flight" x1="${x1}" y1="62" x2="${x2}" y2="62"/>`,
        `<path class="td-retreat" d="M ${x2 - 5} 57 L ${x2 - 1} 62 L ${x2 - 5} 67"/>`,
      )
    }
  })

  parts.push(
    `<text class="td-label-muted" x="440" y="126" text-anchor="middle">${escapeMarkup(copy.footer)}</text>`,
    '</svg>',
  )

  return compactSvg(parts)
}

export function renderScoreGauge(score: number, status: string, locale: HerdingLocale = 'en'): string {
  const safeScore = Math.round(clamp(score, 0, 100))
  const radius = 38
  const circumference = 2 * Math.PI * radius
  const dash = (safeScore / 100) * circumference
  const gap = circumference - dash
  const ringClass = status === 'aborted' ? 'herd-gauge-arc-abort' : 'herd-gauge-arc-ok'
  const label = locale === 'de'
    ? `Hütewert ${safeScore} von 100`
    : locale === 'nl'
      ? `Veehouderschapscore ${safeScore} van 100`
      : `Stockmanship score ${safeScore} out of 100`

  return compactSvg([
    `<svg class="herd-gauge" viewBox="0 0 96 96" role="img" aria-label="${escapeMarkup(label)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(label)}</title>`,
    `<circle class="herd-gauge-track" cx="48" cy="48" r="${radius}"/>`,
    `<circle class="herd-gauge-arc ${ringClass}" cx="48" cy="48" r="${radius}"`,
    ` stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}" transform="rotate(-90 48 48)"/>`,
    `<text class="herd-gauge-num" x="48" y="48" text-anchor="middle" dominant-baseline="central">${safeScore}</text>`,
    '<text class="herd-gauge-sub" x="48" y="66" text-anchor="middle">/ 100</text>',
    '</svg>',
  ])
}

/**
 * Longitudinal terrain elevation cross-section showing ground contour height
 * alongside aircraft AGL flight altitude along the drive corridor.
 */
export function renderTerrainProfileDiagram(
  world: World,
  frames: readonly SimState[],
  locale: HerdingLocale = 'en',
): string {
  const w = 600
  const h = 112
  const padL = 36
  const padR = 16
  const padT = 18
  const padB = 22
  const plotW = w - padL - padR
  const plotH = h - padT - padB

  const samples = 24
  const groundPts: { x: number, elevM: number }[] = []
  let minElev = 0
  let maxElev = 10
  for (let i = 0; i <= samples; i++) {
    const frac = i / samples
    const fx = 0.08 + frac * 0.84
    const fy = world.gate.y
    const elev = elevationAtM(
      vec(fx, fy),
      world.metresPerUnit,
      world.terrainFeatures,
      world.terrainSlopeDeg,
      world.fromBlock,
      world.toBlock,
    )
    groundPts.push({ x: frac, elevM: elev })
    minElev = Math.min(minElev, elev)
    maxElev = Math.max(maxElev, elev)
  }

  const dronePts = frames.map((f) => {
    const gElev = elevationAtM(
      f.drone,
      world.metresPerUnit,
      world.terrainFeatures,
      world.terrainSlopeDeg,
      world.fromBlock,
      world.toBlock,
    )
    const totalZ = gElev + f.altitudeM
    maxElev = Math.max(maxElev, totalZ)
    return { frac: clamp((f.drone.x - 0.08) / 0.84, 0, 1), z: totalZ }
  })

  const span = Math.max(maxElev - minElev, 20)
  const yOf = (z: number) => padT + plotH - ((z - minElev) / span) * plotH
  const xOf = (frac: number) => padL + frac * plotW

  const groundLine = groundPts.map(p => `${xOf(p.x).toFixed(1)},${yOf(p.elevM).toFixed(1)}`).join(' ')
  const groundFill = `${padL.toFixed(1)},${(padT + plotH).toFixed(1)} ${groundLine} ${(padL + plotW).toFixed(1)},${(padT + plotH).toFixed(1)}`
  const droneLine = dronePts.map(p => `${xOf(p.frac).toFixed(1)},${yOf(p.z).toFixed(1)}`).join(' ')
  const gateFrac = clamp((world.gate.x - 0.08) / 0.84, 0, 1)
  const gateX = xOf(gateFrac)

  const copy = locale === 'de'
    ? { title: 'Gelände- und Höhenprofil über Grund', ground: 'Gelände', aircraft: 'Flughöhe', gate: 'Tor' }
    : locale === 'nl'
      ? { title: 'Terrein- en hoogteprofiel boven grond', ground: 'Terrein', aircraft: 'Vlieghoogte', gate: 'Hek' }
      : { title: 'Longitudinal terrain and aircraft AGL profile', ground: 'Ground', aircraft: 'Aircraft AGL', gate: 'Gate' }

  return compactSvg([
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeMarkup(copy.title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(copy.title)}</title>`,
    `<rect class="td-map-plate" x="2" y="2" width="${w - 4}" height="${h - 4}" rx="8"/>`,
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" class="td-axis"/>`,
    `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" class="td-axis"/>`,
    `<polygon points="${groundFill}" class="td-band-soft"/>`,
    `<polyline points="${groundLine}" fill="none" class="td-outline"/>`,
    `<line x1="${gateX.toFixed(1)}" y1="${padT}" x2="${gateX.toFixed(1)}" y2="${padT + plotH}" class="td-divider"/>`,
    `<polyline points="${droneLine}" fill="none" class="td-flight"/>`,
    `<text class="td-label-muted" x="${padL - 4}" y="${padT + 6}" text-anchor="end">${Math.round(maxElev)}m</text>`,
    `<text class="td-label-muted" x="${padL - 4}" y="${padT + plotH}" text-anchor="end">${Math.round(minElev)}m</text>`,
    `<text class="td-label-muted" x="${gateX.toFixed(1)}" y="${h - 6}" text-anchor="middle">${escapeMarkup(copy.gate)}</text>`,
    `<text class="td-label" x="${padL + 6}" y="13">${escapeMarkup(copy.aircraft)} / ${escapeMarkup(copy.ground)}</text>`,
    '</svg>',
  ])
}
