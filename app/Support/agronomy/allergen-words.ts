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
  gluten: /gluten|weizen|wheat|tarwe|roggen|rogge|\brye|gerste|\bgerst|barley|hafer|haver|\boats?\b|\boatmeal|dinkel|spelt|kamut|khorasan|einkorn|eenkoorn|\bemmer|grunkern|(?<!sch)malz|\bmalt|\bmout|bulgur|couscous|seitan|(?<!mais|reis)griess|griesmeel|semolina/,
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

/**
 * Bread, pasta and pastry in the three languages: made of wheat or its kin unless
 * someone looks it up. Carob (Johannisbrot), bread and biscuit spices, and spreads are not.
 */
const BAKED = /noodle|nudel|noedel|\bpasta\b|teigwaren|deegwaren|spaghetti|ma[ck]aroni|ma[ck]karoni|tagliatelle|\bpenne\b|fusilli|lasagn|ravioli|tortellini|spat?zle|spaetzle|maultasche|gnocchi|biscuit|biskuit|(?:keks|kekse|keksen)\b|\bkeks|cookie|cracker|shortbread|(?<!sweet|short)bread(?!fruit)|(?<!johannis)brot(?!gewurz|aufstrich)|(?<!johannes)brood(?!kruid|beleg)|semmel|brezel|pretzel|\btoast(?!ed)|zwieback|beschuit|\bbuns?\b|\bbagel|paniermehl|paneermeel|\bpanade|\bpanko\b|kuchen(?!kraut|gewurz|zwiebel|salz)|pannenkoek|koek(?!kruid|oek)|\bcakes?\b|pancake|torte\b|\btaart|\bpastry|\bpastries|\bpies?\b|geback(?!en)|\bgebak\b|croissant|muffin|waffel|\bwaffle|\bwafer|wafel|\bdough|\bbatter\b|(?:^| |[a-z])teig\b|deeg\b|strudel|lebkuchen|\bstollen\b|speculaas(?!kruid)|spekulatius(?!gewurz)/g

// Only what is truly sold as a plant product. "Kakaomilch" and "Nussbutter" (browned butter)
// are dairy, "Reissahne" and "Mandelkäse" may be: those keep their milk word and are looked at.
const PLANT_MILK = 'coconut|almond|cashew|hazelnut|nut|soya|soy|oat|rice'
const PLANT_CREAM = 'coconut|cashew|soya|soy|oat'
const PLANT_BUTTER = 'cocoa|cacao|shea|coconut|peanut|groundnut|almond|cashew|hazelnut|nut|apple'
const PFLANZENMILCH = 'kokos|kokosnuss|mandel|cashew|haselnuss|nuss|soja|hafer|reis'
const PFLANZENSAHNE = 'kokos|kokosnuss|cashew|soja|hafer'
const PFLANZENBUTTER = 'kakao|kakaokern|shea|kokos|erdnuss|mandel|cashew|cashewkern|haselnuss'
const PLANTENMELK = 'kokos|amandel|cashew|hazelnoten|noten|soja|haver|rijst'
const PLANTENROOM = 'kokos|cashew|soja|haver'
const PLANTENBOTER = 'cacao|shea|kokos|pinda|amandel|cashew|hazelnoten|noten'
/** Plant and dairy word joined in a way that is not one of the above: it may be either, so a person looks. */
const DAIRY_OR_PLANT = new RegExp(`\\b(?:${PLANT_BUTTER}|rice|oat|${PFLANZENBUTTER}|nuss|walnuss|reis|hafer|soja|apfel|${PLANTENBOTER}|haver|rijst|appel)s? ?(?:milch|milk|melk|butter|boter|cheese|kase|kaas|cream|creme|sahne|rahm|room)`)
/** A name ends here, or only words about growing and processing follow: "peanut butter cups" is not peanut butter. */
const NAME_END = '\\b(?=(?: (?:organic|bio|biologisch|biologische|unsweetened|ungesusst|ongezoet|kg|g|ml|l|\\d+))*$)'

