const imports = new Set();
const rules = new Map();

export const fontCss = () => [...imports, ...rules.values()].join("\n");

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);

const createFont = (id, family, { variable, fallback = ["sans-serif"] }) => {
  const fontFamily = [`"${family}"`, ...fallback].join(", ");
  const className = `__font_${id}`;
  const variableClass = `__variable_${id}`;
  rules.set(
    className,
    `.${className} { font-family: ${fontFamily}; }` +
      (variable ? `\n.${variableClass} { ${variable}: ${fontFamily}; }` : ""),
  );
  return { className, variable: variableClass, style: { fontFamily } };
};

const createGoogleFont =
  (name) =>
  (options = {}) => {
    const family = name.replace(/_/g, " ");
    const weights = list(options.weight).filter((w) => w !== "variable");
    const wanted = weights.length ? weights : ["400", "500", "600", "700"];
    const sorted = [...wanted].sort((a, b) => Number(a) - Number(b));
    const styles = list(options.style);
    const axes = styles.includes("italic")
      ? `ital,wght@${["0", "1"]
          .filter((ital) => ital === "1" || styles.includes("normal"))
          .flatMap((ital) => sorted.map((weight) => `${ital},${weight}`))
          .join(";")}`
      : `wght@${sorted.join(";")}`;
    imports.add(
      `@import url("https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:${axes}&display=${options.display ?? "swap"}");`,
    );
    return createFont(name, family, options);
  };

// Any Google font name is an export, so names resolve through the prototype
export const googleFonts = Object.create(
  new Proxy({}, { get: (_target, name) => createGoogleFont(String(name)) }),
);

export const createLocalFont = (id, toUrl) => {
  let count = 0;
  return (options) => {
    const fontId = `${id}_${count++}`;
    const family = `local ${fontId}`;
    const sources =
      typeof options.src === "string" ? [{ path: options.src }] : options.src;
    sources.forEach((source, index) => {
      rules.set(
        `${fontId}_${index}`,
        `@font-face { font-family: "${family}"; src: url("${toUrl(source.path)}"); font-weight: ${source.weight ?? options.weight ?? "400"}; font-style: ${source.style ?? options.style ?? "normal"}; font-display: ${options.display ?? "swap"}; }`,
      );
    });
    return createFont(fontId, family, options);
  };
};
