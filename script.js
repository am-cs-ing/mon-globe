"use strict";
const $ = (id) => document.getElementById(id);
const C = Cesium;
const NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/";
const GOLD = C.Color.fromCssColorString("#ffc46b");

/* Globe */
const viewer = new C.Viewer("globe", {
  baseLayer: false, animation: false, timeline: false, geocoder: false,
  homeButton: false, sceneModePicker: false, baseLayerPicker: false,
  navigationHelpButton: false, fullscreenButton: false,
  infoBox: false, selectionIndicator: false
});
const { scene, camera } = viewer;
viewer.useBrowserRecommendedResolution = false;
viewer.resolutionScale = Math.min(window.devicePixelRatio, 2) / window.devicePixelRatio;

viewer.imageryLayers.addImageryProvider(new C.UrlTemplateImageryProvider({
  url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  maximumLevel: 19,
  credit: "Imagery © Esri, Maxar, Earthstar Geographics"
}));
const night = viewer.imageryLayers.addImageryProvider(new C.UrlTemplateImageryProvider({
  url: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg",
  maximumLevel: 8,
  credit: "NASA GIBS"
}));
night.dayAlpha = 0;
night.brightness = 1.8;
viewer.clock.shouldAnimate = true;
scene.screenSpaceCameraController.minimumZoomDistance = 1500;
scene.screenSpaceCameraController.maximumZoomDistance = 40000000;

function setLight(on) {
  scene.globe.enableLighting = night.show = on;
  $("daynight").setAttribute("aria-pressed", on);
}
setLight(true);

function homeView() {
  const now = new Date();
  const sunLon = (12 - now.getUTCHours() - now.getUTCMinutes() / 60) * 15;
  return { destination: C.Cartesian3.fromDegrees(sunLon - 55, 20, 18000000) };
}
camera.setView(homeView());

/* État */
let countries = [], cityList = [], highlight = [];
let current = null, marker = null, savedLight = null, placesPromise = null;
let request = 0, busy = false;
let rotating = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let pausedUntil = 0, held = false, last = performance.now();
const pause = (ms = 5000) => { pausedUntil = performance.now() + ms; };

/* Rotation et lisibilité en zoom */
scene.canvas.addEventListener("pointerdown", () => { held = true; });
["pointerup", "pointercancel"].forEach((type) =>
  window.addEventListener(type, () => { if (held) pause(); held = false; }));
scene.canvas.addEventListener("wheel", () => pause(), { passive: true });

scene.preRender.addEventListener(() => {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const height = camera.positionCartographic.height;
  const far = height > 400000;
  highlight.forEach((e) => { if (e.show !== far) e.show = far; });
  if (rotating && !held && !current && now > pausedUntil && height > 4000000) {
    camera.rotate(C.Cartesian3.UNIT_Z, 0.025 * dt);
  }
});

/* Outils */
const getJSON = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
};
const norm = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const element = (tag, props) => Object.assign(document.createElement(tag), props);

function flyTo(lon, lat, height, duration = 2.5) {
  const shift = window.innerWidth <= 800 ? height * 0.17 / 111000 : 0;
  camera.flyTo({ destination: C.Cartesian3.fromDegrees(lon, Math.max(lat - shift, -89), height), duration });
}

function setMarker(name, lon, lat) {
  if (marker) viewer.entities.remove(marker);
  marker = viewer.entities.add({
    position: C.Cartesian3.fromDegrees(lon, lat),
    point: { pixelSize: 12, color: GOLD, outlineColor: C.Color.BLACK, outlineWidth: 2, disableDepthTestDistance: 5000000 },
    label: {
      text: name, font: "600 15px Manrope, sans-serif", style: C.LabelStyle.FILL_AND_OUTLINE,
      outlineWidth: 4, outlineColor: C.Color.BLACK, pixelOffset: new C.Cartesian2(0, -24),
      disableDepthTestDistance: 5000000
    }
  });
}

