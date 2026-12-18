import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://gander-mcp.github.io",
  base: "/osm-overpass-mcp",
  // Keeps the `usage.html` and `testing.html` addresses of the previous site.
  build: { format: "file" },
  integrations: [
    starlight({
      title: "OSM Overpass MCP",
      logo: { src: "./public/favicon.svg" },
      description:
        "Query OpenStreetMap through the Overpass API from your LLM client.",
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/gander-mcp/osm-overpass-mcp",
        },
      ],
      customCss: ["./src/styles/custom.css"],
      // A command cut off on a phone is hard to check; wrapping adds no newline when copied.
      expressiveCode: { defaultProps: { wrap: true } },
      sidebar: [{ label: "Home", link: "/" }, "usage", "testing"],
    }),
  ],
});
