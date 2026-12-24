/**
 * Multilingual copy tables (EN / DE / NL) for server-generated herding
 * playground runs, TierSchG §3 compliance checks, veterinary flags, 4-lane
 * instrument traces, black-box timeline logs, abort reasons, and SVG labels.
 */

import { metaDescription, metaTitle } from '../page-meta'
import type { LivestockSpecies, PressureProfile } from './envelope'
import type { AirspaceObstacle, ObstacleTrack, PastureAttractor } from './pilot-types'
import type { FlightLogEntry } from './recorder'
import type { AnimalFormation } from './sim'
import type { HealthFlag } from './welfare-report'
import { formatFixed, formatNumber } from '../translations'

export type HerdingLocale = 'en' | 'de' | 'nl'

type AirspaceObstacleKind = AirspaceObstacle['kind']
type PastureAttractorKind = PastureAttractor['kind']
type VisitorKind = ObstacleTrack['kind']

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
      brief: 'Der tägliche Auftrag. Vierzig Tiere werden von einer abgegrasten Parzelle durch ein Tor auf frischen Aufwuchs geführt, langsam, leise und ohne Hindernisse.',
    },
    'narrow-gate': {
      name: 'Das enge Tor',
      brief: 'Siebzig Tiere ziehen durch eine schmale Zaunöffnung. Das Luftfahrzeug dosiert den Nachschub, damit sich am Pfosten nichts staut, und bleibt bis zum Schluss hinter der Nachhut.',
    },
    'road-hazard': {
      name: 'Die Straße am Vorgewende',
      brief: 'Entlang der Oberkante beider Parzellen verläuft eine öffentliche Straße und im Zielblock liegt eine nasse Senke. Der Korridor weicht beiden aus und die Drohne sichert die Straßenflanke.',
    },
    'shy-mob': {
      name: 'Mutterschafe mit Lämmern',
      brief: 'Eng gebundene Mutter-Lamm-Paare, die keinen Druck vertragen. Das scheue Profil hält 47 dB(A) Obergrenze, fliegt unter 1,1 m/s, hält Zusatzhöhe und wartet auf jedes Lamm.',
    },
    'spooked': {
      name: 'Ein Tier scheut',
      brief: 'Eine gewöhnliche Herde mit schreckhaften Einzeltieren, die ausbrechen und Nachbarn anstecken. Die Drohne stoppt sofort, steigt leise im Schallbudget, lässt Ruhe einkehren und beendet den Umtrieb.',
    },
    'must-abort': {
      name: 'Der Umtrieb, der abbrechen muss',
      brief: 'Eine scheue Herde aus 130 Tieren mit 30 Prozent schreckhaften Tieren und dem einzigen Tor direkt an einer Straße. Statt die Tiere zu drängen, erschöpft der Regler sein Stressbudget und zieht sich leise zurück.',
    },
    'upwind-gusts': {
      name: 'Rückenwind auf eine scheue Herde',
      brief: 'Ein Westwind mit 5,5 m/s trägt den Rotorschall direkt in eine scheue Herde. Der Regler vergrößert den Abstand selbstständig, drosselt die Fluggeschwindigkeit und führt alle ruhig durchs Tor.',
    },
    'defensive-cow': {
      name: 'Wehrhafte Kuh geht auf die Drohne zu',
      brief: 'Zwei schützende Kühe drehen sich um und gehen direkt auf die Drohne zu. Der Regler erkennt die Annäherung sofort, weicht seitlich aus und steigt leise ohne den Mindestabstand zu verletzen.',
    },
    'lame-straggler': {
      name: 'Ein lahmes Tier bleibt zurück',
      brief: 'Eine Kuh steht still und verlässt den alten Schlag nicht. Der Regler erkennt sie als immobil, führt die übrige Herde ruhig hinüber ohne sie zu drängen und meldet ihre genaue Position.',
    },
    'collective-startle': {
      name: 'Plötzlicher Schreck mitten im Umtrieb',
      brief: 'Ein externer Reiz schreckt die gesamte Herde gleichzeitig auf. Weil die Belastung absolute Tempo- und Beschleunigungsspitzen prüft, friert die Drohne sofort ein und wartet bis alle wieder ruhig sind.',
    },
    'noisy-tracker': {
      name: 'Verrauschte Erkennung mit Aussetzern',
      brief: 'Realistisches 1,2 m Detektorrauschen und 8 Prozent kurze Aussetzer hinter Bäumen. Der Kalman-Filter glättet Spuren, überbrückt Verdeckungen und vergrößert die Sicherheitszone ohne Fehlalarm.',
    },
    'downhill-slope': {
      name: 'Bergab auf frische Weide',
      brief: 'Neun Grad Gefälle zum Tor, bei dem die Schwerkraft schwere Rinder beschleunigt. Der Regler vergrößert den Abstand und begrenzt das Tempo automatisch, damit niemand ins Traben gerät.',
    },
    'human-and-dog': {
      name: 'Mensch und Hund betreten die Weide',
      brief: 'Mitten im Umtrieb betreten Landwirt und Hütehund die Fläche. Die Drohne schaltet den Lautsprecher sofort stumm, steigt in die Sicherheitswarteposition und arbeitet erst weiter, wenn beide weg sind.',
    },
    'gate-balk': {
      name: 'Zögernde Herde stockt am schmalen Tor',
      brief: 'Die Tiere verharren nervös vor einer ungewohnten schmalen Öffnung. Statt den Abstand zu unterschreiten, fliegt die Drohne einen sanften Blickfang-Bogen und pausiert, sobald die ersten Tiere durchtreten.',
    },
    'two-drone-open-hill': {
      name: 'Zwei-Drohnen-Flankenschutz',
      brief: '130 Tiere über eine weite Weide mit einer Treibdrohne hinten und einer hohen Flankenschutzdrohne, die sich ein Schallbudget und einen breiten offenen Fluchtkegel teilen.',
    },
    'closed-gate': {
      name: 'Abbruch bei geschlossenem Tor',
      brief: 'Der Torriegel blieb vor dem Start geschlossen. Der Regler erkennt das verschlossene Tor im ersten Takt und bricht sauber ab, bevor irgendein Druck auf die Herde wirkt.',
    },
    'powerline-canopy': {
      name: 'Freileitung und hohe Baumkrone',
      brief: 'Eine 22 m hohe Stromleitung quert den hinteren Schlag und eine alte Eiche steht neben dem Anflug. Der Regler umfliegt alle 3D-Luftraumhindernisse und führt die Herde ruhig hinüber.',
    },
    'stray-pockets': {
      name: 'Verstreute Kleingruppen',
      brief: 'Vier Tiere grasen in der hinteren Ecke und ein Nachzügler steht an der unteren Flanke. Wie ein Hütehund holt der Regler jede Gruppe weit ausholend ab und führt alle geschlossen durchs Tor.',
    },
    'breakaway-sprinters': {
      name: 'Ausbrecher an der Flanke',
      brief: 'Drei eigensinnige Tiere versuchen mitten im Umtrieb an der Nordflanke abzudrehen. Der Regler erkennt ihre Schulterbeschleunigung früh, berechnet ihren Weg voraus und lenkt sie sanft zurück.',
    },
    'corner-pinned-ewes': {
      name: 'In der Ecke stehende Mutterschafe',
      brief: 'Sechs Mutterschafe mit Lämmern stehen tief in der Nordwestecke. Statt sie gegen den Zaun zu drücken, löst der Regler sie sanft aus der Ecke und wartet auf jedes Lamm.',
    },
    'brace-hill-gather': {
      name: 'Zwei-Drohnen-Brace am Hang',
      brief: '110 Tiere am Gefälle mit zwei abgesprengten Flankengruppen im kooperativen Brace-Modus. Der Wingman holt seine Gruppe ein, übernimmt die Hangbremse und wahrt stets den 120-Grad-Fluchtkegel.',
    },
    'weather-squall': {
      name: 'Regenböe und Nebel',
      brief: '46 Rinder bei anhaltendem Regen (5 mm/h), 420 m Sichtweite, 35 C Thermik und 4,5 m/s Seitenwind. Die Wetterkopplung erhöht die Sicherheitsreserve automatisch und drosselt das Anflugtempo.',
    },
    'rolling-ridge-chain': {
      name: 'Hügelkamm und zwei Tore in Folge',
      brief: '44 Rinder überqueren einen 10 m hohen Weidekamm durch einen Zwischentrieb und zwei hintereinanderliegende Tore. Der Regler folgt dem Geländeprofil über Grund und taktet beide Tore nacheinander.',
    },
    'equine-habituated': {
      name: 'Gewöhnte Pferdeherde (44 dB)',
      brief: 'Dreißig drohnengewöhnte Pferde unter dem strengen 44-dB(A)-Schalldeckel und 1,95-facher Fluchtdistanz. Die Drohne arbeitet hoch, leise und mit großem Abstand ohne jemals Eile auszulösen.',
    },
    'muddy-gusty-slope': {
      name: 'Aufgeweichter Boden & Windböen',
      brief: 'Vierzig Rinder auf nassem, schlammigem Boden unter stochastischen Ornstein-Uhlenbeck-Windböen. Der Regler drosselt das Schrittmaß gegen Ausrutschen und hält stille Schallreserve.',
    },
    'quiet-rth-failsafe': {
      name: 'Leise RTH-Rückkehr bei Akkureserve',
      brief: 'Die Drohne startet mit geringer Restladung und erreicht unterwegs ihre windkorrigierte RTH-Reserve. Statt über die Herde heimzufliegen, stoppt sie sauber und kehrt weiträumig leise zum Dock zurück.',
    },
    'wildlife-predator-alert': {
      name: 'Wildtier-Alarm nahe Lämmerherde',
      brief: 'Ein Wildtier kreuzt mitten im Umtrieb den Nordrand der Weide. Die Drohne steigt still in die Warteposition bis die Störung vorüber ist und führt alle Mutterschafe mit Lämmern ruhig weiter.',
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
      brief: '110 dieren op een afdalende helling met twee losse flankgroepen in coöperatieve Brace-modus. De wingman haalt zijn flankgroep op, remt de afdaling en behoudt de 120-graden vluchtkegel.',
    },
    'weather-squall': {
      name: 'Regenbui en mist',
      brief: '46 runderen door aanhoudende regen (5 mm/u), 420 m zicht, 35 C middagwarmte en 4,5 m/s zijwind. De weerkoppeling verruimt de veiligheidsmarge en verlaagt de naderingssnelheid automatisch.',
    },
    'rolling-ridge-chain': {
      name: 'Heuvelrug en twee gekoppelde hekken',
      brief: '44 runderen steken een 10 m hoge grasrug over via een tussenperceel en twee gekoppelde hekken. De regelaar volgt het hoogteprofiel boven grond en doseert elk hek na elkaar.',
    },
    'equine-habituated': {
      name: 'Gewende paardenkudde (44 dB)',
      brief: 'Dertig aan drones gewende paarden onder het strikte 44-dB(A)-plafond en 1,95x vluchtafstand. De drone werkt hoog, stil en ruim zonder ooit haast op te wekken.',
    },
    'muddy-gusty-slope': {
      name: 'Modderige grond & windvlagen',
      brief: 'Veertig runderen op natte, modderige bodem onder stochastische Ornstein-Uhlenbeck-windvlagen. De regelaar tempert het looptempo tegen uitglijden en behoudt ruime geluidsmarge.',
    },
    'quiet-rth-failsafe': {
      name: 'Stille RTH-terugkeer op accureserve',
      brief: 'De drone start met beperkte acculading en bereikt onderweg zijn windgecorrigeerde RTH-reserve. In plaats van over de koppel terug te vliegen, stopt hij netjes en keert ruim om het vee terug.',
    },
    'wildlife-predator-alert': {
      name: 'Wildalarm bij ooien met lammeren',
      brief: 'Een wild dier passeert halverwege langs de noordrand van het perceel. De drone klimt stil in wachtpositie tot de rust terugkeert en rondt het verweiden daarna zonder lammerscheiding af.',
    },
  },
}

