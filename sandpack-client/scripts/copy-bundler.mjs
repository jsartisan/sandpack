// Copies the built Sandpack bundler into ./sandpack, without source maps and
// without its public/ folder. In CI the release workflow downloads the bundler
// to ../bundler; locally it is read from a codesandbox-client checkout.
import { cp, glob, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const source = process.env.CI ? "../bundler" : "../../codesandbox-client/www";
const destination = "./sandpack";
const SOURCE_MAP_COMMENT = /\n\/\/# sourceMappingURL=[^\n]*$/;

await rm(destination, { recursive: true, force: true });

await cp(source, destination, {
  recursive: true,
  filter: (path) => {
    const rel = relative(source, path);
    return (
      !rel.endsWith(".map") &&
      rel !== "public" &&
      !rel.startsWith(`public${sep}`)
    );
  },
});

for await (const file of glob("**/*.{js,mjs,css}", { cwd: destination })) {
  const path = join(destination, file);
  const contents = await readFile(path, "utf8");
  const stripped = contents.replace(SOURCE_MAP_COMMENT, "");
  if (stripped !== contents) await writeFile(path, stripped);
}