/* Pays */
async function loadCountries() {
  const [shapes, details, capitalsData] = await Promise.all([
    getJSON(NE + "ne_50m_admin_0_countries.geojson"),
    getJSON("https://cdn.jsdelivr.net/npm/world-countries@5.1.0/countries.json"),
    getJSON(NE + "ne_110m_populated_places.geojson")
  ]);
  const byCode = new Map(details.map((d) => [d.cca3, d]));
  const capitals = new Map(capitalsData.features
    .filter((f) => f.properties.FEATURECLA === "Admin-0 capital")
    .map((f) => [f.properties.ADM0_A3, f.properties.NAME_FR]));

  countries = shapes.features.map(({ properties: p, geometry: g }) => {
    const info = byCode.get(p.ISO_A3_EH) || byCode.get(p.ADM0_A3);
    return {
      name: p.NAME_FR || p.NAME, info,
      capital: capitals.get(p.ADM0_A3) || info?.capital?.[0],
      population: p.POP_EST, year: p.POP_YEAR,
      lon: p.LABEL_X, lat: p.LABEL_Y,
      polygons: g.type === "Polygon" ? [g.coordinates] : g.coordinates
    };
  });
  $("countries").replaceChildren(...countries.map((c) => c.name)
    .sort((a, b) => (b === "Maroc") - (a === "Maroc") || a.localeCompare(b, "fr"))
    .map((n) => new Option(n)));
  $("status").textContent = "Cliquez sur un pays ou faites une recherche.";
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const findCountry = (lon, lat) => countries.find((c) =>
  c.polygons.some(([outer, ...holes]) =>
    inRing(lon, lat, outer) && !holes.some((h) => inRing(lon, lat, h))));

const ALIASES = { usa: "USA", amerique: "USA", angleterre: "GBR", "grande bretagne": "GBR", chine: "CHN", hollande: "NLD", rdc: "COD", emirats: "ARE" };

function matchCountry(query) {
  const q = norm(query);
  if (!q) return undefined;
  const names = (c) => [c.name, c.info?.name.common, c.info?.name.official,
    c.info?.translations.fra?.common, c.info?.translations.fra?.official].filter(Boolean).map(norm);
  const best = (test) => countries.filter(test).sort((a, b) => b.population - a.population)[0];
  const alias = ALIASES[q];
  return (alias ? best((c) => c.info?.cca3 === alias) : undefined)
    || best((c) => names(c).includes(q))
    || (q.length >= 5 ? best((c) => names(c).some((n) => n.startsWith(q))) : undefined);
}

function closePanel() {
  $("panel").hidden = true;
  highlight.forEach((e) => viewer.entities.remove(e));
  highlight = [];
  if (marker) viewer.entities.remove(marker);
  marker = current = null;
  request++;
  if (savedLight !== null) setLight(savedLight);
  savedLight = null;
}

function selectCountry(country) {
  closePanel();
  current = country;
  savedLight = scene.globe.enableLighting;
  setLight(false);

  const { info } = country;
  const number = (n) => n.toLocaleString("fr-FR");
  const regions = { Africa: "Afrique", Americas: "Amériques", Asia: "Asie", Europe: "Europe", Oceania: "Océanie", Antarctic: "Antarctique" };
  $("name").textContent = country.name;
  $("capital").textContent = country.capital || "Non renseignée";
  $("population").textContent = country.population > 0 ? `${number(country.population)} (${country.year})` : "Non renseignée";
  $("area").textContent = info?.area > 0 ? `${number(info.area)} km²` : "Non renseignée";
  $("region").textContent = regions[info?.region] || "Non renseigné";
  $("flag").hidden = !info?.cca2;
  if (info?.cca2) {
    $("flag").src = `https://flagcdn.com/w320/${info.cca2.toLowerCase()}.png`;
    $("flag").alt = `Drapeau : ${country.name}`;
  }

  country.polygons.forEach(([outer]) => {
    const positions = C.Cartesian3.fromDegreesArray(outer.flat());
    highlight.push(viewer.entities.add({
      polyline: { positions, clampToGround: true, width: 3, material: GOLD, arcType: C.ArcType.RHUMB }
    }));
    if (info?.cca3 !== "ATA") {
      highlight.push(viewer.entities.add({
        polygon: { hierarchy: positions, material: GOLD.withAlpha(0.22), arcType: C.ArcType.RHUMB }
      }));
    }
  });

  setMarker(country.name, country.lon, country.lat);
  $("city").hidden = true;
  $("cityStatus").textContent = $("cityQuery").value = "";
  $("panel").hidden = false;
  $("panel").scrollTop = 0;
  loadCities(country);
}

function showCountry(country) {
  selectCountry(country);
  const height = C.Math.clamp(Math.sqrt(country.info?.area || 100000) * 3500, 700000, 14000000);
  flyTo(country.lon, country.lat, height);
  $("status").textContent = country.name;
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
      found = features.filter((f) => country.polygons.some(([outer]) => inRing(...f.geometry.coordinates, outer)));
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

const geocode = (query, code = "") => getJSON(
  "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&extratags=1&addressdetails=1&accept-language=fr"
  + (code ? "&countrycodes=" + code.toLowerCase() : "") + "&q=" + encodeURIComponent(query));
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
    doc.querySelectorAll("style, sup, table, figure, .toc, .infobox, .infobox_v3, .homonymie, .bandeau-container, .navbox, .navbox-container")
      .forEach((e) => e.remove());
    let heads = ["", "", ""];
    const blocks = [];
    doc.body.querySelectorAll("h2, h3, h4, p, li").forEach((el) => {
      const text = el.textContent.replace(/\s+/g, " ").trim();
      if (el.tagName === "H2") heads = [text, "", ""];
      else if (el.tagName === "H3") heads = [heads[0], text, ""];
      else if (el.tagName === "H4") heads[2] = text;
      else if (text.length >= 25 && !el.parentElement.closest("li")) {
        blocks.push({ tag: el.tagName, section: heads[0], sub: heads[2] || heads[1], path: heads.join(" "), text });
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
  let previous = "";
  const nodes = [];
  tabs[label].slice(0, 14).forEach(({ sub, text }) => {
    if (sub && sub !== previous) nodes.push(element("h4", { textContent: previous = sub }));
    nodes.push(element("p", { textContent: text.length > 600 ? text.slice(0, text.lastIndexOf(" ", 600)) + "…" : text }));
  });
  if (!nodes.length) nodes.push(element("p", { textContent: "Aucune information trouvée pour cette rubrique. Consultez les sources ci-dessous." }));
  $("content").replaceChildren(...nodes);
}

async function showCity(city) {
  const id = ++request;
  setMarker(city.name, city.lon, city.lat);
  flyTo(city.lon, city.lat, 18000, 3);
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
      "Aperçu": either(wiki.filter((b) => !b.section && b.tag === "P").slice(0, 4), guide(/^(Comprendre|Understand)/i)),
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
      element("button", { type: "button", textContent: label, onclick: () => showTab(tabs, label) })));

    const links = [["Wikipédia", "fr.wikipedia.org", titles.wiki],
      ["Wikivoyage", english ? "en.wikivoyage.org" : "fr.wikivoyage.org", english ? titles.voyageEn : titles.voyage]]
      .filter(([, , title]) => title)
      .flatMap(([label, host, title]) => [element("a", {
        href: `https://${host}/wiki/${encodeURIComponent(title)}`, target: "_blank", rel: "noopener", textContent: label
      }), " "]);
    $("sources").replaceChildren("Sources (CC BY-SA) : ", ...links, english ? "(certains textes sont en anglais)" : "");

    $("city").hidden = false;
    $("cityStatus").textContent = "";
    showTab(tabs, "Aperçu");
    $("panel").scrollTo({ top: $("explore").offsetTop, behavior: "smooth" });
  } catch (error) {
    console.error(error);
    if (id === request) $("cityStatus").textContent = "Impossible de charger les informations. Réessayez.";
  }
}

/* Interactions */
$("rotate").setAttribute("aria-pressed", rotating);
$("rotate").onclick = () => {
  rotating = !rotating;
  pausedUntil = 0;
  $("rotate").setAttribute("aria-pressed", rotating);
};
$("daynight").onclick = () => {
  setLight(!scene.globe.enableLighting);
  savedLight = null;
};
$("reset").onclick = () => {
  closePanel();
  pause(3000);
  camera.flyTo(homeView());
};
$("close").onclick = closePanel;
window.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanel(); });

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

