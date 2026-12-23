// The words that settle an item of a receipt besides food and drink
// (item-words-food.js, where the way of writing is described): goods of the
// other doubtful kinds, what a company surely buys for its work, and the
// look-alikes that keep a food word from making food of a sponge or a paint.

// Phrases with a word of drink or food in them that are neither: taken out of the name before the food lists read it.
export const NOT_FOOD_PHRASES = `
  destilovan* vod*, vod* destilovan*, technick* vod*, vod* technick*, demineraliz* vod*, vod* demineraliz*, demi vod*, deionizovan* vod*, vod* do ostrek*, vod* ostrek*, vod* do chladi*, vod* do umyv*, vod* do aut*, vod* do bater*, vod* do akum*, vod* do zehl*, vod* do kuren*, vod* do bazen*, vodne, stocne,
  toaletn* vod*, vod* toaletn*, kolinsk* vod*, parfum* vod*, parfem* vod*, vod* po holen*, vod* na hol*, micelar* vod*, ustn* vod*, pletov* vod*, kyslikov* vod*, dodavk* vod*, dodavk* pitn* vod*, spotreb* vod*, odber* vod*, rozbor* vod*, tepl* vod*, uzitkov* vod*, dazdov* vod*, spodn* vod*, odpadov* vod*, odvoz vod*, tlakov* vod*, uprav* vod*, meran* vod*, ohrev* vod*, ohrievac* vod*, rozvod* vod*, zasobnik* vod*, uzaver vod*, unik* vod*, pitn* vod* m, vod* pitn* m,
  zvarac* tycin*, tycin* zvarac*, vonn* tycin*, vatov* tycin*, tycin* vatov*, usn* tycin*, lepiac* tycin*, tavn* tycin*, tycin* tavn*, silikonov* tycin*, tycin* lepid*, miesac* tycin*, uzemnov* tycin*, zavitov* tycin*,
  telov* masl*, masl* telov*, telov* mliek*, mliek* telov*, mliek* pletov*, mliek* opal*, pletov* mliek*, cistiac* mliek*, opalovac* mliek*, mlieko po opal*, vapenn* mliek*, cementov* mliek*, mliecn* sklo, hubk*, huby na riad, zuvac* tabak*, bio odpad, mineraln* vata, mineraln* vln*, mineraln* olej*,
  technick* alkohol*, izopropyl* alkohol*, alkohol* tester*, alko tester*, tester* alkohol*, orechy nastrcn*, nastrcn* orech*, orech* sad*, sad* orech*, razov* orech*, kava z* automat* prenajom, kralicie pletivo, rybacie potreby, rybarsk*, rezn* kotuc*, kotuc* rezn*, jedlo pre ps*, jedlo pre mac*, sol posyp*, posyp* sol, tabletov* sol, regeneracn* sol, vanocn*, vianocn* ozd*, mars tyr*, orion hrn*
`;

// Things a food word only describes (a colour, a scent, what it is made for): with one of them the name is no food.
export const NOT_FOOD_THINGS = `
  farba, farby, farbu, farbiv*, nater, natery, naterov*, lak, laky, laku, lakov*, odtien*, dekor, dekory, moridl*, lazur*, omietk*, lepidl*, lepiac*, tmel, tmely, silikon*, skarov*, malta, beton, vosk, vosky, dyha, dyhy, doska, dosky, dvere, parkety, podlah*, laminat*, obklad*, dlazb*, dlazdic*, tapet*, koberec*, rohoz*, zaves*, latka, latky, lista, listy, profil*, drevo, dreven*, preglejk*, ziarovk*, zarovk*, ziarivk*, svietidl*, lampa, lampy, led pas*, konektor*, kabel*, vypinac*, zasuvk*, trafo, hadic*, cerpadl*, ventil*, bateria, baterie, kohutik*, sifon*, umyvadl*, drez, bojler*, ohrievac*, vodomer*, vrtak*, pilnik*, skrutk*, matic*, naradi*, kluc, kluce, silon*, vlasec, vlasce, prut, udica, navnad*,
  saponat*, cistic*, cistiac*, cistenie, odmastov*, odvapnov*, osviezovac*, vona, vone, vonn*, aroma, difuzer*, aroma lamp*, sviecka, sviecky, sviecok, mydlo, mydla, tekut* mydl*, sampon*, autosampon*, aviva*, avivaz*, praci*, pracie, parfum*, parfem*, dezodorant*, deodorant*, sprchov*, zubn*, krem na*, pletov*, kozmetik*, opalovac*, balzam*, pery, rtenk*, naplast*,
  kavovar*, espresovac*, presovac*, mlyncek*, odstavovac*, varic, varice, hriankovac*, toastovac*, mixer*, chladnick*, mraznick*, vinotek*, hrniec, hrnce, pribor*, noze, noznic*, krajac*, skrabk*, struhadl*, otvarac*, vyvrtk*, forma na*, plech na*, stojan*, stetk*, stetec*, stetce, termosk*, pohar na*, pohare na*, panvic*, udiaren*,
  semena, osiv*, sadenic*, sadba, stromcek*, strom, stromy, kvetinac*, hnojiv*, substrat*, zemina, zeminy, kompost*, postrek*, insekticid*, krhl*, pletivo,
  hrack*, plysov*, puzzle, kniha, knihy, kucharka, kalendar*, plagat*, letak*, nalepk*, samolep*, etiketovac*, magnetk*, privesok, prives*, prenajom*, najom, automat* na,
  krmivo, krmiva, granule, granuly pre*, whiskas, pedigree, purina, friskies, kitekat, felix kaps*, felix mac*, brit care, chappi, maskrt*, pre psa, pre psy, pre psov, pre macku, pre macky, pre maciat*, pre steniat*, pre hlodav*, pre vtaky, podstielk*
`;