/** Names that contain an allergen's word without being it, and what they are instead. */
const NOT_WHAT_THEY_SAY: Array<[RegExp, string]> = [
  // Plant butters, creams and drinks are not dairy; the plant itself still counts.
  [/\b(cocoa|cacao|shea) ?butter\b/g, '$1'],
  [new RegExp(`\\b(${PLANT_MILK})s? ?(?:milk|drink)${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PLANT_CREAM})s? ?cream${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PLANT_BUTTER})s? ?butter${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(soya|soy|cashew) ?cheese${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PFLANZENMILCH}) ?(?:milch|drink)${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PFLANZENSAHNE}) ?sahne${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PFLANZENBUTTER}) ?butter${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PLANTENMELK}) ?(?:melk|drank|drink)${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PLANTENROOM}) ?room${NAME_END}`, 'g'), '$1'],
  [new RegExp(`\\b(${PLANTENBOTER}) ?boter${NAME_END}`, 'g'), '$1'],
  [/\bpinda ?kaas\b/g, 'pinda'],
  [/\bsoja ?(?:kase|kaas)\b/g, 'soja'],
  // Rice and glass noodles are not wheat by name, and gluten-free bread is not either; what else is in them is not said.
  [/\b(?:reis|rice|rijst|glas|glass) ?(?:nudel|noodle|noedel)\w*/g, ' unstated '],
  [new RegExp(`\\b(?:gluten ?free|glutenfrei\\w*|glutenvrij\\w*) \\w*(?:${BAKED.source})\\w*`, 'g'), ' unstated '],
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
  [/\b(?:vegan\w*|plant based|pflanzlich\w*|plantaardig\w*)(?: (?:milch|milk|melk|butter|boter|cheese|kase|kaas|cream|sahne|rahm|room|joghurt|jogurt|yogh?urt|quark|kwark|eggs?|ei|eier|eieren|eiweiss|eiwit)\b)?/g, ' veganproduct '],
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
const FILLER = /^(?:organic|bio|biologische?|okologisch\w*|fresh|frische?[nrs]?|verse?|raw|rohe?[nrs]?|rauwe?|dried|getrocknete?[nrs]?|gedroogde?|ground|gemahlene?[nrs]?|gemalen|whole|ganze?[nrs]?|hele|chopped|gehackte?[nrs]?|gehakte?|cold|unsweetened|ungesusst\w*|ongezoete?|pressed|kaltgepresste?[nrs]?|smoked|gerauchert\w*|gerookte?|cooked|gekochte?[nrs]?|red|rote?[nrs]?|rode?|white|weisse?[nrs]?|witte?|black|schwarze?[nrs]?|zwarte?|green|grune?[nrs]?|groene?|of|and|und|en|van|aus|from|the|juice|saft|sap|oil|ol|olie|seeds?|samen|kerne|puree|leaf|leaves|blatter|blad|meat|fleisch|vlees|sea|rock|table|cane|acid|starter|cultures?|kulturen|culturen|kg|g|ml|l|\d+)$/

function normalized(name: string): string {
  let text = name.toLowerCase().replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()
  for (const [pattern, instead] of NOT_WHAT_THEY_SAY)
    text = text.replace(pattern, instead)
  return text.replace(/\s+/g, ' ').trim()
}

/** What may be left of a word once the allergens' names are taken out of it: the cut, the form or an ending. */
const LEFTOVER = /^(?:e|n|s|en|er)?(?:j|ies|ij|i|erij|n?usse|sauer|hart|durum|fluss|mies|stauden|bleek|knol|dijon|griekse|reggiano|yellow|saat|koch|kondens|heavy|(?:un)?salted|(?:un)?gesalzen\w*|(?:on)?gezouten|type?|knollen?|stangen?|scharrel\w*|bodenhaltung\w*|suss|blau|blauwe?|(?:natrium|kalium|kalzium|calcium|sodium|potassium)?(?:meta)?(?:bi)?|(?:sodium|potassium)|(?:natrium|kalium)hydrogen|e|n|s|r|t|en|es|er|em|ern|cs?|ns?|an|ean|len?|voll?e?|volle|mager\w*|halfvolle?|fett\w*|vet|vette|arm|arme|reduced|skimmed|semi|full|low|fat|cow|cows|kuh|koe|koeien|ziegen?|geiten?|goat|goats|schaf\w*|schapen|sheep|ewes?|buffel\w*|heu|weide\w*|land|dorf|frisch\w*|susse?|sure?|saure?[nrs]?|zure|sour|sweet|hart|harte|hard|weich|weiche|soft|cottage|double|creme|fraiche|vollkorn|volkoren|wholegrain|wholemeal|korn|korner|kornern?|korrel\w*|kerne?|kernen|grain|grains|grutze|flocken?|vlokken|flakes?|rolled|kleie|zemelen|bran|germ|keime?|kiemen|mehl|meel|flour|bloem|starke|zetmeel|starch|pulver|poeder|powder|dotter|dooiers?|yolks?|whites?|wit|geel|gelb|klar|lecithine?n?|lezithine?n?|protein|proteine|eiweiss|eiwit|isolate?|isolat|concentrate|konzentrat|concentraat|extra[ck]t|sprossen|sprouts?|bohnen?|bonen|beans?|butter|boter|stange\w*|knolle\w*|root|sticks?|stalks?|stengels?|blatt\w*|filet\w*|fillets?|loins?|steak|gemischt\w*|mixed|gemengde|geschalt\w*|peeled|gehobelt\w*|geschaafde?|sliced|slivered|gerostet\w*|geroosterde?|roasted|toasted|geschalte?|fein\w*|grob\w*|fijne?|grove?|fine|coarse|jung\w*|alte?[nrs]?|gereift\w*|gerieben\w*|geraspte?|grated|belegen|oude|jonge|young|aged|mature|mild\w*|scharf\w*|natur|naturel?|plain|natural|pasteuri\w*|gepasteuriseerde?|homogeni\w*|freiland|free|range|vrije|uitloop|hens?|huhner|kippen|m|xl|paste|pasta|schlag|speise|berg|alm|boeren|karne|rauch\w*|raucher|schrot|vollkorn(?:mehl|schrot|flocken)|schmalz|s?filets?)$/

/** Whether every word of a name that carries an allergen is accounted for, so nothing hides behind the hit. */
function explained(text: string): boolean {
  const covered = [...text].map(() => false)
  for (const allergen of EU_14_ALLERGENS) {
    for (const hit of text.matchAll(new RegExp(ALLERGEN_WORDS[allergen].source, 'g')))
      covered.fill(true, hit.index, hit.index + hit[0].length)
  }
  return text.split(' ').every((word, index, words) => {
    const from = words.slice(0, index).join(' ').length + (index > 0 ? 1 : 0)
    const rest = [...word].map((letter, at) => covered[from + at] ? ' ' : letter).join('').split(' ').filter(Boolean)
    return rest.every(left => LEFTOVER.test(left) || FILLER.test(left) || PLAIN_WORD.test(left))
  })
}

export interface IngredientReading {
  allergens: EuAllergen[]
  /** False when any word of it is neither a known allergen source nor a known plain ingredient. */
  known: boolean
}

/** Reads one entry of the ingredient list, which may name its own parts: "Gewürze (Senf, Salz)". */
export function readIngredient(ingredient: string): IngredientReading {
  const allergens = new Set<EuAllergen>()
  let parts = 0
  let known = true
  let composite = false
  for (const part of ingredient.split(/[,;()[\]/&+]|\s(?:and|und|en)\s/i)) {
    const text = normalized(part)
    const names = text.split(' ').filter(word => word && !FILLER.test(word))
    if (names.length === 0)
      continue
    parts += 1
    const hits = EU_14_ALLERGENS.filter(allergen => ALLERGEN_WORDS[allergen].test(text))
    const baked = text.search(BAKED) >= 0
    if (baked && !hits.includes('gluten'))
      hits.push('gluten')
    hits.forEach(allergen => allergens.add(allergen))
    composite ||= baked
    const clear = baked
      ? explained(text.replace(BAKED, ' ').replace(/\s+/g, ' ').trim())
      : hits.length > 0 ? explained(text) : names.every(word => PLAIN_WORD.test(word))
    if (!clear || DAIRY_OR_PLANT.test(text))
      known = false
  }
  // Noodles, bread and biscuits are recipes of their own: known only when the entry goes on to list what is in them.
  return { allergens: [...allergens], known: known && parts > (composite ? 1 : 0) }
}
