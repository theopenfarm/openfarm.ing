/**
 * Names of the 14 allergens of Regulation (EU) No 1169/2011, Annex II, in
 * English, German and Dutch. Checked 2026-12-22 against the German and Dutch
 * texts of https://eur-lex.europa.eu/eli/reg/2011/1169/oj
 *
 * German and Dutch write compounds as one word (Weizenmehl, volle melk,
 * Eigelb), so most entries match inside a word. Short names that also occur
 * inside others (Ei in Weizen, vis, room, wei) are held to a word's start or
 * end. An ingredient neither list knows is not "free of allergens": it is
 * returned for a person to look at.
 */

export const EU_14_ALLERGENS = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soybeans',
  'milk',
  'tree_nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
] as const

export type EuAllergen = (typeof EU_14_ALLERGENS)[number]

const ALLERGEN_WORDS: Record<EuAllergen, RegExp> = {
  gluten: /gluten|weizen|wheat|tarwe|roggen|rogge|\brye|gerste|\bgerst|barley|hafer|haver|\boats?\b|\boatmeal|dinkel|spelt|kamut|khorasan|einkorn|eenkoorn|\bemmer|grunkern|(?<!sch)malz|\bmalt|\bmout|bulgur|couscous|seitan/,
  crustaceans: /crustacean|krebs|schaaldier|garnele|garnaal|garnalen|shrimp|prawn|krabbe|\bkrab|\bcrab|lobster|\bhummer\b|kreeft|languste|langoustine|scampi|\bkrill/,
  eggs: /\beggs?\b|\beggnog|\bei\b|\beier|eier\b|eieren\b|\beigelb|\beigeel|\beiweiss\b|\beiwit\b|\beiklar|\beipulver|vollei|huhnerei|albumen|ovalbumin|mayonn?aise/,
  fish: /fisch|fish|\bvis(?!co)|lachs|salmon|zalm|forelle|\bforel|trout|\btuna|tonijn|hering|herring|\bharing|matjes|kabeljau|\bcod\b|\bdorsch|makrele|makreel|mackerel|anchov|ansjovis|sardelle|sardine|karpfen|\bkarper|\bcarp\b|\baal\b|\beel\b|\bpaling|\bzander|\bhecht|saibling|surimi|[ck]aviaa?r/,
  peanuts: /peanut|groundnut|erdnuss|erdnuess|pinda|aardnoo?t|arachis/,
  soybeans: /soja|\bsoya?\b|soybean|edamame|\btofu|tempeh?\b|\bmiso\b|\btamari/,
  milk: /milch|milk|melk|butter|boter|cheese|kase|kaese|kaas|\bcream|creme (?:fraiche|double)|sahne|rahm|\broom\b|slagroom|kookroom|\broom(?:boter|kaas)|joghurt|jogurt|yogh?urt|quark|kwark|kefir|\bskyr|molke|\bwhey|\bwei\b|\bweipoeder|\bweieiwit|[ck]asein|lactose|laktose|lactalbumin|schmand|\btopfen|\bghee|mozzarella|parmesan|parmigiano|\bgouda|emmental|cheddar|\bfeta\b|ricotta|mascarpone|camembert|\bbrie\b/,
  tree_nuts: /\bnuts?\b|\bnuss|\bnoten\b|schalenfrucht|mandel|almond|amandel|haselnuss|haselnuess|hazelnut|hazelnoo?t|walnuss|walnuess|walnut|walnoo?t|cashew|kaschu|pe[ck]ann?|paranuss|paranuess|paranoo?t|pistazi|pistach|macadamia|queenslandnuss|marzipan|marsepein/,
  celery: /celery|celeriac|sellerie|selleri|selderi|\bselder\b/,
  mustard: /mustard|senf|mosterd|mostard/,
  sesame: /sesam|\btahin/,
  sulphites: /sulphit|sulfit|sulfiet|schwefeldioxid|zwaveldioxide|sul(?:ph|f)ur dioxide|\be ?22[0-8]\b/,
  lupin: /lupin/,
  molluscs: /mollus|weichtier|weekdier|muschel|mossel|mussel|\bclams?\b|oyster|auster|oester|squid|inktvis|calamar|kalmar|octopus|oktopus|scallop|weinbergschnecke|escargot|\babalone/,
}

const PLANT = 'peanut|groundnut|cocoa|cacao|shea|coconut|almond|cashew|hazelnut|nut|soya|soy|oat|rice|apple'
const PFLANZE = 'erdnuss|kakao|shea|kokos|mandel|cashew|haselnuss|nuss|soja|hafer|reis|apfel'
const PLANTAARDIG = 'pinda|cacao|shea|kokos|amandel|cashew|hazelnoten|noten|soja|haver|rijst|appel'

