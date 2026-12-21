/**
 * @vitest-environment jsdom
 */

import React from "react";
import { renderToString } from "react-dom/server";

import { Sandpack } from "../";
import { editorClassName } from "../components/CodeEditor/styles";

describe("Sandpack", () => {
  it("renders on a server without crashing", () => {
    const renderOnServer = (): string =>
      renderToString(<Sandpack options={{ id: "test" }} />);
    expect(renderOnServer).not.toThrow();
  });
});

describe("getSandpackCssText", () => {
  it.skip("should return only the essential style", async () => {
    const componentClassName = editorClassName().className;

    vi.resetModules();
    const sandpackModule = await import("../");
    const { renderToString } = await import("react-dom/server");

    const { getSandpackCssText, SandpackProvider } = sandpackModule;

    renderToString(
      <SandpackProvider>
        <div />
      </SandpackProvider>,
    );

    expect(getSandpackCssText().length).toBe(4600);
    expect(getSandpackCssText()).not.toContain(componentClassName);
  });

  it.skip("should return the essential style + the component style", async () => {
    vi.resetModules();
    const sandpackModule = await import("../");
    const { renderToString } = await import("react-dom/server");

    const { SandpackProvider, SandpackCodeEditor, getSandpackCssText } =
      sandpackModule;

    const componentClassName = editorClassName().className;

    renderToString(
      <SandpackProvider>
        <SandpackCodeEditor />
      </SandpackProvider>,
    );

    expect(getSandpackCssText()).toContain(componentClassName);
  });

  it.skip("should not duplicate the component CSS if there'is more than one component", async () => {
    vi.resetModules();
    const sandpackModule = await import("../");
    const { renderToString } = await import("react-dom/server");

    const componentClassName = editorClassName().className;
    const { SandpackProvider, SandpackCodeEditor, getSandpackCssText } =
      sandpackModule;

    renderToString(
      <>
        <SandpackProvider>
          <SandpackCodeEditor />
          <SandpackCodeEditor />
        </SandpackProvider>

        <SandpackProvider>
          <SandpackCodeEditor />
        </SandpackProvider>
      </>,
    );

    const selector = new RegExp(`${componentClassName}{`, "gm");
    expect(getSandpackCssText().match(selector).length).toBe(1);
  });

  it.skip("should not duplicate the CSS if two Sandpack has the same theme", async () => {
    vi.resetModules();
    const sandpackModule = await import("../");
    const { renderToString } = await import("react-dom/server");

    const { Sandpack, getSandpackCssText } = sandpackModule;

    renderToString(
      <>
        <Sandpack theme="light" />
        <Sandpack theme="light" />
      </>,
    );

    expect(getSandpackCssText()).toContain("--sxs{--sxs:0 light}");
    expect(getSandpackCssText().match(/--sp-colors-surface1:/g).length).toBe(1);
  });

  it.skip("should only include the new theme variables if a theme is different", async () => {
    vi.resetModules();
    const sandpackModule = await import("../");
    const { renderToString } = await import("react-dom/server");

    const { Sandpack, getSandpackCssText } = sandpackModule;

    renderToString(
      <>
        <Sandpack theme="light" />
        <Sandpack theme="dark" />
      </>,
    );

    expect(getSandpackCssText()).toContain("--sxs{--sxs:0 light dark}");
    expect(getSandpackCssText().match(/--sp-colors-surface1:/g).length).toBe(2);
  });
});
