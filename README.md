# 🎲 Igraonica

Sajt sa društvenim igrama u browseru. Na početku biraš igru, a profil (ime, avatar, okvir, titula, kod profila), podešavanja i dostignuća su zajednički za sve igre. Statistika i tabela najboljih vode se posebno za svaku igru.

- **⛵ Ostrvo Trgovaca** (2 do 8 igrača): gradi sela i gradove na ostrvu od šestouglova, trguj sirovinama i prvi stigni do 10 poena.
- **⚓ Potapanje brodova** (2 igrača): tajno rasporedi flotu na tablu 10×10 i potopi protivničke brodove. Klasična flota (10 brodova) ili velika (5), pogodak = gađaš opet, brodovi se dodiruju ili ne, revanš.
- **💪 Obaranje ruku** (2 igrača): pritiskaj brže od protivnika i obori mu ruku na sto. Lako (Space), srednje (slovo sa ekrana) ili teško (kombinacije od 4 slova), runde, vreme i kazna za grešku po izboru.
- **🧱 Klimavi toranj** (2 do 6 igrača): drveni toranj sa pravom fizikom (3D). Igrači redom izvlače po jednu kocku i stavljaju je na vrh; sve se klima, a ko sruši toranj, gubi.

## Šta ima Ostrvo Trgovaca
- Sobe sa linkom za prijatelje (2–4 igrača obična tabla, 5–6 i 7–8 veća tabla)
- Kockice, sirovine, lopov na 7 i odbacivanje karata
- Putevi, sela, gradovi, luke (4:1, 3:1, 2:1)
- Razvojne karte: Vitez, Bod pobede, Graditelji puteva, Obilje, Monopol
- Trgovina sa igračima i bankom
- Najduži put i najveća vojska
- Ćaskanje i dnevnik poteza; posle osvežavanja stranice vraćaš se u igru

## Pokretanje na svom računaru
1. Instaliraj [Node.js](https://nodejs.org) (LTS verzija).
2. U ovom folderu pokreni `npm install`, pa `npm start`.
3. Otvori http://localhost:3000

## Postavljanje na internet (Render, besplatno)
Repozitorijum ima `render.yaml`. Na render.com izaberi **New → Blueprint**, poveži ovaj GitHub repozitorijum i potvrdi. Posle par minuta dobijaš link koji šalješ prijateljima.

## Trajno čuvanje naloga (baza podataka)
Besplatni Render server briše fajlove kad se ugasi. Zato igra, ako postoji promenljiva **DATABASE_URL**, čuva profile igrača, statistiku, obaveštenje i partije u Postgres bazi (npr. besplatna baza na [neon.tech](https://neon.tech)).
Na Renderu: servis → **Environment** → **Add Environment Variable** → ključ `DATABASE_URL`, vrednost = adresa baze sa Neona. Adresu baze nikad ne stavljaj u kod.
Bez te promenljive igra čuva u lokalne fajlove u folderu `data/`.

## Pozajmi glas (sinhronizacija)
Igrači snimaju svoj glas preko scene iz filma, a muzika i efekti ostaju. Solo ili soba (🎭 Ekipa: svako svoje likove, ⚔️ Duel: svi iste replike pa glasanje).
- Scene dodaje vlasnik u **Studiju scena** (`/studio`, ista lozinka kao `ADMIN_PASSWORD`): izabereš MP4, napraviš zvuk bez glasa (🤖 AI u browseru, ⚡ brzo ili svoj fajl), obeležiš likove i replike i sačuvaš.
- Video i zvuk se čuvaju u istoj bazi (tabela `ot_media`). Besplatna Neon baza ima 500 MB, pa su najbolje kratke scene (do 2–3 minuta).
- AI odvajanje glasa radi u browseru ([web-audio-separation](https://github.com/incidentist/web-audio-separation), MIT, model Kim_Vocal_2 sa Hugging Face, ONNX Runtime sa jsDelivr). Server ne radi ništa teško.
- Snimci igrača se čuvaju samo u memoriji servera dok soba postoji. Video za preuzimanje pravi browser.

## Klimavi toranj (3D i fizika)
- 3D je [Three.js](https://threejs.org) (MIT), a fizika [Rapier](https://rapier.rs) (Apache-2.0); oba dolaze iz `npm install`, server ih šalje na `/lib/...` i učitavaju se tek kad partija počne.
- Fiziku računa browser igrača koji je na potezu i 20 puta u sekundi šalje položaje kocaka ostalima (server ih samo prosledi). Na kraju poteza server pamti toranj, pa sledeći igrač nastavlja od tog stanja.
- `toranj.js` pravila (potezi, rušenje, revanš), `public/toranj-fizika.mjs` toranj i „ruka“, `public/toranj3d.mjs` scena i kontrole, `public/toranj.js` ekran igre.

## Za programere
- `game.js` sva pravila Ostrva Trgovaca
- `brodovi.js` pravila Potapanja brodova (`public/brodovi-rules.js` raspored, deli se sa browserom; `public/brodovi.js` ekran igre)
- Nova igra: klasa sa istim metodama kao `brodovi.js` (addPlayer, action, viewFor, summary, quit), upiši je u `KINDS` u `server.js` i dodaj karticu na stranu „Izaberi igru“ u `public/index.html`
- `glas.js` Pozajmi glas: pravila sobe i HTTP za scene i snimke; `glas-media.js` video/zvuk u bazi; `public/glas-engine.js` zvuk (puštanje, mikrofon, spajanje, izvoz videa); `public/glas.js` ekran igre; `public/studio.html` + `public/glas-studio.js` studio
- `store.js` čuvanje u bazi (DATABASE_URL) ili u fajlovima
- `server.js` Express + Socket.IO server sa sobama
- `public/` interfejs (HTML, CSS, JS, SVG tabla)
- `npm test` proverava pravila obe igre i pušta automatske partije
