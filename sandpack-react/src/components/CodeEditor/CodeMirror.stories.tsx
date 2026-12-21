import { python } from "@codemirror/lang-python";
import { LanguageSupport, StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import * as React from "react";

import { SandpackProvider } from "../../contexts/sandpackContext";
import { useSandpack } from "../../hooks";

import * as mocks from "./languages-mocks";

import { CodeEditor, SandpackCodeEditor } from "./index";

export default {
  title: "components/CodeMirror",
};

export const Languages = {
  args: { language: Object.keys(mocks)[0] },
  argTypes: {
    language: { control: "select", options: Object.keys(mocks) },
  },
  render: ({ language }: { language: keyof typeof mocks }) => (
    <SandpackProvider>
      <CodeEditor
        code={mocks[language]}
        fileType={language}
        initMode="immediate"
        showLineNumbers={false}
      />
    </SandpackProvider>
  ),
};

export const ReadyOnly = () => {
  return (
    <>
      <SandpackProvider
        files={{
          "/index.js": {
            code: 'const title = "This is a simple code editor"',
          },
        }}
      >
        <ReadOnlyEditor />
      </SandpackProvider>
    </>
  );
};

const ReadOnlyEditor = () => {
  const [isReadOnly, setIsReadOnly] = React.useState(false);
  const { sandpack } = useSandpack();

  return (
    <>
      <button onClick={() => setIsReadOnly(!isReadOnly)} type="button">
        Toggle read only ({isReadOnly ? "true" : "false"})
      </button>
      <SandpackCodeEditor readOnly={isReadOnly} />
      <pre>{JSON.stringify(sandpack.files, null, 2)}</pre>
    </>
  );
};

export const CustomLanguageShell = () => (
  <SandpackProvider>
    <CodeEditor
      additionalLanguages={[
        {
          name: "shell",
          extensions: ["sh"],
          language: new LanguageSupport(StreamLanguage.define(shell)),
        },
      ]}
      code={mocks.shell}
      filePath="example.sh"
      initMode="immediate"
      showLineNumbers={false}
    />
  </SandpackProvider>
);

export const CustomLanguagePython = () => (
  <SandpackProvider>
    <CodeEditor
      additionalLanguages={[
        {
          name: "python",
          extensions: ["py"],
          language: python(),
        },
      ]}
      code={mocks.python}
      fileType="python"
      initMode="immediate"
      showLineNumbers={false}
    />
  </SandpackProvider>
);

export const ShowLineNumber = () => (
  <SandpackProvider>
    <CodeEditor
      code={`
@width: 10px;
@height: @width + 10px;

#header {
  width: @width;
  height: @height;
}
`}
      fileType="less"
      initMode="immediate"
      showLineNumbers
    />
  </SandpackProvider>
);

export const WrapContent = () => (
  <SandpackProvider>
    <CodeEditor
      code={Array(20).fill("Lorem ipsum").join("")}
      initMode="immediate"
      showLineNumbers
      wrapContent
    />
  </SandpackProvider>
);

export const Decorators = () => (
  <SandpackProvider>
    <style>
      {`.highlight, .widget {
        background: red;
      }`}
    </style>
    <CodeEditor
      code={`const people = [{
  id: 0,
  name: 'Creola Katherine Johnson',
  profession: 'mathematician',
}, {
  id: 1,
  name: 'Mario José Molina-Pasquel Henríquez',
  profession: 'chemist',
}];

export default function List() {
  const [text, setText] = useState("")
  const listItems = people.map(person =>
    <li>{person}</li>
  );
  return <ul>{listItems}</ul>;
}`}
      decorators={[
        { className: "highlight", line: 1 },
        { className: "highlight", line: 9 },
        {
          className: "widget",
          elementAttributes: { "data-id": "2" },
          line: 13,
          startColumn: 8,
          endColumn: 17,
        },
        {
          className: "widget",
          elementAttributes: { "data-id": "1" },
          line: 12,
          startColumn: 26,
          endColumn: 38,
        },
      ]}
      fileType="jsx"
      initMode="immediate"
      readOnly
    />
  </SandpackProvider>
);

type Decorators = Array<{ className: string; line: number }>;

export const DecoratorsDynamic = () => {
  const [decorators, setDecorators] = React.useState<Decorators>([]);
  const [file, setFile] = React.useState(`const people = [{
  id: 0,
  name: 'Creola Katherine Johnson',
  profession: 'mathematician',
}, {
  id: 1,
  name: 'Mario José Molina-Pasquel Henríquez',
  profession: 'chemist',
}];

export default function List() {
  const [text, setText] = useState("")
  const listItems = people.map(person =>
    <li>{person}</li>
  );
  return <ul>{listItems}</ul>;
}`);

  React.useEffect(() => {
    const lines = file.split("\n");

    setDecorators([
      {
        className: "highlight",
        line: Math.floor(Math.random() * lines.length),
      },
    ]);
  }, [file]);

  return (
    <SandpackProvider>
      <style>
        {`.highlight, .widget {
        background: red;
      }`}
      </style>
      <CodeEditor
        code={file}
        decorators={decorators}
        fileType="jsx"
        initMode="immediate"
        onCodeUpdate={(newCode) => setFile(newCode)}
      />
    </SandpackProvider>
  );
};
