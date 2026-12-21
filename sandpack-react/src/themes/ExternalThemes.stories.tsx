import * as allThemes from "@codesandbox/sandpack-themes";
import React from "react";

import {
  Sandpack,
  SandpackCodeEditor,
  SandpackFileExplorer,
  SandpackPreview,
  SandpackProvider,
  SandpackLayout,
} from "../";

export default {
  title: "presets/Themes (external)",
};

export const ExternalTheme = {
  args: { theme: Object.keys(allThemes)[0] },
  argTypes: {
    theme: { control: "select", options: Object.keys(allThemes) },
  },
  render: ({ theme }: { theme: keyof typeof allThemes }) => {
    const value = allThemes[theme];

    return (
      <>
        <Sandpack
          options={{
            showLineNumbers: true,
            showInlineErrors: true,
            showNavigator: true,
            showTabs: true,
          }}
          template="react"
          theme={value}
        />

        <SandpackProvider template="react" theme={value}>
          <SandpackLayout>
            <SandpackFileExplorer />
            <SandpackCodeEditor showLineNumbers showTabs />
            <SandpackPreview showNavigator />
          </SandpackLayout>
        </SandpackProvider>
      </>
    );
  },
};
