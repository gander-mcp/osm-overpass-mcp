import { parentPort, workerData } from "node:worker_threads";
import { toGeoJson } from "./geojson.ts";

try {
  parentPort?.postMessage({ collection: toGeoJson(workerData) });
} catch (err) {
  parentPort?.postMessage({ error: (err as Error).message });
}
