// Which items of a receipt belong to a vehicle: the fuel it burns and what
// can only be bought for a car. The VAT and the income tax limit both
// (tax/car-use.js). Oil, bulbs, parts and tools are not told: they may be
// for a machine, so they stay as they are unless the user says otherwise.
import { builtInClass, itemText, reader } from './item-class.js';

const isFuel = reader(`
  natural 95, natural 98, natural ultra*, natural fuel*, natural 100, natural plus, nat 95, nat 98, nm 95, nm 98, ba 95, ba 98, ba 91, super 95, super 98, super plus 98, premium 95, premium 98, premium 100, sp 95, sp 98, eurosuper*, euro super*, extra 95, extra 98, 95 e 5, 95 e 10, 98 e 5, 98 e 10, e 10 95, e 5 98, 95 natural, 98 natural, 95 evo,
  bezolovn*, benzin, benzinu, benziny, nafta, nafty, naftu, motorova naft*, mot naft*, diesel, dieselu, v power*, vpower*, fuelsave*, fuel save*, efecta*, efekta*, maxxmotion*, maxx motion*, maxxm*, ultimate diesel, ultimate 98, ultimate 102, racing 100, racing 102, verva*, evo 95, evo 98, evo 100, evo d, evo diesel*, evo naft*, evo benz*, evo plus, evo fuel*, g drive*, tempo plus, tempo d, tempo diesel*, xxl diesel, hvo 100, gas oil,
  lpg, cng, lng, autoplyn*, pohonn* hmot*, pohonn* latk*, phm, phl, palivo, paliva, tankovan*,
  nabijan* ev, nabijan* elektro*, elektrin* nabijan*, nabitie elektro*, nabijan* aut*, nabitie aut*, nabijan* voz*, nabitie voz*, nabijan* ac, nabijan* dc, ac nabijan*, dc nabijan*, nabijan* kwh, nabijac* stanic*, nabijac* relac*, ev nabijan*, ev charg*, elektromob* nabij*, elektromob* dobij*, dobijan* elektro*, dobijan* aut*, dobijan* voz*
`);
// What only has to do with fuel, or carries a word of it: a canister, a filter, an additive, motor oil, a memory card, the car itself.
const isNoFuel = reader(`
  kanist*, bandask*, filt*, hadic*, cerpad*, pistol*, lievik*, aditiv*, prisad*, cistic*, cistiac*, olej, oleje, oleja, olejov*, generator*, agregat*, elektrocentral*, flas*, bomb*, naplast*, hork*, varic*, ohrievac*, zapalovac*, technick* benzin*, benzin* technick*, lekarsk* benzin*, benzin* lekarsk*, medicinsk* benzin*, alkylat*, aspen, krb*, bioetanol*, bio etanol*, kerozin*, drev*, brik*, pelet*, uhli*, senzor*, snimac*, tesnen*, nadrz*, nadrzk*, kabel*, kable, nabijack*, adapter*, hrack*, model*, w 20, w 30, w 40, w 50, w 60, konvertor*, makit*, naradi*,
  papier*, vreckov*, toalet*, utierk*, respirat*, hodink*, okuliar*, opas*, bund*, mikin*, topan*, tenisk*, smartfon*, smartphon*,
  automobil*, ojazden*, osobn* voz*, osobn* aut*, motorov* voz*, tdi, hdi, cdi, crdi, tdci, dci, mhev, phev, ccm, vin,
  samsung*, ssd, sd, sdxc, sdhc, gb, tb, microsd*, kart*, telefon*, mobil*, notebook*, powerbank*, bateri*, akumul*, kredit*, tricko, tricka, nohav*, rifle, dzins*, parfum*, edt, edp
`);

