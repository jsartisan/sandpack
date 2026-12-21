import type { Preview } from "@storybook/react-vite";

import "./main.css";

const preview: Preview = {
  tags: ["autodocs"],
  parameters: {
    options: {
      storySort: {
        order: ["Intro"],
      },
    },
  },
};

export default preview;
