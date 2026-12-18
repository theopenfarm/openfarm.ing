/**
 * Multilingual copy tables (EN / DE / NL) for server-generated herding
 * playground runs, TierSchG §3 compliance checks, veterinary flags, 4-lane
 * instrument traces, and SVG cartographic labels.
 *
 * Kept alongside the simulator so `playgroundRun(slug, options, locale)` stays
 * deterministic and self-contained across unit tests and SSR routes while
 * reusing the exact same cached simulation frames across all three locales.
 */

import type { LivestockSpecies, PressureProfile } from './envelope'
import type { AnimalFormation } from './sim'
import type { HealthFlag } from './welfare-report'

export type HerdingLocale = 'en' | 'de' | 'nl'

export function normalizeHerdingLocale(raw: unknown): HerdingLocale {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'de' || s.startsWith('de-'))
    return 'de'
  if (s === 'nl' || s.startsWith('nl-'))
    return 'nl'
  return 'en'
}

export interface LocalizedScenarioCopy {
  name: string
  brief: string
}

const SCENARIO_COPY: Record<'de' | 'nl', Record<string, LocalizedScenarioCopy>> = {
  de: {
    'rotation': {
      name: 'Der Umtrieb',
      brief: 'Der taegliche Auftrag. Vierzig Tiere werden von einer abgegrasten Parzelle durch ein Tor auf frischen Aufwuchs gefuehrt, langsam, leise und ohne Hindernisse.',
    },
    'narrow-gate': {
      name: 'Das enge Tor',
      brief: 'Siebzig Tiere ziehen durch eine schmale Zaunoeffnung. Das Luftfahrzeug dosiert den Nachschub, damit sich am Pfosten nichts staut, und bleibt bis zum Schluss hinter der Nachhut.',
    },
    'road-hazard': {
      name: 'Die Strasse am Vorgewende',
      brief: 'Entlang der Oberkante beider Parzellen verlaeuft eine oeffentliche Strasse und im Zielblock liegt eine nasse Senke. Der Korridor weicht beiden aus und die Drohne sichert die Strassenflanke.',
    },
    'shy-mob': {
      name: 'Mutterschafe mit Laemmern',
      brief: 'Eng gebundene Mutter-Lamm-Paare, die keinen Druck vertragen. Das scheue Profil haelt 47 dB(A) Obergrenze, fliegt unter 1,1 m/s, haelt Zusatzhoehe und wartet auf jedes Lamm.',
    },
    'spooked': {
      name: 'Ein Tier scheut',
      brief: 'Eine gewoehnliche Herde mit schreckhaften Einzeltieren, die ausbrechen und Nachbarn anstecken. Die Drohne stoppt sofort, steigt leise im Schallbudget, laesst Ruhe einkehren und beendet den Umtrieb.',
    },
    'must-abort': {
      name: 'Der Umtrieb, der abbrechen muss',
      brief: 'Eine scheue Herde aus 130 Tieren mit 30 Prozent schreckhaften Tieren und dem einzigen Tor direkt an einer Strasse. Statt die Tiere zu draengen, erschoepft der Regler sein Stressbudget und zieht sich leise zurueck.',
    },
    'upwind-gusts': {
      name: 'Rueckenwind auf eine scheue Herde',
      brief: 'Ein Westwind mit 5,5 m/s traegt den Rotorschall direkt in eine scheue Herde. Der Regler vergroessert den Abstand selbststaendig, drosselt die Fluggeschwindigkeit und fuehrt alle ruhig durchs Tor.',
    },
    'defensive-cow': {
      name: 'Wehrhafte Kuh geht auf die Drohne zu',
      brief: 'Zwei schuetzende Kuehe drehen sich um und gehen direkt auf die Drohne zu. Der Regler erkennt die Annaeherung sofort, weicht seitlich aus und steigt leise ohne den Mindestabstand zu verletzen.',
    },
    'lame-straggler': {
      name: 'Ein lahmes Tier bleibt zurueck',
      brief: 'Eine Kuh steht still und verlaesst den alten Schlag nicht. Der Regler erkennt sie als immobil, fuehrt die uebrige Herde ruhig hinueber ohne sie zu draengen und meldet ihre genaue Position.',
    },
    'collective-startle': {
      name: 'Ploetzlicher Schreck mitten im Umtrieb',
      brief: 'Ein externer Reiz schreckt die gesamte Herde gleichzeitig auf. Weil die Belastung absolute Tempo- und Beschleunigungsspitzen prueft, friert die Drohne sofort ein und wartet bis alle wieder ruhig sind.',
    },
    'noisy-tracker': {
      name: 'Verrauschte Erkennung mit Aussetzern',
      brief: 'Realistisches 1,2 m Detektorrauschen und 8 Prozent kurze Aussetzer hinter Baeumen. Der Kalman-Filter glaettet Spuren, ueberbrueckt Verdeckungen und vergroessert die Sicherheitszone ohne Fehlalarm.',
    },
    'downhill-slope': {
      name: 'Bergab auf frische Weide',
      brief: 'Neun Grad Gefaelle zum Tor, bei dem die Schwerkraft schwere Rinder beschleunigt. Der Regler vergroessert den Abstand und begrenzt das Tempo automatisch, damit niemand ins Traben geraet.',
    },
    'human-and-dog': {
      name: 'Mensch und Hund betreten die Weide',
      brief: 'Mitten im Umtrieb betreten Landwirt und Huetehund die Flaeche. Die Drohne schaltet den Lautsprecher sofort stumm, steigt in die Sicherheitswarteposition und arbeitet erst weiter, wenn beide weg sind.',
    },
    'gate-balk': {
      name: 'Zoegernde Herde stockt am schmalen Tor',
      brief: 'Die Tiere verharren nervoes vor einer ungewohnten schmalen Oeffnung. Statt den Abstand zu unterschreiten, fliegt die Drohne einen sanften Blickfang-Bogen und pausiert, sobald die ersten Tiere durchtreten.',
    },
    'two-drone-open-hill': {
      name: 'Zwei-Drohnen-Flankenschutz',
      brief: '130 Tiere ueber eine weite Weide mit einer Treibdrohne hinten und einer hohen Flankenschutzdrohne, die sich ein Schallbudget und einen breiten offenen Fluchtkegel teilen.',
    },
    'closed-gate': {
      name: 'Abbruch bei geschlossenem Tor',
      brief: 'Der Torriegel blieb vor dem Start geschlossen. Der Regler erkennt das verschlossene Tor im ersten Takt und bricht sauber ab, bevor irgendein Druck auf die Herde wirkt.',
    },
    'powerline-canopy': {
      name: 'Freileitung und hohe Baumkrone',
      brief: 'Eine 22 m hohe Stromleitung quert den hinteren Schlag und eine alte Eiche steht neben dem Anflug. Der Regler umfliegt alle 3D-Luftraumhindernisse und fuehrt die Herde ruhig hinueber.',
    },
    'stray-pockets': {
      name: 'Verstreute Kleingruppen',
      brief: 'Vier Tiere grasen in der hinteren Ecke und ein Nachzuegler steht an der unteren Flanke. Wie ein Huetehund holt der Regler jede Gruppe weit ausholend ab und fuehrt alle geschlossen durchs Tor.',
    },
    'breakaway-sprinters': {
      name: 'Ausbrecher an der Flanke',
      brief: 'Drei eigensinnige Tiere versuchen mitten im Umtrieb an der Nordflanke abzudrehen. Der Regler erkennt ihre Schulterbeschleunigung frueh, berechnet ihren Weg voraus und lenkt sie sanft zurueck.',
    },
    'corner-pinned-ewes': {
      name: 'In der Ecke stehende Mutterschafe',
      brief: 'Sechs Mutterschafe mit Laemmern stehen tief in der Nordwestecke. Statt sie gegen den Zaun zu druecken, loest der Regler sie sanft aus der Ecke und wartet auf jedes Lamm.',
    },
    'brace-hill-gather': {
      name: 'Zwei-Drohnen-Brace am Hang',
      brief: '110 Tiere am Gefaelle mit zwei abgesprengten Flankengruppen im kooperativen Brace-Modus. Der Wingman holt seine Gruppe ein, uebernimmt die Hangbremse und wahrt stets den 120-Grad-Fluchtkegel.',
    },
    'weather-squall': {
      name: 'Regenboee und Nebel',
      brief: '46 Rinder bei anhaltendem Regen (5 mm/h), 420 m Sichtweite, 35 C Thermik und 4,5 m/s Seitenwind. Die Wetterkopplung erhoeht die Sicherheitsreserve automatisch und drosselt das Anflugtempo.',
    },
    'rolling-ridge-chain': {
      name: 'Huegelkamm und zwei Tore in Folge',
      brief: '44 Rinder ueberqueren einen 10 m hohen Weidekamm durch einen Zwischentrieb und zwei hintereinanderliegende Tore. Der Regler folgt dem Gelaendeprofil ueber Grund und taktet beide Tore nacheinander.',
    },
  },
  nl: {
    'rotation': {
      name: 'De omweiding',
      brief: 'Het dagelijkse werk. Veertig dieren lopen rustig van een afgegraasd perceel door een hek naar vers gras, met trage, stille vlucht en zonder obstakels.',
    },
    'narrow-gate': {
      name: 'Het smalle hek',
      brief: 'Zeventig dieren trekken door een smalle doorgang. De drone regelt het tempo zodat dieren zich niet opstapelen bij de hekpalen en blijft achter de staart tot iedereen door is.',
    },
    'road-hazard': {
      name: 'De weg langs de kopakker',
      brief: 'Langs de bovenrand van beide percelen loopt een openbare weg en in het doelperceel ligt een natte laagte. De corridor buigt om beide heen terwijl de drone de wegflank afschermt.',
    },
    'shy-mob': {
      name: 'Ooien met lammeren',
      brief: 'Sterk gehechte ooi-en-lamparen die geen druk verdragen. Het schuwe profiel houdt 47 dB(A) als grens, vliegt onder 1,1 m/s, houdt extra hoogte en wacht op elk lam.',
    },
    'spooked': {
      name: 'Een dier schrikt op',
      brief: 'Een gewone koppel met schrikachtige dieren die uitbreken en buren aansteken. De drone stopt direct, stijgt stil binnen de geluidsgrens, wacht op rust en rondt de verplaatsing af.',
    },
    'must-abort': {
      name: 'De verplaatsing die moet stoppen',
      brief: 'Een schuwe koppel van 130 dieren met 30 procent schrikachtige dieren en het enige hek pal aan een openbare weg. In plaats van door te duwen verbruikt de regelaar zijn stressbudget en trekt stil terug.',
    },
    'upwind-gusts': {
      name: 'Bovenwindse vlagen op een schuwe koppel',
      brief: 'Een westenwind van 5,5 m/s draagt rotorgeluid recht de koppel in. De regelaar vergroot automatisch de afstand, beperkt de vliegsnelheid en leidt iedereen rustig door het hek.',
    },
    'defensive-cow': {
      name: 'Waakzame koe loopt op de drone af',
      brief: 'Twee beschermende koeien draaien om en lopen recht op de drone af. De regelaar herkent de nadering direct, wijkt zijwaarts uit en stijgt stil zonder de minimumafstand te schenden.',
    },
    'lame-straggler': {
      name: 'Een kreupel dier blijft achter',
      brief: 'Een koe blijft stilstaan op het oude perceel. De regelaar herkent haar als immobiel, begeleidt de rest van de koppel rustig naar het nieuwe perceel en rapporteert haar exacte positie.',
    },
    'collective-startle': {
      name: 'Plotselinge schrik halverwege',
      brief: 'Een externe prikkel doet de hele koppel tegelijk schrikken. Omdat het stressmodel absolute snelheids- en versnellingspieken bewaakt, bevriest de drone direct tot iedereen weer kalm is.',
    },
    'noisy-tracker': {
      name: 'Ruisende detectie met uitval',
      brief: 'Realistische 1,2 m positieruis en 8 procent korte beeldonderbrekingen achter bomen. Het Kalman-filter vlakt ruis uit, overbrugt wegvallende sporen en verruimt de veiligheidsmarge.',
    },
    'downhill-slope': {
      name: 'Bergaf naar vers gras',
      brief: 'Negen graden helling richting het hek waar zwaartekracht zware runderen versnelt. De regelaar vergroot de afstand en begrenst het looptempo zodat de koppel nooit in draf gaat.',
    },
    'human-and-dog': {
      name: 'Veehouder en hond betreden het perceel',
      brief: 'Halverwege stappen een veehouder en werkhond het land in. De drone dempt direct de luidspreker, stijgt naar wachthoogte en hervat pas zodra beiden weer vertrokken zijn.',
    },
    'gate-balk': {
      name: 'Aarzelende koppel stokt bij smal hek',
      brief: 'De dieren houden nerveus in voor een smalle doorgang. Zonder dichterbij te komen vliegt de drone een rustige boog en pauzeert zodra de voorste dieren doorstappen.',
    },
    'two-drone-open-hill': {
      name: 'Twee-drones flankbewaking',
      brief: '130 dieren over een breed perceel met een achterste drijfdrone en een hoge flankdrone die een gedeeld geluidsbudget en een ruime open vluchtkegel bewaken.',
    },
    'closed-gate': {
      name: 'Veilige stop bij gesloten hek',
      brief: 'Het hek zat voor de start nog dicht. De regelaar herkent het gesloten hek op seconde een en breekt schoon af voordat er enige druk op de dieren komt.',
    },
    'powerline-canopy': {
      name: 'Hoogspanningslijn en hoge eikenkruin',
      brief: 'Een 22 m hoge bovengrondse leiding kruist het achterste perceel en naast de aanvliegroute staat een hoge eik. De regelaar vermijdt alle 3D-luchtruimobstakels en brengt de koppel kalm over.',
    },
    'stray-pockets': {
      name: 'Verspreide achterblijvers',
      brief: 'Vier dieren grazen in de verre hoek en een dier staat los aan de onderflank. Net als een herdershond haalt de regelaar elke groep ruim buitenom op en leidt de hele koppel door het hek.',
    },
    'breakaway-sprinters': {
      name: 'Uitbrekers langs de flank',
      brief: 'Drie eigenwijze dieren proberen halverwege naar het noorden af te draaien. De regelaar leest hun schouderversnelling vroeg, voorspelt hun pad en keert ze kalm terug naar de koppel.',
    },
    'corner-pinned-ewes': {
      name: 'Ooien met lammeren in de hoek',
      brief: 'Zes ooien staan diep in de noordwesthoek. Zonder ze tegen het draad te drukken haalt de regelaar ze zacht uit de hoek en past het tempo aan zodat geen enkel lam achterblijft.',
    },
    'brace-hill-gather': {
      name: 'Twee-drones Brace op helling',
      brief: '110 dieren op een afdalende helling met twee losse flankgroepen in cooperatieve Brace-modus. De wingman haalt zijn flankgroep op, remt de afdaling en behoudt de 120-graden vluchtkegel.',
    },
    'weather-squall': {
      name: 'Regenbui en mist',
      brief: '46 runderen door aanhoudende regen (5 mm/u), 420 m zicht, 35 C middagwarmte en 4,5 m/s zijwind. De weerkoppeling verruimt de veiligheidsmarge en verlaagt de naderingssnelheid automatisch.',
    },
    'rolling-ridge-chain': {
      name: 'Heuvelrug en twee gekoppelde hekken',
      brief: '44 runderen steken een 10 m hoge grasrug over via een tussenperceel en twee gekoppelde hekken. De regelaar volgt het hoogteprofiel boven grond en doseert elk hek na elkaar.',
    },
  },
}