const isCar = reader(`
  adblue*, ad blue*, ostrekovac*, vod* do ostrekov*, kvapal* do ostrek*, zmes* do ostrek*, zmes do ostrek*, nemrzn* do ostrek*, letn* zmes*, zimn* zmes*,
  autoumyv*, autowash*, car wash, wash box, umyvark* aut*, umyvac* lin*, umyvac* box*, umyvac* program*, umyvan* aut*, umyvan* voz*, umyvan* karos*, umyvan* standard*, umyvan* premium*, umyvan* komplet*, umyvan* kompl*, umyvan* exter*, umyvan* program*, program* umyvan*, umyt* aut*, umyt* voz*, umyti* aut*, umyti* voz*, umyti* program*, program* umyti*, umyti* standard*, umyti* kompl*, umyti* exter*, mytie aut*, mytie voz*, vysavan* aut*, vysavan* voz*, tepovan* aut*, tepovan* voz*,
  parkov* mies*, parkovne*, parking*, parkovan*, parkovisk*, parkovac* list*, parkovac* mies*, parkovac* poplat*, parkovac* kart*, parkovac* automat*, garazovan*, garazovn*,
  dialnic*, vinet*, vignette, eznamk*, e znamk*, mytne, mytneho, myto, myta, mytna jednot*, toll,
  autoservis*, oprav* elektromob*, servis* elektromob*, servis* aut*, servis* voz*, servis* prehliad* voz*, oprav* aut*, oprav* voz*, garancn* prehliad* voz*, diagnostik* aut*, diagnostik* voz*, plnen* klim* aut*, plnen* klim* voz*, karosar*, odtah* aut*, odtah* voz*, odtah* sluzb*,
  pneuserv*, pneumatik*, pneu, prezut*, prezuvan*, vyvazen* kol*, vyvazov* kol*, vyvazen* pneu*, vyvazov* pneu*, geometri* kol*, geometri* naprav*, geometri* voz*, geometri* aut*,
  stk, emisn* kontr*, technick* kontrol* voz*, technick* kontrol* aut*, technick* kontrol* osob*, technick* kontrol* m 1, tk osob*, tk voz*, tk ek, tk a ek, kontrola voz*, kontrola originality*
`);
// Things for another vehicle or for nothing that drives, and the piece ("10 stk") of a foreign description.
const isNoCar = reader(`
  parkovac* senzor*, parkovac* kamer*, parkovac* asist*, parkovac* hodin*, parkovac* kotuc*, parkovac* zabran*, parkovac* stlp*, bicyk*, kolobezk*, kociar*, kocik*, furik*, fura, vozik*, traktork*, kosack*, vytah*, plosin*, kotl*, komin*, naradi*, hrack*, model*, automat* prac*, automat* kav*, kavov* automat*, dialnic* asist*, nudz* zas*, znack*, tabul*, zahrad*, topan*, obuv*, osiv*, krmiv*, vtak*, ovoc*, orech*, oriesk*, pistol*, spon*, kladiv*, hadic*, kompres*
`);
const PIECES = /(?:^| )\d+ stk(?= |$)/;
// A pump and a car wash often print only this.
const FUEL_ALONE = new Set(['natural', 'evo', 'nabijanie']);
const CAR_ALONE = new Set(['wash', 'umytie', 'umyvanie', 'umyvka', 'mytie', 'ek']);

// Electricity by the kilowatt hour ("nabijanie 34,2 kwh").
const BY_KWH = /(?:^| )(?:do|na)bi(?:j|t)[a-z]* (?:[a-z0-9]+ )*kwh(?= |$)/;

const cutOf = (text) => text.replace(/^(.+?) (?:na|do|pre|proti|k|ku) .*$/, '$1');

/**
 * What an item is to a vehicle. FUEL: petrol, diesel, LPG, CNG, charging of
 * an electric car. CAR: a car wash, parking, a vignette or toll, tyres, a car
 * service, the technical and emission check, washer fluid, AdBlue.
 * @param {string} name  the item name as eKasa gives it
 * @returns {'FUEL'|'CAR'|null}
 */
export function carItem(name) {
  const text = itemText(name);
  if (!text) return null;
  // Food, drink, a deposit and the other doubtful goods are never the vehicle's ("jogurt natural 95 g").
  const own = builtInClass(name);
  if (!own.sure && own.reason !== 'UNKNOWN') return null;
  const cut = cutOf(text);
  if (FUEL_ALONE.has(text) || ((isFuel(text, cut) || BY_KWH.test(text)) && !isNoFuel(text))) return 'FUEL';
  if (CAR_ALONE.has(text) || (isCar(text.replace(PIECES, ' ').trim(), cut.replace(PIECES, ' ').trim()) && !isNoCar(text))) return 'CAR';
  return null;
}
