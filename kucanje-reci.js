// Reci za igru "Duel kucanja": obicne srpske reci (latinica, nominativ), bez psovki.
// Duzina se racuna po slovima (č, ć, š, ž, đ su po jedno slovo; lj, nj, dž se kucaju kao dva slova).
const RECI = `
kuća sto pas mačka more reka šuma hleb med sir voda sunce nebo oblak kiša sneg vetar grom put most grad selo polje
lav vuk medved zec lisica jež miš konj krava ovca koza svinja pile petao patka guska riba žaba zmija ptica orao soko
sova vrana roda labud pčela mrav leptir puž crv bubamara pauk komarac muva delfin kit ajkula hobotnica rak školjka
jabuka kruška šljiva trešnja višnja jagoda malina kupina grožđe breskva kajsija dinja lubenica limun narandža banana
paradajz krompir luk paprika krastavac kupus šargarepa grašak pasulj kukuruz tikva salata spanać rotkvica cvekla
mleko jogurt kajmak puter jaje meso supa čorba sarma pita burek kifla pogača palačinka torta kolač sladoled čokolada
šećer brašno ulje sirće biber čaj kafa sok limunada kakao keks bombona lizalica kokice
sto stolica krevet ormar polica lampa prozor vrata zid krov pod tepih zavesa jastuk ćebe ogledalo sat slika vaza
kašika viljuška nož tanjir šolja čaša lonac tiganj šerpa flaša kutija korpa kofa metla četka češalj sapun peškir
olovka gumica sveska knjiga torba ranac lenjir bojica papir koverat marka pismo novine časopis mapa kompas globus
lopta lutka kocka zmaj tobogan ljuljaška klackalica bicikl trotinet skije sanke klizaljke pištaljka bubanj
gitara violina klavir truba flauta harmonika pesma muzika igra ples bioskop pozorište cirkus zabava rođendan poklon
auto autobus voz tramvaj avion brod čamac jedrilica podmornica helikopter raketa kamion traktor motor taksi
ulica trg park bašta dvorište kapija ograda česma bunar fontana klupa semafor pumpa garaža stanica aerodrom luka
škola učionica tabla učitelj učenik đak profesor lekar zubar apoteka bolnica pošta banka prodavnica pijaca pekara
mesara apoteka biblioteka muzej crkva kafana restoran hotel kancelarija fabrika farma štala ambar vodenica
planina brdo dolina pećina vulkan ostrvo obala plaža pesak kamen stena talas jezero potok izvor vodopad močvara
pustinja kaktus palma bor jela hrast bukva lipa breza vrba topola javor kesten orah lešnik cvet ruža lala ljiljan
ljubičica tratinčica suncokret maslačak trava list grana koren stablo semenka plod šišarka mahovina gljiva
proleće leto jesen zima januar februar mart april maj jun jul avgust septembar oktobar novembar decembar
ponedeljak utorak sreda četvrtak petak subota nedelja jutro podne veče noć ponoć zora sumrak dan sat minut sekund
mesec zvezda planeta kometa svemir galaksija munja duga magla mraz led oluja grad poplava toplota hladnoća
glava kosa oko uho nos usta zub jezik obraz brada vrat rame ruka lakat šaka prst nokat noga koleno stopalo peta
srce stomak leđa koža kost mišić krv mozak pluća glas osmeh suza san
majka otac brat sestra baka deka tetka ujak stric sin ćerka unuk komšija drug prijatelj kum kuma beba dete
kralj kraljica princ princeza vitez zmaj veštica čarobnjak gusar robot vanzemaljac duh div patuljak vila
kapa šešir šal rukavice jakna kaput džemper košulja majica suknja haljina pantalone farmerke čarape cipele čizme
patike papuče pidžama kišobran naočare prsten ogrlica narukvica minđuše dugme džep kaiš
crvena plava zelena žuta bela crna siva braon roze ljubičasta narandžasta zlatna srebrna
veliki mali visok nizak brz spor jak slab topao hladan nov star mlad lep ružan dobar loš srećan tužan ljut veseo
hrabar plašljiv pametan lenj vredan gladan žedan umoran pospan bogat siromašan tih glasan sladak kiseo slan gorak
trčati skakati plivati leteti pevati igrati crtati pisati čitati brojati kuvati jesti piti spavati sanjati
smejati plakati vikati šaputati gledati slušati mirisati dodirnuti hodati penjati voziti graditi praviti
telefon računar tastatura ekran miš kamera televizor radio frižider šporet rerna mikser fen pegla usisivač
baterija sijalica utičnica kabl punjač daljinski zvono alarm
fudbal košarka odbojka rukomet tenis šah plivanje skijanje gimnastika maraton trka gol pobeda poraz medalja pehar
sudija trener navijač stadion teren mreža koš reket palica pak
prijateljstvo ljubav sreća radost nada hrabrost mudrost strpljenje istina pravda sloboda mir tišina buka
avantura putovanje odmor izlet piknik vašar karneval parada vatromet balon konfete maska kostim
pertla kišobran zviždaljka kalendar enciklopedija fotografija telegram helikopter krokodil žirafa
zebra slon majmun gorila panda koala kengur pingvin foka morž flamingo papagaj paun kornjača gušter kameleon
dinosaurus mamut sablja štit kaciga oklop zamak kula toranj most tvrđava top bure sidro jarbol jedro kormilo
lanac katanac ključ brava fenjer sveća šibica vatra dim pepeo žar ugalj drvo daska ekser čekić šrafciger testera
merdevine kolica lopata grablje motika kanta crevo saksija ograda kokošinjac košnica gnezdo jaje
`;

const WORDS = [...new Set(RECI.split(/\s+/).map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2))];
module.exports = { WORDS };
