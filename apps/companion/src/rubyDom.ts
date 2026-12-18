// Drawing a string-table entry into the page: plain text, and furigana as <ruby> for the
// language that has it.

import type { RubyText } from "@vjt/core";

export function appendRuby(doc: Document, parent: Node, text: RubyText): void {
  for (const segment of text) {
    if (segment.ruby === undefined) {
      parent.appendChild(doc.createTextNode(segment.text));
    } else {
      const ruby = doc.createElement("ruby");
      ruby.append(doc.createTextNode(segment.text));
      const reading = doc.createElement("rt");
      reading.textContent = segment.ruby;
      ruby.append(reading);
      parent.appendChild(ruby);
    }
  }
}