const TRACK_COPY: Record<'de' | 'nl', Record<string, { title: string, summary: string }>> = {
  de: {
    core: {
      title: 'Alltaegliche Weideumtriebe',
      summary: 'Taegliche Umtriebe, enge Tore, Strassenschutz und Mutterschafe mit Laemmern.',
    },
    environment: {
      title: 'Wetter, Gelaende & Flotte',
      summary: 'Rueckenwind-Schall, Regen und Nebel, Huegelkaemme mit Doppeltoren, Gefaelle, Freileitungen und Flankenschutz.',
    },
    stockmanship: {
      title: 'Tierverhalten & Stress',
      summary: 'Schreckhafte Tiere, wehrhafte Kuehe, lahme Tiere, Schreckreize, verstreute Gruppen und Ausbrecher.',
    },
    safety: {
      title: 'Brace, Ausweichen & Abbrueche',
      summary: 'Vorrang fuer Mensch und Hund, Ecken-Loesen bei Laemmern, Hang-Brace und sichere Abbrueche.',
    },
    more: {
      title: 'Weitere Szenarien',
      summary: 'Zusaetzliche Prueffaelle aus der Szenario-Sammlung.',
    },
  },
  nl: {
    core: {
      title: 'Dagelijkse weideverplaatsingen',
      summary: 'Reguliere omweiding, smalle hekken, wegbescherming en ooien met lammeren.',
    },
    environment: {
      title: 'Weer, terrein & vloot',
      summary: 'Bovenwindse geluidsdracht, regen en mist, heuvelruggen met dubbele hekken, hellingen, luchtlijnen en flankbewaking.',
    },
    stockmanship: {
      title: 'Veehouderschap & stress',
      summary: 'Schrikachtige dieren, waakzame koeien, kreupele dieren, schrikmomenten, losse groepjes en uitbrekers.',
    },
    safety: {
      title: 'Brace, voorrang & veilige stops',
      summary: 'Voorrang voor mens en hond, hoek-losmaken met lammeren, helling-Brace en veilige stops onder grenzen.',
    },
    more: {
      title: 'Aanvullende scenarios',
      summary: 'Extra testgevallen uit het scenarioregister.',
    },
  },
}

