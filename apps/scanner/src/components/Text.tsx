// Renders one string-table entry in the Interface Language (issue #125), the same way
// apps/web does: `t()` hands back base/reading segments and a reading becomes a <ruby> pair.
// With nothing annotated (English, plain Japanese) it is just the sentence.

import { useT, type RubyText, type StringKey, type TranslateParams } from "@vjt/core";

export function TableText({ segments }: { segments: RubyText }) {
  const runs = segments.map((segment) =>
    segment.ruby ? (
      <ruby key={segment.text + segment.ruby} className="ui-ruby">
        <span className="inline-block [text-decoration:inherit]">{segment.text}</span>
        <rt aria-hidden="true" className="text-furigana-m text-furigana">
          {segment.ruby}
        </rt>
      </ruby>
    ) : (
      segment.text
    ),
  );
  if (!segments.some((segment) => segment.ruby)) return <>{runs}</>;
  // Ruby markup splits an accessible name into pieces, so the drawn half is hidden from
  // assistive tech and one screen-reader-only span carries the sentence plain.
  return (
    <>
      <span aria-hidden="true">{runs}</span>
      <span className="sr-only select-none">{segments.map((segment) => segment.text).join("")}</span>
    </>
  );
}

/** One entry of the string table, in the Interface Language of the surrounding provider. */
export function T({ k, params }: { k: StringKey; params?: TranslateParams }) {
  const { t } = useT();
  return <TableText segments={t(k, params)} />;
}
