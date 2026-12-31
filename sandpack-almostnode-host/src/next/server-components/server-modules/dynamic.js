import { Suspense, createElement, lazy } from "react";

export default function dynamic(input, options = {}) {
  const { loader, loading: Loading } =
    typeof input === "function" ? { ...options, loader: input } : input;
  const Component = lazy(async () => {
    const loaded = await loader();
    return { default: loaded.default ?? loaded };
  });

  return function Dynamic(props) {
    return createElement(
      Suspense,
      { fallback: Loading ? createElement(Loading) : null },
      createElement(Component, props),
    );
  };
}