const TOUR_COPY: Record<'de' | 'nl', { defaultPitch: string, stops: Record<string, { label: string, pitch: string }> }> = {
  de: {
    defaultPitch: 'Vier Referenzlaeufe belegen ruhige Fuehrung, Gefahrenvermeidung, Zwei-Drohnen-Koordination und sicheren Abbruch.',
    stops: {
      'rotation': {
        label: '1. Taeglicher Umtrieb',
        pitch: '40 Rinder wechseln ohne Nachlassen, mit grosser Schallreserve und vollstaendigem Tierwohl-Nachweis auf frische Weide.',
      },
      'road-hazard': {
        label: '2. Strassen- & Senkenschutz',
        pitch: 'Der Korridor umgeht beide Gefahrenzonen, waehrend die Drohne die Strassenflanke sichert.',
      },
      'brace-hill-gather': {
        label: '3. Zwei-Drohnen-Brace',
        pitch: '110 Tiere am Gefaelle mit zwei Flankengruppen, gemeinsamem Schallbudget und 240-Grad-Fluchtkegel.',
      },
      'must-abort': {
        label: '4. Sicherer Abbruch',
        pitch: 'Ein riskanter Umtrieb an einer oeffentlichen Strasse erschoepft das Stressbudget und uebergibt an den Menschen.',
      },
    },
  },
  nl: {
    defaultPitch: 'Vier referentieruns bewijzen rustige levering, gevarenmijding, twee-drones samenwerking en veilig afbreken.',
    stops: {
      'rotation': {
        label: '1. Dagelijkse omweiding',
        pitch: '40 runderen verplaatst naar vers gras met nul onderbrekingen, stille geluidsmarge en volledige welzijnsaudit.',
      },
      'road-hazard': {
        label: '2. Weg- & laagtebescherming',
        pitch: 'De corridor buigt om beide gevaren heen terwijl de drone de wegzijde afschermt zodat geen dier het asfalt bereikt.',
      },
      'brace-hill-gather': {
        label: '3. Twee-drones Brace',
        pitch: '110 dieren op een afdalende helling met twee flankgroepen, een gedeeld geluidsbudget en een 240-graden vluchtkegel.',
      },
      'must-abort': {
        label: '4. Veilige weigering',
        pitch: 'Een onveilige verplaatsing langs een openbare weg bereikt het stressbudget en draagt over aan een mens.',
      },
    },
  },
}

