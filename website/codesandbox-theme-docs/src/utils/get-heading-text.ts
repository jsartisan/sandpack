import type { Heading } from "nextra/types";

export function getHeadingText(heading: Heading) {
  return heading.value || "";
}
