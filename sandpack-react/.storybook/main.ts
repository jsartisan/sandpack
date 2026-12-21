import type { StorybookConfig } from "@storybook/react-vite";
import { mergeConfig } from "vite";

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(js|jsx|ts|tsx)"],

  framework: "@storybook/react-vite",

  async viteFinal(config) {
    return mergeConfig(config, {
      define: {
        "process.env.SANDPACK_UNSTYLED_COMPONENTS": "false",
      },
    });
  },
};

export default config;
