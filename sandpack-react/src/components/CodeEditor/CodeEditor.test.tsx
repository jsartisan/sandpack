/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import React from "react";

import { SandpackProvider } from "../../";

import { SandpackCodeEditor } from ".";

describe("read-only", () => {
  vi.useFakeTimers();

  it("should render the read-only flag", () => {
    render(
      <SandpackProvider>
        <SandpackCodeEditor readOnly />
      </SandpackProvider>,
    );

    act(() => {
      vi.runAllTimers();
    });

    const readOnlyFlag = screen.getByTestId("read-only");
    expect(readOnlyFlag).toHaveTextContent("Read-only");
  });

  it("should not render the read-only flag, when showReadOnly is false", () => {
    render(
      <SandpackProvider>
        <SandpackCodeEditor showReadOnly={false} readOnly />
      </SandpackProvider>,
    );

    act(() => {
      vi.runAllTimers();
    });

    expect(screen.queryByTestId("read-only")).not.toBeInTheDocument();
  });
});
