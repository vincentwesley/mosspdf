import { delegate } from "./parts";
import { pdfToExcel } from "./pdf-to-excel";
import { pdfToImages } from "./pdf-to-images";
import { pdfToMarkdown } from "./pdf-to-markdown";
import { pdfToPpt } from "./pdf-to-ppt";
import { pdfToText } from "./pdf-to-text";
import { pdfToWord } from "./pdf-to-word";
import { canTranslate, NO_TRANSLATE, pdfTranslate } from "./translate";
import type { ToolDef } from "./types";

export const convert: ToolDef = {
  id: "convert", title: "Convert PDF to…", heading: "Convert a PDF", group: "Convert",
  blurb: "Word, Excel, PowerPoint, Markdown, text or images.",
  lede: "Turn a PDF into Word, Excel, PowerPoint, Markdown, text or pictures.",
  next: [],
  accepts: "pdf", batch: true,
  ...delegate({ id: "cv-to", legend: "Convert to", param: "to", idle: "Add a PDF first.", absent: { translate: NO_TRANSLATE }, parts: [pdfToWord, pdfToExcel, pdfToPpt, pdfToMarkdown, pdfToText, pdfToImages, ...(canTranslate() ? [pdfTranslate] : [])] }),
};