/** Names that contain an allergen's word without being it, and what they are instead. */
const NOT_WHAT_THEY_SAY: Array<[RegExp, string]> = [
  // Plant butters, creams and drinks are not dairy; the plant itself still counts.
  [new RegExp(`\\b(${PLANT})s? ?(?:butter|milk|cream|cheese|drink)\\b`, 'g'), '$1'],
  [new RegExp(`\\b(${PFLANZE})(?:kern)?(?:butter|milch|creme|sahne|drink)`, 'g'), '$1'],
  [new RegExp(`\\b(${PLANTAARDIG})(?:boter|melk|room|kaas|drank)`, 'g'), '$1'],
  [/\b(?:gluten ?free|glutenfrei\w*|glutenvrij\w*|lactose ?free|laktosefrei\w*|lactosevrij\w*)\b/g, ' '],
  [/\bbuckwheat|\bbuchweizen/g, 'boekweit'],
  // Annex II takes these cereal sugars out of the gluten entry.
  [/\b(?:weizen|gersten|tarwe|gerste?|wheat|barley)[ -]?(?:glu[ck]osesirup|glucosestroop|glucose syrup|dextrose|maltodextrine?)\b|\bmaltodextrine?\b|\bmaltitol\b/g, 'dextrose'],
  [/\b(?:muskatnuss|nootmuskaat)/g, 'nutmeg'],
  [/\bkokosnuss|\bkokosnoot/g, 'kokos'],
  [/\bpine ?nuts?\b/g, 'pinienkerne'],
  [/\bbutter ?(?:nut|nuss)\w*(?: squash| pumpkin)?|\bflespompoen/g, 'pumpkin'],
  [/\bbutter ?(?:beans?|bohnen?)\b/g, 'beans'],
  [/\bcream of tartar\b/g, 'weinstein'],
  [/\bmilchsaure\w*|\bmelkzuur\w*/g, 'lactic'],
  [/\bbutter ?(?:head )?lettuce\b/g, 'lettuce'],
  [/\blachsschinken\b/g, 'schwein'],
  [/\bcrab ?apples?\b/g, 'apple'],
  [/\boyster mushrooms?\b|\baustern(?:pilze?|seitlinge?)\b|\boesterzwam\w*/g, 'mushroom'],
  [/\bcray ?fish/g, 'lobster'],
  [/\b(?:tintenfisch|cuttle ?fish)\w*/g, 'squid'],
  // Crustacean or mollusc: the word does not say, so a person has to.
  [/\bshellfish/g, 'schalentier'],
  [/\beggplants?\b|\beierfruch\w*/g, 'aubergine'],
  // Eiweiß and eiwit after another word mean protein, not egg.
  [/\b(?:vegan\w*|plant based|pflanzlich\w*|plantaardig\w*)(?: \w+)?/g, ' veganproduct '],
]