$("search").onsubmit = async (event) => {
  event.preventDefault();
  const query = $("query").value.trim();
  if (busy) return;
  if (!countries.length) {
    $("status").textContent = "Les pays ne sont pas encore chargés. Réessayez dans un instant.";
    return;
  }
  pause(8000);
  const match = matchCountry(query || "Maroc"); // champ vide : Maroc
  if (match) return showCountry(match);
  if (!query) return;

  busy = true;
  $("status").textContent = "Recherche…";
  try {
    const places = await geocode(query);
    const place = places.find(isCity) || places[0];
    if (!place) {
      $("status").textContent = "Aucun résultat. Vérifiez l’orthographe.";
      return;
    }
    const code = place.address?.country_code?.toUpperCase();
    const home = findCountry(Number(place.lon), Number(place.lat))
      || countries.find((c) => c.info?.cca2 === code);
    if (home && place.addresstype === "country") return showCountry(home);
    if (home) selectCountry(home);
    else closePanel();

    if (home && isCity(place)) showCity(toCity(place));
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

const handler = new C.ScreenSpaceEventHandler(scene.canvas);
function lonLat(position) {
  const point = camera.pickEllipsoid(position);
  if (!point) return null;
  const c = C.Cartographic.fromCartesian(point);
  return [C.Math.toDegrees(c.longitude), C.Math.toDegrees(c.latitude)];
}
handler.setInputAction(({ position }) => {
  const point = lonLat(position);
  const country = point && findCountry(...point);
  if (!country) closePanel();
  else if (country !== current) selectCountry(country);
}, C.ScreenSpaceEventType.LEFT_CLICK);
handler.setInputAction(({ endPosition }) => {
  const p = lonLat(endPosition);
  $("coords").textContent = p ? `Latitude ${p[1].toFixed(3)}°, longitude ${p[0].toFixed(3)}°` : "";
}, C.ScreenSpaceEventType.MOUSE_MOVE);
viewer.screenSpaceEventHandler.removeInputAction(C.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

loadCountries().catch((error) => {
  console.error(error);
  $("status").textContent = "Les pays n’ont pas pu être chargés. Vérifiez la connexion et rechargez la page.";
});

/* ===== Informations récentes ===== */

// Population : dernière année publiée par la Banque mondiale
const selectCountryBase = selectCountry;
selectCountry = async function (country) {
  selectCountryBase(country);
  const code = country.info?.cca3;
  if (!code) return;
  try {
    const data = await getJSON(`https://api.worldbank.org/v2/country/${code}/indicator/SP.POP.TOTL?format=json&mrnev=1`);
    const latest = data[1]?.[0];
    if (current !== country || !latest?.value) return;
    // évite d'attribuer à un petit territoire la population du pays dont il dépend
    if (latest.value > country.population * 3) return;
    $("population").textContent =
      `${latest.value.toLocaleString("fr-FR")} (estimation ${latest.date}, Banque mondiale)`;
  } catch (error) {
    console.error(error); // la valeur précédente reste affichée avec son année
  }
};

// Villes : date de mise à jour de l'article et date de consultation
let lastWikiTitle = null;
const findTitlesBase = findTitles;
findTitles = async function (city) {
  const titles = await findTitlesBase(city);
  lastWikiTitle = titles.wiki;
  return titles;
};

const showCityBase = showCity;
showCity = async function (city) {
  const pending = showCityBase(city);
  const id = request;
  await pending;
  if (id !== request || $("city").hidden || !lastWikiTitle) return;
  try {
    const data = await api("fr.wikipedia.org", {
      action: "query", prop: "revisions", rvprop: "timestamp", redirects: "1", titles: lastWikiTitle
    });
    const timestamp = data.query.pages[0]?.revisions?.[0]?.timestamp;
    if (id !== request || !timestamp) return;
    const format = (date) => date.toLocaleDateString("fr-FR");
    $("sources").append(element("span", {
      textContent: ` · Article Wikipédia modifié le ${format(new Date(timestamp))}, consulté le ${format(new Date())}.`
    }));
  } catch (error) {
    console.error(error);
  }
};