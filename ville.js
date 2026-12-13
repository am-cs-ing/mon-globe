"use strict";
$("panel").insertAdjacentHTML("beforeend", `
  <section id="explore">
    <label for="cities">Choisir une ville</label>
    <select id="cities"></select>
    <form id="cityForm">
      <input id="cityQuery" placeholder="Autre ville de ce pays" aria-label="Autre ville de ce pays">
      <button>Voir</button>
    </form>
    <p id="cityStatus" role="status"></p>
    <article id="city" hidden>
      <img id="cityPhoto" alt="">
      <h3 id="cityName"></h3>
      <div id="tabs"></div>
      <div id="content"></div>
      <p id="sources"></p>
    </article>
  </section>`);

let current = null, cityList = [], marker = null, savedLight = null, request = 0, placesPromise = null;
const gold = C.Color.fromCssColorString("#ffc46b");
const norm = (s) => plain(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const ALIASES = { usa: "USA", amerique: "USA", angleterre: "GBR", "grande bretagne": "GBR", chine: "CHN", hollande: "NLD", rdc: "COD", emirats: "ARE" };

function setLight(on) {
  scene.globe.enableLighting = night.show = on;
  $("daynight").setAttribute("aria-pressed", on);
}

function removeMarker() {
  if (marker) viewer.entities.remove(marker);
  marker = null;
}

function addMarker(name, lon, lat) {
  removeMarker();
  marker = viewer.entities.add({
    position: C.Cartesian3.fromDegrees(lon, lat),
    point: { pixelSize: 12, color: gold, outlineColor: C.Color.BLACK, outlineWidth: 2, disableDepthTestDistance: 5000000 },
    label: {
      text: name, font: "600 15px Manrope, sans-serif", style: C.LabelStyle.FILL_AND_OUTLINE,
      outlineWidth: 4, outlineColor: C.Color.BLACK, pixelOffset: new C.Cartesian2(0, -24),
      disableDepthTestDistance: 5000000
    }
  });
}

/* Pays : mise en évidence */
const baseSelect = select;
const baseClose = closePanel;

closePanel = function () {
  baseClose();
  removeMarker();
  request++;
  current = null;
  if (savedLight !== null) setLight(savedLight);
  savedLight = null;
};
$("close").onclick = () => closePanel();

select = function (country) {
  baseSelect(country);
  current = country;
  savedLight = scene.globe.enableLighting;
  setLight(false); // le pays reste visible même s'il y fait nuit
  country.polygons.forEach(([outer]) => outline.push(viewer.entities.add({
    polygon: {
      hierarchy: C.Cartesian3.fromDegreesArray(outer.flat()),
      material: gold.withAlpha(0.22)
    }
  })));
  addMarker(country.name, country.lon, country.lat);
  $("city").hidden = true;
  $("cityQuery").value = "";
  $("panel").scrollTop = 0;
  loadCities(country);
};

function showCountry(country) {
  select(country);
  const height = C.Math.clamp(Math.sqrt(country.info?.area || 100000) * 3500, 700000, 14000000);
  camera.flyTo({ destination: C.Cartesian3.fromDegrees(country.lon, country.lat, height), duration: 2.5 });
  $("status").textContent = country.name;
}

function matchCountry(query) {
  const q = norm(query);
  const names = (c) => [c.name, c.info?.name.common, c.info?.name.official,
    c.info?.translations.fra?.common, c.info?.translations.fra?.official].filter(Boolean).map(norm);
  const best = (test) => countries.filter(test).sort((a, b) => b.population - a.population)[0];
  return best((c) => c.info?.cca3 === ALIASES[q])
    || best((c) => names(c).includes(q))
    || (q.length >= 5 ? best((c) => names(c).some((n) => n.startsWith(q))) : undefined);
}

/* Villes */
async function loadCities(country) {
  const list = $("cities");
  list.replaceChildren(new Option("Chargement des villes…", ""));
  try {
    placesPromise ||= getJSON(NE + "ne_10m_populated_places.geojson");
    const { features } = await placesPromise;
    if (current !== country) return;
    let found = features.filter((f) => f.properties.ADM0_A3 === country.info?.cca3);
    if (!found.length) {
      found = features.filter((f) => {
        const [x, y] = f.geometry.coordinates;
        return country.polygons.some(([outer]) => inRing(x, y, outer));
      });
    }
    cityList = found
      .sort((a, b) => b.properties.POP_MAX - a.properties.POP_MAX)
      .map(({ properties: p, geometry: g }) => ({
        name: p.NAME_FR || p.NAME, qid: p.WIKIDATAID,
        lon: g.coordinates[0], lat: g.coordinates[1]
      }));
    list.replaceChildren(
      new Option(cityList.length ? "Sélectionnez une ville" : "Utilisez la recherche ci-dessous", ""),
      ...cityList.map((c, i) => new Option(c.name, i)));
  } catch (error) {
    console.error(error);
    placesPromise = null;
    if (current === country) list.replaceChildren(new Option("Liste indisponible, utilisez la recherche", ""));
  }
}

async function geocode(query, code = "") {
  return getJSON("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&extratags=1&accept-language=fr"
    + (code ? "&countrycodes=" + code.toLowerCase() : "") + "&q=" + encodeURIComponent(query));
}
const isCity = (p) => ["city", "town", "village", "municipality"].includes(p.addresstype);
const toCity = (p) => ({
  name: p.name || p.display_name.split(",")[0], qid: p.extratags?.wikidata,
  lon: Number(p.lon), lat: Number(p.lat)
});

/* Informations sur la ville */
const api = (host, params) => getJSON(`https://${host}/w/api.php?` +
  new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...params }));

