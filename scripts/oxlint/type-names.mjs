// Oxlint has no @typescript-eslint/naming-convention, and the typescript-eslint
// rule needs type information even for name-only checks. This covers the one
// selector the repo used: type-like names are PascalCase.
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/;

const pascalCaseTypes = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Require PascalCase names for classes, interfaces, types, enums and type parameters",
    },
    schema: [],
  },
  create(context) {
    const check = (id) => {
      if (id && !PASCAL_CASE.test(id.name)) {
        context.report({
          node: id,
          message: `Type name "${id.name}" must be PascalCase.`,
        });
      }
    };

    return {
      ClassDeclaration: (node) => check(node.id),
      TSInterfaceDeclaration: (node) => check(node.id),
      TSTypeAliasDeclaration: (node) => check(node.id),
      TSEnumDeclaration: (node) => check(node.id),
      TSTypeParameter: (node) => check(node.name),
    };
  },
};

export default {
  meta: { name: "sandpack" },
  rules: { "pascal-case-types": pascalCaseTypes },
};
