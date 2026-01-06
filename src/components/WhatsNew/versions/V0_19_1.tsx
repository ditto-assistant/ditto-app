import React from "react";
import { VersionSection, Section } from "./VersionTemplate";

const sections: Section[] = [
  {
    title: "Bug Fixes",
    features: [
      {
        type: "fixed",
        title: "Copy Button Restored for Code Blocks",
        description: "Copy buttons are now visible on all code blocks and inline code snippets! Easily copy code with a single click - no more manual selection needed.",
      },
    ],
  },
];

const V0_19_1 = () => (
  <div>
    {sections.map((section, index) => (
      <VersionSection key={index} {...section} />
    ))}
  </div>
);

export default V0_19_1;