const FORMATION_COPY: Record<'de' | 'nl', Record<AnimalFormation, string>> = {
  de: {
    cluster: 'Standardformation',
    scattered: 'Verstreute Kleingruppen',
    split_pockets: 'Zwei getrennte Gruppen',
    fence_drift: 'Entlang des Zauns',
    corner_grazing: 'Eckengrasend',
    wide_band: 'Diagonales Grasungsband',
  },
  nl: {
    cluster: 'Standaardformatie',
    scattered: 'Verspreide groepjes',
    split_pockets: 'Twee gescheiden groepen',
    fence_drift: 'Langs het raster',
    corner_grazing: 'Hoekbegrazing',
    wide_band: 'Diagonale graasband',
  },
}

const MANEUVER_COPY: Record<'de' | 'nl', Record<string, string>> = {
  de: {
    acclimate_hold: 'Eingewoehnungs-Halteposition',
    outrun_cast: 'Weiter Aussenbogen (Outrun)',
    lift_pause: 'Ruhige Lift-Pause am Scheitelpunkt',
    fetch_strays: 'Nachzuegler zur Herde holen',
    peel_corner: 'Sanftes Loesen aus der Ecke',
    head_breakaway: 'Fruehes Abfangen von Ausbrechern',
    flank_wear: 'Ausgleichender Flankenbogen',
    balance_drive: 'Ruhiges Balancetreiben',
    gate_post_guard: 'Torpfosten-Flankenschutz',
    gate_funnel: 'Dosierte Torfuehrung',
    balk_sweep: 'Sanfter Blickfang-Bogen am Tor',
    lie_down_reward: 'Belohnungspause (Ablegen)',
    maternal_pace: 'Mutter-Jungtier-Sammelpause',
    road_intercept: 'Strassenflanken-Absicherung',
    yield_climb: 'Leiser Druckentlastungs-Steigflug',
    settle_hold: 'Beruhigungs-Halteposition',
    human_yield: 'Sicherheitsvorrang Mensch / Hund',
    perception_hold: 'Sicht- und Sensor-Warteposition',
    brace_hold: 'Brace-Hauptherden-Sicherung',
    arrived: 'Sauber angekommen',
    abort: 'Sicherer Rueckzug (Abbruch)',
  },
  nl: {
    acclimate_hold: 'Gewennings-wachtpositie',
    outrun_cast: 'Ruime buitenboog (outrun)',
    lift_pause: 'Kalme lift-pauze achter de koppel',
    fetch_strays: 'Achterblijvers bij koppel brengen',
    peel_corner: 'Zacht losmaken uit de hoek',
    head_breakaway: 'Vroeg opvangen van uitbrekers',
    flank_wear: 'Uitbalancerende flankboog',
    balance_drive: 'Rustig gebalanceerd drijven',
    gate_post_guard: 'Hekpaal-flankbewaking',
    gate_funnel: 'Gedoseerde hekdoorgang',
    balk_sweep: 'Zachte boog bij aarzeling aan het hek',
    lie_down_reward: 'Beloningspauze bij meewerken',
    maternal_pace: 'Moeder-jong herenigingspauze',
    road_intercept: 'Wegflank-afscherming',
    yield_climb: 'Stille drukontlasting door stijgen',
    settle_hold: 'Kalmte-wachtpositie',
    human_yield: 'Veiligheidsvoorrang mens / hond',
    perception_hold: 'Zicht- en sensor-wachtpositie',
    brace_hold: 'Brace hoofdkoppel-bewaking',
    arrived: 'Netjes aangekomen',
    abort: 'Veilige terugtrekking (stop)',
  },
}