export const TOBACCO = `
  cigaret*, cigar, cigara, cigary, cigarill*, tabak*, tabacc*, marlboro, camel blue, camel filt*, camel yel*, l m *, ld filt*, ld blue, ld red, gauloises*, viceroy, karelia, memphis, sobranie, philip morris, winston, pall mall, chesterfield, lucky strike, davidoff gold, davidoff class*, rothmans, dunhill, kent, west red, west silver, west blue, petra klas*, mars klas*, heets, iqos, terea, fiit, glo, neo stick*, neo tob*, vuse, velo mini, velo ice, velo mint, velo freez*, velo bright, nikotin*, nicotin*, elektronick* cigar*, vape, vapes, vaping, e liquid, liquid nik*, zapalovac, zapalovace, zapalky, cigaretov* pap*, filtr* do cig*, dutink*, ocb, vodn* fajk*, snus
`;

export const PERSONAL = `
  kozmetik*, kozmetick* tas*, parfum*, parfem*, toaletn* vod*, vod* toaletn*, kolinsk* vod*, eau de*, edt, edp, dezodorant*, deodorant*, antiperspir*, sampon*, kondicioner*, balzam na vlas*, vlasov*, lak na vlas*, farba na vlas*, gel na vlas*, sprchov* gel*, sprch* gel*, pena do kup*, pena na hol*, gel na hol*, holiac*, ziletk*, strojcek na hol*, gillette, wilkinson, zubn* past*, zubn* kef*, zubn* nit*, ustn* vod*, colgate, sensodyne, elmex, signal white, oral b, nivea, dove, rexona, old spice, garnier, loreal, l oreal, axe, palmolive, head shoulders, pantene, schauma, astrid, indulona, bepanthen, krem na ruk*, krem na tvar*, krem na nohy, plet* krem*, telov* mliek*, telov* masl*, masl* telov*, mliek* telov*, mliek* opal*, pletov*, micelar*, opalovac*, mlieko po opal*, lak na necht*, odlakovac*, rtenk*, ruz na per*, maskar*, riasenk*, make up, makeup, puder, ocne tien*, balzam na pery, labello,
  hygienick* vlozk*, damsk* vlozk*, vlozky always, always ultra, tampon*, tampax, intimk*, plienk*, pampers, kondom*, prezervativ*, durex, vatov* tycin*, usn* tycin*, vatov* tamp*, odlicovac*,
  liek, lieky, liekov, paralen*, ibalgin*, ibuprofen*, panadol*, acylpyrin*, aspirin*, nurofen*, strepsils, coldrex, theraflu, vitamin*, multivitamin*, magnezium, magnez b*, magnesium, probiotik*, vyzivov* doplnk*, kvapky do *, nosov* sprej*, sirup na kasel, voltaren, canesten, tablety na *, masti na *, cholagol, espumisan, smecta, centrum silver,
  hrack*, lego, babika, babiky, barbie, plysov*, puzzle, pexeso, stavebnica, stavebnice, hot wheels, spolocensk* hr*, playmobil, omalovank*, nintendo, playstation, xbox, detsk* oblec*,
  loter*, loto, tipos, eurojackpot, euromiliony, keno, zreb, zreby, stierac* zreb*, stavk* tip*, tikety,
  casopis*, noviny, novin*, dennik n, dennik sme, dennik sport, tlac dennik*, novy cas*, plus jeden den, plus 1 den, sport dennik*, krizovk*, komiks*, sudoku,
  krmivo, krmiva, krmiv*, granule, granuly pre*, whiskas, pedigree, purina, friskies, kitekat, felix kaps*, felix mac*, brit care, chappi, maskrt*, pre psa, pre psy, pre psov, pre macku, pre macky, pre maciat*, pre steniat*, pre hlodav*, steliv*, podstielk*, obojok, vodidlo pre*
`;

// A deposit needs both: that it is one, and what it is for (or a returnable packaging by itself).
export const DEPOSIT = `
  vratn* obal*, vratn* flas*, vratn* fl, vratn* sklo, vratn* prepravk*, vratn* plech*, vrat obal*, vrat flas*, vrat fl, zalohovan* obal*, zalohovan* flas*, zalohovan* plech*, zaloh* obal, zaloh* obaly, zaloh* obalu, zaloh* flas*, zaloh* flask*, zaloh* fl, zaloh* pet, zaloh* petk*, zaloh* plech, zaloh* plechovk*, zaloh* prepravk*, zaloh* kelim*, zaloh* pohar*, zaloh* na obal, zaloh* na obaly, zaloh* na flas*, zaloh* na fl, zaloh* na pet, zaloh* na petk*, zaloh* na plechovk*, zaloh* na pohar*, zaloh* za obal*, zaloh* za flas*, zaloh* za pet, zaloh* za petk*, zaloh* za plechovk*, zaloh* 0 15,
  zal obal*, zal flas*, zal fl, zal pet, zal plech, zal plechovk*, flas* zaloh*, fl zaloh*, pet zaloh*, pet* flas* zaloh*, obal* zaloh*, plech* zaloh*, prepravk* zaloh*, kelim* zaloh*, flas* pet zal*, flasa zal, pet zal, plech zal, obal zal, flas* vratn*, obal* vratn*, depozit flas*, depozit obal*, depozit pet, pfand, vykup flias*, vykup obal*
`;

// A gas cylinder is no bottle of a shop: its deposit is asked like anything unknown.
export const NOT_DEPOSIT = 'tlakov* flas*, plynov* flas*, flas* plyn*, flas* tlak*, propan*, acetylen*, argon*, kyslik*, zaloh* sud*';
