/**
 * Explicit manifest of the environment PNG assets.
 *
 * Plain asset imports (no `?url` suffix) so both Vite and the offline preview
 * harness in `tools/` can resolve them; Vite emits/inlines the URL, esbuild's
 * `dataurl` loader does the same for the node builds.
 */
import banner from "./banner.png";
import graffitiA from "./graffiti-a.png";
import graffitiB from "./graffiti-b.png";
import hazardStripes from "./hazard-stripes.png";
import posterA from "./poster-a.png";
import posterB from "./poster-b.png";
import signHazard from "./sign-hazard.png";
import signWayfinding from "./sign-wayfinding.png";
import stencilCrate from "./stencil-crate.png";
import vine from "./vine.png";

export const ENV_URLS: Record<string, string> = {
  banner,
  "graffiti-a": graffitiA,
  "graffiti-b": graffitiB,
  "hazard-stripes": hazardStripes,
  "poster-a": posterA,
  "poster-b": posterB,
  "sign-hazard": signHazard,
  "sign-wayfinding": signWayfinding,
  "stencil-crate": stencilCrate,
  vine,
};