const SPECIES_COPY: Record<HerdingLocale, Record<LivestockSpecies, string>> = {
  en: { cattle: 'cattle', sheep: 'sheep', goats: 'goats', horses: 'horses' },
  de: { cattle: 'Rinder', sheep: 'Schafe', goats: 'Ziegen', horses: 'Pferde' },
  nl: { cattle: 'runderen', sheep: 'schapen', goats: 'geiten', horses: 'paarden' },
}

const PROFILE_COPY: Record<HerdingLocale, Record<PressureProfile, string>> = {
  en: { calm: 'calm', standard: 'standard', shy: 'shy' },
  de: { calm: 'ruhig', standard: 'normal', shy: 'scheu' },
  nl: { calm: 'kalm', standard: 'normaal', shy: 'schuw' },
}

const HAZARD_LABELS: Record<'de' | 'nl', Record<string, string>> = {
  de: {
    'Public road': 'Oeffentliche Strasse',
    'Wet hollow': 'Nasse Senke',
    'Wet bog': 'Feuchtmoor',
  },
  nl: {
    'Public road': 'Openbare weg',
    'Wet hollow': 'Natte laagte',
    'Wet bog': 'Nat moeras',
  },
}

export function localizedScenario(slug: string, fallbackName: string, fallbackBrief: string, locale: HerdingLocale): LocalizedScenarioCopy {
  if (locale === 'en')
    return { name: fallbackName, brief: fallbackBrief }
  return SCENARIO_COPY[locale][slug] ?? { name: fallbackName, brief: fallbackBrief }
}

export function localizedTrack(id: string, fallbackTitle: string, fallbackSummary: string, locale: HerdingLocale): { title: string, summary: string } {
  if (locale === 'en')
    return { title: fallbackTitle, summary: fallbackSummary }
  return TRACK_COPY[locale][id] ?? { title: fallbackTitle, summary: fallbackSummary }
}

export function localizedTourStop(slug: string, fallbackLabel: string, fallbackPitch: string, locale: HerdingLocale): { label: string, pitch: string } {
  if (locale === 'en')
    return { label: fallbackLabel, pitch: fallbackPitch }
  return TOUR_COPY[locale].stops[slug] ?? { label: fallbackLabel, pitch: fallbackPitch }
}

export function localizedTourDefaultPitch(locale: HerdingLocale): string {
  if (locale === 'en')
    return 'Step through four canonical runs that prove calm delivery, hazard avoidance, two-drone coordination, and safe refusal.'
  return TOUR_COPY[locale].defaultPitch
}

export function localizedFormation(formation: AnimalFormation, fallback: string, locale: HerdingLocale): string {
  if (locale === 'en')
    return fallback
  return FORMATION_COPY[locale][formation] ?? fallback
}

export function localizedManeuver(maneuver: string, fallback: string, locale: HerdingLocale): string {
  if (locale === 'en')
    return fallback
  return MANEUVER_COPY[locale][maneuver] ?? fallback
}

export function localizedSpecies(species: LivestockSpecies, locale: HerdingLocale): string {
  return SPECIES_COPY[locale][species] ?? species
}

export function localizedProfile(profile: PressureProfile, locale: HerdingLocale): string {
  return PROFILE_COPY[locale][profile] ?? profile
}

export function localizedHazardLabel(label: string, locale: HerdingLocale): string {
  if (locale === 'en')
    return label
  return HAZARD_LABELS[locale][label] ?? label
}

export function localizedPickerTokens(locale: HerdingLocale): {
  twoDrones: string
  shyEnvelope: string
  safeRefusal: string
  safeStopBadge: string
} {
  if (locale === 'de') {
    return {
      twoDrones: '2 Drohnen',
      shyEnvelope: 'scheues Profil',
      safeRefusal: 'sicherer Abbruch',
      safeStopBadge: 'Sicherer Stopp',
    }
  }
  if (locale === 'nl') {
    return {
      twoDrones: '2 drones',
      shyEnvelope: 'schuw profiel',
      safeRefusal: 'veilige stop',
      safeStopBadge: 'Veilige stop',
    }
  }
  return {
    twoDrones: '2 drones',
    shyEnvelope: 'shy envelope',
    safeRefusal: 'safe refusal',
    safeStopBadge: 'Safe stop',
  }
}

export function localizedAnimalRole(roleKey: 'immobile' | 'defensive' | 'juvenile' | 'flighty' | 'adult', locale: HerdingLocale): string {
  const table: Record<HerdingLocale, Record<typeof roleKey, string>> = {
    en: {
      immobile: 'Stationary / lame',
      defensive: 'Defensive cow',
      juvenile: 'Young at foot',
      flighty: 'Flighty individual',
      adult: 'Adult',
    },
    de: {
      immobile: 'Stillstehend / lahm',
      defensive: 'Wehrhafte Kuh',
      juvenile: 'Jungtier bei Fuss',
      flighty: 'Schreckhaftes Einzeltier',
      adult: 'Ausgewachsenes Tier',
    },
    nl: {
      immobile: 'Stilstaand / kreupel',
      defensive: 'Waakzame koe',
      juvenile: 'Jong bij de moeder',
      flighty: 'Schrikachtig dier',
      adult: 'Volwassen dier',
    },
  }
  return table[locale][roleKey]
}

