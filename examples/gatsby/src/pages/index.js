import { Sandpack } from "@jsartisan/sandpack-react";
import { githubLight, sandpackDark } from "@codesandbox/sandpack-themes";
import React from "react";

const Home = () => {
  return (
    <div>
      <Sandpack />
      <Sandpack theme="dark" />
      <Sandpack theme={githubLight} />
      <Sandpack options={{ readOnly: true }} theme={sandpackDark} />
    </div>
  );
};

export default Home;