const TRACK_COPY: Record<'de' | 'nl', Record<string, { title: string, summary: string }>> = {
  de: {
    core: {
      title: 'Alltägliche Weideumtriebe',
      summary: 'Tägliche Umtriebe, enge Tore, Straßenschutz, Mutterschafe mit Lämmern und Pferde.',
    },
    environment: {
      title: 'Wetter, Gelände & Flotte',
      summary: 'Rückenwind-Schall, Regen und Nebel, aufgeweichte Böden mit Böen, Hügelkämme mit Doppeltoren, Gefälle, Freileitungen und Flankenschutz.',
    },
    stockmanship: {
      title: 'Tierverhalten & Stress',
      summary: 'Schreckhafte Tiere, wehrhafte Kühe, lahme Tiere, Schreckreize, verstreute Gruppen und Ausbrecher.',
    },
    safety: {
      title: 'Brace, Ausweichen & Abbrüche',
      summary: 'Vorrang für Mensch und Hund, Ecken-Lösen bei Lämmern, Hang-Brace, stille RTH-Rückkehr und sichere Abbrüche.',
    },
    more: {
      title: 'Weitere Szenarien',
      summary: 'Zusätzliche Prüffälle aus der Szenario-Sammlung.',
    },
  },
  nl: {
    core: {
      title: 'Dagelijkse weideverplaatsingen',
      summary: 'Reguliere omweiding, smalle hekken, wegbescherming, ooien met lammeren en paarden.',
    },
    environment: {
      title: 'Weer, terrein & vloot',
      summary: 'Bovenwindse geluidsdracht, regen en mist, modderige grond met windvlagen, heuvelruggen met dubbele hekken, hellingen en luchtlijnen.',
    },
    stockmanship: {
      title: 'Veehouderschap & stress',
      summary: 'Schrikachtige dieren, waakzame koeien, kreupele dieren, schrikmomenten, losse groepjes en uitbrekers.',
    },
    safety: {
      title: 'Brace, voorrang & veilige stops',
      summary: 'Voorrang voor mens en hond, hoek-losmaken met lammeren, helling-Brace, stille RTH en veilige stops onder grenzen.',
    },
    more: {
      title: 'Aanvullende scenario\'s',
      summary: 'Extra testgevallen uit het scenarioregister.',
    },
  },
}

