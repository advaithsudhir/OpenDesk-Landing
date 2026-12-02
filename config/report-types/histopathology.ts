import type { ReportType } from "./types";

export const histopathology: ReportType = {
  id: "histopathology",
  name: "Histopathology",
  reportNoun: "histopathology report",

  sections: [
    { key: "clinical_details", label: "Clinical details", order: 1 },
    { key: "nature_of_specimen", label: "Nature of specimen", order: 2 },
    { key: "macroscopy", label: "Macroscopy", order: 3 },
    { key: "microscopy", label: "Microscopy", order: 4 },
    { key: "diagnosis", label: "Diagnosis", order: 5, bold: true },
  ],

  groups: [
    { title: "Grossing", keys: ["clinical_details", "nature_of_specimen", "macroscopy"] },
    { title: "Microscopy", keys: ["microscopy", "diagnosis"] },
  ],

  headings: {
    clinical_details: {
      strong: ["clinical details", "clinical history"],
      startOnly: ["history", "clinical", "complaint"],
      sentence: ["clinically"],
    },
    nature_of_specimen: {
      strong: ["nature of specimen", "specimen type"],
      startOnly: ["specimen", "sample", "received"],
      sentence: [],
    },
    macroscopy: {
      strong: ["macroscopy", "macroscopic examination", "gross description", "gross examination"],
      startOnly: ["macroscopic", "gross"],
      sentence: ["grossly"],
    },
    microscopy: {
      strong: ["microscopy", "microscopic examination"],
      startOnly: ["microscopic", "micro", "histology"],
      sentence: ["sections show", "sections studied"],
    },
    diagnosis: {
      strong: ["final diagnosis", "impression"],
      startOnly: ["diagnosis", "opinion", "conclusion"],
      sentence: [],
    },
  },

  meaningClues: {
    clinical_details: [
      "symptoms", "history", "duration of complaints", "known case of", "k/c/o", "c/o", "complaints of",
      "a clinical diagnosis given as the reason for the biopsy", "a single disease name said first, before the specimen",
    ],
    nature_of_specimen: ["just the name of what was sent, e.g. \"skin biopsy\", \"ray amputation specimen\""],
    macroscopy: [
      "measurements of the specimen", "\"cut section\", \"c/s\"", "serosa", "capsule", "mucosa as seen by eye",
      "colour and consistency", "\"received\" with a description", "bits", "tissue measuring", "cassettes", "blocks",
      "embedded",
    ],
    microscopy: [
      "\"sections show\", \"sections studied\"", "descriptions of cells and tissue layers", "infiltrate", "stroma",
      "epithelium", "glands", "dermis", "epidermis", "lymphocytes",
    ],
    diagnosis: ["a short final statement naming a condition", "\"no evidence of …\"", "usually at the end"],
  },

  formattingRules: [
    "Compound colours are one word joined with a hyphen, never separated by a comma: \"grey black\" → \"grey-black\". Likewise grey-brown, grey-white, grey-tan, yellow-white, red-brown.",
    "\"c/s\", \"C S\", \"c s\" (as an abbreviation) → \"cut section\". \"C/S grey white\" → \"Cut section grey-white.\"",
    "diagnosis section: one diagnosis per line. If the lab style in TEMPLATES uses \"- \" before additional lines, follow it.",
  ],
};