async function findTitles(city) {
  if (city.qid) {
    const data = await api("www.wikidata.org", {
      action: "wbgetentities", ids: city.qid, props: "sitelinks",
      sitefilter: "frwiki|frwikivoyage|enwikivoyage"
    });
    const links = data.entities?.[city.qid]?.sitelinks || {};
    return { wiki: links.frwiki?.title, voyage: links.frwikivoyage?.title, voyageEn: links.enwikivoyage?.title };
  }
  const data = await api("fr.wikipedia.org", {
    action: "query", list: "search", srlimit: "1", srsearch: `${city.name} ${current?.name || ""}`
  });
  const title = data.query.search[0]?.title;
  return { wiki: title, voyage: title };
}

async function readPage(host, title) {
  if (!title) return [];
  try {
    const data = await api(host, { action: "parse", page: title, prop: "text", redirects: "1", disableeditsection: "1" });
    if (!data.parse) return [];
    const doc = new DOMParser().parseFromString(data.parse.text, "text/html");
    doc.querySelectorAll("style, sup, table, figure, .navbox, .navbox-container, .bandeau-container, .mw-editsection")
      .forEach((e) => e.remove());
    let heads = ["", "", ""];
    const blocks = [];
    doc.body.querySelectorAll("h2, h3, h4, p, li").forEach((el) => {
      const text = el.textContent.replace(/\s+/g, " ").trim();
      if (el.tagName === "H2") heads = [text, "", ""];
      else if (el.tagName === "H3") heads = [heads[0], text, ""];
      else if (el.tagName === "H4") heads[2] = text;
      else if (text.length >= 25 && !el.parentElement.closest("li")) {
        blocks.push({ section: heads[0], sub: heads[2] || heads[1], path: heads.join(" "), text });
      }
    });
    return blocks;
  } catch (error) {
    console.error(error);
    return [];
  }
}

async function readPhoto(title) {
  if (!title) return null;
  try {
    const data = await api("fr.wikipedia.org", {
      action: "query", prop: "pageimages", piprop: "thumbnail", pithumbsize: "640", redirects: "1", titles: title
    });
    return data.query.pages[0]?.thumbnail?.source;
  } catch {
    return null;
  }
}

function showTab(tabs, label) {
  [...$("tabs").children].forEach((b) => b.setAttribute("aria-pressed", b.textContent === label));
  let last = "";
  const nodes = [];
  tabs[label].slice(0, 14).forEach(({ sub, text }) => {
    if (sub && sub !== last) {
      nodes.push(Object.assign(document.createElement("h4"), { textContent: sub }));
      last = sub;
    }
    const short = text.length > 600 ? text.slice(0, text.lastIndexOf(" ", 600)) + "…" : text;
    nodes.push(Object.assign(document.createElement("p"), { textContent: short }));
  });
  if (!nodes.length) {
    nodes.push(Object.assign(document.createElement("p"), { textContent: "Aucune information trouvée pour cette rubrique. Consultez les sources ci-dessous." }));
  }
  $("content").replaceChildren(...nodes);
}