const TOUR_COPY: Record<'de' | 'nl', { defaultPitch: string, stops: Record<string, { label: string, pitch: string }> }> = {
  de: {
    defaultPitch: 'Vier Referenzläufe belegen ruhige Führung, Gefahrenvermeidung, Zwei-Drohnen-Koordination und sicheren Abbruch.',
    stops: {
      'rotation': {
        label: '1. Täglicher Umtrieb',
        pitch: '40 Rinder wechseln ohne Nachlassen, mit großer Schallreserve und vollständigem Tierwohl-Nachweis auf frische Weide.',
      },
      'road-hazard': {
        label: '2. Straßen- & Senkenschutz',
        pitch: 'Der Korridor umgeht beide Gefahrenzonen, während die Drohne die Straßenflanke sichert.',
      },
      'brace-hill-gather': {
        label: '3. Zwei-Drohnen-Brace',
        pitch: '110 Tiere am Gefälle mit zwei Flankengruppen, gemeinsamem Schallbudget und 240-Grad-Fluchtkegel.',
      },
      'must-abort': {
        label: '4. Sicherer Abbruch',
        pitch: 'Ein riskanter Umtrieb an einer öffentlichen Straße erschöpft das Stressbudget und übergibt an den Menschen.',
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
    acclimate_hold: 'Eingewöhnungs-Halteposition',
    outrun_cast: 'Weiter Außenbogen (Outrun)',
    lift_pause: 'Ruhige Lift-Pause am Scheitelpunkt',
    fetch_strays: 'Nachzügler zur Herde holen',
    peel_corner: 'Sanftes Lösen aus der Ecke',
    head_breakaway: 'Frühes Abfangen von Ausbrechern',
    flank_wear: 'Ausgleichender Flankenbogen',
    balance_drive: 'Ruhiges Balancetreiben',
    gate_post_guard: 'Torpfosten-Flankenschutz',
    gate_funnel: 'Dosierte Torführung',
    balk_sweep: 'Sanfter Blickfang-Bogen am Tor',
    lie_down_reward: 'Belohnungspause (Ablegen)',
    maternal_pace: 'Mutter-Jungtier-Sammelpause',
    road_intercept: 'Straßenflanken-Absicherung',
    yield_climb: 'Leiser Druckentlastungs-Steigflug',
    settle_hold: 'Beruhigungs-Halteposition',
    human_yield: 'Sicherheitsvorrang Mensch / Hund',
    perception_hold: 'Sicht- und Sensor-Warteposition',
    brace_hold: 'Brace-Hauptherden-Sicherung',
    arrived: 'Sauber angekommen',
    abort: 'Sicherer Rückzug (Abbruch)',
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
    'Public road': 'Öffentliche Straße',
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

export function localizedAbortReason(kind: string, fallback: string, locale: HerdingLocale): string {
  if (locale === 'en' || !fallback)
    return fallback
  const map: Record<'de' | 'nl', Record<string, string>> = {
    de: {
      gate_closed: 'Das Tor zwischen den Parzellen ist geschlossen; sofortiger Stopp vor jedem Druckaufbau.',
      stress_budget: 'Die Herde musste zu oft entlastet werden; das Stressbudget ist ausgeschöpft und die Drohne zieht sich leise zurück.',
      battery: 'Windkorrigierte RTH-Akkureserve erreicht; leiser Rückflug zum Dock außerhalb der Herde.',
      battery_rth: 'Windkorrigierte RTH-Akkureserve erreicht; leiser Rückflug zum Dock außerhalb der Herde.',
      quiet_hours: 'Nacht- oder Ruhezeitfenster aktiv; kein Umtrieb während geschützter Ruhezeiten.',
      duration: 'Die maximale Treibdauer wurde erreicht, ohne den Umtrieb abzuschließen; Übergabe an eine Person.',
      exclusion: 'Ein Tier näherte sich einer Sperrzone; sofortiger Abbruch und Rückzug.',
      distress: 'Anhaltende Unruhe in der Herde überschritt das Tierwohl-Limit; sofortiger Rückzug.',
      speed: 'Das Herdentempo überschritt anhaltend das Schritt-Limit; sofortiger Rückzug.',
      standoff: 'Der Mindestabstand konnte nicht eingehalten werden; sofortiger Rückzug.',
      acoustic: 'Der zulässige Schallpegel am nächsten Tier wurde überschritten; sofortiger Rückzug.',
      split: 'Die Herde hat sich dauerhaft geteilt; sofortiger Rückzug und Übergabe an eine Person.',
    },
    nl: {
      gate_closed: 'Het hek tussen de percelen is gesloten; onmiddellijke stop voordat druk wordt uitgeoefend.',
      stress_budget: 'De koppel moest te vaak worden ontlast; het stressbudget is op en de drone trekt stil terug.',
      battery: 'Windgecorrigeerde RTH-accureserve bereikt; stille terugvlucht buiten de koppel om naar het dock.',
      battery_rth: 'Windgecorrigeerde RTH-accureserve bereikt; stille terugvlucht buiten de koppel om naar het dock.',
      quiet_hours: 'Nacht- of stiltevenster actief; geen drijfbeweging tijdens beschermde rusturen.',
      duration: 'De maximale drijfduur is bereikt zonder af te ronden; overgedragen aan een persoon.',
      exclusion: 'Een dier naderde een verboden zone; onmiddellijke stop en terugtrekking.',
      distress: 'Aanhoudende onrust in de koppel overschreed de welzijnsgrens; onmiddellijke terugtrekking.',
      speed: 'De koppelsnelheid overschreed aanhoudend de staplimiet; onmiddellijke terugtrekking.',
      standoff: 'De minimumafstand kon niet worden aangehouden; onmiddellijke terugtrekking.',
      acoustic: 'Het toegestane geluidsniveau bij het dichtstbijzijnde dier is overschreden; onmiddellijke terugtrekking.',
      split: 'De koppel is blijvend gesplitst; onmiddellijke terugtrekking en overdracht aan een persoon.',
    },
  }
  return map[locale][kind] ?? fallback
}

export function localizedTimelineMessage(entry: FlightLogEntry, locale: HerdingLocale): string {
  if (locale === 'en')
    return entry.message
  const mLabel = localizedManeuver(entry.maneuver, entry.maneuver, locale)
  if (locale === 'de') {
    if (entry.kind === 'arrived')
      return `Umtrieb ruhig abgeschlossen: Spitze ${formatFixed(entry.receivedSplDb, 1, locale)} dB(A), ${formatFixed(entry.altitudeM, 0, locale)} m AGL.`
    if (entry.kind === 'abort')
      return `Sicherer Abbruch (${formatFixed(entry.altitudeM, 0, locale)} m AGL, ${formatFixed(entry.receivedSplDb, 1, locale)} dB(A)): leiser Rückzug eingeleitet.`
    if (entry.kind === 'ease_off')
      return `Druckentlastung: Steigflug auf ${formatFixed(entry.altitudeM, 0, locale)} m AGL, Abstand ${formatFixed(entry.closestApproachM, 0, locale)} m (Tempo ${formatFixed(entry.mobSpeedMs, 2, locale)} m/s).`
    if (entry.kind === 'speaker') {
      const m = /#(\d+) at (\d+) dB\(1m\)/.exec(entry.message)
      return m
        ? `Sanfter Richtruf #${m[1]} mit ${m[2]} dB(1m) (${formatFixed(entry.receivedSplDb, 1, locale)} dB(A) am Tier).`
        : `Sanfter Richtruf (${formatFixed(entry.receivedSplDb, 1, locale)} dB(A) am Tier).`
    }
    if (entry.kind === 'human_yield')
      return `Mensch, Hund oder Fahrzeug erkannt; Lautsprecher stumm, ruhige Warteposition auf ${formatFixed(entry.altitudeM, 0, locale)} m AGL.`
    if (entry.message.includes('Brace battery relief swap'))
      return `Brace-Akkuwechsel im Flug: frischer Wingman übernimmt Heckposition, Vorgänger steigt in Reserve.`
    return `${mLabel} (${formatFixed(entry.altitudeM, 0, locale)} m AGL, ${formatFixed(entry.receivedSplDb, 1, locale)} dB(A), Herde ${formatFixed(entry.mobSpeedMs, 2, locale)} m/s).`
  }
  if (entry.kind === 'arrived')
    return `Verplaatsing kalm afgerond: piek ${formatFixed(entry.receivedSplDb, 1, locale)} dB(A), ${formatFixed(entry.altitudeM, 0, locale)} m AGL.`
  if (entry.kind === 'abort')
    return `Veilige stop (${formatFixed(entry.altitudeM, 0, locale)} m AGL, ${formatFixed(entry.receivedSplDb, 1, locale)} dB(A)): stille terugtrekking gestart.`
  if (entry.kind === 'ease_off')
    return `Druk verlaagd: gestegen naar ${formatFixed(entry.altitudeM, 0, locale)} m AGL, afstand ${formatFixed(entry.closestApproachM, 0, locale)} m (tempo ${formatFixed(entry.mobSpeedMs, 2, locale)} m/s).`
  if (entry.kind === 'speaker') {
    const m = /#(\d+) at (\d+) dB\(1m\)/.exec(entry.message)
    return m
      ? `Zachte gerichte roep #${m[1]} op ${m[2]} dB(1m) (${formatFixed(entry.receivedSplDb, 1, locale)} dB(A) ontvangen).`
      : `Zachte gerichte roep (${formatFixed(entry.receivedSplDb, 1, locale)} dB(A) ontvangen).`
  }
  if (entry.kind === 'human_yield')
    return `Mens, hond of voertuig gedetecteerd; speaker gedempt, rustige wachthoogte op ${formatFixed(entry.altitudeM, 0, locale)} m AGL.`
  if (entry.message.includes('Brace battery relief swap'))
    return `Brace-accuwissel in de vlucht: volle wingman neemt achterpositie over, lege unit naar reserve.`
  return `${mLabel} (${formatFixed(entry.altitudeM, 0, locale)} m AGL, ${formatFixed(entry.receivedSplDb, 1, locale)} dB(A), koppel ${formatFixed(entry.mobSpeedMs, 2, locale)} m/s).`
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
      juvenile: 'Jungtier bei Fuß',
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
    return `Nach ${durationText} sicher abgebrochen und an eine Person übergeben.`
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
  /** Height above ground, after a number of metres. */
  agl: string
  airspace: Record<AirspaceObstacleKind, string>
  attractor: Record<PastureAttractorKind, string>
  visitor: Record<VisitorKind, string>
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
      agl: 'über Grund',
      airspace: { tree: 'Baumkrone', powerline: 'Stromleitung', building: 'Gebäude', no_fly: 'Flugverbotszone' },
      attractor: { water: 'Tränke', shade: 'Schattenbaum', feed: 'Futterstelle' },
      visitor: { human: 'Person', dog: 'Hund', vehicle: 'Fahrzeug', wildlife: 'Wildtier', fawn: 'Rehkitz' },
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
      agl: 'boven grond',
      airspace: { tree: 'Boomkruin', powerline: 'Hoogspanningslijn', building: 'Gebouw', no_fly: 'Verboden vlieggebied' },
      attractor: { water: 'Drinkbak', shade: 'Schaduwboom', feed: 'Voerplaats' },
      visitor: { human: 'Persoon', dog: 'Hond', vehicle: 'Voertuig', wildlife: 'Wild dier', fawn: 'Reekalf' },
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
    agl: 'above ground',
    airspace: { tree: 'Tree canopy', powerline: 'Power line', building: 'Building', no_fly: 'No-fly zone' },
    attractor: { water: 'Water trough', shade: 'Shade tree', feed: 'Feeder' },
    visitor: { human: 'Person', dog: 'Dog', vehicle: 'Vehicle', wildlife: 'Wildlife', fawn: 'Fawn' },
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
      altitudeLabel: 'Flughöhe über Grund',
      noiseLabel: 'Schallpegel am nächsten Tier',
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
      'Minimum slant standoff': 'Minimaler Schrägabstand',
      'Peak mob speed': 'Maximales Herdentempo',
      'Peak received sound (nearest animal)': 'Maximaler Schallpegel (nächstes Tier)',
      'Maximum altitude AGL (Open category)': 'Maximale Flughöhe AGL (Open-Kategorie)',
      'Drive duration': 'Treibdauer',
      'Aircraft speed cap': 'Maximale Fluggeschwindigkeit',
      'Gate-post crowd density': 'Torpfosten-Besatzdichte',
    },
    nl: {
      'Minimum slant standoff': 'Minimale schuine afstand',
      'Peak mob speed': 'Maximale koppelsnelheid',
      'Peak received sound (nearest animal)': 'Piek ontvangen geluid (dichtstbijzijnde dier)',
      'Maximum altitude AGL (Open category)': 'Maximale vlieghoogte AGL (Open-categorie)',
      'Drive duration': 'Drijfduur',
      'Aircraft speed cap': 'Maximale dronesnelheid',
      'Gate-post crowd density': 'Drukte bij de hekpalen',
    },
  }
  return map[locale][metric] ?? metric
}

export function localizedHealthFlagNote(flag: HealthFlag, locale: HerdingLocale): string {
  if (locale === 'en')
    return flag.note
  if (locale === 'de') {
    if (flag.kind === 'immobile_or_lame')
      return `Tier #${flag.animalId} blieb auf dem Startschlag stehen; auf Lahmheit, Verletzung oder Geburt prüfen.`
    if (flag.kind === 'chronic_lagger')
      return `Tier #${flag.animalId} blieb deutlich unter dem Herdentempo; Gangbild auf beginnende Lahmheit beobachten.`
    return `Tier #${flag.animalId} erreichte eine hohe Belastungsspitze; für künftige Umtriebe als schreckhaft vormerken.`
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
  // Limits are configured figures such as 1.6 m/s, written as the language writes them.
  const num = (value: number) => formatNumber(value, locale, 6)
  if (locale === 'de') {
    return {
      stockmanshipScore: 'Tierwohl- und Hütewert',
      scoreBreakdown: b => `Ankunft ${b.completeness}/25, Abstand ${b.standoffMargin}/20, Ruhe ${b.quietness}/20, Gelassenheit ${b.calmness}/20, Schritttempo ${b.paceSmoothness}/15.`,
      closestApproach: 'Kürzester Abstand der Drohne',
      standoffLimit: m => `${num(m)} m Mindestabstand`,
      closestNote: 'Kurzzeitig näher als der Mindestabstand, weil ein Tier auf die Drohne zuging und das Ausweichen einen Moment dauerte. Innerhalb der Toleranz.',
      fastestMob: 'Höchstes Herdentempo',
      highestAircraft: 'Höchste Flughöhe',
      ceilingLimit: m => `${num(m)} m Obergrenze`,
      altitudeNote: minAlt => `Gestartet auf ${num(minAlt)} m. Jeder Meter darüber ist aktiver Druckabbau ohne die Position aufzugeben.`,
      mostAgitated: 'Höchster Anteil unruhiger Tiere',
      percent: n => `${n} Prozent`,
      agitatedNote: 'Kurz über der Schwelle, was den Steigflug auslöste. Ein Abbruch erfolgt erst, wenn die Unruhe nach einer Minute anhält.',
      worstAnimal: 'Stärkst belastetes Einzeltier',
      worstAnimalNote: 'Wert von 0 bis 1 aus dem Bewegungsmuster dieses einzelnen Tieres, unsichtbar im Herdenmittel.',
      loudestAnimal: 'Lautester Pegel am nächsten Tier',
      loudestNote: marginDb => `${marginDb} dB leiser als die Obergrenze. Geschätzter A-bewerteter Rotor- und Lautsprecherpegel samt Steigschub und Wind.`,
      fastestDrone: 'Höchste Fluggeschwindigkeit',
      capLimit: ms => `${num(ms)} m/s Grenze`,
      easeOffs: 'Anzahl Druckentlastungen',
      maxLimit: n => `max. ${n}`,
      timeUnderPressure: 'Zeit unter Führung',
      routeClearance: 'Abstand der Route zur Gefahrenzone',
      noHazard: 'keine Gefahr',
      flightZone: 'Gemessene Fluchtdistanz',
      flightZoneNote: 'Live ermittelt, als sich die Herde beim ersten ruhigen Herantasten in Bewegung setzte.',
      vetFlags: 'Gang- und Gesundheits-Hinweise',
      flaggedCount: n => `${n} Hinweis(e)`,
      batteryRemaining: 'Verbleibender Drohnenakku',
      rthReserve: pct => `${pct}% RTH-Reserve`,
      batteryReliefNote: swaps => `${swaps} nahtlose(r) Brace-Akkuwechsel im Flug abgeschlossen.`,
      batteryFloorNote: 'Windkorrigierte Rückkehrreserve bleibt stets über der Pflichtgrenze von 18%.',
    }
  }
  if (locale === 'nl') {
    return {
      stockmanshipScore: 'Veehouderschapscore',
      scoreBreakdown: b => `Aankomst ${b.completeness}/25, afstand ${b.standoffMargin}/20, stilte ${b.quietness}/20, kalmte ${b.calmness}/20, looptempo ${b.paceSmoothness}/15.`,
      closestApproach: 'Dichtste nadering van de drone',
      standoffLimit: m => `${num(m)} m minimumafstand`,
      closestNote: 'Kortstondig dichterbij dan de grens omdat een dier naar de drone toeliep en uitwijken even tijd vroeg. Binnen de tolerantie.',
      fastestMob: 'Hoogste koppelsnelheid',
      highestAircraft: 'Hoogste vlieghoogte',
      ceilingLimit: m => `${num(m)} m plafond`,
      altitudeNote: minAlt => `Gestart op ${num(minAlt)} m. Elke meter erboven is drukverlaging zonder positie op te geven.`,
      mostAgitated: 'Grootste onrustige aandeel tegelijk',
      percent: n => `${n} procent`,
      agitatedNote: 'Even boven de drempel, wat het stijgen startte. Een stop volgt pas als de onrust na een minuut nog aanhoudt.',
      worstAnimal: 'Hoogst belaste individuele dier',
      worstAnimalNote: 'Score van 0 tot 1 op basis van het bewegingspatroon van dit ene dier, onzichtbaar in het gemiddelde.',
      loudestAnimal: 'Luidste niveau bij dichtstbijzijnde dier',
      loudestNote: marginDb => `${marginDb} dB stiller dan het plafond. Berekend A-gewogen rotor- en speakergeluid inclusief stijgvermogen en wind.`,
      fastestDrone: 'Hoogste dronesnelheid',
      capLimit: ms => `${num(ms)} m/s limiet`,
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
    standoffLimit: m => `${num(m)} m standoff`,
    closestNote: 'Briefly closer than the standoff, because an animal walked toward it and the aircraft took a moment to yield. Inside the tolerance, and the move would have stopped had it persisted.',
    fastestMob: 'Fastest the mob moved',
    highestAircraft: 'Highest the aircraft worked',
    ceilingLimit: m => `${num(m)} m ceiling`,
    altitudeNote: minAlt => `It started at ${num(minAlt)} m. Every metre above that is pressure it chose to take off the mob without giving up its position.`,
    mostAgitated: 'Most of the mob agitated at once',
    percent: n => `${n} per cent`,
    agitatedNote: 'Over the line for a stretch, which is what sent the aircraft up. The limit stops a move only if it is still over it a minute later, because climbing is the remedy and climbing takes time.',
    worstAnimal: 'Worst individual animal',
    worstAnimalNote: 'A score out of one, from how that animal was moving. This is the reading the mob average cannot see.',
    loudestAnimal: 'Loudest at the nearest animal',
    loudestNote: marginDb => `${marginDb} dB quieter than ceiling. Estimated A-weighted rotor and speaker sound level at the nearest animal, including climb thrust, acceleration, and wind.`,
    fastestDrone: 'Fastest the aircraft flew',
    capLimit: ms => `${num(ms)} m/s cap`,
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
        title: metaTitle(scenarioName),
        description: scenarioBrief ? metaDescription(scenarioBrief) : 'Deterministischer Hüten-Simulator von Open Farming.',
      }
    }
    return {
      title: 'Hüten-Spielplatz - Open Farming',
      description: 'Interaktiver deterministischer Hüten-Simulator und grafische Technik-Erklärung. Jede Sekunde prüfen, Akustik und TierSchG-Grenzen testen.',
    }
  }
  if (locale === 'nl') {
    if (scenarioName) {
      return {
        title: metaTitle(scenarioName),
        description: scenarioBrief ? metaDescription(scenarioBrief) : 'Deterministische drijfsimulator van Open Farming.',
      }
    }
    return {
      title: 'Drijf-speeltuin - Open Farming',
      description: 'Interactieve deterministische drijfsimulator en grafische uitleg. Scrub elke seconde, bekijk akoestiek en TierSchG-grenzen en test eigen scenario\'s.',
    }
  }
  if (scenarioName) {
    return {
      title: metaTitle(scenarioName),
      description: scenarioBrief ? metaDescription(scenarioBrief) : 'Deterministic herding simulator by Open Farming.',
    }
  }
  return {
    title: 'Herding playground - Open Farming',
    description: 'Interactive, deterministic herding simulator. Scrub every tick, inspect the aeroacoustics and TierSchG limits, and test your own scenarios.',
  }
}
