import regularFont from "@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff?url";
import type { Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?url";
import type satori from "satori";
import type { SatoriOptions } from "satori";

type Element = Parameters<typeof satori>[0];

interface ImageResponseOptions extends ResponseInit {
  width?: number;
  height?: number;
  fonts?: SatoriOptions["fonts"];
  debug?: boolean;
}

let renderer: Promise<{
  satori: typeof satori;
  Resvg: typeof Resvg;
  font: ArrayBuffer;
}>;

const loadRenderer = () =>
  (renderer ??= (async () => {
    const [{ default: satori }, { Resvg, initWasm }, font] = await Promise.all([
      import("satori"),
      import("@resvg/resvg-wasm"),
      fetch(regularFont).then((response) => response.arrayBuffer()),
    ]);
    await initWasm(fetch(resvgWasm));
    return { satori, Resvg, font };
  })());

const render = async (
  element: Element,
  { width = 1200, height = 630, fonts, debug }: ImageResponseOptions,
): Promise<Uint8Array> => {
  const { satori, Resvg, font } = await loadRenderer();
  const svg = await satori(element, {
    width,
    height,
    debug,
    fonts: fonts ?? [{ name: "Geist", data: font, weight: 400 }],
  });
  return new Resvg(svg, { fitTo: { mode: "width", value: width } })
    .render()
    .asPng();
};

/** `ImageResponse` from `next/og`, drawn with the libraries Next.js uses */
export class ImageResponse extends Response {
  constructor(element: Element, options: ImageResponseOptions = {}) {
    const body = new ReadableStream({
      async start(controller) {
        controller.enqueue(await render(element, options));
        controller.close();
      },
    });
    super(body, {
      status: options.status,
      statusText: options.statusText,
      headers: {
        "content-type": "image/png",
        "cache-control": "no-cache, no-store",
        ...Object.fromEntries(new Headers(options.headers)),
      },
    });
  }
}