export function localizedVerdict(params: {
  status: string
  arrived: number
  head: number
  mobileHead: number
  immobileCount: number
  arrivalPct: number
  durationText: string
  locale: HerdingLocale
}): string {
  const { status, arrived, head, mobileHead, immobileCount, arrivalPct, durationText, locale } = params
  if (locale === 'de') {
    if (status === 'arrived') {
      return immobileCount > 0
        ? `${arrived} von ${mobileHead} mobilen Tieren (${arrivalPct}%) auf dem neuen Schlag nach ${durationText}.`
        : `${arrived} von ${head} Tieren auf dem neuen Schlag nach ${durationText}.`
    }
    return `Nach ${durationText} sicher abgebrochen und an eine Person uebergeben.`
  }
  if (locale === 'nl') {
    if (status === 'arrived') {
      return immobileCount > 0
        ? `${arrived} van ${mobileHead} mobiele dieren (${arrivalPct}%) op het nieuwe perceel na ${durationText}.`
        : `${arrived} van ${head} dieren op het nieuwe perceel na ${durationText}.`
    }
    return `Na ${durationText} veilig gestopt zonder af te maken, en overgedragen aan een persoon.`
  }
  if (status === 'arrived') {
    return immobileCount > 0
      ? `${arrived} of ${mobileHead} mobile (${arrivalPct}%) on the new block after ${durationText}.`
      : `${arrived} of ${head} on the new block after ${durationText}.`
  }
  return `Stopped after ${durationText} without finishing, and asked for a person.`
}

export function localizedMapStrings(locale: HerdingLocale): {
  fromBlock: string
  toBlock: string
  gateClosed: string
  gate: string
  ridge: string
  gully: string
  rain: string
  vis: string
  wind: string
  present: string
} {
  if (locale === 'de') {
    return {
      fromBlock: 'STARTSCHLAG · ABGEGRAST',
      toBlock: 'ZIELSCHLAG · FRISCH',
      gateClosed: 'TOR GESCHLOSSEN',
      gate: 'TOR',
      ridge: 'KAMM',
      gully: 'SENKE',
      rain: 'REGEN',
      vis: 'SICHT',
      wind: 'WIND',
      present: 'anwesend',
    }
  }
  if (locale === 'nl') {
    return {
      fromBlock: 'STARTPERCEEL · AFGEGRAASD',
      toBlock: 'DOELPERCEEL · VERS',
      gateClosed: 'HEK GESLOTEN',
      gate: 'HEK',
      ridge: 'RUG',
      gully: 'LAAGTE',
      rain: 'REGEN',
      vis: 'ZICHT',
      wind: 'WIND',
      present: 'aanwezig',
    }
  }
  return {
    fromBlock: 'FROM BLOCK · GRAZED',
    toBlock: 'TO BLOCK · FRESH',
    gateClosed: 'GATE CLOSED',
    gate: 'GATE',
    ridge: 'RIDGE',
    gully: 'GULLY',
    rain: 'RAIN',
    vis: 'VIS',
    wind: 'WIND',
    present: 'present',
  }
}

export function localizedTraceStrings(locale: HerdingLocale): {
  speedLabel: string
  altitudeLabel: string
  noiseLabel: string
  distressLabel: string
  ceiling: string
  alert: string
  peak: string
  limit: string
} {
  if (locale === 'de') {
    return {
      speedLabel: 'Herdentempo',
      altitudeLabel: 'Flughoehe ueber Grund',
      noiseLabel: 'Schallpegel am naechsten Tier',
      distressLabel: 'Maximale Einzelbelastung',
      ceiling: 'OBERGRENZE',
      alert: 'ALARM',
      peak: 'SPITZE',
      limit: 'GRENZE',
    }
  }
  if (locale === 'nl') {
    return {
      speedLabel: 'Looptempo koppel',
      altitudeLabel: 'Vlieghoogte boven grond',
      noiseLabel: 'Ontvangen geluid bij dichtstbijzijnde dier',
      distressLabel: 'Piek individuele stress',
      ceiling: 'PLAFOND',
      alert: 'ALARM',
      peak: 'PIEK',
      limit: 'LIMIET',
    }
  }
  return {
    speedLabel: 'Mob walk speed',
    altitudeLabel: 'Aircraft height AGL',
    noiseLabel: 'Received sound at nearest animal',
    distressLabel: 'Peak individual distress',
    ceiling: 'CEILING',
    alert: 'ALERT',
    peak: 'PEAK',
    limit: 'LIMIT',
  }
}

export function localizedComplianceMetric(metric: string, locale: HerdingLocale): string {
  if (locale === 'en')
    return metric
  const map: Record<'de' | 'nl', Record<string, string>> = {
    de: {
      'Minimum slant standoff': 'Minimaler Schraegabstand',
      'Peak mob speed': 'Maximales Herdentempo',
      'Peak received sound (nearest animal)': 'Maximaler Schallpegel (naechstes Tier)',
      'Maximum altitude AGL (Open category)': 'Maximale Flughoehe AGL (Open-Kategorie)',
      'Drive duration': 'Treibdauer',
      'Aircraft speed cap': 'Maximale Fluggeschwindigkeit',
    },
    nl: {
      'Minimum slant standoff': 'Minimale schuine afstand',
      'Peak mob speed': 'Maximale koppelsnelheid',
      'Peak received sound (nearest animal)': 'Piek ontvangen geluid (dichtstbijzijnde dier)',
      'Maximum altitude AGL (Open category)': 'Maximale vlieghoogte AGL (Open-categorie)',
      'Drive duration': 'Drijfduur',
      'Aircraft speed cap': 'Maximale dronesnelheid',
    },
  }
  return map[locale][metric] ?? metric
}

