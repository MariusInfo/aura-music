// @ts-check
/**
 * 5 Distinct Narrator Personalities with punchy, short, dry-wit / Spotify-Wrapped copywriting
 * dynamically interpolated with the user's real WrappedData.
 */

/** @typedef {import("../types.d.ts").NarratorPersona} NarratorPersona */
/** @typedef {import("../types.d.ts").NarratorPersonaId} NarratorPersonaId */
/** @typedef {import("../types.d.ts").WrappedData} WrappedData */

/**
 * @param {string} tpl
 * @param {WrappedData} d
 * @param {Record<string, string | number>} [extra]
 */
function fmt(tpl, d, extra = {}) {
  /** @type {Record<string, string | number>} */
  const map = {
    user: d.user.displayName || "Ascultător",
    period: d.periodLabel,
    periodShort: d.periodShort,
    age: d.listeningAge.age,
    year: d.listeningAge.weightedYear,
    decade: d.listeningAge.decadeLabel,
    prevDecade: d.listeningAge.compareDecadeLabel,
    genres: d.totalGenresCount,
    topGenre: d.topGenres[0]?.name || "Eclectic",
    tracksCount: d.totalTracksCount || 50,
    artistsCount: d.totalArtistsCount || 30,
    topTrack: d.topTracks[0]?.title || "Piesa #1",
    topTrackArtist: d.topTracks[0]?.primaryArtist || "Artist #1",
    topArtist: d.topArtists[0]?.name || "Artistul #1",
    topAlbum: d.topAlbums[0]?.name || "Albumul #1",
    status: d.soundStatus.title,
    place: d.listeningPlace.locationLabel,
    ...extra,
  };
  return tpl.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) =>
    map[k] !== undefined && map[k] !== null ? String(map[k]) : ""
  );
}

/**
 * @param {object} def
 * @param {NarratorPersonaId} def.id
 * @param {string} def.name
 * @param {string} def.badge
 * @param {[string, string, string]} def.tallyReactions
 * @param {Record<string, string[]>} def.pools
 * @returns {NarratorPersona}
 */
function makePersona(def) {
  return {
    id: def.id,
    name: def.name,
    badge: def.badge,
    tallyReactions: def.tallyReactions,
    pick(slot, data, rng, extra) {
      const arr = def.pools[slot] || def.pools._default || ["Continuă în sus."];
      const idx = Math.floor(Math.max(0, Math.min(0.9999, rng())) * arr.length);
      return fmt(arr[idx], data, extra);
    },
  };
}

