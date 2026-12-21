export const MAP_URI = "ui://osm-overpass-mcp/map.html";
export const MAP_MIME_TYPE = "text/html;profile=mcp-app";
/** `_meta` key of a tool result that carries GeoJSON for the view. */
export const MAP_DATA_KEY = "osm-overpass-mcp/geojson";

const CDN = "https://cdn.jsdelivr.net";
// Exact host: the OSM tile policy asks not to use the old a/b/c subdomains.
const TILES = "https://tile.openstreetmap.org";
export const MAP_META = {
  ui: { csp: { resourceDomains: [CDN, TILES] } },
};

const APP = `${CDN}/npm/@modelcontextprotocol/ext-apps@2.2.0/dist/src/app-with-deps.js`;
const LEAFLET = `${CDN}/npm/leaflet@1.9.4/dist/leaflet`;

/**
 * The view. It runs in the host's sandboxed frame and reads the tool result text.
 * OSM tags are written by anyone: they reach the DOM through `textContent` only.
 */
export const MAP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Overpass result map</title>
<link rel="stylesheet" href="${LEAFLET}.css" integrity="sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H" crossorigin="anonymous">
<script src="${LEAFLET}.js" integrity="sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH" crossorigin="anonymous"></script>
<script type="importmap">{"integrity":{"${APP}":"sha384-gDgZSIlGJH5TO0XE0RIF27M8v6++Jp4qdR4wtlqavkjLcn2QLcT+YV7zKTyrFM8+"}}</script>
<style>
body { margin: 0; font: 14px system-ui, sans-serif; }
#map { height: 420px; }
#message { margin: 0; padding: 12px; }
.tags { max-height: 240px; overflow: auto; }
.tags table { border-collapse: collapse; }
.tags th, .tags td { padding: 2px 6px; border: 1px solid #ccc; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.tags th { overflow-wrap: normal; white-space: nowrap; }
</style>
</head>
<body>
<p id="message" role="status">Waiting for the result…</p>
<div id="map" hidden></div>
<script type="module">
import { App } from "${APP}";

const message = document.getElementById("message");
const box = document.getElementById("map");
let map;
let layer;

function say(text) {
  message.textContent = text;
  message.hidden = false;
  box.hidden = true;
}

function popup(feature) {
  const box = document.createElement("div");
  box.className = "tags";
  const table = document.createElement("table");
  for (const [key, value] of Object.entries(feature.properties || {})) {
    const row = table.insertRow();
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = key;
    row.append(name);
    row.insertCell().textContent = typeof value === "object" ? JSON.stringify(value) : value;
  }
  box.append(table);
  return box;
}

function draw(collection) {
  message.hidden = true;
  box.hidden = false;
  if (!map) {
    map = L.map(box);
    L.tileLayer("${TILES}/{z}/{x}/{y}.png", {
      maxZoom: 19,
      referrerPolicy: "origin",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
  }
  if (layer) layer.remove();
  layer = L.geoJSON(collection, {
    pointToLayer: (_, position) => L.circleMarker(position, { radius: 6 }),
    onEachFeature: (feature, item) => item.bindPopup(() => popup(feature)),
  }).addTo(map);
  map.invalidateSize();
  map.fitBounds(layer.getBounds(), { maxZoom: 18, padding: [16, 16] });
}

function show(result) {
  if (result.isError) return say("The query failed. See the tool result for details.");
  let data = result._meta?.["${MAP_DATA_KEY}"];
  if (!data) {
    const text = result.content.find((part) => part.type === "text")?.text ?? "";
    try {
      data = JSON.parse(text);
    } catch {
      const format = text.trimStart().startsWith("<") ? "XML" : "plain text";
      return say("The data came back as " + format + ", but the map preview needs JSON. Add [out:json]; to the query.");
    }
  }
  // An aborted query still carries \`elements\`; only \`remark\` tells.
  if (data.remark?.includes("runtime error")) return say("The query did not finish: " + data.remark);
  const elements = data.elements;
  if (elements?.length && elements.every((element) => element.type === "count")) {
    return say(elements.map(({ tags }) => "Count: " + tags.total + " (nodes: " + tags.nodes + ", ways: " + tags.ways + ", relations: " + tags.relations + ")").join("; "));
  }
  if (data.type !== "FeatureCollection") {
    return say("This data cannot be drawn on a map. For places, end the query with out center; or out geom;");
  }
  if (!data.features.length) return say("Nothing to show: the result has no features.");
  draw(data);
}

const app = new App({ name: "osm-overpass-map", version: "1.0.0" });
app.ontoolresult = show;
app.connect().catch((error) => say("Cannot connect to the host: " + error.message));
</script>
</body>
</html>
`;
