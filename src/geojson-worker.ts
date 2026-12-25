import { parentPort, workerData } from "node:worker_threads";
import { MAX_COLLECTION_CHARS, toGeoJson } from "./geojson.ts";

try {
  // Serialized here, so that a large collection never reaches the main thread.
  const json = JSON.stringify(toGeoJson(workerData));
  parentPort?.postMessage({
    collection: json.length > MAX_COLLECTION_CHARS ? json.length : json,
  });
} catch (err) {
  parentPort?.postMessage({ error: (err as Error).message });
}
