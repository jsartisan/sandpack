import React from "react";
import { useState } from "react";

import { Sandpack } from "../";

import { SANDPACK_THEMES, defaultLight, defaultDark } from ".";

export default {
  title: "presets/Themes",
};

export const Theme = {
  args: { theme: "light" },
  argTypes: {
    theme: { control: "select", options: Object.keys(SANDPACK_THEMES) },
  },
  render: ({ theme }: { theme: keyof typeof SANDPACK_THEMES }) => (
    <Sandpack
      options={{
        showLineNumbers: true,
        showInlineErrors: true,
        showNavigator: true,
        showTabs: true,
      }}
      template="react"
      theme={theme}
    />
  ),
};

export const ThemeSwitcher = () => {
  const [theme, setTheme] = useState("light");

  return (
    <div>
      <select onChange={(e) => setTheme(e.target.value)} value={theme}>
        <option value="light">light</option>
        <option value="dark">dark</option>
      </select>
      <Sandpack
        options={{
          showLineNumbers: true,
          showInlineErrors: true,
          showNavigator: true,
          showTabs: true,
        }}
        template="react"
        theme={theme === "light" ? defaultLight : defaultDark}
      />
    </div>
  );
};