/** Everyday farm-shop ingredients that carry none of the 14, in the three languages. */
const PLAIN = [
  'water|wasser|salt|salz|zout|sugar|zucker|suiker|honey|honig|honing|pepper|pfeffer|peper|vinegar|essig|azijn|dextrose|pectin|pektin|pectine|yeast|hefe|gist|rennet|lab|stremsel|lactic|weinstein|citric|zitronensaure|citroenzuur|lard|reuzel',
  'apple|apfel|appel|pear|birne|peer|peren|quince|quitte|kwee|cherry|cherries|kirsche?|sauerkirsche?|kers|plum|pflaume|zwetschge|pruim|peach|pfirsich|perzik|apricot|aprikose|abrikoos|abrikozen',
  'strawberry|strawberries|erdbeere?|aardbei|raspberry|raspberries|himbeere?|framboos|frambozen|blackberry|blackberries|brombeere?|braam|bramen|blueberry|blueberries|heidelbeere?|currant|johannisbeere?|gooseberry|gooseberries|stachelbeere?|elderberry|elderberries|holunder|holunderbeere?|vlierbes|grape|traube|druif|druiven|rhubarb|rhabarber|lemon|zitrone|citroen|orange|sinaasappel|mandarin|mandarine|mandarijn|fig|feige|vijg',
  'tomato|tomate|tomaat|tomaten|potato|kartoffel|aardappel|carrot|karotte|mohre|wortel|onion|zwiebel|ui|uien|garlic|knoblauch|knoflook|leek|lauch|porree|prei|cabbage|kohl|weisskohl|rotkohl|kool|beetroot|bete|biet|kroot|kroten|pumpkin|kurbis|pompoen|cucumber|gurke|komkommer|augurk|paprika|courgette|zucchini|aubergine|spinach|spinat|spinazie|lettuce|salat|sla|mushroom|champignon|pilz|asparagus|spargel|asperge',
  'beans|bohne|bonen|pea|peas|erbse|erwt|erwten|lentil|linse|linze|maize|mais|rice|reis|rijst|boekweit|millet|hirse|gierst|sunflower|sonnenblume|zonnebloem|rapeseed|raps|koolzaad|olive|olijf|olijven|linseed|leinsamen|lijnzaad|hemp|hanf|poppy|mohn|maanzaad|pinienkerne|kokos|coconut|cocoa|kakao|cacao|shea',
  'beef|rind|rund|pork|schwein|varken|lamb|lamm|lam|chicken|huhn|hahnchen|kip|kippen|turkey|pute|kalkoen|duck|ente|eend|goose|gans|venison|hirsch|reh|hert',
  'parsley|petersilie|peterselie|chives|schnittlauch|bieslook|basil|basilikum|basilicum|thyme|thymian|tijm|rosemary|rosmarin|rozemarijn|oregano|marjoram|majoran|marjolein|dill|dille|mint|minze|munt|caraway|kummel|karwij|coriander|koriander|nutmeg|muskat|cinnamon|zimt|kaneel|clove|nelke|kruidnagel|vanilla|vanille|ginger|ingwer|gember|bay|lorbeer|laurier|juniper|wacholder|jeneverbes',
].join('|')

const PLAIN_WORD = new RegExp(`^(?:meer|stein|speise|koch|jod|zee|rohr|rohrohr|riet|roh)?(?:${PLAIN})(?:s|es|n|en|e)?(?:juice|saft|sap|puree|mark|mus|moes|pulver|poeder|powder|konzentrat|concentraat|oil|ol|olie|kerne?|kernen|samen|zaad|pitten|fleisch|vlees|mehl|meel|starke|zetmeel|schmalz|schale|schil)?$`)

/** Words that say how an ingredient was grown, cut or processed, not what it is. */
const FILLER = /^(?:organic|bio|biologische?|okologisch\w*|fresh|frische?[nrs]?|verse?|raw|rohe?[nrs]?|rauwe?|dried|getrocknete?[nrs]?|gedroogde?|ground|gemahlene?[nrs]?|gemalen|whole|ganze?[nrs]?|hele|chopped|gehackte?[nrs]?|gehakte?|cold|pressed|kaltgepresste?[nrs]?|smoked|gerauchert\w*|gerookte?|cooked|gekochte?[nrs]?|red|rote?[nrs]?|rode?|white|weisse?[nrs]?|witte?|black|schwarze?[nrs]?|zwarte?|green|grune?[nrs]?|groene?|of|and|und|en|van|aus|from|the|juice|saft|sap|oil|ol|olie|seeds?|samen|kerne|puree|leaf|leaves|blatter|blad|meat|fleisch|vlees|sea|rock|table|cane|acid|starter|cultures?|kulturen|culturen|kg|g|ml|l|\d+)$/

function normalized(name: string): string {
  let text = name.toLowerCase().replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()
  for (const [pattern, instead] of NOT_WHAT_THEY_SAY)
    text = text.replace(pattern, instead)
  return text.replace(/\s+/g, ' ').trim()
}

export interface IngredientReading {
  allergens: EuAllergen[]
  /** False when a part of it is neither a known allergen source nor a known plain ingredient. */
  known: boolean
}

/** Reads one entry of the ingredient list, which may name its own parts: "Gewürze (Senf, Salz)". */
export function readIngredient(ingredient: string): IngredientReading {
  const allergens = new Set<EuAllergen>()
  let parts = 0
  let known = true
  for (const part of ingredient.split(/[,;()[\]/&+]|\s(?:and|und|en)\s/i)) {
    const text = normalized(part)
    const names = text.split(' ').filter(word => word && !FILLER.test(word))
    if (names.length === 0)
      continue
    parts += 1
    const hits = EU_14_ALLERGENS.filter(allergen => ALLERGEN_WORDS[allergen].test(text))
    hits.forEach(allergen => allergens.add(allergen))
    if (hits.length === 0 && !names.every(word => PLAIN_WORD.test(word)))
      known = false
  }
  return { allergens: [...allergens], known: known && parts > 0 }
}