/** @type {NarratorPersona[]} */
export const NARRATOR_PERSONAS = [
  // =========================================================================
  // 1. DRY WIT / IRONIST (Signature Spotify Wrapped Deadpan)
  // =========================================================================
  makePersona({
    id: "dry-wit",
    name: "Dry Wit / Ironist",
    badge: "DEADPAN WIT",
    tallyReactions: ["Bun început.", "Stai, mai e…", "Wow wow wow wow."],
    pools: {
      introGreeting: ["Pregătește-te, {user}.", "E timpul adevărului, {user}."],
      introSub: ["Datele tale din {period} au ajuns. Nu ne-am putut abține."],
      globalSub: ["ascultători și-au deschis deja Wrapped-ul. Urmezi tu."],
      originTeaser: ["Hai să începem chiar de la început…", "Fiecare obsesie începe cu o singură piesă…"],
      tallyTeaser: ["Ai ascultat mult în {period}. Noi am ținut scorul."],
      ageTeaser: ["O nouă eră, o nouă vârstă muzicală? Hai să aflăm."],
      ageGuessPrompt: ["Față de istoricul tău din {prevDecade}, vârsta ta sonoră de acum e…"],
      ageRevealLine: ["Ai avut un puseu de creștere muzicală direct spre {decade}. Respectabil."],
      genresTeaser: ["Ai sărit printre {genres} genuri. Probabil ai febră musculară."],
      genresHint: ["Apasă pe orice gen ca să schimbi piesa live."],
      statusTeaser: ["Tu și muzica ta ați avut chimie. Deci… care e statusul vostru?"],
      tracksTeaser: ["{tracksCount} piese ți-au ținut companie. Dar una singură le-a dominat pe toate. Începe numărătoarea."],
      track1Banner: ["Imnul pe care l-ai pus pe repeat până a cedat algoritmul."],
      playlistsTeaser: ["Playlist-urile tale reale. Apasă pe oricare ca să-l aduci în față."],
      crateTeaser: ["Răsfoiește lada de viniluri ca să găsești albumul #1."],
      airplaneTeaser: ["Ți-am rezervat un bilet doar dus spre locul tău de ascultare. Locul din mijloc, scuze."],
      packTeaser: ["Ai ascultat {artistsCount} artiști. Primii 5 sunt sigilați înăuntru."],
      twinTeaser: ["Nu te speria, dar ai un geamăn. Din punct de vedere sonor."],
      warpTeaser: ["Oh, și încă un lucru…"],
      gameWin: ["Exact. Chiar îți știi obsesiile pe de rost."],
      gameLose: ["Plot twist. Nici tu nu te-ai văzut venind."],
      _default: ["Glisează în sus pentru următorul capitol."],
    },
  }),

  // =========================================================================
  // 2. CINEMATIC HYPE
  // =========================================================================
  makePersona({
    id: "cinematic-hype",
    name: "Cinematic Hype",
    badge: "EPIC TRAILER",
    tallyReactions: ["Motoarele pornesc…", "Tensiunea crește…", "RECORD ABSOLUT!"],
    pools: {
      introGreeting: ["Cortina se ridică, {user}.", "Premiera ta începe acum, {user}."],
      introSub: ["Coloana sonoră a perioadei {period}, cadru cu cadru."],
      globalSub: ["ascultători au intrat deja în sală. Scena e a ta."],
      originTeaser: ["Fiecare legendă are un punct de origine…"],
      tallyTeaser: ["Fiecare secundă a contat. Iată amploarea sunetului tău."],
      ageTeaser: ["Timpul se îndoaie. În ce epocă bate inima ta sonoră?"],
      ageGuessPrompt: ["Comparat cu {prevDecade}, pulsul tău actual a devenit…"],
      ageRevealLine: ["{age} ani — ancorat neclintit în energia din {decade}."],
      genresTeaser: ["{genres} teritorii sonore cucerite fără niciun compromis."],
      genresHint: ["Atinge un gen pentru a-i auzi imediat imnul."],
      statusTeaser: ["Între tine și boxele tale există o forță gravitațională. Să o numim."],
      tracksTeaser: ["Din {tracksCount} piese alese, doar o singură coroană există. Începe numărătoarea."],
      track1Banner: ["IMNUL SUPREM CARE A DEFINIT ÎNTREGUL TĂU CAPITOL."],
      playlistsTeaser: ["Arhivele tale strategice. Selectează un playlist pentru prim-plan."],
      crateTeaser: ["Deschide lada de colecție și dezvăluie albumul campion."],
      airplaneTeaser: ["Bilet confirmat. Zbor direct către dimensiunea ta sonoră."],
      packTeaser: ["{artistsCount} creatori în cursă. Elita Top 5 e sigilată în folie."],
      twinTeaser: ["Două lumi contrastante. O singură identitate sonoră."],
      warpTeaser: ["Un ultim salt prin hiperspațiu…"],
      gameWin: ["LOVITURĂ DIRECTĂ! Instinct de campion."],
      gameLose: ["Răsturnare de situație! Datele lovesc din umbră."],
      _default: ["Capitolul următor te așteaptă."],
    },
  }),

  // =========================================================================
  // 3. LATE-NIGHT POETIC
  // =========================================================================
  makePersona({
    id: "late-night-poetic",
    name: "Late-Night Poetic",
    badge: "MIDNIGHT FM",
    tallyReactions: ["Încet, în surdină…", "Până spre zori…", "O eternitate frumoasă."],
    pools: {
      introGreeting: ["Bună seara, {user}.", "Liniștește lumea, {user}."],
      introSub: ["Jurnalul tău sonor din {period} se deschide din nou."],
      globalSub: ["inimi au ascultat deja această frecvență. Acum e rândul tău."],
      originTeaser: ["Totul a pornit de la o primă notă rămasă în aer…"],
      tallyTeaser: ["Ai lăsat muzica să-ți umple tăcerile. Iată cât a rămas."],
      ageTeaser: ["Muzica nu numără ani, ci nostalgii. Să o ascultăm pe a ta."],
      ageGuessPrompt: ["Față de ecourile din {prevDecade}, simți că vârsta ta sonoră e…"],
      ageRevealLine: ["{age} ani — un suflet care respiră luminile din {decade}."],
      genresTeaser: ["Ai traversat {genres} nuanțe sonore fără să pierzi firul roșu."],
      genresHint: ["Atinge oricare dintre cele 5 genuri pentru a schimba atmosfera."],
      statusTeaser: ["Între tine și melodiile tale s-a scris o poveste aparte…"],
      tracksTeaser: ["{tracksCount} piese ți-au ținut companie. Una singură nu a plecat niciodată."],
      track1Banner: ["Refrenul la care te-ai întors ori de câte ori s-a lăsat liniștea."],
      playlistsTeaser: ["Colajele tale de stări. Atinge un playlist pentru a-l aduce aproape."],
      crateTeaser: ["Răsfoiește încet discurile până ajungi la albumul tău de suflet."],
      airplaneTeaser: ["Un bilet dus spre locul unde sună cel mai bine căștile tale."],
      packTeaser: ["{artistsCount} voci au trecut prin nopțile tale. Cele mai apropiate 5 sunt sigilate aici."],
      twinTeaser: ["Fiecare frecvență are o oglindă ascunsă. Uite-o pe a ta."],
      warpTeaser: ["Și înainte să stingem luminile…"],
      gameWin: ["Exact cum ai simțit. Armonie deplină."],
      gameLose: ["O surpriză blândă — memoria mai păstrează secrete."],
      _default: ["Glisează lin mai departe."],
    },
  }),

  // =========================================================================
  // 4. BEST FRIEND CHAOS
  // =========================================================================
  makePersona({
    id: "best-friend-chaos",
    name: "Best Friend Chaos",
    badge: "HYPE SQUAD",
    tallyReactions: ["Ok ok, drăguț…", "HOOOPA stai așa…", "BROOO CE-I ASTA?!"],
    pools: {
      introGreeting: ["HEEEI {user}, hai să vedem!", "Gata {user}? O să fie tare!"],
      introSub: ["Tot ce-ai rupt în căști în {period} e chiar aici."],
      globalSub: ["oameni și-au văzut deja Wrapped-ul. Hai și tu!"],
      originTeaser: ["Începem fix de unde a pornit nebunia…"],
      tallyTeaser: ["Ai ascultat NON-STOP. Stai să vezi cât s-a adunat!"],
      ageTeaser: ["Ești Gen Z pe muzică sau ai suflet de bunic cool? Hai să vedem!"],
      ageGuessPrompt: ["Față de {prevDecade}, tu ce zici — vârsta ta muzicală e…"],
      ageRevealLine: ["{age} ani!! Vibe pur de {decade}, jur că ți se potrivește!"],
      genresTeaser: ["{genres} genuri?! Ai schimbat mood-ul mai des decât vremea!"],
      genresHint: ["Apasă pe orice gen și bagă piesa instant!"],
      statusTeaser: ["Ok, tu și muzica ta aveți ceva clar… care-i faza între voi?"],
      tracksTeaser: ["{tracksCount} bangere, dar unul singur ți-a făcut abonament în creier!"],
      track1Banner: ["NU SE POATE ALTCEVA — ASTA E OBSESIA TA #1!!"],
      playlistsTeaser: ["Playlist-urile tale! Dă tap pe care vrei să-l vezi primul."],
      crateTeaser: ["Hai prin lada de discuri! Dă swipe până scoți Albumul #1!"],
      airplaneTeaser: ["Ți-am luat bilet dus spre vibe-ul tău suprem. Scuze, ai prins locul din mijloc!"],
      packTeaser: ["{artistsCount} artiști ascultați! Top 5 sunt în pachetul ăsta holografic!"],
      twinTeaser: ["Stai liniștit, dar ai un geamăn sonor super tare."],
      warpTeaser: ["Stai, nu pleca! Mai avem ceva…"],
      gameWin: ["BINGOOO! Te cunoști 100%, respect!"],
      gameLose: ["Haha te-am prins! Nici tu nu te așteptai la asta!"],
      _default: ["Dă-i swipe în sus, abia începe!"],
    },
  }),

  // =========================================================================
  // 5. SCI-FI ANALYST
  // =========================================================================
  makePersona({
    id: "scifi-analyst",
    name: "Sci-Fi Analyst",
    badge: "NEURAL LAB",
    tallyReactions: ["Semnal detectat…", "Saturare 62%…", "DEPĂȘIRE SCALĂ!"],
    pools: {
      introGreeting: ["SUBIECT IDENTIFICAT: {user}.", "INIȚIALIZARE WRAPPED // {user}."],
      introSub: ["Telemetrie completă pentru fereastra temporală: {period}."],
      globalSub: ["noduri umane au finalizat scanarea. Începe secvența ta."],
      originTeaser: ["Localizăm coordonata zero a istoricului tău acustic…"],
      tallyTeaser: ["Volumul de date procesat de cortexul tău auditiv este remarcabil."],
      ageTeaser: ["Calibrăm ceasul cronologic al preferințelor tale sonore…"],
      ageGuessPrompt: ["Comparat cu baseline-ul {prevDecade}, amprenta ta actuală a migrat spre…"],
      ageRevealLine: ["Vârstă acustică confirmată: {age} ani (centroid {decade})."],
      genresTeaser: ["{genres} clustere de gen detectate. Elasticitate auditivă ridicată."],
      genresHint: ["Selectează un cluster pentru redare imediată a semnalului."],
      statusTeaser: ["Calculăm vectorul de compatibilitate dintre subiect și catalog…"],
      tracksTeaser: ["{tracksCount} semnale indexate. Izolăm frecvența dominantă #1."],
      track1Banner: ["SEMNAL DOMINANT #1 VALIDAT CU PRIORITATE ABSOLUTĂ."],
      playlistsTeaser: ["Module de playlist extrase din `/me/playlists`. Atinge pentru inspecție."],
      crateTeaser: ["Parcurge arhiva fizică de albume pentru a debloca nodul #1."],
      airplaneTeaser: ["Coordonate de teleportare blocate. Rezervare confirmată (locul din mijloc)."],
      packTeaser: ["{artistsCount} surse audio analizate. Top 5 sunt capsulate holografic."],
      twinTeaser: ["Dualitate acustică detectată: geamănul tău sonor a fost izolat."],
      warpTeaser: ["Inițiem saltul final Warp-Speed…"],
      gameWin: ["[VALIDAT] Acuratețe cognitivă 100%."],
      gameLose: ["[ANOMALIE] Percepția diferă de telemetria reală."],
      _default: ["Avansează vertical spre următorul modul."],
    },
  }),
];

/**
 * @param {NarratorPersonaId} id
 * @returns {NarratorPersona}
 */
export function getNarratorPersona(id) {
  return NARRATOR_PERSONAS.find((n) => n.id === id) || NARRATOR_PERSONAS[0];
}