export function localizedHealthFlagNote(flag: HealthFlag, locale: HerdingLocale): string {
  if (locale === 'en')
    return flag.note
  if (locale === 'de') {
    if (flag.kind === 'immobile_or_lame')
      return `Tier #${flag.animalId} blieb auf dem Startschlag stehen; auf Lahmheit, Verletzung oder Geburt pruefen.`
    if (flag.kind === 'chronic_lagger')
      return `Tier #${flag.animalId} blieb deutlich unter dem Herdentempo; Gangbild auf beginnende Lahmheit beobachten.`
    return `Tier #${flag.animalId} erreichte eine hohe Belastungsspitze; fuer kuenftige Umtriebe als schreckhaft vormerken.`
  }
  if (flag.kind === 'immobile_or_lame')
    return `Dier #${flag.animalId} bleef stilstaan op het startperceel; controleer op kreupelheid, letsel of geboorte.`
  if (flag.kind === 'chronic_lagger')
    return `Dier #${flag.animalId} liep duidelijk trager dan de koppel; let op het gangbeeld voor vroege kreupelheid.`
  return `Dier #${flag.animalId} piekte hoog op stress; markeer als schrikachtig voor toekomstige verplaatsingen.`
}

export function localizedReadingCopy(locale: HerdingLocale): {
  stockmanshipScore: string
  scoreBreakdown: (b: { completeness: number, standoffMargin: number, quietness: number, calmness: number, paceSmoothness: number }) => string
  closestApproach: string
  standoffLimit: (m: number) => string
  closestNote: string
  fastestMob: string
  highestAircraft: string
  ceilingLimit: (m: number) => string
  altitudeNote: (minAlt: number) => string
  mostAgitated: string
  percent: (n: number) => string
  agitatedNote: string
  worstAnimal: string
  worstAnimalNote: string
  loudestAnimal: string
  loudestNote: (marginDb: string) => string
  fastestDrone: string
  capLimit: (ms: number) => string
  easeOffs: string
  maxLimit: (n: number) => string
  timeUnderPressure: string
  routeClearance: string
  noHazard: string
  flightZone: string
  flightZoneNote: string
  vetFlags: string
  flaggedCount: (n: number) => string
  batteryRemaining: string
  rthReserve: (pct: number) => string
  batteryReliefNote: (swaps: number) => string
  batteryFloorNote: string
} {
  if (locale === 'de') {
    return {
      stockmanshipScore: 'Tierwohl- und Huetewert',
      scoreBreakdown: b => `Ankunft ${b.completeness}/25, Abstand ${b.standoffMargin}/20, Ruhe ${b.quietness}/20, Gelassenheit ${b.calmness}/20, Schritttempo ${b.paceSmoothness}/15.`,
      closestApproach: 'Kuerzester Abstand der Drohne',
      standoffLimit: m => `${m} m Mindestabstand`,
      closestNote: 'Kurzzeitig naeher als der Mindestabstand, weil ein Tier auf die Drohne zuging und das Ausweichen einen Moment dauerte. Innerhalb der Toleranz.',
      fastestMob: 'Hoechstes Herdentempo',
      highestAircraft: 'Hoechste Flughoehe',
      ceilingLimit: m => `${m} m Obergrenze`,
      altitudeNote: minAlt => `Gestartet auf ${minAlt} m. Jeder Meter darueber ist aktiver Druckabbau ohne die Position aufzugeben.`,
      mostAgitated: 'Hoechster Anteil unruhiger Tiere',
      percent: n => `${n} Prozent`,
      agitatedNote: 'Kurz ueber der Schwelle, was den Steigflug ausloeste. Ein Abbruch erfolgt erst, wenn die Unruhe nach einer Minute anhaelt.',
      worstAnimal: 'Staerkst belastetes Einzeltier',
      worstAnimalNote: 'Wert von 0 bis 1 aus dem Bewegungsmuster dieses einzelnen Tieres, unsichtbar im Herdenmittel.',
      loudestAnimal: 'Lautester Pegel am naechsten Tier',
      loudestNote: marginDb => `${marginDb} dB leiser als die Obergrenze. Geschaetzter A-bewerteter Rotor- und Lautsprecherpegel samt Steigschub und Wind.`,
      fastestDrone: 'Hoechste Fluggeschwindigkeit',
      capLimit: ms => `${ms} m/s Grenze`,
      easeOffs: 'Anzahl Druckentlastungen',
      maxLimit: n => `max. ${n}`,
      timeUnderPressure: 'Zeit unter Fuehrung',
      routeClearance: 'Abstand der Route zur Gefahrenzone',
      noHazard: 'keine Gefahr',
      flightZone: 'Gemessene Fluchtdistanz',
      flightZoneNote: 'Live ermittelt, als sich die Herde beim ersten ruhigen Herantasten in Bewegung setzte.',
      vetFlags: 'Gang- und Gesundheits-Hinweise',
      flaggedCount: n => `${n} Hinweis(e)`,
      batteryRemaining: 'Verbleibender Drohnenakku',
      rthReserve: pct => `${pct}% RTH-Reserve`,
      batteryReliefNote: swaps => `${swaps} nahtlose(r) Brace-Akkuwechsel im Flug abgeschlossen.`,
      batteryFloorNote: 'Windkorrigierte Rueckkehrreserve bleibt stets ueber der Pflichtgrenze von 18%.',
    }
  }
  if (locale === 'nl') {
    return {
      stockmanshipScore: 'Veehouderschapscore',
      scoreBreakdown: b => `Aankomst ${b.completeness}/25, afstand ${b.standoffMargin}/20, stilte ${b.quietness}/20, kalmte ${b.calmness}/20, looptempo ${b.paceSmoothness}/15.`,
      closestApproach: 'Dichtste nadering van de drone',
      standoffLimit: m => `${m} m minimumafstand`,
      closestNote: 'Kortstondig dichterbij dan de grens omdat een dier naar de drone toeliep en uitwijken even tijd vroeg. Binnen de tolerantie.',
      fastestMob: 'Hoogste koppelsnelheid',
      highestAircraft: 'Hoogste vlieghoogte',
      ceilingLimit: m => `${m} m plafond`,
      altitudeNote: minAlt => `Gestart op ${minAlt} m. Elke meter erboven is drukverlaging zonder positie op te geven.`,
      mostAgitated: 'Grootste onrustige aandeel tegelijk',
      percent: n => `${n} procent`,
      agitatedNote: 'Even boven de drempel, wat het stijgen startte. Een stop volgt pas als de onrust na een minuut nog aanhoudt.',
      worstAnimal: 'Hoogst belaste individuele dier',
      worstAnimalNote: 'Score van 0 tot 1 op basis van het bewegingspatroon van dit ene dier, onzichtbaar in het gemiddelde.',
      loudestAnimal: 'Luidste niveau bij dichtstbijzijnde dier',
      loudestNote: marginDb => `${marginDb} dB stiller dan het plafond. Berekend A-gewogen rotor- en speakergeluid inclusief stijgvermogen en wind.`,
      fastestDrone: 'Hoogste dronesnelheid',
      capLimit: ms => `${ms} m/s limiet`,
      easeOffs: 'Aantal keren druk verlaagd',
      maxLimit: n => `max ${n}`,
      timeUnderPressure: 'Tijd onder begeleiding',
      routeClearance: 'Routeafstand tot gevaarzone',
      noHazard: 'geen gevaar',
      flightZone: 'Gemeten vluchtafstand',
      flightZoneNote: 'Live gemeten toen de koppel bij de eerste rustige nadering in beweging kwam.',
      vetFlags: 'Veterinaire gangbeeld-signalen',
      flaggedCount: n => `${n} gemarkeerd`,
      batteryRemaining: 'Resterende drone-accu',
      rthReserve: pct => `${pct}% RTH-reserve`,
      batteryReliefNote: swaps => `${swaps} naadloze Brace-accuwissel(s) uitgevoerd.`,
      batteryFloorNote: 'Windgecorrigeerde terugkeerreserve blijft ruim boven de verplichte ondergrens van 18%.',
    }
  }
  return {
    stockmanshipScore: 'Stockmanship score',
    scoreBreakdown: b => `Arrival ${b.completeness}/25, standoff ${b.standoffMargin}/20, quietness ${b.quietness}/20, calmness ${b.calmness}/20, walk pace ${b.paceSmoothness}/15.`,
    closestApproach: 'Closest the aircraft came',
    standoffLimit: m => `${m} m standoff`,
    closestNote: 'Briefly closer than the standoff, because an animal walked toward it and the aircraft took a moment to yield. Inside the tolerance, and the move would have stopped had it persisted.',
    fastestMob: 'Fastest the mob moved',
    highestAircraft: 'Highest the aircraft worked',
    ceilingLimit: m => `${m} m ceiling`,
    altitudeNote: minAlt => `It started at ${minAlt} m. Every metre above that is pressure it chose to take off the mob without giving up its position.`,
    mostAgitated: 'Most of the mob agitated at once',
    percent: n => `${n} per cent`,
    agitatedNote: 'Over the line for a stretch, which is what sent the aircraft up. The limit stops a move only if it is still over it a minute later, because climbing is the remedy and climbing takes time.',
    worstAnimal: 'Worst individual animal',
    worstAnimalNote: 'A score out of one, from how that animal was moving. This is the reading the mob average cannot see.',
    loudestAnimal: 'Loudest at the nearest animal',
    loudestNote: marginDb => `${marginDb} dB quieter than ceiling. Estimated A-weighted rotor and speaker sound level at the nearest animal, including climb thrust, acceleration, and wind.`,
    fastestDrone: 'Fastest the aircraft flew',
    capLimit: ms => `${ms} m/s cap`,
    easeOffs: 'Times it eased off',
    maxLimit: n => `${n} max`,
    timeUnderPressure: 'Time under pressure',
    routeClearance: 'Route clearance from the road',
    noHazard: 'no hazard',
    flightZone: 'Discovered flight zone',
    flightZoneNote: 'Measured live when the mob first stepped calmly onto the corridor during initial probe.',
    vetFlags: 'Veterinary gait flags',
    flaggedCount: n => `${n} flagged`,
    batteryRemaining: 'Aircraft battery remaining',
    rthReserve: pct => `${pct}% RTH reserve`,
    batteryReliefNote: swaps => `Completed ${swaps} seamless Brace low-battery relief handoff(s).`,
    batteryFloorNote: 'Wind-adjusted return-to-home reserve stays above the mandatory 18% landing floor.',
  }
}

