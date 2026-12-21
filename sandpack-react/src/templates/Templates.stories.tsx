import React from "react";

import type { SandpackPredefinedTemplate } from "../";
import { SandpackLayout, SandpackProvider } from "../";
import {
  SandpackCodeEditor,
  SandpackConsole,
  SandpackFileExplorer,
  SandpackPreview,
} from "../components";

import { SANDBOX_TEMPLATES } from ".";

export default {
  title: "presets/Template",
};

export const Template = {
  args: { template: "react" },
  argTypes: {
    template: { control: "select", options: Object.keys(SANDBOX_TEMPLATES) },
  },
  render: ({ template }: { template: SandpackPredefinedTemplate }) => {
    const isNodeStatic =
      SANDBOX_TEMPLATES[template].environment === "node" ||
      SANDBOX_TEMPLATES[template].environment === "static";

    return (
      <SandpackProvider
        key={template}
        options={{
          bundlerTimeOut: 90000,
          bundlerURL: isNodeStatic
            ? undefined
            : "https://1-17-1-sandpack.codesandbox.io/",
        }}
        template={template}
      >
        <SandpackLayout>
          <SandpackFileExplorer />
          <SandpackCodeEditor closableTabs showLineNumbers />
          <SandpackPreview showNavigator />
        </SandpackLayout>
        <br />
        <SandpackLayout>
          <SandpackConsole />
        </SandpackLayout>
      </SandpackProvider>
    );
  },
};