async function showCity(city) {
  const id = ++request;
  pause(8000);
  addMarker(city.name, city.lon, city.lat);
  camera.flyTo({ destination: C.Cartesian3.fromDegrees(city.lon, city.lat, 18000), duration: 3 });
  $("city").hidden = true;
  $("cityStatus").textContent = `Chargement des informations sur ${city.name}…`;
  try {
    const titles = await findTitles(city);
    let [wiki, voyage, photo] = await Promise.all([
      readPage("fr.wikipedia.org", titles.wiki),
      readPage("fr.wikivoyage.org", titles.voyage),
      readPhoto(titles.wiki)
    ]);
    let english = false;
    if (!voyage.length && titles.voyageEn) {
      voyage = await readPage("en.wikivoyage.org", titles.voyageEn);
      english = voyage.length > 0;
    }
    if (id !== request) return;

    const guide = (re) => voyage.filter((b) => re.test(b.section));
    const topic = (re) => wiki.filter((b) => re.test(b.path));
    const either = (a, b) => (a.length ? a : b);
    const tabs = {
      "Aperçu": either(wiki.filter((b) => !b.section).slice(0, 4), guide(/^(Comprendre|Understand)/i)),
      "À visiter": either(guide(/^(Voir|See)/i), topic(/monument|patrimoine|tourisme|lieux/i)),
      "Spécialités": [...topic(/gastronom|cuisine|spécialit|artisanat/i).slice(0, 7), ...guide(/^(Manger|Eat|Acheter|Buy)/i)],
      "Culture": either(topic(/culture|festival|tradition|musée|événement/i), guide(/^(Faire|Do|Comprendre|Understand)/i))
    };

    $("cityName").textContent = city.name;
    $("cityPhoto").hidden = !photo;
    if (photo) {
      $("cityPhoto").src = photo;
      $("cityPhoto").alt = city.name;
    }
    $("tabs").replaceChildren(...Object.keys(tabs).map((label) =>
      Object.assign(document.createElement("button"), { type: "button", textContent: label, onclick: () => showTab(tabs, label) })));

    const sources = [["Wikipédia", "fr.wikipedia.org", titles.wiki],
      ["Wikivoyage", english ? "en.wikivoyage.org" : "fr.wikivoyage.org", english ? titles.voyageEn : titles.voyage]]
      .filter(([, , title]) => title)
      .map(([label, host, title]) => Object.assign(document.createElement("a"), {
        href: `https://${host}/wiki/${encodeURIComponent(title)}`, target: "_blank", rel: "noopener", textContent: label
      }));
    $("sources").replaceChildren("Sources (CC BY-SA) : ", ...sources.flatMap((a) => [a, " "]),
      english ? "(certains textes sont en anglais)" : "");

    $("city").hidden = false;
    $("cityStatus").textContent = "";
    showTab(tabs, "Aperçu");
    $("city").scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    console.error(error);
    if (id === request) $("cityStatus").textContent = "Impossible de charger les informations. Réessayez.";
  }
}

$("cities").onchange = () => {
  const city = cityList[$("cities").value];
  if ($("cities").value !== "" && city) showCity(city);
};

$("cityForm").onsubmit = async (event) => {
  event.preventDefault();
  const query = $("cityQuery").value.trim();
  const country = current;
  if (!query || !country) return;
  $("cityStatus").textContent = "Recherche…";
  try {
    const place = (await geocode(query, country.info?.cca2)).find(isCity);
    if (current !== country) return;
    if (place) showCity(toCity(place));
    else $("cityStatus").textContent = "Ville introuvable dans ce pays.";
  } catch (error) {
    console.error(error);
    $("cityStatus").textContent = "La recherche a échoué. Réessayez.";
  }
};

/* Recherche principale */
let busy = false;
$("search").onsubmit = async (event) => {
  event.preventDefault();
  const query = $("query").value.trim();
  if (!query || busy) return;
  if (!countries.length) {
    $("status").textContent = "Les pays ne sont pas encore chargés. Réessayez dans un instant.";
    return;
  }
  pause(8000);
  const country = matchCountry(query);
  if (country) return showCountry(country);

  busy = true;
  $("status").textContent = "Recherche…";
  try {
    const places = await geocode(query);
    const place = places.find(isCity) || places[0];
    if (!place) {
      $("status").textContent = "Aucun résultat. Vérifiez l’orthographe.";
      return;
    }
    const home = findCountry(Number(place.lon), Number(place.lat));
    if (home) select(home);
    else closePanel();
    if (isCity(place) && home) showCity(toCity(place));
    else {
      const [south, north, west, east] = place.boundingbox.map(Number);
      camera.flyTo({ destination: C.Rectangle.fromDegrees(west, south, east, north) });
    }
    $("status").textContent = `${place.display_name} (© OpenStreetMap)`;
  } catch (error) {
    console.error(error);
    $("status").textContent = "La recherche a échoué. Réessayez dans un instant.";
  } finally {
    busy = false;
  }
};