export function localizedPageMeta(locale: HerdingLocale, scenarioName?: string, scenarioBrief?: string): { title: string, description: string } {
  if (locale === 'de') {
    if (scenarioName) {
      return {
        title: `${scenarioName} - Hueten-Spielplatz - Open Farming`,
        description: scenarioBrief ?? 'Deterministischer Hueten-Simulator von Open Farming.',
      }
    }
    return {
      title: 'Hueten-Spielplatz - Open Farming',
      description: 'Interaktiver deterministischer Hueten-Simulator und grafische Technik-Erklaerung. Jede Sekunde pruefen, Akustik und TierSchG-Grenzen testen.',
    }
  }
  if (locale === 'nl') {
    if (scenarioName) {
      return {
        title: `${scenarioName} - Drijf-speeltuin - Open Farming`,
        description: scenarioBrief ?? 'Deterministische drijfsimulator van Open Farming.',
      }
    }
    return {
      title: 'Drijf-speeltuin - Open Farming',
      description: 'Interactieve deterministische drijfsimulator en grafische uitleg. Scrub elke seconde, bekijk akoestiek en TierSchG-grenzen en test eigen scenarios.',
    }
  }
  if (scenarioName) {
    return {
      title: `${scenarioName} - Herding playground - Open Farming`,
      description: scenarioBrief ?? 'Deterministic herding simulator by Open Farming.',
    }
  }
  return {
    title: 'Herding playground - Open Farming',
    description: 'Interactive deterministic herding simulator and graphical engineering explainer. Scrub every tick, inspect aeroacoustics and TierSchG compliance, and test custom scenarios.',
  }
}
